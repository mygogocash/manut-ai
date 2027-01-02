//! What one chat may look at and do on this Mac, and every check on the way, with the Mac itself behind [`Desk`] so the
//! tests drive it with a stand-in and nothing here touches the real screen.
//!
//! A chat's agent reaches six tools (their names are Orca's commands, as MCP tools): `list_windows` and
//! `get_app_state` look; `click`, `set_value`, `press_key` and `choose_menu_item` act. Each call passes here twice:
//!
//! 1. **When the agent asks** ([`Room::ask`], from Claude Code's permission request, `tap.rs`). Listing the apps is
//!    free. Looking at an app the person already let this chat look at (within [`LOOK_IDLE_TTL`] since last use and
//!    [`LOOK_MAX_TTL`] since granted) is free; looking at any other app or after that permission expires is a card
//!    ("Let the agent look at TextEdit in this chat?"). Every action is a card that names the app, the window, the
//!    control and the text or key exactly. A target computer use never touches is refused here, before any card.
//! 2. **When it runs** ([`Room::run`], from the MCP server through the shell's socket, `hub.rs`). A look runs only for
//!    an app with an active in-memory look grant in this chat (2 hours idle / 24 hours max on both wall and monotonic
//!    clocks, fail-closed on zero or skewed clocks). An action runs only with a yes the person gave on its card for
//!    exactly that call ([`Room::answered`]), used once and gone, within [`GRANT_TTL`]; it is checked again against the
//!    Mac as it is now (the same control, still not a password field, the app still allowed, the screen not locked) and
//!    acts on the very control the card named. So a rule in the person's own Claude Code settings that would let a tool
//!    run unasked does not let it act: with no yes here, it is refused.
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
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};

use super::capture::{self, RgbaFrame};
use super::keys::{self, Chord, Keyboard};
use super::outcome::{self, ActionKind, Observation};
use super::places;
use super::privacy;
use super::risk;
use super::settle::{self, SettleOutcome};
use super::stop::{self, ComputerJob, Control, JobObserver, WorkedTarget, UNCLEAR_GUIDANCE};
#[cfg(test)]
use super::stop::{InputArbiter, UserEvent};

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
    /// True when any discovered top-level or ancestor `AXWebArea` omitted `AXURL`, so browser title fallback must not
    /// be skipped on the strength of a sibling `AXWebArea`'s URL.
    pub unaddressed_web_area: bool,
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

/// Maps single-character visual lookalikes of ASCII Latin letters, digits, slashes, and dots (Cyrillic, Greek,
/// Armenian, dotted/dotless Latin, BMP Letterlike Symbols, Mathematical Alphanumeric letters/digits, Roman numerals,
/// fullwidth ASCII, and fraction/division slash / ideographic dot) into their ASCII equivalents so cross-script
/// lookalikes cannot leave a split link box readable or disguise a stopped window title, app name, menu, or address.
/// Scripts without 1:1 Latin lookalikes (such as Thai and CJK) pass through unchanged.
pub(crate) fn fold_latin_confusable(c: char) -> char {
    match c {
        // Fullwidth ASCII (U+FF01..=U+FF5E), matching `tidy_address_str`.
        '\u{FF01}'..='\u{FF5E}' => char::from_u32(u32::from(c) - 0xFEE0).unwrap_or(c),
        // Slash and dot lookalikes (fraction slash, division slash, ideographic/halfwidth full stop).
        '\u{2044}' | '\u{2215}' => '/',
        '\u{3002}' | '\u{FF61}' => '.',
        // Dotted / dotless Latin and BMP Letterlike Symbol variants (U+2102..=U+2149).
        '\u{0130}' => 'I',                               // İ
        '\u{0131}' => 'i',                               // ı
        '\u{017F}' => 's',                               // ſ
        '\u{212C}' => 'B',                               // ℬ
        '\u{2102}' | '\u{212D}' => 'C',                  // ℂ, ℭ
        '\u{2145}' => 'D',                               // ⅅ
        '\u{2130}' => 'E',                               // ℰ
        '\u{2131}' => 'F',                               // ℱ
        '\u{210B}' | '\u{210C}' | '\u{210D}' => 'H',     // ℋ, ℌ, ℍ
        '\u{2110}' | '\u{2111}' => 'I',                  // ℐ, ℑ
        '\u{212A}' => 'K',                               // K (Kelvin sign)
        '\u{2112}' => 'L',                               // ℒ
        '\u{2133}' => 'M',                               // ℳ
        '\u{2115}' => 'N',                               // ℕ
        '\u{2119}' => 'P',                               // ℙ
        '\u{211A}' => 'Q',                               // ℚ
        '\u{211B}' | '\u{211C}' | '\u{211D}' => 'R',     // ℛ, ℜ, ℝ
        '\u{2124}' | '\u{2128}' => 'Z',                  // ℤ, ℨ
        '\u{2146}' => 'd',                               // ⅆ
        '\u{212F}' | '\u{2147}' => 'e',                  // ℯ, ⅇ
        '\u{210A}' => 'g',                               // ℊ
        '\u{210E}' => 'h',                               // ℎ
        '\u{2139}' | '\u{2148}' => 'i',                  // ℹ, ⅈ
        '\u{2149}' => 'j',                               // ⅉ
        '\u{2113}' => 'l',                               // ℓ
        '\u{2134}' => 'o',                               // ℴ
        // Mathematical Alphanumeric Latin letters (13 blocks of 26 upper + 26 lower) and digits (5 blocks of 10).
        '\u{1D400}'..='\u{1D6A3}' => {
            let off = (u32::from(c) - 0x1D400) % 52;
            if off < 26 { (b'A' + off as u8) as char } else { (b'a' + (off - 26) as u8) as char }
        }
        '\u{1D6A4}' => 'i', // 𝚤 (mathematical italic small dotless i)
        '\u{1D6A5}' => 'j', // 𝚥 (mathematical italic small dotless j)
        '\u{1D7CE}'..='\u{1D7FF}' => (b'0' + ((u32::from(c) - 0x1D7CE) % 10) as u8) as char,
        // Cyrillic uppercase lookalikes.
        '\u{0410}' => 'A',                           // А
        '\u{0412}' => 'B',                           // В
        '\u{0421}' => 'C',                           // С
        '\u{0415}' => 'E',                           // Е
        '\u{041D}' | '\u{04BA}' => 'H',              // Н, Һ
        '\u{0406}' | '\u{0407}' | '\u{04C0}' => 'I', // І, Ї, Ӏ
        '\u{0408}' => 'J',                           // Ј
        '\u{041A}' => 'K',                           // К
        '\u{041C}' => 'M',                           // М
        '\u{041E}' => 'O',                           // О
        '\u{0420}' => 'P',                           // Р
        '\u{051A}' => 'Q',                           // Ԛ
        '\u{0405}' => 'S',                           // Ѕ
        '\u{0422}' => 'T',                           // Т
        '\u{0474}' => 'V',                           // Ѵ
        '\u{051C}' => 'W',                           // Ԝ
        '\u{0425}' => 'X',                           // Х
        '\u{0423}' | '\u{04AE}' => 'Y',              // У, Ү
        // Cyrillic & script lowercase lookalikes.
        '\u{0430}' => 'a',              // а
        '\u{0441}' => 'c',              // с
        '\u{0501}' => 'd',              // ԁ
        '\u{0435}' => 'e',              // е
        '\u{0261}' => 'g',              // ɡ
        '\u{04BB}' => 'h',              // һ
        '\u{0456}' | '\u{0457}' => 'i', // і, ї
        '\u{0458}' => 'j',              // ј
        '\u{043A}' => 'k',              // к
        '\u{04CF}' => 'l',              // ӏ
        '\u{043C}' => 'm',              // м
        '\u{043E}' => 'o',              // о
        '\u{0440}' => 'p',              // р
        '\u{051B}' => 'q',              // ԛ
        '\u{0455}' => 's',              // ѕ
        '\u{0442}' => 't',              // т
        '\u{0475}' => 'v',              // ѵ
        '\u{051D}' => 'w',              // ԝ
        '\u{0445}' => 'x',              // х
        '\u{0443}' | '\u{04AF}' => 'y', // у, ү
        // Greek uppercase lookalikes.
        '\u{0391}' => 'A', // Α
        '\u{0392}' => 'B', // Β
        '\u{03F9}' => 'C', // Ϲ
        '\u{0395}' => 'E', // Ε
        '\u{0396}' => 'Z', // Ζ
        '\u{0397}' => 'H', // Η
        '\u{0399}' => 'I', // Ι
        '\u{037F}' => 'J', // Ϳ
        '\u{039A}' => 'K', // Κ
        '\u{039C}' => 'M', // Μ
        '\u{039D}' => 'N', // Ν
        '\u{039F}' => 'O', // Ο
        '\u{03A1}' => 'P', // Ρ
        '\u{03A4}' => 'T', // Τ
        '\u{03A5}' => 'Y', // Υ
        '\u{03A7}' => 'X', // Χ
        // Greek lowercase lookalikes.
        '\u{03B1}' => 'a',              // α
        '\u{03C2}' | '\u{03F2}' => 'c', // ς, ϲ
        '\u{03B5}' => 'e',              // ε
        '\u{03B9}' => 'i',              // ι
        '\u{03F3}' => 'j',              // ϳ
        '\u{03BA}' => 'k',              // κ
        '\u{03B7}' => 'n',              // η
        '\u{03BD}' => 'v',              // ν
        '\u{03BF}' => 'o',              // ο
        '\u{03C1}' => 'p',              // ρ
        '\u{03C4}' => 't',              // τ
        '\u{03C5}' => 'u',              // υ
        '\u{03C7}' => 'x',              // χ
        // Armenian & Roman-numeral single-character Latin lookalikes.
        '\u{0555}' => 'O', // Օ
        '\u{054D}' => 'U', // Ս
        '\u{0570}' => 'h', // հ
        '\u{0578}' => 'n', // ո
        '\u{0585}' => 'o', // օ
        '\u{057D}' => 'u', // ս
        '\u{2160}' => 'I', // Ⅰ
        '\u{2164}' => 'V', // Ⅴ
        '\u{2169}' => 'X', // Ⅹ
        '\u{216C}' => 'L', // Ⅼ
        '\u{216D}' => 'C', // Ⅽ
        '\u{216E}' => 'D', // Ⅾ
        '\u{216F}' => 'M', // Ⅿ
        '\u{2170}' => 'i', // ⅰ
        '\u{2174}' => 'v', // ⅴ
        '\u{2179}' => 'x', // ⅹ
        '\u{217C}' => 'l', // ⅼ
        '\u{217D}' => 'c', // ⅽ
        '\u{217E}' => 'd', // ⅾ
        '\u{217F}' => 'm', // ⅿ
        _ => c,
    }
}

/// `s` with single-character Latin lookalikes folded to ASCII Latin ([`fold_latin_confusable`]).
pub(crate) fn fold_latin_confusables(s: &str) -> String {
    s.chars().map(fold_latin_confusable).collect()
}

/// Apple's `kAXSecureTextFieldSubrole`.
pub const SECURE: &str = "AXSecureTextField";

/// One leaf menu item read from an app's menu bar (`AXMenuBar`) with its AX keyboard shortcut attributes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuShortcut {
    /// Path of cleaned titles from the menu bar down, e.g. `["File", "Save…"]`.
    pub path: Vec<String>,
    /// Whether the menu item is enabled (`AXEnabled != false`).
    pub enabled: bool,
    /// `AXMenuItemCmdChar`, if present and non-empty.
    pub cmd_char: Option<String>,
    /// `AXMenuItemCmdVirtualKey`, if present.
    pub virtual_key: Option<u16>,
    /// `AXMenuItemCmdModifiers` bitmask (`0` = Command only; bit 3 = no Command).
    pub modifiers: u32,
}

impl MenuShortcut {
    /// Parses this menu item's AX shortcut attributes into a [`Chord`], or `None` if it has no shortcut.
    pub fn to_chord(&self) -> Option<Chord> {
        keys::from_ax_menu_shortcut(self.cmd_char.as_deref(), self.virtual_key, self.modifiers)
    }
}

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
    /// The window numbers (`CGWindowID`) of an app's windows in the same order as [`Self::windows`], read directly
    /// without walking any window's accessibility tree.
    fn window_numbers(&self, _pid: i32) -> Result<Vec<Option<u32>>, String> {
        Ok(Vec::new())
    }
    /// Window `window` (0-based) of app `pid`, walked to at most [`MAX_NODES`] elements and [`MAX_DEPTH`] levels.
    fn tree(&self, pid: i32, window: usize) -> Result<Vec<Node>, String>;
    /// Reads the accessibility tree of window `window` of `pid` together with whether every element's children were
    /// read cleanly (`false` when an AX subtree read failed or hit truncation limits).
    fn tree_checked(&self, pid: i32, window: usize) -> Result<(Vec<Node>, bool), String> {
        self.tree(pid, window).map(|nodes| (nodes, true))
    }
    /// Reads the accessibility tree of app `pid`'s window with stable number `id`, together with completeness.
    fn tree_checked_by_id(&self, pid: i32, id: u32) -> Result<(Vec<Node>, bool), String>;
    /// Captures window `window` of app `pid` as raw RGBA pixels (ScreenCaptureKit on macOS) so `room.rs` can paint over
    /// sensitive fields and compare local frames for settling and after-action outcomes.
    fn capture_rgba(&self, _pid: i32, _window: usize) -> Result<Option<RgbaFrame>, String> {
        Ok(None)
    }
    /// Captures window `window` of app `pid` within `budget` so wait-for-calm stays inside its 2-second cap.
    fn capture_rgba_within(&self, pid: i32, window: usize, _budget: Duration) -> Result<Option<RgbaFrame>, String> {
        self.capture_rgba(pid, window)
    }
    /// Captures a specific window of app `pid` bound by its stable `CGWindowID` (`target_wid`), returning both the
    /// captured frame and the confirmed window ID captured so the caller can fail closed on any identity mismatch.
    fn capture_rgba_by_number(&self, _pid: i32, _target_wid: u32) -> Result<Option<(RgbaFrame, u32)>, String> {
        Ok(None)
    }
    /// Captures a specific window of app `pid` bound by `target_wid` within `budget` (used by settling and
    /// post-action observation so window reorders can never capture another window at the same ordinal).
    fn capture_rgba_by_number_within(
        &self,
        pid: i32,
        target_wid: u32,
        _budget: Duration,
    ) -> Result<Option<(RgbaFrame, u32)>, String> {
        self.capture_rgba_by_number(pid, target_wid)
    }
    /// Screen bounds in whole Quartz points `[x, y, w, h]` for UTF-16 character range `(utf16_start, utf16_len)` inside
    /// `handle` (`AXBoundsForRange` on macOS), or `None` when the app does not answer it.
    fn text_bounds(&self, _handle: &Handle, _utf16_start: usize, _utf16_len: usize) -> Option<[i64; 4]> {
        None
    }
    /// Second-net on-device link & barcode scan over `frame` (Apple Vision on macOS, capped at `budget` <= 1 s),
    /// returning global-point rectangles of any recognized `LINK_PATHS` approval links or QR codes. Fails closed
    /// (`Err`) when the scan cannot run or exceeds `budget`.
    fn scan_picture_links(&self, _frame: &RgbaFrame, _budget: Duration) -> Result<Vec<[f64; 4]>, String> {
        Ok(Vec::new())
    }
    /// Whether `handle` supports inserting at the end (`AXSelectedTextRange` and `AXSelectedText` both settable)
    /// without replacing the whole field.
    fn can_insert_text(&self, _handle: &Handle) -> bool {
        false
    }
    /// Encodes a (masked) [`RgbaFrame`] into PNG bytes.
    fn encode_png(&self, frame: &RgbaFrame) -> Result<Vec<u8>, String> {
        capture::encode_rgba_png(frame)
    }
    /// The topmost visible window `(owner_pid, window_number)` covering global Quartz point `(x, y)`, if known.
    fn window_at_point(&self, _x: f64, _y: f64) -> Option<(i32, u32)> {
        None
    }
    /// The control read again now, or None when it is gone.
    fn again(&self, handle: &Handle) -> Option<Node>;
    /// Where the control is now (its window's number, its place in the window's tree, its frame), or None when that
    /// cannot be told.
    fn place(&self, handle: &Handle) -> Option<Place>;
    /// The window the control is in now, its title and the addresses it shows there, or None when that cannot be told.
    fn window_of(&self, handle: &Handle) -> Option<Win>;
    /// Where the app's key presses go now: the window that has the keyboard and the control focused in it, or None when
    /// that cannot be told.
    fn focus(&self, pid: i32) -> Option<Focus>;
    /// The app that has the keyboard on this Mac now (the system-wide `AXFocusedApplication`), by its process, or None
    /// when that cannot be told. A snapshot (`snap.rs`) reads the window of this app.
    fn front(&self) -> Option<i32> {
        None
    }
    /// Brings app `pid` to the front (only called by `room.rs` when Manut AI itself is currently frontmost).
    fn activate(&self, _pid: i32) -> Result<(), String> {
        Err("Activating an app is not available on this desk.".into())
    }
    /// Leaf menu items from app `pid`'s menu bar (`AXMenuBar`) with their AX shortcut attributes, plus a `truncated`
    /// flag set when the menu bar exceeded the item cap.
    fn menu_shortcuts(&self, _pid: i32) -> (Vec<MenuShortcut>, bool) {
        (Vec::new(), false)
    }
    /// Direct O(depth) lookup of a single menu item's AX shortcut attributes at `path` (immune to full-walk truncation).
    fn menu_item_shortcut(&self, pid: i32, path: &[String]) -> Option<MenuShortcut> {
        let (items, _) = self.menu_shortcuts(pid);
        items
            .into_iter()
            .find(|m| m.path.len() == path.len() && m.path.iter().zip(path).all(|(a, b)| clean(a).trim() == clean(b).trim()))
    }
    fn press(&self, handle: &Handle) -> Result<(), String>;
    fn set_value(&self, handle: &Handle, text: &str) -> Result<(), String>;
    /// The keyboard layout in use and the others the person has turned on, read fresh (`keys.rs`).
    fn keyboard(&self) -> Result<Keyboard, String>;
    /// Presses `chord` as the key with virtual key code `code`, found on the layout in use ([`Chord::code`]).
    fn key(&self, pid: i32, chord: &Chord, code: u16) -> Result<(), String>;
    fn menu(&self, pid: i32, path: &[String]) -> Result<(), String>;
    /// Scrolls at global Quartz point `(x, y)` in app `pid` by `(dx, dy)` lines (positive `dy` scrolls down).
    fn scroll(&self, _pid: i32, _x: f64, _y: f64, _dx: i32, _dy: i32) -> Result<(), String> {
        Err("Scrolling is not available on this desk.".into())
    }
    /// Appends `text` to `handle` without replacing what it already holds, refusing if the live value no longer equals
    /// `expected_before`.
    fn type_text(&self, _handle: &Handle, _pid: i32, _expected_before: &str, _text: &str) -> Result<(), String> {
        Err("Appending text is not available on this desk.".into())
    }
    /// Clicks at global Quartz point `(x, y)` in app `pid` (only for controls not held in the accessibility tree).
    fn click_at(&self, _pid: i32, _x: f64, _y: f64) -> Result<(), String> {
        Err("Coordinate clicking is not available on this desk.".into())
    }
    /// True on the test stand-in so settle and `wait_until` polls use fast virtual ticks instead of wall-clock sleeps.
    fn fast_clock(&self) -> bool {
        false
    }
    /// Releases every key, modifier and mouse button Manut AI may currently hold (called on Stop and take over).
    fn release_held(&self) {}
}

/// The most elements a look reads, the deepest level, and the chrome-element budget for verifying page addresses.
pub const MAX_NODES: usize = 400;
pub const MAX_DEPTH: usize = 30;
#[cfg(any(target_os = "macos", test))]
pub const MAX_ADDRESS_SCAN: usize = 600;
/// How long a yes waits for its action: Claude Code calls the tool as soon as it has the answer.
pub const GRANT_TTL: Duration = Duration::from_secs(120);
/// How long permission to look at an app stays active without use (2 hours).
pub const LOOK_IDLE_TTL: Duration = Duration::from_secs(2 * 60 * 60);
/// Hard cap on how long permission to look at an app stays active since granted (24 hours), even with steady use.
pub const LOOK_MAX_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const LOOK_IDLE_TTL_MS: u64 = LOOK_IDLE_TTL.as_millis() as u64;
const LOOK_MAX_TTL_MS: u64 = LOOK_MAX_TTL.as_millis() as u64;
const MAX_LOOK_GRANTS: usize = 256;
/// The longest text `set_value` types, a label or a value shown, and a menu item's name.
pub const TEXT_CHARS: usize = 2_000;
const SHOWN_CHARS: usize = 200;
/// The largest control a card shows a picture of, in points, and the largest picture: a small likeness, not a window.
const CARD_PICTURE_POINTS: (i64, i64) = (640, 320);
const CARD_PICTURE_BYTES: usize = 256 * 1024;
const MENU_ITEM_CHARS: usize = 100;
pub(crate) const MENU_DEPTH: usize = 6;

pub const LIST: &str = "list_windows";
pub const LOOK: &str = "get_app_state";
pub const WAIT_UNTIL: &str = "wait_until";
pub const CLICK: &str = "click";
pub const SET: &str = "set_value";
pub const TYPE_TEXT: &str = "type_text";
pub const KEY: &str = "press_key";
pub const MENU: &str = "choose_menu_item";
pub const SCROLL: &str = "scroll";
pub const CLICK_AT: &str = "click_at";
/// The tools that change something: each one a card, a yes and one run.
pub const WRITES: [&str; 7] = [CLICK, SET, TYPE_TEXT, KEY, MENU, SCROLL, CLICK_AT];
/// Cap on `wait_until` timeout in milliseconds.
const MAX_WAIT_UNTIL_MS: u64 = 10_000;
/// Cap on `scroll` lines per call.
const MAX_SCROLL_AMOUNT: i32 = 20;
/// Half-size (in points) of the cropped card picture centered on a `click_at` spot.
const SPOT_HALF_W: f64 = 80.0;
const SPOT_HALF_H: f64 = 60.0;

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

/// Terminal emulator bundle identifiers to which computer use never sends raw key events or paste shortcuts (Manut AI
/// provides its own gated terminal lane instead of blind key delivery into terminal surfaces).
pub const REFUSED_KEY_TERMINALS: [&str; 11] = [
    "com.apple.terminal",
    "com.googlecode.iterm2",
    "dev.warp.warp-stable",
    "dev.warp.warp-preview",
    "org.alacritty",
    "io.alacritty",
    "net.kovidgoyal.kitty",
    "com.mitchellh.ghostty",
    "com.github.wez.wezterm",
    "co.zeit.hyper",
    "org.tabby",
];

/// True when `(bundle, path)` identifies a terminal emulator that refuses raw key / paste delivery.
pub(crate) fn is_key_refused_terminal(bundle: &str, path: &str) -> bool {
    let b = fold_latin_confusables(&clean(bundle)).trim().to_ascii_lowercase();
    if !b.is_empty() && REFUSED_KEY_TERMINALS.iter().any(|&t| b == t || b.starts_with(&format!("{t}."))) {
        return true;
    }
    if b.is_empty() {
        let exe = fold_latin_confusables(&clean(path.rsplit('/').next().unwrap_or(""))).trim().to_ascii_lowercase();
        return matches!(exe.as_str(), "terminal" | "iterm2" | "alacritty" | "kitty" | "ghostty" | "wezterm" | "wezterm-gui" | "warp");
    }
    false
}

/// Why Manut AI's own windows and pages are never looked at or worked.
const OWN: &str = "Manut AI's own windows and pages, where you are asked before anything acts";

/// Another copy of Manut AI, which shows asks as this one does: a bundle identifier of Manut AI's (`xyz.manut.`), a
/// name that is Manut AI's, or its program (`manut`, as a build that is not a bundle runs it).
fn own_program(app: &App) -> bool {
    let bundle = fold_latin_confusables(&clean(&app.bundle)).trim().to_ascii_lowercase();
    let name = fold_latin_confusables(&clean(&app.name)).trim().to_lowercase();
    let program = fold_latin_confusables(&clean(app.path.rsplit('/').next().unwrap_or(""))).trim().to_ascii_lowercase();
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
            char::from_u32(v).map(fold_latin_confusable).filter(char::is_ascii).map(|ch| (ch as u8, 6))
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
            char::from_u32(v)
                .map(fold_latin_confusable)
                .filter(char::is_ascii)
                .map(|ch| (ch as u8, 2 + usize::from(hex) + n + semicolon))
        }
        _ => None,
    }
}

/// Decodes a UTF-8 fullwidth ASCII character (`U+FF01..=U+FF5E`) to its ASCII byte (`0x21..=0x7E`) so fullwidth
/// percent-escapes (such as `％61` or `%EF%BC%8561` decoded to `％` in round 1) are folded and decoded within
/// `DECODE_ROUNDS` while keeping exact `from` offsets into the original bytes.
fn fullwidth_ascii_at(s: &[u8]) -> Option<(u8, usize)> {
    match s {
        [0xEF, 0xBC, b @ 0x81..=0xBF, ..] => Some((b - 0x60, 3)),
        [0xEF, 0xBD, b @ 0x80..=0x9E, ..] => Some((b - 0x20, 3)),
        _ => None,
    }
}

/// One round of decoding `bytes`, each output byte with the index in the original text where its encoding began (`from`
/// gives that for `bytes`); and whether anything was decoded.
fn decode_once(bytes: &[u8], from: &[usize]) -> (Vec<u8>, Vec<usize>, bool) {
    let (mut out, mut at, mut changed, mut i) = (Vec::with_capacity(bytes.len()), Vec::with_capacity(bytes.len()), false, 0);
    while i < bytes.len() {
        let (byte, taken) = escape_at(&bytes[i..])
            .or_else(|| fullwidth_ascii_at(&bytes[i..]))
            .inspect(|_| changed = true)
            .unwrap_or((bytes[i], 1));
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

/// Strips invisible format characters and WHATWG URL tab/newline characters, and folds Unicode dot/slash separators
/// and fullwidth ASCII characters into their ASCII equivalents.
pub(crate) fn tidy_address_str(s: &str) -> String {
    clean(s)
        .chars()
        .filter(|c| !matches!(c, '\t' | '\r' | '\n'))
        .map(|c| match c {
            '\u{3002}' | '\u{FF0E}' | '\u{FF61}' => '.',
            '\u{2044}' | '\u{2215}' => '/',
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
    // Also read hosts as WHATWG URL parsing sees them (handles `https:/host/`, `https:///host/`, and literal
    // lookalike slashes in userinfo such as `https://a⁄b@host/` before slash folding).
    let stripped_only: String = clean(address).chars().filter(|c| !matches!(c, '\t' | '\r' | '\n')).collect();
    for candidate in [stripped_only.as_str(), cleaned.as_str(), full.as_str()] {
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
    if decoded
        .hosts
        .iter()
        .any(|h| host_matches(h, OWN_HOST) || host_matches(&fold_latin_confusables(h).to_ascii_lowercase(), OWN_HOST))
    {
        return true;
    }
    let folded_path = fold_latin_confusables(&decoded.path).to_ascii_lowercase();
    let path_has_link = |p: &str| {
        p.starts_with('/') && {
            let stripped = p.trim_start_matches('/');
            LINK_PATHS.iter().any(|lp| {
                let want = &lp[1..];
                stripped.starts_with(want) && stripped.len() > want.len()
            })
        }
    };
    path_has_link(&decoded.path) || path_has_link(&folded_path)
}

/// Whether a window shows one of Manut AI's own windows or pages, where the person answers what agents ask: by a page
/// address it shows, or, for a browser that gives no address, by the title those pages set.
pub fn own_window(title: &str, addresses: &[String]) -> bool {
    let t = fold_latin_confusables(&clean(title)).to_lowercase().replace('\u{2019}', "'");
    OWN_TITLES.iter().any(|o| t.contains(o)) || addresses.iter().any(|a| own_address(a))
}

/// Normalizes `decoded` for link detection (backslash to slash, Latin lookalikes folded to ASCII, ASCII lowercased)
/// while keeping each output byte's inclusive-start and exclusive-end byte offsets in the original `word` (`raw`).
fn normalize_with_bounds(decoded: &[u8], from: &[usize], raw_len: usize) -> (Vec<u8>, Vec<usize>, Vec<usize>) {
    let mut norm = Vec::with_capacity(decoded.len());
    let mut starts = Vec::with_capacity(decoded.len());
    let mut ends = Vec::with_capacity(decoded.len());
    let mut base = 0usize;
    for chunk in decoded.utf8_chunks() {
        let valid = chunk.valid();
        for (rel, ch) in valid.char_indices() {
            if format_char(ch) {
                continue;
            }
            let char_start = base + rel;
            let char_end = char_start + ch.len_utf8();
            let orig_start = from[char_start];
            let orig_end = from.get(char_end).copied().unwrap_or(raw_len);
            let folded = fold_latin_confusable(ch);
            if folded == '\\' {
                norm.push(b'/');
                starts.push(orig_start);
                ends.push(orig_end);
            } else if folded.is_ascii() {
                norm.push((folded as u8).to_ascii_lowercase());
                starts.push(orig_start);
                ends.push(orig_end);
            } else {
                let mut buf = [0u8; 4];
                for &b in folded.encode_utf8(&mut buf).as_bytes() {
                    norm.push(b);
                    starts.push(orig_start);
                    ends.push(orig_end);
                }
            }
        }
        base += valid.len();
        for &b in chunk.invalid() {
            let orig_start = from[base];
            let orig_end = from.get(base + 1).copied().unwrap_or(raw_len);
            norm.push(b);
            starts.push(orig_start);
            ends.push(orig_end);
            base += 1;
        }
    }
    (norm, starts, ends)
}

fn is_link_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"-._~%".contains(&b)
}

fn is_link_token_char(c: char) -> bool {
    let fc = fold_latin_confusable(c);
    fc.is_ascii() && is_link_token_byte(fc as u8)
}

/// The byte ranges of `word` for every link to a page that answers an ask by itself (`LINK_PATHS`), found in `word`
/// decoded (`decode_all`) and lookalike-folded (`normalize_with_bounds`). Each entry is `(full_start, secret_start, end)`
/// in `word`'s raw byte offsets; when `word` is still encoded past `DECODE_ROUNDS`, covers the entire word `(0, 0, raw.len())`.
fn link_matches_in_word(word: &str) -> Vec<(usize, usize, usize)> {
    let raw = word.as_bytes();
    let Some((decoded, from)) = decode_all(raw) else { return vec![(0, 0, raw.len())] };
    let (norm, raw_starts, raw_ends) = normalize_with_bounds(&decoded, &from, raw.len());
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
        while end < norm.len() && is_link_token_byte(norm[end]) {
            end += 1;
        }
        if end > start {
            let full_start = raw_starts[p];
            let first = raw_starts[start];
            let mut written = first;
            if let Some(tail) = word.get(first..) {
                let mut cur = first;
                for ch in tail.chars() {
                    if format_char(ch) {
                        cur += ch.len_utf8();
                        continue;
                    }
                    if !is_link_token_char(ch) {
                        break;
                    }
                    cur += ch.len_utf8();
                    written = cur;
                }
            }
            let stop = raw_ends[end - 1].max(written);
            spans.push((full_start, first, stop));
        }
        at = end.max(p + 1);
    }
    spans
}

fn clamp_char_span(t: &str, mut a: usize, mut b: usize) -> Option<(usize, usize)> {
    a = a.min(t.len());
    while a > 0 && !t.is_char_boundary(a) {
        a -= 1;
    }
    b = b.min(t.len());
    while b < t.len() && !t.is_char_boundary(b) {
        b += 1;
    }
    (b > a).then_some((a, b))
}

/// Byte ranges in `t` of the secret token part of every `LINK_PATHS` approval link, aligned to UTF-8 char boundaries.
pub(crate) fn link_secret_spans(t: &str) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    let mut word: Option<usize> = None;
    for (i, c) in t.char_indices().chain(std::iter::once((t.len(), ' '))) {
        if c.is_whitespace() {
            if let Some(s) = word.take() {
                for (_, a, b) in link_matches_in_word(&t[s..i]) {
                    if let Some(span) = clamp_char_span(t, s + a, s + b) {
                        spans.push(span);
                    }
                }
            }
        } else if word.is_none() {
            word = Some(i);
        }
    }
    spans
}

/// Byte ranges in `t` covering the full path and token (`/approve/<token>`, etc.) of every `LINK_PATHS` approval link,
/// aligned to UTF-8 char boundaries (used to mark split elements and compute `AXBoundsForRange` line ranges).
pub(crate) fn link_full_spans(t: &str) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    let mut word: Option<usize> = None;
    for (i, c) in t.char_indices().chain(std::iter::once((t.len(), ' '))) {
        if c.is_whitespace() {
            if let Some(s) = word.take() {
                for (full_start, _, b) in link_matches_in_word(&t[s..i]) {
                    if let Some(span) = clamp_char_span(t, s + full_start, s + b) {
                        spans.push(span);
                    }
                }
            }
        } else if word.is_none() {
            word = Some(i);
        }
    }
    spans
}

/// `t` with the secret part of any link to a page that answers an ask by itself taken out (`/approve/<token>` reads
/// `/approve/…`): such a link approves, deletes or joins for whoever opens it, so an agent never reads one. Each word is
/// read decoded first, since an agent decodes a redirect's address, a page's source or a JSON document as easily as a
/// browser does: percent-encoding at any depth up to `DECODE_ROUNDS` and in either case, HTML character references,
/// JSON and script escapes, and a backslash for a slash.
pub fn hide_links(t: &str) -> String {
    let spans = link_secret_spans(t);
    let mut out = String::with_capacity(t.len());
    let mut at = 0;
    for (a, b) in spans {
        let a = a.max(at);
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
    let bundle = fold_latin_confusables(&clean(&app.bundle));
    let bundle = bundle.trim();
    if let Some((_, why)) = REFUSED.iter().find(|(b, _)| bundle.eq_ignore_ascii_case(b)) {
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
    /// `look`, `click`, `set` (typing into an empty field), `append` (adding to the end without replacing), `replace`
    /// (typing in place of everything a field holds), `key`, `scroll` or `menu`.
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
    /// For `replace` on a text area (`AXTextArea`), replacing the whole value drops bold, colours and links.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rich: Option<bool>,
    /// For `key`, the target app will be brought to the front before the key is sent.
    #[serde(rename = "bringsFront", skip_serializing_if = "Option::is_none")]
    pub brings_front: Option<bool>,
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
            "append" => format!("Add to the end of {} in {}?", self.control.as_deref().unwrap_or("a field"), self.app),
            "replace" => format!("Replace everything in {} ({}) in {}?", self.control.as_deref().unwrap_or("a field"), characters(self.replaces.unwrap_or(0)), self.app),
            "key" => format!("Press {} in {}?", self.keys.as_deref().unwrap_or(""), self.app),
            "scroll" => format!("Scroll {} in {}?", self.control.as_deref().unwrap_or("window"), self.app),
            _ => {
                let menu = self.menu.as_deref().unwrap_or_default().join(" › ");
                if let Some(k) = &self.keys {
                    format!("Choose {menu} ({k}) in {}?", self.app)
                } else {
                    format!("Choose {menu} in {}?", self.app)
                }
            }
        }
    }

    /// The card's lines, in English, each whole: what is touched and exactly what is typed.
    pub fn lines(&self) -> String {
        let mut l = vec![format!("App: {}", self.app)];
        if let Some(w) = &self.window {
            l.push(format!("Window: {}", short(w, SHOWN_CHARS)));
        }
        if let Some(c) = &self.control {
            l.push(format!("Control: {c}"));
        }
        if matches!(self.act, "click" | "set" | "append" | "replace" | "scroll") {
            l.push(format!("The control's name is the one {} gives it (a web page names its own controls), so check it is the one you mean.", self.app));
        }
        if let Some(k) = &self.keys {
            l.push(format!("Keys: {k}"));
        }
        if let Some(m) = &self.menu {
            l.push(format!("Menu: {}", m.join(" › ")));
        }
        if self.act == "key" && self.brings_front == Some(true) {
            l.push(format!("{} will be brought to the front.", self.app));
        }
        if self.act == "replace" && self.rich == Some(true) {
            l.push("Bold, colours and links in it are lost.".into());
        }
        if let Some(t) = &self.text {
            l.push(match self.act {
                "replace" => format!("Replace with: {t}"),
                "append" => format!("Add: {t}"),
                _ => format!("Text: {t}"),
            });
        }
        if self.act == "look" {
            l.push(format!("It may read the text and controls of {}'s windows and take their picture until this chat ends, for 24 hours at most. After 2 hours without use it asks again. Never what a password field holds.", self.app));
        }
        l.join("\n")
    }
}

/// `n` characters, in words: "1 character", "10 characters".
fn characters(n: usize) -> String {
    if n == 1 { "1 character".into() } else { format!("{n} characters") }
}

/// What a yes is for: the very control, key, menu item, scroll or spot the card named.
#[derive(Clone)]
enum Target {
    App { key: String },
    /// A click, or with `value` the text put into a field and `held` exactly what the field held at the ask (empty for
    /// typing, else all that the text replaces); `place` is where the control was at the ask.
    Node { pid: i32, window_number: Option<u32>, role: String, label: String, handle: Handle, value: Option<String>, held: Option<String>, before_value: Option<String>, place: Place, screen_at_ask: bool },
    /// Appending text to a control without replacing what it already holds (`type_text`).
    TypeText { pid: i32, window_number: Option<u32>, role: String, label: String, handle: Handle, text: String, held: String, place: Place },
    /// A key press, where it was aimed at the ask, and the key that sends it on the layout then in use.
    Key { pid: i32, aim: Aim, chord: Chord, code: u16 },
    /// A menu choice; carries the focused window and control (`aim`) when present, and when converted from `press_key`,
    /// `expected_chord` preserves the approved shortcut binding so run-time checks verify the same menu item still
    /// carries that chord.
    Menu { pid: i32, path: Vec<String>, expected_chord: Option<Chord>, aim: Option<Aim> },
    /// Scrolling at global Quartz point `(x, y)` inside window `window_number`, bound to its approved `title`,
    /// optional control identity `(role, label)`, and `place`.
    Scroll { pid: i32, window_number: Option<u32>, title: String, root_handle: Option<Handle>, handle: Option<Handle>, control: Option<(String, String)>, place: Place, x: f64, y: f64, dx: i32, dy: i32, direction: String },
    /// Clicking a spot `(x, y)` that no control in the accessibility tree holds (`click_at`), bound to the window's
    /// title, frame, and masked ask-time spot pixels.
    ClickAt { pid: i32, window_number: Option<u32>, title: String, window_frame: [i64; 4], root_handle: Handle, x: f64, y: f64, spot_crop: [f64; 4], spot_grid: Vec<u8>, spot_size: (i32, i32) },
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

/// One ask's card and what its yes would be for, carrying the room's run number when it was made.
#[derive(Clone)]
pub struct Ask {
    pub shown: Shown,
    target: Target,
    pub(crate) run: u64,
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
    app_key: String,
    title: String,
    nodes: Vec<Node>,
}

struct Grant {
    tool: String,
    args: Value,
    target: Target,
    at: Instant,
    run: u64,
}

/// Simultaneous wall-clock time (Unix epoch ms; `0` means unreadable) and process-local monotonic milliseconds.
/// Whichever clock says a look permission has ended wins.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ClockSample {
    pub wall_ms: u64,
    pub mono_ms: u64,
}

/// One app's in-memory look permission in this chat, bound by both an idle window ([`LOOK_IDLE_TTL`]) and a hard
/// maximum lifetime ([`LOOK_MAX_TTL`]) since granted, checked against both wall-clock and monotonic clocks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LookGrant {
    pub granted_at_ms: u64,
    pub last_used_at_ms: u64,
    pub granted_mono_ms: u64,
    pub last_used_mono_ms: u64,
}

impl LookGrant {
    /// Records a newly approved look permission at `now`. Returns `None` if the wall clock is unreadable (`0`).
    pub fn new(now: ClockSample) -> Option<Self> {
        (now.wall_ms > 0).then_some(LookGrant {
            granted_at_ms: now.wall_ms,
            last_used_at_ms: now.wall_ms,
            granted_mono_ms: now.mono_ms,
            last_used_mono_ms: now.mono_ms,
        })
    }

    /// True only when the wall clock is readable (`> 0`), both wall and monotonic timestamps are internally monotonic
    /// (`granted <= last_used <= now`), and BOTH clocks are strictly inside the 2-hour idle window and the 24-hour
    /// hard cap. Whichever clock says the window has ended wins; any zero, non-monotonic, future, backwards-clock, or
    /// boundary-equal (`>= 2h` idle or `>= 24h` age) sample fails closed as ended.
    pub fn is_active_at(&self, now: ClockSample) -> bool {
        if now.wall_ms == 0 || self.granted_at_ms == 0 || self.last_used_at_ms == 0 {
            return false;
        }
        if self.last_used_at_ms < self.granted_at_ms || self.last_used_mono_ms < self.granted_mono_ms {
            return false;
        }
        let Some(wall_idle_ms) = now.wall_ms.checked_sub(self.last_used_at_ms) else {
            return false;
        };
        let Some(wall_age_ms) = now.wall_ms.checked_sub(self.granted_at_ms) else {
            return false;
        };
        let Some(mono_idle_ms) = now.mono_ms.checked_sub(self.last_used_mono_ms) else {
            return false;
        };
        let Some(mono_age_ms) = now.mono_ms.checked_sub(self.granted_mono_ms) else {
            return false;
        };
        wall_idle_ms < LOOK_IDLE_TTL_MS
            && wall_age_ms < LOOK_MAX_TTL_MS
            && mono_idle_ms < LOOK_IDLE_TTL_MS
            && mono_age_ms < LOOK_MAX_TTL_MS
    }

    /// Advances `last_used_at_ms` and `last_used_mono_ms` to `now` when a look actually executes, leaving
    /// `granted_at_ms` and `granted_mono_ms` untouched so periodic looks can never extend past the 24-hour hard cap.
    /// Returns `false` if already expired or skewed on either clock.
    pub fn touch(&mut self, now: ClockSample) -> bool {
        if !self.is_active_at(now) {
            return false;
        }
        self.last_used_at_ms = now.wall_ms;
        self.last_used_mono_ms = now.mono_ms;
        true
    }
}

/// Current wall-clock time in Unix epoch milliseconds (`0` if the system clock is before the Unix epoch or overflows).
fn wall_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn not_allowed_look_err(app_name: &str) -> String {
    format!("The person has not let this chat look at {app_name}, or that permission ended. Looking asks them first, on a card in the chat.")
}

fn no_look_observation_note(app_name: &str) -> String {
    format!("(no after-action observation because this chat has not been allowed to look at {app_name}, or that permission ended. Ask to look again to check the result.)")
}

#[derive(Default)]
struct State {
    /// The apps (by bundle identifier, else name) the person let this chat look at, with grant and last-use timestamps.
    allowed: HashMap<String, LookGrant>,
    looks: HashMap<i32, Look>,
    grants: Vec<Grant>,
    /// Set to `Some(run)` when `answered` refused a look grant in `run` because the system clock returned `0`,
    /// so `stale_reason(run)` reports a clock error instead of blaming stop, pause or redirect.
    last_clock_invalid_run: Option<u64>,
}

/// Drops expired or clock-skewed look grants and clears any cached look trees for expired apps.
fn prune_expired_allowed(st: &mut State, now: ClockSample) -> bool {
    let before = st.allowed.len();
    st.allowed.retain(|_, grant| grant.is_active_at(now));
    let removed = st.allowed.len() != before;
    if removed {
        st.looks.retain(|_, look| st.allowed.contains_key(&look.app_key));
    }
    removed
}

/// Checks whether `key` currently holds an unexpired look grant without refreshing last-use timestamps.
/// Reads `clock` under `state.lock()` so concurrent grants/touches cannot appear as a backwards clock jump,
/// and prunes expired or clock-skewed grants permanently.
fn is_app_allowed_in(state: &Mutex<State>, clock: &(dyn Fn() -> ClockSample + Send + Sync), key: &str) -> bool {
    let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
    let now = clock();
    prune_expired_allowed(&mut st, now);
    st.allowed.get(key).is_some_and(|g| g.is_active_at(now))
}

/// Updates `last_used` timestamps for `key` when a look actually executes, leaving `granted` timestamps untouched so
/// the 24-hour hard cap cannot be extended; prunes and fails closed if expired or skewed on either clock.
fn touch_allowed_locked(st: &mut State, key: &str, now: ClockSample) -> bool {
    prune_expired_allowed(st, now);
    let Some(grant) = st.allowed.get_mut(key) else {
        return false;
    };
    if !grant.touch(now) {
        st.allowed.remove(key);
        st.looks.retain(|_, look| st.allowed.contains_key(&look.app_key));
        return false;
    }
    true
}

/// One chat's computer use: what it may look at, its latest looks and the yeses waiting for their action.
pub struct Room {
    desk: Arc<dyn Desk>,
    state: Arc<Mutex<State>>,
    control: Arc<Control>,
    clock: Arc<dyn Fn() -> ClockSample + Send + Sync>,
}

pub const NO_YES: &str = "Manut AI has no yes from the person for this action. Each action runs only right after the person allows it once on its card in the chat, and that yes is used once. If they said no, do not try again unless they ask.";
/// Why a key press is not asked about or sent when the window that has the keyboard cannot be told.
pub(crate) const NO_FOCUS: &str = "Computer use cannot tell which window of the app has the keyboard now, so it does not press a key there. Ask the person to click into the window, or use a control's own action instead.";
/// Why a window that shows one of Manut AI's own windows or pages is never looked at or worked.
const OWN_PAGE: &str = "That window shows one of Manut AI's own windows or pages, where the person answers what agents ask, so computer use never looks at or works it, whatever the person allowed. Ask the person to answer it themselves.";
/// Why a refused window of an app not yet allowed in this chat says nothing about which site or bank is open there.
const UNALLOWED_WINDOW: &str = "Computer use never looks at or works that window.";
/// Why a control whose window cannot be told is not touched.
const NO_WINDOW: &str = "Computer use cannot tell which window that control is in now, so it does not touch it. Look again.";
const LOCKED: &str = "The Mac's screen is locked or asleep, or someone else's session is in front, so computer use does nothing now. Ask the person to unlock the Mac and say when.";
const NO_ACCESSIBILITY: &str = "macOS has not given Manut AI Accessibility, so computer use cannot read or work any window. The person turns it on in Manut AI's Settings › Computer.";
/// Why typing into a field whose content cannot be read is not asked about: it would replace what it holds, unseen.
const UNREAD: &str = "Computer use cannot read what that field holds now, so it cannot say whether typing would replace something there, and does not ask. The person can edit that field themselves.";
/// Why typing whose field changed after this card was shown is not done (`set_value`).
const HELD_CHANGED: &str = "The field holds other text than it did when this card was shown, so nothing was typed: typing puts the text in place of everything the field holds. Look again and ask again.";
/// Why appending (`type_text`) whose field changed after this card was shown is not done.
pub(crate) const APPEND_HELD_CHANGED: &str = "The field holds other text than it did when this card was shown, so nothing was added. Look again and ask again.";

/// Why `type_text` refuses a field that cannot insert via `AXSelectedTextRange` + `AXSelectedText`.
pub(crate) const INSERT_NOT_SETTABLE: &str = "That field does not allow inserting at the end, so nothing was written. Only replacing the whole field with `set_value` is possible, which asks on its own card.";

/// The key an app is allowed under: its bundle identifier, else its name.
fn app_key(app: &App) -> String {
    if app.bundle.is_empty() { app.name.to_lowercase() } else { app.bundle.to_lowercase() }
}

/// `t` cut to `n` characters on one line, without control or invisible format characters, for a card or a tree.
fn short(t: &str, n: usize) -> String {
    let stripped: String = hide_links(&clean(t)).chars().filter(|c| !c.is_control() || c.is_whitespace()).collect();
    let one = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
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
pub(crate) fn apple_menu(item: &str) -> bool {
    let cleaned = clean(item);
    let t = cleaned.trim();
    t == "\u{F8FF}" || fold_latin_confusables(t).eq_ignore_ascii_case("apple")
}

/// Checks whether menu item `path` names a blocked action (quit, force quit, log out, lock screen, or empty Trash),
/// cleaning invisible format characters and folding single-character Latin lookalikes on sub-menu and leaf titles
/// only (never `want[0]`, so a spoofed `"Wіndow"` top menu cannot claim the Window-menu document exemption).
fn blocked_menu_name_folded(path: &[String]) -> Option<&'static str> {
    let want: Vec<String> = path.iter().map(|p| clean(p).trim().to_string()).collect();
    keys::blocked_menu_name(&want).or_else(|| {
        if want.len() < 2 {
            return None;
        }
        let mut folded = Vec::with_capacity(want.len());
        folded.push(want[0].clone());
        folded.extend(want[1..].iter().map(|p| fold_latin_confusables(p)));
        keys::blocked_menu_name(&folded)
    })
}

/// Checks whether choosing menu item `path` in `pid` is blocked either by its own AX shortcut (`BLOCKED`, looked up
/// directly at O(depth) so large menu bars never hide it behind a truncation cap) or by its localized title (quit, log
/// out, lock the screen, force quit, or empty the Trash in the five languages).
fn blocked_menu_item_on(desk: &dyn Desk, pid: i32, path: &[String]) -> Option<&'static str> {
    let want: Vec<String> = path.iter().map(|p| clean(p).trim().to_string()).collect();
    if let Some(item) = desk.menu_item_shortcut(pid, &want) {
        if let Some(effect) = item.to_chord().and_then(|c| c.blocked()) {
            return Some(effect);
        }
    }
    blocked_menu_name_folded(&want)
}

impl Room {
    pub fn new(desk: Arc<dyn Desk>) -> Room {
        let origin = Instant::now();
        Room::with_clock(
            desk,
            Arc::new(move || ClockSample {
                wall_ms: wall_now_ms(),
                mono_ms: u64::try_from(origin.elapsed().as_millis()).unwrap_or(u64::MAX),
            }),
        )
    }

    pub fn with_clock(desk: Arc<dyn Desk>, clock: Arc<dyn Fn() -> ClockSample + Send + Sync>) -> Room {
        Room {
            desk,
            state: Arc::new(Mutex::new(State::default())),
            control: Control::new(),
            clock,
        }
    }

    /// Checks whether `key` currently holds an unexpired look grant without refreshing last-use timestamps.
    fn is_app_allowed_key(&self, key: &str) -> bool {
        is_app_allowed_in(&self.state, self.clock.as_ref(), key)
    }

    /// Current run number of this room (raised on Stop, take over and redirect).
    #[cfg(test)]
    pub fn run_number(&self) -> u64 {
        self.control.run_number()
    }

    pub fn set_observer(&self, f: JobObserver) {
        self.control.set_observer(f);
    }

    pub fn job_status(&self) -> Option<ComputerJob> {
        self.control.job_status()
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn worked_target(&self) -> Option<WorkedTarget> {
        self.control.worked_target()
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn is_self_activating(&self, pid: Option<i32>) -> bool {
        self.control.is_self_activating(pid)
    }

    #[cfg(test)]
    pub(crate) fn wait_abandoned(&self) {
        self.control.wait_abandoned();
    }

    pub fn is_busy(&self) -> bool {
        self.control.is_busy() || !self.state.lock().unwrap_or_else(|e| e.into_inner()).grants.is_empty()
    }

    pub fn is_stopped(&self) -> bool {
        self.control.is_stopped()
    }

    /// Stop: raises the run number, drops all waiting grants and looks, releases held input, and answers waiting/next
    /// calls "stopped by the person".
    pub fn stop(&self) -> u64 {
        let next = self.control.stop(self.desk.as_ref());
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.grants.clear();
        st.looks.clear();
        st.last_clock_invalid_run = None;
        next
    }

    /// Raises the run number and drops stale grants on an idle room without putting it into `Stopped`.
    pub fn invalidate_run(&self) -> u64 {
        let next = self.control.invalidate_run();
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.grants.clear();
        st.last_clock_invalid_run = None;
        next
    }

    /// Take over: raises the run number, pauses, drops waiting grants and looks, releases held input, and requires a
    /// fresh look before any action.
    #[cfg(any(target_os = "macos", test))]
    pub fn take_over(&self) -> u64 {
        let next = self.control.take_over(self.desk.as_ref());
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.grants.clear();
        st.looks.clear();
        st.last_clock_invalid_run = None;
        next
    }

    /// Redirect: lets the action in hand finish, raises the run number, drops waiting grants, and answers the next call
    /// with "the person said more".
    pub fn redirect(&self) -> u64 {
        let next = self.control.redirect();
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.grants.clear();
        st.last_clock_invalid_run = None;
        next
    }

    /// Starts a fresh chat turn after Stop or Redirect without reviving any grant from an earlier run.
    pub fn begin_turn(&self) {
        self.control.begin_turn();
    }

    /// Ends the current chat turn, clearing the worked window so normal typing afterwards does not trigger takeover.
    pub fn end_turn(&self) {
        self.control.end_turn();
    }

    /// Feeds one OS input event through `arbiter` against this room's busy/pointer state and applies any Stop or pause.
    #[cfg(test)]
    pub fn observe_input(&self, arbiter: &mut InputArbiter, event: UserEvent) -> stop::Decision {
        let holds = self.control.worked_target().is_some_and(|w| w.holds_pointer);
        let decision = arbiter.observe(event, self.control.is_busy(), holds);
        match decision {
            stop::Decision::KillAll => {
                self.stop();
            }
            stop::Decision::Pause => {
                self.take_over();
            }
            stop::Decision::Ignore => {}
        }
        decision
    }

    /// The running apps, their names without invisible format characters (an app names itself).
    fn apps(&self) -> Vec<App> {
        self.desk.apps().into_iter().map(|a| App { name: clean(&a.name), bundle: clean(&a.bundle), ..a }).collect()
    }

    /// An app's window titles, without invisible format characters.
    fn windows(&self, pid: i32) -> Result<Vec<String>, String> {
        Ok(self.desk.windows(pid)?.iter().map(|t| clean(t)).collect())
    }

    /// A control as the Mac reads it, its name and value without invisible format characters (a snapshot reads its nodes
    /// through this too, `snap.rs`).
    pub(super) fn tidy(n: Node) -> Node {
        Node { label: clean(&n.label), value: n.value.map(|v| clean(&v)), role: clean(&n.role), subrole: clean(&n.subrole), address: n.address.map(|a| clean(&a)), ..n }
    }

    /// The window a control is in now, its title and addresses without invisible format characters; an error when it
    /// cannot be told, it shows one of Manut AI's own windows or pages, or it shows a refused place (`places.rs`).
    /// When the app does not currently hold active look permission, the refusal omits the site name (`UNALLOWED_WINDOW`).
    fn window_of(&self, app: &App, handle: &Handle) -> Result<Win, String> {
        window_of_on(self.desk.as_ref(), app, handle, || self.is_app_allowed_key(&app_key(app)))
    }

    /// An error when the window that has the app's keyboard cannot be told, or shows one of Manut AI's own windows or
    /// pages or a refused place (`places.rs`): a menu item acts there. When the app is not yet allowed in this chat,
    /// the refusal omits the site name and group so nothing reveals which site is open.
    fn front_not_own(&self, app: &App) -> Result<(), String> {
        front_not_own_on(self.desk.as_ref(), app, || self.is_app_allowed_key(&app_key(app)))
    }

    /// A small, privacy-masked picture of the control at `place` for its card, in base64, when Screen capture is on,
    /// the target window resolves by its live window number, the live tree is complete with aligned readable frames,
    /// the window is not a refused place (before and after capture) and has no hidden background browser tab,
    /// and the control is small enough to be a likeness rather than a window's content. Nothing when it cannot be had
    /// or masked safely: the card is whole without it.
    fn card_picture(&self, app: &App, window_number: Option<u32>, place: &Place) -> Option<String> {
        if !self.is_app_allowed_key(&app_key(app)) {
            return None;
        }
        let [fx, fy, w, h] = place.frame?;
        if place.window.is_none() || w < 1 || h < 1 || w > CARD_PICTURE_POINTS.0 || h > CARD_PICTURE_POINTS.1 || !self.desk.screen() {
            return None;
        }
        let wid = window_number?;
        let win_idx = window_index_for_number(self.desk.as_ref(), app.pid, Some(wid))?;
        verify_window_state_not_refused(self.desk.as_ref(), app, wid, || self.is_app_allowed_key(&app_key(app))).ok()?;
        let (rgba, pic_nodes) = capture_masked_window_checked_on(self.desk.as_ref(), app.pid, win_idx, Some(wid), Some(app)).ok()?;
        let after = verify_window_state_not_refused(self.desk.as_ref(), app, wid, || self.is_app_allowed_key(&app_key(app))).ok()?;
        let extra_addrs: Vec<String> = pic_nodes.iter().filter_map(|n| n.address.clone()).collect();
        let unaddressed = after.unaddressed_web_area || has_unaddressed_web_area(&pic_nodes);
        if places::refused_window_checked(app, &after.title, &extra_addrs, unaddressed).is_some() {
            return None;
        }
        if places::is_browser(app) && has_hidden_browser_tab(&pic_nodes) {
            return None;
        }
        let cropped = rgba.crop([fx as f64, fy as f64, w as f64, h as f64])?;
        let png = self.desk.encode_png(&cropped).ok()?;
        if !self.is_app_allowed_key(&app_key(app)) {
            return None;
        }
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
        let run = self.control.check_before_ask(WRITES.contains(&tool))?;
        if tool == LIST {
            return Ok(Decision::Free);
        }
        let app = self.target_app(args)?;
        let shown = |act| Shown { act, app: app.name.clone(), window: None, control: None, text: None, keys: None, menu: None, replaces: None, rich: None, brings_front: None, picture: None, risk: None };
        match tool {
            LOOK => {
                let key = app_key(&app);
                if self.is_app_allowed_key(&key) {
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
                            return Err(if self.is_app_allowed_key(&key) { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                        }
                        if let Some(why) = places::refused_window_checked(&app, &title, &addresses, win.unaddressed_web_area) {
                            return Err(if self.is_app_allowed_key(&key) { why } else { UNALLOWED_WINDOW.into() });
                        }
                    }
                    if self.is_app_allowed_key(&key) {
                        return Ok(Decision::Free);
                    }
                }
                Ok(Decision::Card(Box::new(Ask { shown: shown("look"), target: Target::App { key }, run })))
            }
            WAIT_UNTIL => {
                validate_wait_until_args(args)?;
                let key = app_key(&app);
                if self.is_app_allowed_key(&key) {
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
                            return Err(if self.is_app_allowed_key(&key) { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                        }
                        if let Some(why) = places::refused_window_checked(&app, &title, &addresses, win.unaddressed_web_area) {
                            return Err(if self.is_app_allowed_key(&key) { why } else { UNALLOWED_WINDOW.into() });
                        }
                    }
                    if self.is_app_allowed_key(&key) {
                        return Ok(Decision::Free);
                    }
                }
                Ok(Decision::Card(Box::new(Ask { shown: shown("look"), target: Target::App { key }, run })))
            }
            CLICK | SET | TYPE_TEXT => {
                if (tool == SET || tool == TYPE_TEXT) && is_key_refused_terminal(&app.bundle, &app.path) {
                    return Err(format!("Computer use never types or pastes into terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                }
                let i = index_arg(args, "element_index").ok_or("Name the control by its `element_index` from the latest `get_app_state`.")?;
                let (handle, title) = {
                    let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
                    let now = (self.clock)();
                    prune_expired_allowed(&mut st, now);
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
                let win = self.window_of(&app, &handle)?;
                let window_number = win.number.or(place.window);
                let screen_at_ask = self.desk.screen();
                if tool == TYPE_TEXT {
                    let t = args.get("value").and_then(Value::as_str).ok_or("Give the text to append (`value`).")?;
                    if t.is_empty() {
                        return Err("Give non-empty text to append (`value`).".into());
                    }
                    typed_ok(t)?;
                    let now = raw.value.ok_or(UNREAD)?;
                    if !self.desk.can_insert_text(&handle) {
                        return Err(INSERT_NOT_SETTABLE.into());
                    }
                    let mut s = Shown { window: Some(title), control: Some(control_name(&n)), text: Some(t.to_string()), ..shown("append") };
                    s.picture = self.card_picture(&app, window_number, &place);
                    let target = Target::TypeText { pid: app.pid, window_number, role: n.role, label: n.label, handle, text: t.to_string(), held: now, place };
                    return Ok(Decision::Card(Box::new(Ask { shown: s, target, run })));
                }
                let mut s = Shown {
                    window: Some(title),
                    control: Some(control_name(&n)),
                    risk: (tool == CLICK).then(|| risk::classify(&n.label, &n.role, &n.subrole).risk),
                    ..shown(if tool == CLICK { "click" } else { "set" })
                };
                let mut held = None;
                let before_value = raw.value.clone();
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
                        if n.role == "AXTextArea" {
                            s.rich = Some(true);
                        }
                    }
                    s.text = Some(t.to_string());
                    held = Some(now);
                }
                s.picture = self.card_picture(&app, window_number, &place);
                let target = Target::Node { pid: app.pid, window_number, role: n.role, label: n.label, handle, value: s.text.clone(), held, before_value, place, screen_at_ask };
                Ok(Decision::Card(Box::new(Ask { shown: s, target, run })))
            }
            KEY => {
                if is_key_refused_terminal(&app.bundle, &app.path) {
                    return Err(format!("Computer use never sends keys or paste shortcuts to terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                }
                let chord = keys::parse(text_arg(args, "key").ok_or("Name the key (`key`), for example \"Return\" or \"Cmd+S\".")?)?;
                if let Some(effect) = chord.blocked() {
                    return Err(format!("{} would {effect}, so computer use never sends it. The person can do it themselves.", chord.shown()));
                }
                // Read ONE consistent focus snapshot and enforce own-page, refused-place, and password-field rules
                // BEFORE any shortcut-to-menu conversion so e.g. `Cmd+V` matching `Edit › Paste` in a password field
                // or bank window is always refused with no card, and any converted menu card binds that same snapshot.
                let raw_focus = self.desk.focus(app.pid).ok_or(NO_FOCUS)?;
                let app_allowed = self.is_app_allowed_key(&app_key(&app));
                let focus = tidy_focus_raw(raw_focus);
                if own_window(&focus.window.title, &focus.window.addresses) {
                    return Err(if app_allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                }
                if let Some(why) = places::refused_window_checked(&app, &focus.window.title, &focus.window.addresses, focus.window.unaddressed_web_area) {
                    return Err(if app_allowed { why } else { UNALLOWED_WINDOW.into() });
                }
                if focus.control.as_ref().is_some_and(|(n, _)| n.secure()) {
                    return Err("The keyboard is in a password field, and computer use never types into one.".into());
                }
                if focus.window.number.is_none() {
                    return Err(NO_FOCUS.into());
                }
                // A key with Cmd, Control or Option is looked up in the app's own menu bar first:
                // 1. If ANY enabled menu item bound to this chord is blocked (Apple menu or blocked effect), refuse
                //    immediately with no card so duplicates or unusual paths never fall through to `Target::Key`.
                // 2. If the menu bar walk was truncated or unreadable (500-item cap, `MENU_DEPTH`, or AX error), fail
                //    closed because a blocked menu item past the cap could own the chord.
                // 3. Otherwise, when exactly one enabled menu item matches (with a valid unique path), convert the ask
                //    into a menu choice (no key event sent) bound to the focused window and control.
                if chord.cmd || chord.ctrl || chord.alt {
                    let (all_items, truncated) = self.desk.menu_shortcuts(app.pid);
                    let enabled_for_chord: Vec<&MenuShortcut> = all_items
                        .iter()
                        .filter(|m| m.enabled && m.to_chord().as_ref() == Some(&chord))
                        .collect();
                    for m in &enabled_for_chord {
                        if m.path.first().is_some_and(|p| apple_menu(p)) {
                            return Err("Computer use never triggers items from the Apple menu. The person can do it themselves.".into());
                        }
                        if let Some(effect) = blocked_menu_name_folded(&m.path) {
                            return Err(format!("“{}” would {effect}, so computer use never chooses it. The person can do it themselves.", m.path.join(" › ")));
                        }
                    }
                    if truncated {
                        return Err("The app's menu bar could not be read completely (unreadable, too large or deeply nested) to check all shortcuts safely, so computer use will not send this modified shortcut. The person can do it themselves.".into());
                    }
                    // Count ALL enabled matches BEFORE validating the selected path so an ambiguous chord (e.g. one
                    // valid item plus a second >100-char item) stays on `Target::Key`, and also verify no other menu
                    // item shares the same normalized path so title-path execution targets the exact matched item.
                    if enabled_for_chord.len() == 1 {
                        let m = enabled_for_chord[0];
                        let valid_path = m.path.len() >= 2
                            && m.path.len() <= MENU_DEPTH
                            && m.path.iter().all(|p| !p.is_empty() && p.chars().count() <= MENU_ITEM_CHARS && !p.chars().any(char::is_control) && !p.chars().any(format_char));
                        let same_path_count = all_items
                            .iter()
                            .filter(|other| other.path.len() == m.path.len() && other.path.iter().zip(&m.path).all(|(a, b)| a.trim() == b.trim()))
                            .count();
                        if valid_path && same_path_count == 1 {
                            if let Some(effect) = blocked_menu_item_on(self.desk.as_ref(), app.pid, &m.path) {
                                return Err(format!("“{}” would {effect}, so computer use never chooses it. The person can do it themselves.", m.path.join(" › ")));
                            }
                            self.front_not_own(&app)?;
                            let path = m.path.clone();
                            let s = Shown {
                                window: Some(focus.window.title.clone()),
                                control: focus.control.as_ref().map(|(n, _)| control_name(n)),
                                menu: Some(path.clone()),
                                keys: Some(chord.shown()),
                                risk: Some(risk::classify_menu_with_chord(&path, &chord, focus.control.as_ref().map(|(n, _)| n))),
                                ..shown("menu")
                            };
                            return Ok(Decision::Card(Box::new(Ask {
                                shown: s,
                                target: Target::Menu { pid: app.pid, path, expected_chord: Some(chord), aim: Some(Aim::of(&focus)) },
                                run,
                            })));
                        }
                    }
                }
                // the key that types the chord's character on the layout in use, never read as a blocked shortcut on
                // any layout turned on
                let code = chord.code(&self.desk.keyboard()?)?;
                let s = Shown {
                    window: Some(focus.window.title.clone()),
                    control: focus.control.as_ref().map(|(n, _)| control_name(n)),
                    keys: Some(chord.shown()),
                    brings_front: Some(true),
                    risk: Some(risk::classify_key(&chord, focus.control.as_ref().map(|(n, _)| n))),
                    ..shown("key")
                };
                Ok(Decision::Card(Box::new(Ask { shown: s, target: Target::Key { pid: app.pid, aim: Aim::of(&focus), chord, code }, run })))
            }
            MENU => {
                if is_key_refused_terminal(&app.bundle, &app.path) {
                    return Err(format!("Computer use never chooses menu items in terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                }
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
                    return Err("Computer use never chooses from the Apple menu, which reaches System Settings, logging out and shutting down. The person can do it themselves.".into());
                }
                if let Some(effect) = blocked_menu_item_on(self.desk.as_ref(), app.pid, &path) {
                    return Err(format!("“{}” would {effect}, so computer use never chooses it. The person can do it themselves.", path.join(" › ")));
                }
                // Read ONE consistent focus snapshot (failing closed on unknown focus, own pages, refused places, or
                // password fields; withholding site names on unallowed apps) and use that same snapshot for the card.
                let raw_focus = self.desk.focus(app.pid).ok_or(NO_FOCUS)?;
                let app_allowed = self.is_app_allowed_key(&app_key(&app));
                let tidy_focus = tidy_focus_raw(raw_focus);
                if own_window(&tidy_focus.window.title, &tidy_focus.window.addresses) {
                    return Err(if app_allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                }
                if let Some(why) = places::refused_window_checked(&app, &tidy_focus.window.title, &tidy_focus.window.addresses, tidy_focus.window.unaddressed_web_area) {
                    return Err(if app_allowed { why } else { UNALLOWED_WINDOW.into() });
                }
                if tidy_focus.control.as_ref().is_some_and(|(n, _)| n.secure()) {
                    return Err("The keyboard is in a password field, and computer use never touches one.".into());
                }
                let focus = tidy_focus.window.number.is_some().then_some(tidy_focus);
                let s = Shown {
                    window: focus.as_ref().map(|f| f.window.title.clone()),
                    control: focus.as_ref().and_then(|f| f.control.as_ref().map(|(n, _)| control_name(n))),
                    menu: Some(path.clone()),
                    risk: Some(risk::classify_menu(&path).risk),
                    ..shown("menu")
                };
                let aim = focus.as_ref().map(Aim::of);
                Ok(Decision::Card(Box::new(Ask { shown: s, target: Target::Menu { pid: app.pid, path, expected_chord: None, aim }, run })))
            }
            SCROLL => {
                let dir = text_arg(args, "direction")
                    .map(|s| s.trim().to_ascii_lowercase())
                    .filter(|s| matches!(s.as_str(), "up" | "down" | "left" | "right"))
                    .ok_or("Name `direction` as \"up\", \"down\", \"left\" or \"right\".")?;
                let amount = match args.get("amount") {
                    None | Some(Value::Null) => 3i32,
                    Some(v) => {
                        let a = v.as_i64().ok_or("`amount` must be an integer from 1 to 20.")?;
                        if !(1..=MAX_SCROLL_AMOUNT as i64).contains(&a) {
                            return Err(format!("`amount` must be between 1 and {MAX_SCROLL_AMOUNT}."));
                        }
                        a as i32
                    }
                };
                let (dx, dy) = match dir.as_str() {
                    "down" => (0, amount),
                    "up" => (0, -amount),
                    "right" => (amount, 0),
                    _ => (-amount, 0),
                };
                let (shown_title, bound_title, window_number, root_handle, target_handle, control_id, place, x, y, desc) = if args.get("element_index").is_some() && !args["element_index"].is_null() {
                    let i = index_arg(args, "element_index").ok_or("`element_index` must be an integer from 1.")?;
                    let (handle, root, title) = {
                        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
                        let now = (self.clock)();
                        prune_expired_allowed(&mut st, now);
                        let look = st.looks.get(&app.pid).ok_or_else(|| format!("Call `get_app_state` for {} first, then name a control from it.", app.name))?;
                        let n = look.nodes.get(i - 1).ok_or_else(|| format!("There is no element [{i}] in the latest look at {}.", app.name))?;
                        if n.secure() {
                            return Err("Computer use never touches a password field.".into());
                        }
                        (n.handle.clone(), look.nodes.first().map(|r| r.handle.clone()), look.title.clone())
                    };
                    let raw = self.desk.again(&handle).ok_or("The control is gone from the window since the look, so nothing is asked. Look again.")?;
                    let n = Room::tidy(raw);
                    if n.secure() {
                        return Err("Computer use never touches a password field.".into());
                    }
                    let place = self.desk.place(&handle).ok_or("Computer use cannot tell where that control is on the screen, so it does not ask about it. Look again.")?;
                    let [fx, fy, fw, fh] = place.frame.filter(|r| r[2] > 0 && r[3] > 0).ok_or("Computer use cannot tell where that control is on the screen. Look again.")?;
                    let win = self.window_of(&app, &handle)?;
                    let wnum = win.number.or(place.window);
                    (title, win.title, wnum, root, Some(handle), Some((n.role.clone(), n.label.clone())), place, fx as f64 + fw as f64 / 2.0, fy as f64 + fh as f64 / 2.0, format!("{dir} ({amount} lines) on {}", control_name(&n)))
                } else {
                    let (root, title) = {
                        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
                        let now = (self.clock)();
                        prune_expired_allowed(&mut st, now);
                        let look = st.looks.get(&app.pid).ok_or_else(|| format!("Call `get_app_state` for {} first so computer use knows which window to scroll.", app.name))?;
                        let root = look.nodes.first().map(|r| r.handle.clone()).ok_or("Look again before scrolling.")?;
                        (root, look.title.clone())
                    };
                    let win = self.window_of(&app, &root)?;
                    let place = self.desk.place(&root).ok_or("Computer use cannot tell where that window is on the screen. Look again.")?;
                    let [fx, fy, fw, fh] = place.frame.filter(|r| r[2] > 0 && r[3] > 0).ok_or("Computer use cannot tell where that window is on the screen. Look again.")?;
                    (title, win.title, win.number.or(place.window), Some(root), None, None, place, fx as f64 + fw as f64 / 2.0, fy as f64 + fh as f64 / 2.0, format!("{dir} ({amount} lines)"))
                };
                self.front_not_own(&app)?;
                ensure_point_not_occluded(self.desk.as_ref(), app.pid, window_number, x, y)?;
                let s = Shown { window: Some(shown_title), control: Some(desc), ..shown("scroll") };
                let target = Target::Scroll { pid: app.pid, window_number, title: bound_title, root_handle, handle: target_handle, control: control_id, place, x, y, dx, dy, direction: dir };
                Ok(Decision::Card(Box::new(Ask { shown: s, target, run })))
            }
            CLICK_AT => {
                let x = args.get("x").and_then(Value::as_f64).filter(|v| v.is_finite()).ok_or("Give finite coordinates `x` and `y` in screen points.")?;
                let y = args.get("y").and_then(Value::as_f64).filter(|v| v.is_finite()).ok_or("Give finite coordinates `x` and `y` in screen points.")?;
                let (root_handle, title) = {
                    let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
                    let now = (self.clock)();
                    prune_expired_allowed(&mut st, now);
                    let look = st.looks.get(&app.pid).ok_or_else(|| format!("Call `get_app_state` for {} first before using `click_at`.", app.name))?;
                    let root = look.nodes.first().map(|r| r.handle.clone()).ok_or("Look again before using `click_at`.")?;
                    (root, look.title.clone())
                };
                // Passes through the exact same own-window and refused-place checks as every other tool.
                let win = self.window_of(&app, &root_handle)?;
                self.front_not_own(&app)?;
                let root_place = self.desk.place(&root_handle).ok_or("Computer use cannot tell where that window is on the screen. Look again.")?;
                let window_frame = root_place.frame.filter(|r| r[2] > 0 && r[3] > 0).ok_or("Computer use cannot tell where that window is on the screen. Look again.")?;
                if !point_in_rect(x, y, window_frame) {
                    return Err("That spot is outside the window, so nothing is asked. Look again.".into());
                }
                let window_number = win.number.or(root_place.window);
                ensure_point_not_occluded(self.desk.as_ref(), app.pid, window_number, x, y)?;
                // Inspect the LIVE checked tree bound by `window_number` so neither a reordered window, incomplete
                // tree/iframe read, nor a newly appeared password field or tree control can slip past.
                let win_idx = window_index_for_number(self.desk.as_ref(), app.pid, window_number).ok_or(NO_WINDOW)?;
                let (raw_live, live_complete) = match window_number {
                    Some(wid) => self.desk.tree_checked_by_id(app.pid, wid),
                    None => self.desk.tree_checked(app.pid, win_idx),
                }
                .map_err(|_| "Could not read the window tree to check for password fields or existing controls, so nothing is asked. Look again.")?;
                let live_nodes: Vec<Node> = raw_live.into_iter().map(Room::tidy).take(MAX_NODES).collect();
                if !live_complete || !tree_is_complete(&live_nodes) {
                    return Err("Could not read the entire window tree to check for password fields or existing controls, so nothing is asked. Look again.".into());
                }
                let mut live_addrs = win.addresses.clone();
                for a in live_nodes.iter().filter_map(|n| n.address.clone()) {
                    if !live_addrs.contains(&a) {
                        live_addrs.push(a);
                    }
                }
                let live_unaddressed = win.unaddressed_web_area || has_unaddressed_web_area(&live_nodes);
                let live_allowed = self.is_app_allowed_key(&app_key(&app));
                if own_window(&win.title, &live_addrs) {
                    return Err(if live_allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                }
                if let Some(why) = places::refused_window_checked(&app, &win.title, &live_addrs, live_unaddressed) {
                    return Err(if live_allowed { why } else { UNALLOWED_WINDOW.into() });
                }
                if !live_allowed {
                    return Err(not_allowed_look_err(&app.name));
                }
                for (idx, n) in live_nodes.iter().enumerate() {
                    let valid = self.desk.place(&n.handle).and_then(|p| p.frame).filter(|r| r[2] > 0 && r[3] > 0);
                    if n.secure() && valid.is_none() {
                        return Err("A password field's bounds could not be read, so nothing is asked. Look again.".into());
                    }
                    if let Some(rect) = valid {
                        if point_in_rect(x, y, rect) {
                            if n.secure() {
                                return Err("Computer use never touches a password field.".into());
                            }
                            if idx > 0 && is_tree_clickable_role(&n.role) {
                                if !self.is_app_allowed_key(&app_key(&app)) {
                                    return Err(not_allowed_look_err(&app.name));
                                }
                                return Err(format!("Element [{}] ({}) is already at that spot in the tree; use `click` with `element_index` instead of `click_at`. `click_at` is only for controls the tree does not hold.", idx + 1, sanitize_reply_text(&control_name(n))));
                            }
                        }
                    }
                }
                // `click_at` promises the card shows a masked picture of the spot; refuse if one cannot be made safely.
                let (picture, spot_crop, spot_grid, spot_size) = self
                    .spot_card_picture(&app, window_number, window_frame, x, y)
                    .ok_or("`click_at` needs Screen capture and readable window frames so the card can show a masked picture of the spot before clicking.")?;
                let s = Shown {
                    window: Some(title),
                    control: Some(format!("spot ({}, {})", x.round() as i64, y.round() as i64)),
                    picture: Some(picture),
                    risk: Some("unknown".into()),
                    ..shown("click")
                };
                let target = Target::ClickAt {
                    pid: app.pid,
                    window_number,
                    title: win.title,
                    window_frame,
                    root_handle,
                    x,
                    y,
                    spot_crop,
                    spot_grid,
                    spot_size,
                };
                Ok(Decision::Card(Box::new(Ask { shown: s, target, run })))
            }
            other => Err(format!("{other} is not a computer use tool.")),
        }
    }

    /// Explains why an ask/grant from `expected_run` can no longer be accepted.
    pub fn stale_reason(&self, expected_run: u64) -> String {
        {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let recorded = st.last_clock_invalid_run == Some(expected_run);
            if recorded {
                st.last_clock_invalid_run = None;
            }
            if expected_run == self.control.run_number() && recorded {
                return "Manut AI could not read a valid system clock to time this permission, so nothing was allowed. Check the Mac's clock and try again.".into();
            }
        }
        self.control.stale_reason(expected_run)
    }

    /// The person allowed `ask` once, on its card: a look lets this chat look at that app for up to [`LOOK_IDLE_TTL`]
    /// without use and at most [`LOOK_MAX_TTL`] since granted (or until this chat ends); an action gets one yes, for
    /// exactly this call, bound to the run number the ask was made under. Returns false (recording nothing) if Stop,
    /// take over or redirect already raised the room's run number or if the wall clock is unreadable (`0`).
    pub fn answered(&self, tool: &str, args: &Value, ask: &Ask) -> bool {
        if ask.run != self.control.run_number() {
            return false;
        }
        let mut st_guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let st = &mut *st_guard;
        // Re-check under the state lock so a concurrent stop cannot slip a stale grant in.
        if ask.run != self.control.run_number() {
            return false;
        }
        match &ask.target {
            Target::App { key } => {
                let now = (self.clock)();
                prune_expired_allowed(st, now);
                let Some(grant) = LookGrant::new(now) else {
                    st.last_clock_invalid_run = Some(ask.run);
                    return false;
                };
                st.last_clock_invalid_run = None;
                if !st.allowed.contains_key(key) && st.allowed.len() >= MAX_LOOK_GRANTS {
                    if let Some(oldest_key) = st
                        .allowed
                        .iter()
                        .min_by(|(ka, ga), (kb, gb)| {
                            (ga.last_used_mono_ms, ga.last_used_at_ms, ga.granted_mono_ms, ga.granted_at_ms, ka.as_str())
                                .cmp(&(gb.last_used_mono_ms, gb.last_used_at_ms, gb.granted_mono_ms, gb.granted_at_ms, kb.as_str()))
                        })
                        .map(|(k, _)| k.clone())
                    {
                        st.allowed.remove(&oldest_key);
                        st.looks.retain(|_, look| st.allowed.contains_key(&look.app_key));
                    }
                }
                st.allowed.insert(key.clone(), grant);
            }
            target => {
                st.last_clock_invalid_run = None;
                st.grants.push(Grant { tool: tool.to_string(), args: args.clone(), target: target.clone(), at: Instant::now(), run: ask.run });
            }
        }
        true
    }

    /// Takes back the newest yes for exactly this call: the answer that gave it never reached the agent.
    pub fn forget(&self, tool: &str, args: &Value) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(at) = st.grants.iter().rposition(|g| g.tool == tool && &g.args == args) {
            st.grants.remove(at);
        }
    }

    /// The yes for exactly this call under the current run number, taken so it is never used again; None when there is
    /// none or its run number is old.
    fn take(&self, tool: &str, args: &Value) -> Option<(Target, u64)> {
        let current = self.control.run_number();
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.grants.retain(|g| g.at.elapsed() < GRANT_TTL && g.run == current);
        let at = st.grants.iter().position(|g| g.tool == tool && &g.args == args)?;
        let g = st.grants.remove(at);
        Some((g.target, g.run))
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
            LIST => match self.control.check_before_read() {
                Ok(_) => self.list(),
                Err(why) => Reply::err(why),
            },
            LOOK => match self.control.check_before_read() {
                Ok(run) => self.look(args, run).unwrap_or_else(Reply::err),
                Err(why) => Reply::err(why),
            },
            WAIT_UNTIL => match self.control.check_before_read() {
                Ok(run) => self.wait_until(args, run).unwrap_or_else(Reply::err),
                Err(why) => Reply::err(why),
            },
            t if WRITES.contains(&t) => {
                if let Err(why) = self.control.check_before_write_run() {
                    let _ = self.take(tool, args);
                    return Reply::err(why);
                }
                let Some((target, grant_run)) = self.take(tool, args) else { return Reply::err(NO_YES) };
                self.act(target, grant_run).unwrap_or_else(Reply::err)
            }
            other => Reply::err(format!("{other} is not a computer use tool.")),
        }
    }

    fn list(&self) -> Reply {
        let own = self.desk.own_pid();
        {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let now = (self.clock)();
            prune_expired_allowed(&mut st, now);
        }
        let mut out = vec!["Apps with windows on this Mac. You may look at an app with `get_app_state`; the first look at each app in this chat asks the person, and that permission lasts for up to 2 hours without use and 24 hours at most before asking again.".to_string()];
        for app in self.apps().iter().filter(|a| refused(a, own).is_none() && places::refused_app(a).is_none()) {
            let id = if app.bundle.is_empty() { String::new() } else { format!(" ({})", app.bundle) };
            let key = app_key(app);
            if self.is_app_allowed_key(&key) {
                let count = self.windows(app.pid).map_or(0, |v| v.len());
                if !self.is_app_allowed_key(&key) {
                    out.push(format!("- {}{id}", app.name));
                    continue;
                }
                out.push(format!("- {}{id}, allowed in this chat, {} window(s):", app.name, count));
                for i in 0..count {
                    if !self.is_app_allowed_key(&key) {
                        out.push(format!("  {}. (not shown)", i + 1));
                        continue;
                    }
                    // Validate and print the title from ONE consistent `window_state` snapshot so a window closing or
                    // reordering after `windows()` can never pair a stale refused title with a swapped window's URL.
                    let shown = match self.desk.window_state(app.pid, i) {
                        Ok(win) => {
                            if !self.is_app_allowed_key(&key) {
                                "(not shown)".to_string()
                            } else {
                                let title = clean(&win.title);
                                let addresses: Vec<String> = win.addresses.into_iter().map(|a| clean(&a)).collect();
                                let hidden = own_window(&title, &addresses)
                                    || places::refused_window_checked(app, &title, &addresses, win.unaddressed_web_area).is_some();
                                if hidden {
                                    "(not shown)".to_string()
                                } else {
                                    let safe_title = sanitize_reply_text(&title);
                                    if safe_title.is_empty() { "(untitled)".to_string() } else { safe_title }
                                }
                            }
                        }
                        Err(_) => "(not shown)".to_string(),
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

    /// Captures and privacy-masks the live window for `click_at`, returning `(base64_png, crop_rect, spot_grid, spot_size)`.
    /// The luma grid is sampled BEFORE drawing the reticle so run-time change detection compares pure masked pixels.
    fn spot_card_picture(
        &self,
        app: &App,
        window_number: Option<u32>,
        window_frame: [i64; 4],
        x: f64,
        y: f64,
    ) -> Option<(String, [f64; 4], Vec<u8>, (i32, i32))> {
        if !self.is_app_allowed_key(&app_key(app)) {
            return None;
        }
        if !self.desk.screen() {
            return None;
        }
        let wid = window_number?;
        let win_idx = window_index_for_number(self.desk.as_ref(), app.pid, Some(wid))?;
        verify_window_state_not_refused(self.desk.as_ref(), app, wid, || self.is_app_allowed_key(&app_key(app))).ok()?;
        let (rgba, pic_nodes) = capture_masked_window_checked_on(self.desk.as_ref(), app.pid, win_idx, Some(wid), Some(app)).ok()?;
        let after = verify_window_state_not_refused(self.desk.as_ref(), app, wid, || self.is_app_allowed_key(&app_key(app))).ok()?;
        let extra_addrs: Vec<String> = pic_nodes.iter().filter_map(|n| n.address.clone()).collect();
        let unaddressed = after.unaddressed_web_area || has_unaddressed_web_area(&pic_nodes);
        if places::refused_window_checked(app, &after.title, &extra_addrs, unaddressed).is_some() {
            return None;
        }
        if places::is_browser(app) && has_hidden_browser_tab(&pic_nodes) {
            return None;
        }
        let crop_x = (x - SPOT_HALF_W).max(window_frame[0] as f64);
        let crop_y = (y - SPOT_HALF_H).max(window_frame[1] as f64);
        let crop_x2 = (x + SPOT_HALF_W).min((window_frame[0] + window_frame[2]) as f64);
        let crop_y2 = (y + SPOT_HALF_H).min((window_frame[1] + window_frame[3]) as f64);
        let crop_rect = [crop_x, crop_y, (crop_x2 - crop_x).max(1.0), (crop_y2 - crop_y).max(1.0)];
        let mut spot = rgba.crop(crop_rect)?;
        let spot_grid = capture::FrameGate::grid_rgba(&spot.pixels, spot.width as usize, spot.height as usize);
        let spot_size = (spot.width as i32, spot.height as i32);
        capture::draw_reticle(&mut spot, x, y);
        let png = self.desk.encode_png(&spot).ok()?;
        if !self.is_app_allowed_key(&app_key(app)) {
            return None;
        }
        (png.len() <= CARD_PICTURE_BYTES).then(|| (super::hub::base64(&png), crop_rect, spot_grid, spot_size))
    }

    fn look(&self, args: &Value, run: u64) -> Result<Reply, String> {
        let app = self.target_app(args)?;
        let key = app_key(&app);
        if !self.is_app_allowed_key(&key) {
            return Err(not_allowed_look_err(&app.name));
        }
        let guard = self.control.begin_look(run, &app.name)?;
        let mut titles = self.windows(app.pid)?;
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
        // Resolve the target window once by stable window identity and verify its addresses BEFORE reading its tree
        // or settling so Manut AI's own windows or refused places are never read or captured.
        let mut cur_idx = w - 1;
        let before = self.desk.window_state(app.pid, cur_idx)?;
        let mut raw_title = clean(&before.title);
        let mut addresses: Vec<String> = before.addresses.into_iter().map(|a| clean(&a)).collect();
        let mut unaddressed_web = before.unaddressed_web_area;
        if own_window(&raw_title, &addresses) {
            return Err(if self.is_app_allowed_key(&key) { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
        }
        if let Some(why) = places::refused_window_checked(&app, &raw_title, &addresses, unaddressed_web) {
            return Err(if self.is_app_allowed_key(&key) { why } else { UNALLOWED_WINDOW.into() });
        }
        if !self.is_app_allowed_key(&key) {
            return Err(not_allowed_look_err(&app.name));
        }
        let (raw_nodes, pre_complete) = match before.number {
            Some(id) => self.desk.tree_checked_by_id(app.pid, id)?,
            None => self.desk.tree_checked(app.pid, cur_idx)?,
        };
        let mut nodes: Vec<Node> = raw_nodes.into_iter().map(Room::tidy).collect();
        nodes.truncate(MAX_NODES);
        if !pre_complete
            && (places::is_browser(&app) || nodes.iter().any(|n| n.role == "AXWebArea"))
            && (nodes.is_empty() || tree_is_complete(&nodes))
        {
            return Err("Part of this window's controls could not be read, so computer use will not touch it.".into());
        }
        unaddressed_web |= has_unaddressed_web_area(&nodes);
        for a in nodes.iter().filter_map(|n| n.address.clone()) {
            if !addresses.contains(&a) {
                addresses.push(a);
            }
        }
        if own_window(&raw_title, &addresses) {
            return Err(if self.is_app_allowed_key(&key) { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
        }
        if let Some(why) = places::refused_window_checked(&app, &raw_title, &addresses, unaddressed_web) {
            return Err(if self.is_app_allowed_key(&key) { why } else { UNALLOWED_WINDOW.into() });
        }
        let win_num = before.number.or_else(|| nodes.first().and_then(|n| self.desk.window_of(&n.handle)).and_then(|win| win.number));
        // Wait for calm (up to 2 seconds) by comparing small local frames when Screen capture is on. Fail closed if
        // the bound window already closed or moved out of the window list, and bind settle captures to `win_num`.
        let mut moving_note = false;
        let mut needs_refresh = false;
        if self.desk.screen() {
            let settle_idx = match win_num {
                Some(num) => window_index_for_number(self.desk.as_ref(), app.pid, Some(num))
                    .ok_or_else(|| format!("{} closed window {w} while looking.", app.name))?,
                None => cur_idx,
            };
            match settle_window_on(self.desk.as_ref(), &app, win_num, settle_idx, || self.control.run_number() != run) {
                SettleOutcome::Aborted => return Err(self.control.stale_reason(run)),
                SettleOutcome::StillMoving { .. } => {
                    moving_note = true;
                    needs_refresh = true;
                }
                SettleOutcome::Calm { frames_checked } => {
                    if frames_checked > 1 {
                        needs_refresh = true;
                    }
                }
                SettleOutcome::Unavailable => {}
            }
        }
        // Re-check Accessibility, screen lock, and look permission after settling so a mid-look expiry stops immediately.
        if !self.desk.accessibility() {
            return Err(NO_ACCESSIBILITY.into());
        }
        if self.desk.locked() {
            return Err(LOCKED.into());
        }
        if !self.is_app_allowed_key(&key) {
            return Err(not_allowed_look_err(&app.name));
        }
        if needs_refresh {
            // Re-resolve the bound window and re-read its state + tree after settling (including StillMoving!) so any
            // refused place or sensitive control that appeared during the 2-second wait is discovered before rendering.
            let refreshed = match win_num {
                Some(num) => {
                    cur_idx = window_index_for_number(self.desk.as_ref(), app.pid, Some(num))
                        .ok_or_else(|| format!("{} closed window {w} while settling.", app.name))?;
                    self.desk.window_state_by_id(app.pid, num)?
                }
                None => self.desk.window_state(app.pid, cur_idx)?,
            };
            titles = self.windows(app.pid)?;
            if cur_idx >= titles.len() {
                return Err(format!("{} closed window {w} while settling.", app.name));
            }
            raw_title = clean(&refreshed.title);
            let mut addrs: Vec<String> = refreshed.addresses.into_iter().map(|a| clean(&a)).collect();
            let mut refreshed_unaddressed = refreshed.unaddressed_web_area;
            let allowed_ref = self.is_app_allowed_key(&key);
            if own_window(&raw_title, &addrs) {
                return Err(if allowed_ref { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
            }
            if let Some(why) = places::refused_window_checked(&app, &raw_title, &addrs, refreshed_unaddressed) {
                return Err(if allowed_ref { why } else { UNALLOWED_WINDOW.into() });
            }
            let (refreshed_nodes, post_complete) = match win_num {
                Some(num) => self.desk.tree_checked_by_id(app.pid, num)?,
                None => self.desk.tree_checked(app.pid, cur_idx)?,
            };
            nodes = refreshed_nodes.into_iter().map(Room::tidy).collect();
            nodes.truncate(MAX_NODES);
            if !post_complete
                && (places::is_browser(&app) || nodes.iter().any(|n| n.role == "AXWebArea"))
                && (nodes.is_empty() || tree_is_complete(&nodes))
            {
                return Err("Part of this window's controls could not be read, so computer use will not touch it.".into());
            }
            refreshed_unaddressed |= has_unaddressed_web_area(&nodes);
            for a in nodes.iter().filter_map(|n| n.address.clone()) {
                if !addrs.contains(&a) {
                    addrs.push(a);
                }
            }
            let allowed_post = self.is_app_allowed_key(&key);
            if own_window(&raw_title, &addrs) {
                return Err(if allowed_post { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
            }
            if let Some(why) = places::refused_window_checked(&app, &raw_title, &addrs, refreshed_unaddressed) {
                return Err(if allowed_post { why } else { UNALLOWED_WINDOW.into() });
            }
        } else if self.desk.screen() {
            // Even when settle did not require a full tree refresh (`Calm { frames_checked: 1 }` or `Unavailable`),
            // re-verify that the bound window did not navigate to a refused place or close during settling.
            match win_num {
                Some(num) => {
                    let _ = verify_window_state_not_refused(self.desk.as_ref(), &app, num, || self.is_app_allowed_key(&key))?;
                }
                None => {
                    let state_now = self.desk.window_state(app.pid, cur_idx)?;
                    let title_now = clean(&state_now.title);
                    let addrs_now: Vec<String> = state_now.addresses.into_iter().map(|a| clean(&a)).collect();
                    let allowed_now = self.is_app_allowed_key(&key);
                    if own_window(&title_now, &addrs_now) {
                        return Err(if allowed_now { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                    }
                    if let Some(why) = places::refused_window_checked(&app, &title_now, &addrs_now, state_now.unaddressed_web_area) {
                        return Err(if allowed_now { why } else { UNALLOWED_WINDOW.into() });
                    }
                }
            }
        }
        // Blank titles of background browser tabs that match Manut AI or a listed place so they are not leaked; also
        // withhold whole-window pictures when any background tab title had to be hidden, since the tab strip is visible
        // in the PNG.
        let blanked_tab = if places::is_browser(&app) { blank_hidden_browser_tabs(&mut nodes) } else { false };
        // Mask password fields, payment cards, bank accounts, national IDs, and phone numbers in tree text and title.
        let _ = privacy::mask_nodes(&mut nodes);
        let title = short(&privacy::mask_text(&raw_title).0, SHOWN_CHARS);
        let win_num = win_num.or_else(|| nodes.first().and_then(|n| self.desk.window_of(&n.handle)).and_then(|win| win.number));
        let text = render(&app, cur_idx + 1, titles.len(), &title, &nodes);
        let mut reply = Reply::ok(text);
        if moving_note {
            reply.text.push_str("\n\nNote: the window was still moving after 2 seconds; wait for it to settle before clicking.");
        }
        // Send a picture ONLY when the agent explicitly asks for one; tree comes first. Always capture + mask against
        // live aligned frames bound by stable window ID and re-check `window_state_by_id` afterwards so a closed,
        // reordered or newly navigated refused window can never return an unverified PNG.
        if args.get("picture").and_then(Value::as_bool) == Some(true) {
            if !self.is_app_allowed_key(&key) {
                return Err(not_allowed_look_err(&app.name));
            }
            if !self.desk.screen() {
                reply.text.push_str("\n\nNo picture: macOS has not given Manut AI Screen capture. The person can turn it on in Settings › Computer.");
            } else if blanked_tab {
                reply.text.push_str("\n\nNo picture: this browser window has a background tab whose title is hidden, so no picture of it was taken.");
            } else if let Some(id) = win_num {
                let Some(pic_idx) = window_index_for_number(self.desk.as_ref(), app.pid, Some(id)) else {
                    reply.text.push_str("\n\nNo picture: that window is no longer open.");
                    return self.finish_look(guard, run, &app, win_num, title, nodes, reply);
                };
                match capture_masked_window_checked_on(self.desk.as_ref(), app.pid, pic_idx, Some(id), Some(&app)) {
                    Ok((rgba, pic_nodes)) => {
                        let after = self.desk.window_state_by_id(app.pid, id)?;
                        let after_title = clean(&after.title);
                        let mut after_addrs: Vec<String> = after.addresses.into_iter().map(|a| clean(&a)).collect();
                        let after_unaddressed = after.unaddressed_web_area || has_unaddressed_web_area(&pic_nodes);
                        for a in pic_nodes.iter().filter_map(|n| n.address.clone()) {
                            if !after_addrs.contains(&a) {
                                after_addrs.push(a);
                            }
                        }
                        let allowed_pic = self.is_app_allowed_key(&key);
                        if own_window(&after_title, &after_addrs) {
                            return Err(if allowed_pic { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                        }
                        if let Some(why) = places::refused_window_checked(&app, &after_title, &after_addrs, after_unaddressed) {
                            return Err(if allowed_pic { why } else { UNALLOWED_WINDOW.into() });
                        }
                        if places::is_browser(&app) && has_hidden_browser_tab(&pic_nodes) {
                            reply.text.push_str("\n\nNo picture: this browser window has a background tab whose title is hidden, so no picture of it was taken.");
                        } else {
                            match self.desk.encode_png(&rgba) {
                                Ok(png) => reply.image = Some(png),
                                Err(e) => reply.text.push_str(&format!("\n\nNo picture: {e}")),
                            }
                        }
                    }
                    Err(why) => match self.desk.window_state_by_id(app.pid, id) {
                        Ok(after) => {
                            let after_title = clean(&after.title);
                            let after_addrs: Vec<String> = after.addresses.into_iter().map(|a| clean(&a)).collect();
                            let allowed_pic_err = self.is_app_allowed_key(&key);
                            if own_window(&after_title, &after_addrs) {
                                return Err(if allowed_pic_err { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                            }
                            if let Some(place_why) = places::refused_window_checked(&app, &after_title, &after_addrs, after.unaddressed_web_area) {
                                return Err(if allowed_pic_err { place_why } else { UNALLOWED_WINDOW.into() });
                            }
                            reply.text.push_str(&format!("\n\nNo picture: {why}"));
                        }
                        Err(state_err) => return Err(state_err),
                    },
                }
            } else {
                reply.text.push_str("\n\nNo picture: this window has no window number, so its picture could not be verified.");
            }
        }
        self.finish_look(guard, run, &app, win_num, title, nodes, reply)
    }

    #[allow(clippy::too_many_arguments)]
    fn finish_look(
        &self,
        guard: stop::LookGuard<'_>,
        run: u64,
        app: &App,
        win_num: Option<u32>,
        title: String,
        nodes: Vec<Node>,
        reply: Reply,
    ) -> Result<Reply, String> {
        let key = app_key(app);
        {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if self.control.run_number() != run {
                return Err(self.control.stale_reason(run));
            }
            let now = (self.clock)();
            if !touch_allowed_locked(&mut st, &key, now) {
                return Err(not_allowed_look_err(&app.name));
            }
            st.looks.insert(app.pid, Look { app_key: key, title, nodes });
        }
        guard.finish(true, Some(WorkedTarget::background(app.pid, win_num)));
        Ok(reply)
    }

    fn wait_until(&self, args: &Value, run: u64) -> Result<Reply, String> {
        let (want_el, want_text, timeout_ms) = validate_wait_until_args(args)?;
        let app = self.target_app(args)?;
        let key = app_key(&app);
        if !self.is_app_allowed_key(&key) {
            return Err(not_allowed_look_err(&app.name));
        }
        let w = match args.get("window") {
            None | Some(Value::Null) => 1,
            Some(_) => index_arg(args, "window").ok_or("`window` is a window's number from `list_windows`, from 1.")?,
        };
        let guard = self.control.begin_look(run, &app.name)?;
        let start = Instant::now();
        let fast = self.desk.fast_clock();
        let max_iters = if fast { 25 } else { (timeout_ms / 80).max(1) as usize + 2 };

        for iter in 0..max_iters {
            if !self.desk.accessibility() {
                return Err(NO_ACCESSIBILITY.into());
            }
            if self.desk.locked() {
                return Err(LOCKED.into());
            }
            if self.control.run_number() != run {
                return Err(self.control.stale_reason(run));
            }
            if !self.is_app_allowed_key(&key) {
                return Err(not_allowed_look_err(&app.name));
            }
            let titles = self.windows(app.pid)?;
            if w > titles.len() {
                return Err(format!("{} has {} window(s); there is no window {w}.", app.name, titles.len()));
            }
            // Check verified window state (own_window + refused places) BEFORE reading the tree.
            let win_state = self.desk.window_state(app.pid, w - 1)?;
            let raw_title = clean(&win_state.title);
            let mut addresses: Vec<String> = win_state.addresses.into_iter().map(|a| clean(&a)).collect();
            let mut unaddressed_web = win_state.unaddressed_web_area;
            if own_window(&raw_title, &addresses) {
                return Err(if self.is_app_allowed_key(&key) { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
            }
            if let Some(why) = places::refused_window_checked(&app, &raw_title, &addresses, unaddressed_web) {
                return Err(if self.is_app_allowed_key(&key) { why } else { UNALLOWED_WINDOW.into() });
            }
            if !self.is_app_allowed_key(&key) {
                return Err(not_allowed_look_err(&app.name));
            }
            let (raw_nodes, wait_complete) = match win_state.number {
                Some(id) => self.desk.tree_checked_by_id(app.pid, id)?,
                None => self.desk.tree_checked(app.pid, w - 1)?,
            };
            let mut nodes: Vec<Node> = raw_nodes.into_iter().map(Room::tidy).collect();
            nodes.truncate(MAX_NODES);
            if !wait_complete
                && (places::is_browser(&app) || nodes.iter().any(|n| n.role == "AXWebArea"))
                && (nodes.is_empty() || tree_is_complete(&nodes))
            {
                return Err("Part of this window's controls could not be read, so computer use will not touch it.".into());
            }
            unaddressed_web |= has_unaddressed_web_area(&nodes);
            for a in nodes.iter().filter_map(|n| n.address.clone()) {
                if !addresses.contains(&a) {
                    addresses.push(a);
                }
            }
            if own_window(&raw_title, &addresses) {
                return Err(if self.is_app_allowed_key(&key) { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
            }
            if let Some(why) = places::refused_window_checked(&app, &raw_title, &addresses, unaddressed_web) {
                return Err(if self.is_app_allowed_key(&key) { why } else { UNALLOWED_WINDOW.into() });
            }
            if places::is_browser(&app) {
                let _ = blank_hidden_browser_tabs(&mut nodes);
            }
            // Mask sensitive values AND hide approval-link tokens BEFORE matching so `wait_until` can never oracle-probe
            // passwords, cards, IDs, accounts, phones, background tabs, or approval links.
            let _ = privacy::mask_nodes(&mut nodes);
            let title = sanitize_reply_text(&raw_title);

            let el_ok = match &want_el {
                None => true,
                Some(q) => {
                    let ql = q.to_lowercase();
                    nodes.iter().any(|n| {
                        let safe_name = sanitize_reply_text(&control_name(n)).to_lowercase();
                        safe_name.contains(&ql) || role_words(&n.role).to_lowercase().contains(&ql)
                    })
                }
            };
            let text_ok = match &want_text {
                None => true,
                Some(q) => {
                    let ql = q.to_lowercase();
                    title.to_lowercase().contains(&ql)
                        || nodes.iter().any(|n| {
                            hide_links(&n.label).to_lowercase().contains(&ql)
                                || (!n.secure() && n.value.as_deref().is_some_and(|v| hide_links(v).to_lowercase().contains(&ql)))
                        })
                }
            };
            if el_ok && text_ok {
                let win_num = nodes.first().and_then(|n| self.desk.window_of(&n.handle)).and_then(|win| win.number);
                let rendered = render(&app, w, titles.len(), &title, &nodes);
                {
                    let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
                    if self.control.run_number() != run {
                        return Err(self.control.stale_reason(run));
                    }
                    let now = (self.clock)();
                    if !touch_allowed_locked(&mut st, &key, now) {
                        return Err(not_allowed_look_err(&app.name));
                    }
                    st.looks.insert(app.pid, Look { app_key: key, title, nodes });
                }
                guard.finish(true, Some(WorkedTarget::background(app.pid, win_num)));
                return Ok(Reply::ok(format!("Condition met in {}.\n{rendered}", app.name)));
            }
            if !fast && start.elapsed() >= Duration::from_millis(timeout_ms) {
                break;
            }
            if iter + 1 < max_iters {
                if fast {
                    std::thread::yield_now();
                } else {
                    std::thread::sleep(Duration::from_millis(80));
                }
            }
        }
        Err(format!("Timed out after {timeout_ms} ms waiting for the condition in {}.", app.name))
    }

    /// The app `pid` names, when it still runs and computer use may still touch it.
    fn still_app(&self, pid: i32) -> Result<App, String> {
        still_app_on(self.desk.as_ref(), pid)
    }

    fn act(&self, target: Target, grant_run: u64) -> Result<Reply, String> {
        match target {
            Target::App { .. } => Err(NO_YES.into()),
            Target::Node { pid, window_number, role, label, handle, value, held, before_value, place, screen_at_ask } => {
                let app = self.still_app(pid)?;
                let doing = match &value {
                    None => format!("Clicking {} in {}", role_words(&role), app.name),
                    Some(_) => format!("Typing in {}", app.name),
                };
                let ticket = self.control.enter_action(grant_run, doing, app.name.clone(), WorkedTarget::background(pid, place.window))?;
                let desk = self.desk.clone();
                let state = Arc::clone(&self.state);
                let clock = Arc::clone(&self.clock);
                // Re-check every bound inside the cancellable worker (after the queue wait) so even a slow AX
                // re-check wakes within 1s on Stop and expired look grants never leak window data or site names.
                let text = self
                    .control
                    .run_desk_checked(ticket, move |gate| {
                        let app = still_app_on(desk.as_ref(), pid)?;
                        let raw = desk.again(&handle).ok_or("The control is gone from the window, so nothing was done. Look again.")?;
                        let now = Room::tidy(raw.clone());
                        if now.secure() {
                            return Err("Computer use never touches a password field.".into());
                        }
                        if now.role != role || now.label != label {
                            return Err("The control changed after this card was shown, so nothing was done. Look again and ask again.".into());
                        }
                        // the same name is not enough: the same window, the same place in its tree, the same spot on screen
                        if desk.place(&handle).as_ref() != Some(&place) {
                            return Err("The control moved or changed its place in the window after this card was shown, so nothing was done. Look again and ask again.".into());
                        }
                        window_of_on(desk.as_ref(), &app, &handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        let name = sanitize_reply_text(&control_name(&now));
                        match value {
                            None => {
                                // Never skip pixel settling if Screen capture was revoked mid-step.
                                if screen_at_ask && !desk.screen() {
                                    return Err("Screen capture was turned off after this card was shown, so nothing was clicked. Look again.".into());
                                }
                                // Never click a moving window: resolve the bound window by `window_number`, wait up to
                                // 2s for calm, and fail closed if still moving or unavailable.
                                if desk.screen() {
                                    let win_idx = window_index_for_number(desk.as_ref(), pid, window_number).ok_or(NO_WINDOW)?;
                                    match settle_window_on(desk.as_ref(), &app, window_number, win_idx, || gate.is_aborted()) {
                                        SettleOutcome::StillMoving { frames_checked, changed_rect } => {
                                            return Err(format!(
                                                "The window is still moving ({}x{} px across {} checks), so nothing was clicked. Wait for it to settle and look again.",
                                                changed_rect[2], changed_rect[3], frames_checked
                                            ));
                                        }
                                        SettleOutcome::Aborted => return Err(gate.abort_reason()),
                                        SettleOutcome::Unavailable => {
                                            return Err("Could not verify whether the window finished moving within 2 seconds, so nothing was clicked. Wait for it to settle and look again.".into());
                                        }
                                        SettleOutcome::Calm { .. } => {}
                                    }
                                    // Re-verify control stayed in place after settling.
                                    if desk.place(&handle).as_ref() != Some(&place) {
                                        return Err("The control moved while settling, so nothing was clicked. Look again and ask again.".into());
                                    }
                                }
                                let pt = place.frame.map(|f| [f[0] as f64 + f[2] as f64 / 2.0, f[1] as f64 + f[3] as f64 / 2.0]);
                                let click_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                                let obs_before = click_allowed_before.then(|| window_index_for_number(desk.as_ref(), pid, window_number)).flatten();
                                let before = obs_before.map(|w| observe_window_on(desk.as_ref(), pid, w, window_number, desk.screen())).unwrap_or_default();
                                // Repeat the full target check (existence, password field, role/label, place, window,
                                // Accessibility, and screen lock) immediately before `begin_mutation` so a label or
                                // role change during settling or observation is refused.
                                let app = still_app_on(desk.as_ref(), pid)?;
                                let latest = desk.again(&handle).ok_or("The control is gone from the window, so nothing was clicked. Look again.")?;
                                let latest_tidy = Room::tidy(latest);
                                if latest_tidy.secure() {
                                    return Err("Computer use never touches a password field.".into());
                                }
                                if latest_tidy.role != role || latest_tidy.label != label {
                                    return Err("The control changed after this card was shown, so nothing was clicked. Look again and ask again.".into());
                                }
                                if desk.place(&handle).as_ref() != Some(&place) {
                                    return Err("The control moved or changed its place in the window after this card was shown, so nothing was clicked. Look again and ask again.".into());
                                }
                                window_of_on(desk.as_ref(), &app, &handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                                if !desk.accessibility() {
                                    return Err(NO_ACCESSIBILITY.into());
                                }
                                if desk.locked() {
                                    return Err(LOCKED.into());
                                }
                                gate.begin_mutation()?;
                                desk.press(&handle)?;
                                let click_can_observe = click_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                                if !click_can_observe {
                                    return Ok(format!("Clicked {name} in {} {}", app.name, no_look_observation_note(&app.name)));
                                }
                                // Watch up to 1 second (including observation work) for the clicked control's toggle state or window tree/pixels to update.
                                let mut expired_during_poll = false;
                                let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                                    if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                        expired_during_poll = true;
                                        return outcome::Outcome { changed: true, summary: String::new() };
                                    }
                                    let after_value = desk.again(&handle).map(Room::tidy).filter(|n| !n.secure()).and_then(|n| n.value);
                                    let obs_after = window_index_for_number(desk.as_ref(), pid, window_number);
                                    let after = obs_after.map(|w| observe_window_on_within(desk.as_ref(), pid, w, window_number, desk.screen(), budget)).unwrap_or_default();
                                    outcome::evaluate_outcome(
                                        &ActionKind::Click {
                                            target_role: role.clone(),
                                            before_value: before_value.clone(),
                                            after_value,
                                            point_pt: pt,
                                        },
                                        &before,
                                        &after,
                                    )
                                });
                                if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                    return Ok(format!("Clicked {name} in {} {}", app.name, no_look_observation_note(&app.name)));
                                }
                                Ok(format!("Clicked {name} in {}. {}", app.name, outcome.summary))
                            }
                            Some(text) => {
                                if is_key_refused_terminal(&app.bundle, &app.path) {
                                    return Err(format!("Computer use never types or pastes into terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                                }
                                // the yes was for the field as it was at the ask: empty to type into, or holding exactly what
                                // the card said the text replaces; a yes to type never covers a field filled since
                                if raw.value != held {
                                    return Err(HELD_CHANGED.into());
                                }
                                let set_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                                let obs_before = set_allowed_before.then(|| window_index_for_number(desk.as_ref(), pid, window_number)).flatten();
                                let before = obs_before.map(|w| observe_window_on(desk.as_ref(), pid, w, window_number, false)).unwrap_or_default();
                                // Re-check full control identity, place, field contents, Accessibility, and screen lock
                                // immediately before mutating.
                                let app = still_app_on(desk.as_ref(), pid)?;
                                if is_key_refused_terminal(&app.bundle, &app.path) {
                                    return Err(format!("Computer use never types or pastes into terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                                }
                                let latest = desk.again(&handle).ok_or("The control is gone from the window, so nothing was typed. Look again.")?;
                                let latest_tidy = Room::tidy(latest.clone());
                                if latest_tidy.secure() {
                                    return Err("Computer use never touches a password field.".into());
                                }
                                if latest_tidy.role != role || latest_tidy.label != label || desk.place(&handle).as_ref() != Some(&place) {
                                    return Err("The control changed after this card was shown, so nothing was typed. Look again and ask again.".into());
                                }
                                window_of_on(desk.as_ref(), &app, &handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                                if latest.value != held {
                                    return Err(HELD_CHANGED.into());
                                }
                                if !desk.accessibility() {
                                    return Err(NO_ACCESSIBILITY.into());
                                }
                                if desk.locked() {
                                    return Err(LOCKED.into());
                                }
                                gate.begin_mutation()?;
                                desk.set_value(&handle, &text)?;
                                let did = if held.as_deref().is_some_and(|h| !h.is_empty()) { "Replaced everything in" } else { "Typed into" };
                                let set_can_observe = set_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                                if !set_can_observe {
                                    return Ok(format!("{did} {name} in {} {}", app.name, no_look_observation_note(&app.name)));
                                }
                                // Read back (watching up to 1s for slow apps): an app can take the text, change it or ignore it; never repeat by itself.
                                let mut expired_during_poll = false;
                                let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                                    if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                        expired_during_poll = true;
                                        return outcome::Outcome { changed: true, summary: String::new() };
                                    }
                                    let back = desk.again(&handle).map(Room::tidy).and_then(|n| n.value);
                                    let obs_after = window_index_for_number(desk.as_ref(), pid, window_number);
                                    let after = obs_after.map(|w| observe_window_on_within(desk.as_ref(), pid, w, window_number, false, budget)).unwrap_or_default();
                                    outcome::evaluate_outcome(&ActionKind::SetValue { expected: text.clone(), readback: back }, &before, &after)
                                });
                                if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                    return Ok(format!("{did} {name} in {} {}", app.name, no_look_observation_note(&app.name)));
                                }
                                Ok(format!("{did} {name} in {}: {}", app.name, outcome.summary))
                            }
                        }
                    })
                    .map_err(unclear_if_ambiguous)?;
                Ok(Reply::ok(text))
            }
            Target::TypeText { pid, window_number, role, label, handle, text, held, place } => {
                let app = self.still_app(pid)?;
                let doing = format!("Appending text in {}", app.name);
                let ticket = self.control.enter_action(grant_run, doing, app.name.clone(), WorkedTarget::background(pid, place.window))?;
                let desk = self.desk.clone();
                let state = Arc::clone(&self.state);
                let clock = Arc::clone(&self.clock);
                let reply = self
                    .control
                    .run_desk_checked(ticket, move |gate| {
                        let app = still_app_on(desk.as_ref(), pid)?;
                        if is_key_refused_terminal(&app.bundle, &app.path) {
                            return Err(format!("Computer use never types or pastes into terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                        }
                        let raw = desk.again(&handle).ok_or("The control is gone from the window, so nothing was typed. Look again.")?;
                        let now = Room::tidy(raw.clone());
                        if now.secure() {
                            return Err("Computer use never touches a password field.".into());
                        }
                        if now.role != role || now.label != label {
                            return Err("The control changed after this card was shown, so nothing was typed. Look again and ask again.".into());
                        }
                        if desk.place(&handle).as_ref() != Some(&place) {
                            return Err("The control moved or changed its place in the window after this card was shown, so nothing was typed. Look again and ask again.".into());
                        }
                        window_of_on(desk.as_ref(), &app, &handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if raw.value.as_deref() != Some(held.as_str()) {
                            return Err(APPEND_HELD_CHANGED.into());
                        }
                        let name = sanitize_reply_text(&control_name(&now));
                        let type_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        let obs_before = type_allowed_before.then(|| window_index_for_number(desk.as_ref(), pid, window_number)).flatten();
                        let before = obs_before.map(|w| observe_window_on(desk.as_ref(), pid, w, window_number, false)).unwrap_or_default();
                        // Re-check app, terminal refusal, refused place, field contents, Accessibility, and screen lock immediately before mutating.
                        let app = still_app_on(desk.as_ref(), pid)?;
                        if is_key_refused_terminal(&app.bundle, &app.path) {
                            return Err(format!("Computer use never types or pastes into terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                        }
                        let latest = desk.again(&handle).ok_or("The control is gone from the window, so nothing was typed. Look again.")?;
                        let latest_tidy = Room::tidy(latest.clone());
                        if latest_tidy.secure() {
                            return Err("Computer use never touches a password field.".into());
                        }
                        if latest_tidy.role != role || latest_tidy.label != label || desk.place(&handle).as_ref() != Some(&place) {
                            return Err("The control changed after this card was shown, so nothing was typed. Look again and ask again.".into());
                        }
                        window_of_on(desk.as_ref(), &app, &handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if latest.value.as_deref() != Some(held.as_str()) {
                            return Err(APPEND_HELD_CHANGED.into());
                        }
                        if !desk.can_insert_text(&handle) {
                            return Err(INSERT_NOT_SETTABLE.into());
                        }
                        if !desk.accessibility() {
                            return Err(NO_ACCESSIBILITY.into());
                        }
                        if desk.locked() {
                            return Err(LOCKED.into());
                        }
                        gate.begin_mutation()?;
                        desk.type_text(&handle, pid, &held, &text)?;
                        let type_can_observe = type_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        if !type_can_observe {
                            return Ok(format!("Added to the end of {name} in {} {}", app.name, no_look_observation_note(&app.name)));
                        }
                        let mut expired_during_poll = false;
                        let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                            if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                expired_during_poll = true;
                                return outcome::Outcome { changed: true, summary: String::new() };
                            }
                            let back = desk.again(&handle).filter(|n| !n.secure()).and_then(|n| n.value);
                            let obs_after = window_index_for_number(desk.as_ref(), pid, window_number);
                            let after = obs_after.map(|w| observe_window_on_within(desk.as_ref(), pid, w, window_number, false, budget)).unwrap_or_default();
                            outcome::evaluate_outcome(
                                &ActionKind::TypeText { appended: text.clone(), before_value: held.clone(), readback: back },
                                &before,
                                &after,
                            )
                        });
                        if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                            return Ok(format!("Added to the end of {name} in {} {}", app.name, no_look_observation_note(&app.name)));
                        }
                        Ok(format!("Added to the end of {name} in {}: {}", app.name, outcome.summary))
                    })
                    .map_err(unclear_if_ambiguous)?;
                Ok(Reply::ok(reply))
            }
            Target::Key { pid, aim, chord, code } => {
                let app = self.still_app(pid)?;
                let doing = format!("Pressing {} in {}", chord.shown(), app.name);
                let ticket = self.control.enter_action(grant_run, doing, app.name.clone(), WorkedTarget::background(pid, aim.window))?;
                let desk = self.desk.clone();
                let state = Arc::clone(&self.state);
                let clock = Arc::clone(&self.clock);
                let text = self
                    .control
                    .run_desk_checked(ticket, move |gate| {
                        let check_key_bounds = |desk: &dyn Desk| -> Result<App, String> {
                            let app = still_app_on(desk, pid)?;
                            if is_key_refused_terminal(&app.bundle, &app.path) {
                                return Err(format!("Computer use never sends keys or paste shortcuts to terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                            }
                            if chord.blocked().is_some() {
                                return Err("Computer use never sends that shortcut. The person can do it themselves.".into());
                            }
                            if chord.cmd || chord.ctrl || chord.alt {
                                let (all_items, truncated) = desk.menu_shortcuts(pid);
                                for m in &all_items {
                                    if m.enabled && m.to_chord().as_ref() == Some(&chord) {
                                        if m.path.first().is_some_and(|p| apple_menu(p)) {
                                            return Err("Computer use never triggers items from the Apple menu. The person can do it themselves.".into());
                                        }
                                        if let Some(effect) = blocked_menu_name_folded(&m.path) {
                                            return Err(format!("“{}” would {effect}, so computer use never chooses it. The person can do it themselves.", m.path.join(" › ")));
                                        }
                                    }
                                }
                                if truncated {
                                    return Err("The app's menu bar could not be read completely (unreadable, too large or deeply nested) to check all shortcuts safely, so the key was not pressed. The person can do it themselves.".into());
                                }
                            }
                            if !desk.accessibility() {
                                return Err(NO_ACCESSIBILITY.into());
                            }
                            if desk.locked() {
                                return Err(LOCKED.into());
                            }
                            // the layout read again: the same key must still type what the card named, and no layout turned on
                            // since may read it as a shortcut that is never sent
                            if chord.code(&desk.keyboard()?)? != code {
                                return Err("The keyboard layout changed after this card was shown, so the key was not pressed. Look again and ask again.".into());
                            }
                            let now = focus_on(desk, pid).ok_or(NO_FOCUS)?;
                            let allowed = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                            if own_window(&now.window.title, &now.window.addresses) {
                                return Err(if allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                            }
                            if let Some(why) = places::refused_window_checked(&app, &now.window.title, &now.window.addresses, now.window.unaddressed_web_area) {
                                return Err(if allowed { why } else { UNALLOWED_WINDOW.into() });
                            }
                            if now.control.as_ref().is_some_and(|(n, _)| n.secure()) {
                                return Err("The keyboard is in a password field, and computer use never types into one.".into());
                            }
                            if Aim::of(&now) != aim {
                                return Err(format!("A different window or control of {} has the keyboard now, so the key was not pressed. Look again and ask again.", app.name));
                            }
                            Ok(app)
                        };
                        // Verify every bound BEFORE activating so a stopped, locked, password, or moved-window call
                        // never steals focus to `pid`.
                        if gate.is_aborted() {
                            return Err(gate.abort_reason());
                        }
                        let app_before = check_key_bounds(desk.as_ref())?;
                        // Bring the target app forward ONLY from Manut AI (refuse if the person moved on to a third
                        // app), wait at most half a second, drop the activation guard immediately (before `desk.key`
                        // and the 1s watch), then re-verify every bound after activation.
                        ensure_target_active_for_key_on(desk.as_ref(), gate, pid, &app_before.name)?;
                        let _ = check_key_bounds(desk.as_ref())?;
                        // Only read window trees/pictures if this chat currently holds active look permission.
                        let key_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app_before));
                        let obs_win = key_allowed_before.then(|| window_index_for_number(desk.as_ref(), pid, aim.window)).flatten();
                        let before = obs_win.map(|w| observe_window_on(desk.as_ref(), pid, w, aim.window, desk.screen())).unwrap_or_default();
                        // Re-verify ALL bounds (app, terminal refusal, menu scan, Accessibility, screen lock, layout,
                        // focused window/control, password field, `Aim`, and active app) IMMEDIATELY before mutating so
                        // nothing that changed during `observe_window_on` can slip past.
                        let app = check_key_bounds(desk.as_ref())?;
                        if desk.front() != Some(pid) {
                            return Err("Another app is in front now, so the key was not pressed. Look again and ask again.".into());
                        }
                        gate.begin_mutation()?;
                        desk.key(pid, &chord, code)?;
                        let key_can_observe = key_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        if !key_can_observe {
                            return Ok(format!("Sent {} in {} {} Treat it as not done until checked.", chord.shown(), app.name, no_look_observation_note(&app.name)));
                        }
                        let mut expired_during_poll = false;
                        let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                            if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                expired_during_poll = true;
                                return outcome::Outcome { changed: true, summary: String::new() };
                            }
                            let after = observe_after_window_on(desk.as_ref(), pid, aim.window, obs_win.is_some(), desk.screen(), budget);
                            outcome::evaluate_outcome(&ActionKind::Key, &before, &after)
                        });
                        if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                            return Ok(format!("Sent {} in {} {} Treat it as not done until checked.", chord.shown(), app.name, no_look_observation_note(&app.name)));
                        }
                        if outcome.changed {
                            Ok(format!("Pressed {} in {}. {}", chord.shown(), app.name, outcome.summary))
                        } else {
                            Ok("Sent, and nothing changed. Treat it as not done.".into())
                        }
                    })
                    .map_err(unclear_if_ambiguous)?;
                Ok(Reply::ok(text))
            }
            Target::Menu { pid, path, expected_chord, aim } => {
                let app = self.still_app(pid)?;
                let doing = format!("Choosing {} in {}", path.join(" › "), app.name);
                let win = aim
                    .as_ref()
                    .and_then(|a| a.window)
                    .or_else(|| self.control.worked_target().filter(|w| w.pid == pid).and_then(|w| w.window));
                let ticket = self.control.enter_action(grant_run, doing, app.name.clone(), WorkedTarget::background(pid, win))?;
                let desk = self.desk.clone();
                let state = Arc::clone(&self.state);
                let clock = Arc::clone(&self.clock);
                let text = self
                    .control
                    .run_desk_checked(ticket, move |gate| {
                        let check_menu_bounds = |desk: &dyn Desk| -> Result<App, String> {
                            let app = still_app_on(desk, pid)?;
                            if is_key_refused_terminal(&app.bundle, &app.path) {
                                return Err(format!("Computer use never chooses menu items in terminal apps ({}); use Manut AI's terminal tool instead.", app.name));
                            }
                            if path.first().is_some_and(|p| apple_menu(p)) {
                                return Err("Computer use never chooses from the Apple menu. The person can do it themselves.".into());
                            }
                            if let Some(effect) = blocked_menu_item_on(desk, pid, &path) {
                                return Err(format!("“{}” would {effect}, so computer use never chooses it. The person can do it themselves.", path.join(" › ")));
                            }
                            if let Some(ref want_chord) = expected_chord {
                                let still_matches = desk
                                    .menu_item_shortcut(pid, &path)
                                    .is_some_and(|m| m.enabled && m.to_chord().as_ref() == Some(want_chord));
                                if !still_matches {
                                    return Err("That menu item's shortcut changed after this card was shown, so nothing was chosen. Look again and ask again.".into());
                                }
                                // A shortcut converted to a menu choice runs while the target app or Manut AI (after
                                // clicking Allow once) is in front; refuse if the person switched to a third app.
                                match desk.front() {
                                    Some(front) if front == pid || front == desk.own_pid() => {}
                                    _ => {
                                        return Err("Another app is in front now, so nothing was chosen. Look again and ask again.".into());
                                    }
                                }
                            }
                            let raw_focus = desk.focus(pid).ok_or(NO_FOCUS)?;
                            let now = tidy_focus_raw(raw_focus);
                            let allowed = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                            if own_window(&now.window.title, &now.window.addresses) {
                                return Err(if allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                            }
                            if let Some(why) = places::refused_window_checked(&app, &now.window.title, &now.window.addresses, now.window.unaddressed_web_area) {
                                return Err(if allowed { why } else { UNALLOWED_WINDOW.into() });
                            }
                            if now.control.as_ref().is_some_and(|(n, _)| n.secure()) {
                                return Err("The keyboard is in a password field, and computer use never touches one.".into());
                            }
                            if let Some(ref want_aim) = aim {
                                if now.window.number.is_none() {
                                    return Err(NO_FOCUS.into());
                                }
                                if Aim::of(&now) != *want_aim {
                                    return Err(format!("A different window or control of {} has the keyboard now, so nothing was chosen. Look again and ask again.", app.name));
                                }
                            }
                            if !desk.accessibility() {
                                return Err(NO_ACCESSIBILITY.into());
                            }
                            if desk.locked() {
                                return Err(LOCKED.into());
                            }
                            Ok(app)
                        };
                        let app_before = check_menu_bounds(desk.as_ref())?;
                        // Only read window trees/pictures if this chat currently holds active look permission.
                        let menu_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app_before));
                        let focused_num = menu_allowed_before
                            .then(|| aim.as_ref().and_then(|a| a.window).or_else(|| focus_on(desk.as_ref(), pid).and_then(|f| f.window.number)))
                            .flatten();
                        let obs_win = focused_num.and_then(|num| window_index_for_number(desk.as_ref(), pid, Some(num)));
                        let before = obs_win.map(|w| observe_window_on(desk.as_ref(), pid, w, focused_num, desk.screen())).unwrap_or_default();
                        // Re-check app, terminal refusal, frontmost app, password focus, bound window/control `Aim`,
                        // shortcut/menu safety, Accessibility, and screen lock IMMEDIATELY before `begin_mutation`.
                        let app = check_menu_bounds(desk.as_ref())?;
                        gate.begin_mutation()?;
                        desk.menu(pid, &path)?;
                        let menu_can_observe = menu_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        if !menu_can_observe {
                            return Ok(format!("Chose {} in {} {}", path.join(" › "), app.name, no_look_observation_note(&app.name)));
                        }
                        let mut expired_during_poll = false;
                        let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                            if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                expired_during_poll = true;
                                return outcome::Outcome { changed: true, summary: String::new() };
                            }
                            let after = observe_after_window_on(desk.as_ref(), pid, focused_num, obs_win.is_some(), desk.screen(), budget);
                            outcome::evaluate_outcome(&ActionKind::Menu, &before, &after)
                        });
                        if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                            return Ok(format!("Chose {} in {} {}", path.join(" › "), app.name, no_look_observation_note(&app.name)));
                        }
                        Ok(format!("Chose {} in {}. {}", path.join(" › "), app.name, outcome.summary))
                    })
                    .map_err(unclear_if_ambiguous)?;
                Ok(Reply::ok(text))
            }
            Target::Scroll { pid, window_number, title, root_handle, handle, control, place, x, y, dx, dy, direction } => {
                let app = self.still_app(pid)?;
                let doing = format!("Scrolling {direction} in {}", app.name);
                let ticket = self.control.enter_action(grant_run, doing, app.name.clone(), WorkedTarget::pointer(pid, window_number))?;
                let desk = self.desk.clone();
                let state = Arc::clone(&self.state);
                let clock = Arc::clone(&self.clock);
                let text = self
                    .control
                    .run_desk_checked(ticket, move |gate| {
                        let app = still_app_on(desk.as_ref(), pid)?;
                        front_not_own_on(desk.as_ref(), &app, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        let bound = handle.as_ref().or(root_handle.as_ref()).ok_or(NO_WINDOW)?;
                        let win = window_of_on(desk.as_ref(), &app, bound, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if win.title != title {
                            return Err("The window changed after this card was shown, so nothing was scrolled. Look again and ask again.".into());
                        }
                        if let (Some(h), Some((want_role, want_label))) = (&handle, &control) {
                            let raw = desk.again(h).ok_or("The control is gone from the window, so nothing was scrolled. Look again.")?;
                            let now = Room::tidy(raw);
                            if now.secure() {
                                return Err("Computer use never touches a password field.".into());
                            }
                            if now.role != *want_role || now.label != *want_label {
                                return Err("The control changed after this card was shown, so nothing was scrolled. Look again and ask again.".into());
                            }
                        }
                        // Revalidate the approved control/window Place so a shifted target is never scrolled at stale coordinates.
                        if desk.place(bound).as_ref() != Some(&place) {
                            return Err("The target moved or changed after this card was shown, so nothing was scrolled. Look again and ask again.".into());
                        }
                        let scroll_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        let obs_before = scroll_allowed_before.then(|| window_index_for_number(desk.as_ref(), pid, window_number)).flatten();
                        let before = obs_before.map(|w| observe_window_on(desk.as_ref(), pid, w, window_number, desk.screen())).unwrap_or_default();
                        // Re-check app, refused places, Accessibility, screen lock, and occlusion immediately before
                        // mutating (after any multi-second observation) so a pop-up modal or navigation never scrolls.
                        let app = still_app_on(desk.as_ref(), pid)?;
                        front_not_own_on(desk.as_ref(), &app, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        let win_now = window_of_on(desk.as_ref(), &app, bound, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if win_now.title != title || desk.place(bound).as_ref() != Some(&place) {
                            return Err("The target moved or changed after this card was shown, so nothing was scrolled. Look again and ask again.".into());
                        }
                        if !desk.accessibility() {
                            return Err(NO_ACCESSIBILITY.into());
                        }
                        if desk.locked() {
                            return Err(LOCKED.into());
                        }
                        ensure_point_not_occluded(desk.as_ref(), pid, window_number, x, y)?;
                        gate.begin_mutation()?;
                        desk.scroll(pid, x, y, dx, dy)?;
                        let scroll_can_observe = scroll_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        if !scroll_can_observe {
                            return Ok(format!("Scrolled {direction} in {} {}", app.name, no_look_observation_note(&app.name)));
                        }
                        let mut expired_during_poll = false;
                        let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                            if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                expired_during_poll = true;
                                return outcome::Outcome { changed: true, summary: String::new() };
                            }
                            let obs_after = window_index_for_number(desk.as_ref(), pid, window_number);
                            let after = obs_after.map(|w| observe_window_on_within(desk.as_ref(), pid, w, window_number, desk.screen(), budget)).unwrap_or_default();
                            outcome::evaluate_outcome(&ActionKind::Scroll { dx, dy, point_pt: [x, y] }, &before, &after)
                        });
                        if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                            return Ok(format!("Scrolled {direction} in {} {}", app.name, no_look_observation_note(&app.name)));
                        }
                        Ok(format!("Scrolled {direction} in {}. {}", app.name, outcome.summary))
                    })
                    .map_err(unclear_if_ambiguous)?;
                Ok(Reply::ok(text))
            }
            Target::ClickAt { pid, window_number, title, window_frame, root_handle, x, y, spot_crop, spot_grid, spot_size } => {
                let app = self.still_app(pid)?;
                let doing = format!("Clicking spot in {}", app.name);
                let ticket = self.control.enter_action(grant_run, doing, app.name.clone(), WorkedTarget::pointer(pid, window_number))?;
                let desk = self.desk.clone();
                let state = Arc::clone(&self.state);
                let clock = Arc::clone(&self.clock);
                let text = self
                    .control
                    .run_desk_checked(ticket, move |gate| {
                        let app = still_app_on(desk.as_ref(), pid)?;
                        let win = window_of_on(desk.as_ref(), &app, &root_handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if win.title != title {
                            return Err("The window changed after this card was shown, so nothing was clicked. Look again and ask again.".into());
                        }
                        front_not_own_on(desk.as_ref(), &app, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        // Never click if the window moved or resized after this card was shown.
                        let cur_frame = desk.place(&root_handle).and_then(|p| p.frame);
                        if cur_frame != Some(window_frame) {
                            return Err("The window moved after this card was shown, so nothing was clicked. Look again and ask again.".into());
                        }
                        // `click_at` requires Screen capture to stay on for settling and spot verification.
                        if !desk.screen() {
                            return Err("Screen capture was turned off after this card was shown, so nothing was clicked. Look again.".into());
                        }
                        // Resolve the live window index by `window_number` and settle it bound by ID (failing closed on
                        // StillMoving OR Unavailable).
                        let win_idx = window_index_for_number(desk.as_ref(), pid, window_number).ok_or(NO_WINDOW)?;
                        match settle_window_on(desk.as_ref(), &app, window_number, win_idx, || gate.is_aborted()) {
                            SettleOutcome::StillMoving { frames_checked, changed_rect } => {
                                return Err(format!(
                                    "The window is still moving ({}x{} px across {} checks), so nothing was clicked. Wait for it to settle and look again.",
                                    changed_rect[2], changed_rect[3], frames_checked
                                ));
                            }
                            SettleOutcome::Aborted => return Err(gate.abort_reason()),
                            SettleOutcome::Unavailable => {
                                return Err("Could not verify whether the window finished moving within 2 seconds, so nothing was clicked. Wait for it to settle and look again.".into());
                            }
                            SettleOutcome::Calm { .. } => {}
                        }
                        let app = still_app_on(desk.as_ref(), pid)?;
                        let win_after_settle = window_of_on(desk.as_ref(), &app, &root_handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if win_after_settle.title != title || desk.place(&root_handle).and_then(|p| p.frame) != Some(window_frame) {
                            return Err("The window changed or moved while settling, so nothing was clicked. Look again and ask again.".into());
                        }
                        let win_idx = window_index_for_number(desk.as_ref(), pid, window_number).ok_or(NO_WINDOW)?;
                        // Read pre-action observation FIRST (only if look permission is active) so the final tree,
                        // password, spot-pixel, frame, and occlusion checks run immediately before `begin_mutation`.
                        let click_at_allowed_before = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        let before = if click_at_allowed_before {
                            observe_window_on(desk.as_ref(), pid, win_idx, window_number, desk.screen())
                        } else {
                            Observation::default()
                        };
                        let app = still_app_on(desk.as_ref(), pid)?;
                        let win_before_spot = window_of_on(desk.as_ref(), &app, &root_handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if win_before_spot.title != title || desk.place(&root_handle).and_then(|p| p.frame) != Some(window_frame) {
                            return Err("The window changed or moved after this card was shown, so nothing was clicked. Look again and ask again.".into());
                        }
                        front_not_own_on(desk.as_ref(), &app, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        let win_idx = window_index_for_number(desk.as_ref(), pid, window_number).ok_or(NO_WINDOW)?;
                        // Fail closed: require a fresh complete ID-bound tree read on the resolved window, verify no
                        // refused embedded iframe, password field under (x, y) (or lacking bounds), or tree-clickable
                        // control appeared at (x, y).
                        let (raw_fresh, fresh_complete) = match window_number {
                            Some(wid) => desk.tree_checked_by_id(pid, wid),
                            None => desk.tree_checked(pid, win_idx),
                        }
                        .map_err(|_| "Could not re-read the window tree to check for password fields, so nothing was clicked. Look again.")?;
                        let fresh_nodes: Vec<Node> = raw_fresh.into_iter().map(Room::tidy).take(MAX_NODES).collect();
                        if !fresh_complete || !tree_is_complete(&fresh_nodes) {
                            return Err("Could not re-read the entire window tree to check for password fields, so nothing was clicked. Look again.".into());
                        }
                        let mut fresh_addrs = win_before_spot.addresses.clone();
                        for a in fresh_nodes.iter().filter_map(|n| n.address.clone()) {
                            if !fresh_addrs.contains(&a) {
                                fresh_addrs.push(a);
                            }
                        }
                        let fresh_unaddressed = win_before_spot.unaddressed_web_area || has_unaddressed_web_area(&fresh_nodes);
                        let allowed_fresh = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        if own_window(&win_before_spot.title, &fresh_addrs) {
                            return Err(if allowed_fresh { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                        }
                        if let Some(why) = places::refused_window_checked(&app, &win_before_spot.title, &fresh_addrs, fresh_unaddressed) {
                            return Err(if allowed_fresh { why } else { UNALLOWED_WINDOW.into() });
                        }
                        for (idx, n) in fresh_nodes.iter().enumerate() {
                            let valid = desk.place(&n.handle).and_then(|p| p.frame).filter(|r| r[2] > 0 && r[3] > 0);
                            if n.secure() {
                                let Some(f) = valid else {
                                    return Err("A password field's bounds could not be read, so nothing was clicked. Look again.".into());
                                };
                                if point_in_rect(x, y, f) {
                                    return Err("Computer use never touches a password field.".into());
                                }
                            } else if idx > 0 && is_tree_clickable_role(&n.role) {
                                if let Some(f) = valid {
                                    if point_in_rect(x, y, f) {
                                        return Err("A control appeared at that spot in the tree after this card was shown; look again and use `click` instead of `click_at`.".into());
                                    }
                                }
                            }
                        }
                        // Verify the spot's masked pixels still match what the person approved on the card (ignoring
                        // thin blinking carets <= CARET_PX) immediately before `begin_mutation`.
                        let (cur_rgba, pic_nodes) = capture_masked_window_checked_on(desk.as_ref(), pid, win_idx, window_number, Some(&app))
                            .map_err(|_| "Could not verify the spot picture before clicking, so nothing was clicked. Look again.")?;
                        let after_state = match window_number {
                            Some(wid) => verify_window_state_not_refused(desk.as_ref(), &app, wid, || {
                                is_app_allowed_in(&state, clock.as_ref(), &app_key(&app))
                            })?,
                            None => win_before_spot.clone(),
                        };
                        let mut pic_addrs = after_state.addresses.clone();
                        for a in pic_nodes.iter().filter_map(|n| n.address.clone()) {
                            if !pic_addrs.contains(&a) {
                                pic_addrs.push(a);
                            }
                        }
                        let pic_unaddressed = after_state.unaddressed_web_area || has_unaddressed_web_area(&pic_nodes);
                        if own_window(&after_state.title, &pic_addrs) {
                            let allowed = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                            return Err(if allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                        }
                        if let Some(why) = places::refused_window_checked(&app, &after_state.title, &pic_addrs, pic_unaddressed) {
                            let allowed = is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                            return Err(if allowed { why } else { UNALLOWED_WINDOW.into() });
                        }
                        let cur_spot = cur_rgba
                            .crop(spot_crop)
                            .ok_or("The approved spot is no longer inside the window, so nothing was clicked. Look again.")?;
                        let cur_grid = capture::FrameGate::grid_rgba(&cur_spot.pixels, cur_spot.width as usize, cur_spot.height as usize);
                        let mut spot_gate = capture::FrameGate::default();
                        let _ = spot_gate.feed(&spot_grid, spot_size.0, spot_size.1);
                        if (cur_spot.width as i32, cur_spot.height as i32) != spot_size
                            || spot_gate.feed(&cur_grid, cur_spot.width as i32, cur_spot.height as i32).is_some_and(|r| !settle::is_caret_rect(r))
                        {
                            return Err("The spot changed after this card was shown, so nothing was clicked. Look again and ask again.".into());
                        }
                        // Re-check refused places, Accessibility, screen lock, and occlusion immediately before mutating.
                        window_of_on(desk.as_ref(), &app, &root_handle, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        front_not_own_on(desk.as_ref(), &app, || is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)))?;
                        if !desk.accessibility() {
                            return Err(NO_ACCESSIBILITY.into());
                        }
                        if desk.locked() {
                            return Err(LOCKED.into());
                        }
                        ensure_point_not_occluded(desk.as_ref(), pid, window_number, x, y)?;
                        gate.begin_mutation()?;
                        desk.click_at(pid, x, y)?;
                        let click_at_can_observe = click_at_allowed_before && is_app_allowed_in(&state, clock.as_ref(), &app_key(&app));
                        if !click_at_can_observe {
                            return Ok(format!("Clicked spot ({}, {}) in {} {}", x.round() as i64, y.round() as i64, app.name, no_look_observation_note(&app.name)));
                        }
                        let mut expired_during_poll = false;
                        let outcome = poll_outcome_after_action_on(desk.as_ref(), gate, |budget| {
                            if !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                                expired_during_poll = true;
                                return outcome::Outcome { changed: true, summary: String::new() };
                            }
                            let obs_after = window_index_for_number(desk.as_ref(), pid, window_number);
                            let after = obs_after.map(|w| observe_window_on_within(desk.as_ref(), pid, w, window_number, desk.screen(), budget)).unwrap_or_default();
                            outcome::evaluate_outcome(&ActionKind::ClickAt { point_pt: [x, y] }, &before, &after)
                        });
                        if expired_during_poll || !is_app_allowed_in(&state, clock.as_ref(), &app_key(&app)) {
                            return Ok(format!("Clicked spot ({}, {}) in {} {}", x.round() as i64, y.round() as i64, app.name, no_look_observation_note(&app.name)));
                        }
                        Ok(format!("Clicked spot ({}, {}) in {}. {}", x.round() as i64, y.round() as i64, app.name, outcome.summary))
                    })
                    .map_err(unclear_if_ambiguous)?;
                Ok(Reply::ok(text))
            }
        }
    }
}

fn validate_wait_until_args(args: &Value) -> Result<(Option<String>, Option<String>, u64), String> {
    let element = text_arg(args, "element").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let text = text_arg(args, "text").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if element.is_none() && text.is_none() {
        return Err("Name `element` or `text` (or both) to wait for.".into());
    }
    for s in element.iter().chain(text.iter()) {
        if s.chars().count() > SHOWN_CHARS || s.chars().any(format_char) {
            return Err("`element` and `text` must be at most 200 characters with no invisible formatting characters.".into());
        }
    }
    let timeout_ms = match args.get("timeout_ms") {
        None | Some(Value::Null) => 3_000,
        Some(v) => {
            let ms = v.as_u64().ok_or("`timeout_ms` must be a positive integer in milliseconds (up to 10000).")?;
            if !(100..=MAX_WAIT_UNTIL_MS).contains(&ms) {
                return Err(format!("`timeout_ms` must be between 100 and {MAX_WAIT_UNTIL_MS}."));
            }
            ms
        }
    };
    Ok((element, text, timeout_ms))
}

fn point_in_rect(x: f64, y: f64, r: [i64; 4]) -> bool {
    x >= r[0] as f64 && x < (r[0] + r[2]) as f64 && y >= r[1] as f64 && y < (r[1] + r[3]) as f64
}

/// Interactive leaf roles that MUST be clicked with `click { element_index }` rather than `click_at`.
fn is_tree_clickable_role(role: &str) -> bool {
    !matches!(
        role,
        "" | "AXWindow" | "AXApplication" | "AXGroup" | "AXScrollArea" | "AXWebArea" | "AXSplitGroup" | "AXToolbar" | "AXLayoutArea" | "AXSheet" | "AXDrawer" | "AXPopover" | "AXUnknown" | "AXImage"
    )
}

/// Sanitizes any text surfaced back to the agent (window titles, control labels, focused control names) by stripping
/// control and format characters, collapsing newlines/whitespace, hiding approval-link tokens, masking sensitive
/// numbers, and capping length to [`SHOWN_CHARS`].
pub(crate) fn sanitize_reply_text(s: &str) -> String {
    let cleaned = clean(s);
    let no_links = hide_links(&cleaned);
    let (masked, _) = privacy::mask_text(&no_links);
    let stripped: String = masked.chars().filter(|c| !c.is_control() || c.is_whitespace()).collect();
    let one = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= SHOWN_CHARS {
        one
    } else {
        format!("{}…", one.chars().take(SHOWN_CHARS - 1).collect::<String>())
    }
}

/// True only when `nodes` is non-empty and did not hit `MAX_NODES` or `MAX_DEPTH` truncation (required before sending
/// any picture so sensitive fields beyond the tree cut cannot leak unmasked).
fn tree_is_complete(nodes: &[Node]) -> bool {
    !nodes.is_empty() && nodes.len() < MAX_NODES && nodes.iter().all(|n| n.depth < MAX_DEPTH)
}

/// Single fail-closed occlusion rule: refuses a pointer action at `(x, y)` whenever the approved window number is
/// unknown, the topmost on-screen window at `(x, y)` cannot be determined, or another app/window covers `(x, y)`.
fn ensure_point_not_occluded(desk: &dyn Desk, pid: i32, window_number: Option<u32>, x: f64, y: f64) -> Result<(), String> {
    let Some(want_win) = window_number else {
        return Err("Computer use cannot tell which window is under that spot, so nothing was done. Look again.".into());
    };
    let Some((top_pid, top_win)) = desk.window_at_point(x, y) else {
        return Err("Another window is covering that spot (or the front window could not be verified), so nothing was done. Bring the approved window to the front and look again.".into());
    };
    if top_pid != pid || top_win != want_win {
        return Err("Another window is covering that spot, so nothing was done. Bring the approved window to the front and look again.".into());
    }
    Ok(())
}

/// Resolves the 0-based window index of `pid` whose window number equals `target_num`, using lightweight
/// [`Desk::window_numbers`] without walking any window's accessibility tree.
fn window_index_for_number(desk: &dyn Desk, pid: i32, target_num: Option<u32>) -> Option<usize> {
    let want = target_num?;
    let nums = desk.window_numbers(pid).ok()?;
    nums.into_iter().position(|n| n == Some(want))
}

/// Privacy-relevant fingerprint of one AX element used to bracket screenshot capture so any in-place change to
/// element identity, role/subrole/secure state, label, value, URL/address, or tree path fails closed.
#[derive(Clone, Debug, PartialEq, Eq)]
struct PrivacyNodeSnap {
    depth: usize,
    role: String,
    subrole: String,
    label: String,
    value: Option<String>,
    address: Option<String>,
    window: Option<u32>,
    path: Vec<usize>,
}

fn privacy_snapshot_of(desk: &dyn Desk, raw_nodes: &[Node]) -> (Vec<PrivacyNodeSnap>, Vec<Option<[i64; 4]>>) {
    let mut snaps = Vec::with_capacity(raw_nodes.len());
    let mut frames = Vec::with_capacity(raw_nodes.len());
    for n in raw_nodes {
        let place = desk.place(&n.handle);
        snaps.push(PrivacyNodeSnap {
            depth: n.depth,
            role: n.role.clone(),
            subrole: n.subrole.clone(),
            label: n.label.clone(),
            value: n.value.clone(),
            address: n.address.clone(),
            window: place.as_ref().and_then(|p| p.window),
            path: place.as_ref().map(|p| p.path.clone()).unwrap_or_default(),
        });
        frames.push(place.and_then(|p| p.frame));
    }
    (snaps, frames)
}

/// Captures a single window bound by its stable `CGWindowID` (`window_number`) and paints solid opaque rectangles over
/// every sensitive region (password fields, payment cards, bank accounts, national IDs, phone numbers, and `LINK_PATHS`
/// approval links in single or split elements and in Vision-recognized text/QR codes) against the LIVE tree and LIVE
/// element frames.
///
/// Fails closed if the window is Manut AI's own, locked, lacks permissions, lacks a stable window ID, mismatches the
/// bound window ID, is incomplete, has unreadable frames, shifts frames or changes any privacy-relevant AX node state
/// during capture, or if the Vision link check fails or takes longer than 1 second. Shared by `get_app_state { picture:
/// true }`, card previews, and the snapshot key (`snap.rs`).
#[cfg(any(target_os = "macos", test))]
pub(crate) fn capture_masked_window_on(
    desk: &dyn Desk,
    pid: i32,
    win_idx: usize,
    expected_window_number: Option<u32>,
) -> Result<(RgbaFrame, Vec<Node>), String> {
    capture_masked_window_checked_on(desk, pid, win_idx, expected_window_number, None)
}

fn capture_masked_window_checked_on(
    desk: &dyn Desk,
    pid: i32,
    win_idx: usize,
    expected_window_number: Option<u32>,
    check_places: Option<&App>,
) -> Result<(RgbaFrame, Vec<Node>), String> {
    if !desk.accessibility() {
        return Err(NO_ACCESSIBILITY.into());
    }
    if desk.locked() {
        return Err(LOCKED.into());
    }
    if !desk.screen() {
        return Err("macOS has not given Manut AI Screen capture. The person can turn it on in Settings › Computer.".into());
    }
    if let Some(wid) = expected_window_number {
        if let Ok(nums) = desk.window_numbers(pid) {
            if !nums.is_empty() && nums.get(win_idx).copied().flatten() != Some(wid) {
                return Err("the window changed identity before capturing the picture, so no picture was sent".into());
            }
        }
    }
    let (raw_nodes_all, pre_children_complete) = match expected_window_number {
        Some(wid) => desk.tree_checked_by_id(pid, wid)?,
        None => desk.tree_checked(pid, win_idx)?,
    };
    let raw_nodes: Vec<Node> = raw_nodes_all.into_iter().take(MAX_NODES).collect();
    let root = raw_nodes.first().ok_or("that window is no longer open")?;
    let root_win = desk.window_of(&root.handle).ok_or("that window is no longer open")?;
    let root_title = clean(&root_win.title);
    let root_addrs: Vec<String> = root_win.addresses.iter().map(|a| clean(a)).collect();
    if own_window(&root_title, &root_addrs) {
        return Err(OWN_PAGE.into());
    }
    if let Some(app) = check_places {
        if let Some(why) = places::refused_window_checked(app, &root_title, &root_addrs, root_win.unaddressed_web_area) {
            return Err(why);
        }
    }
    // Bind the walked AX tree to its single stable `CGWindowID` (`window_number`) BEFORE planning masks or capturing.
    let expected_wid = root_win
        .number
        .or_else(|| desk.place(&root.handle).and_then(|p| p.window))
        .ok_or("this window has no stable window number, so no picture was sent")?;
    if expected_window_number.is_some_and(|want| want != expected_wid) {
        return Err("the window changed identity before capturing the picture, so no picture was sent".into());
    }
    // Snapshot every privacy-relevant pre-capture AX attribute (role, subrole/secure state, label, raw value, address,
    // window ID, path, and frame) BEFORE mask planning or screenshot capture.
    let (privacy_before, frames_before) = privacy_snapshot_of(desk, &raw_nodes);
    if privacy_before.iter().any(|s| s.window.is_some_and(|w| w != expected_wid)) {
        return Err("the window changed identity while reading its tree, so no picture was sent".into());
    }
    // Track whether any raw `AXValue` held invisible format chars (`\p{Cf}`) before `Room::tidy` strips them: if so,
    // cleaned UTF-16 offsets would diverge from the live `AXValue`, so promote that node to whole-control painting.
    let mut raw_val_had_format: Vec<bool> = Vec::with_capacity(raw_nodes.len());
    let mut nodes: Vec<Node> = Vec::with_capacity(raw_nodes.len());
    for raw in raw_nodes {
        raw_val_had_format.push(raw.value.as_deref().is_some_and(|v| v.chars().any(format_char)));
        nodes.push(Room::tidy(raw));
    }
    let mut combined_addrs = root_addrs;
    for a in nodes.iter().filter_map(|n| n.address.clone()) {
        if !combined_addrs.contains(&a) {
            combined_addrs.push(a);
        }
    }
    if own_window(&root_title, &combined_addrs) {
        return Err(OWN_PAGE.into());
    }
    if let Some(app) = check_places {
        let unaddressed = root_win.unaddressed_web_area || has_unaddressed_web_area(&nodes);
        if let Some(why) = places::refused_window_checked(app, &root_title, &combined_addrs, unaddressed) {
            return Err(why);
        }
        if places::is_browser(app) && has_hidden_browser_tab(&nodes) {
            return Err("this browser window has a background tab whose title is hidden, so no picture of it was taken.".into());
        }
    }
    let complete = pre_children_complete && tree_is_complete(&nodes);
    let mut plan = privacy::mask_nodes_detailed(&mut nodes);
    // Promote any `link_lines` node whose live `AXValue` contained `\p{Cf}` format characters to `plan.whole`.
    let mut promoted = Vec::new();
    plan.link_lines.retain(|(idx, _)| {
        if raw_val_had_format.get(*idx).copied().unwrap_or(false) {
            promoted.push(*idx);
            false
        } else {
            true
        }
    });
    for idx in promoted {
        if !plan.whole.contains(&idx) {
            plan.whole.push(idx);
        }
    }
    plan.whole.sort_unstable();

    let query_link_lines = |nodes: &[Node], link_lines: &[(usize, Vec<(usize, usize)>)]| -> Vec<(usize, Option<Vec<[i64; 4]>>)> {
        let mut out = Vec::with_capacity(link_lines.len());
        for (idx, ranges) in link_lines {
            let mut rects = Vec::with_capacity(ranges.len());
            let mut all_ok = !ranges.is_empty();
            for &(start, len) in ranges {
                if let Some(r) = desk.text_bounds(&nodes[*idx].handle, start, len).filter(|r| r[2] > 0 && r[3] > 0) {
                    rects.push(r);
                } else {
                    all_ok = false;
                    break;
                }
            }
            out.push((*idx, all_ok.then_some(rects)));
        }
        out
    };

    let lines_before = query_link_lines(&nodes, &plan.link_lines);
    if !desk.accessibility() {
        return Err(NO_ACCESSIBILITY.into());
    }
    if desk.locked() {
        return Err(LOCKED.into());
    }
    // Capture strictly by the bound stable window ID (`expected_wid`) and verify the captured window ID matches.
    let (mut rgba, captured_wid) = desk
        .capture_rgba_by_number(pid, expected_wid)?
        .ok_or("the window picture could not be captured for masking.")?;
    if captured_wid != expected_wid {
        return Err("the captured window did not match the bound window identity, so no picture was sent".into());
    }
    // Re-read the bound window's live AX tree strictly by `expected_wid` AFTER capture to confirm window identity,
    // frames, and every privacy-relevant AX attribute stayed unchanged across capture.
    let (raw_after_all, post_children_complete) = desk
        .tree_checked_by_id(pid, expected_wid)
        .map_err(|_| "the bound window closed or changed identity while capturing the picture, so no picture was sent")?;
    let raw_after: Vec<Node> = raw_after_all.into_iter().take(MAX_NODES).collect();
    if !pre_children_complete || !post_children_complete {
        return Err("part of the window's controls could not be read, so sensitive fields could not be verified and no picture was sent".into());
    }
    let root_after = raw_after.first().ok_or("the bound window closed while capturing the picture, so no picture was sent")?;
    let root_win_after = desk
        .window_of(&root_after.handle)
        .ok_or("the bound window closed while capturing the picture, so no picture was sent")?;
    let root_after_wid = root_win_after
        .number
        .or_else(|| desk.place(&root_after.handle).and_then(|p| p.window));
    if root_after_wid != Some(expected_wid) {
        return Err("the bound window changed identity while capturing the picture, so no picture was sent".into());
    }
    let root_title_after = clean(&root_win_after.title);
    let mut root_addrs_after: Vec<String> = root_win_after.addresses.iter().map(|a| clean(a)).collect();
    for a in raw_after.iter().filter_map(|n| n.address.as_deref()).map(clean) {
        if !a.trim().is_empty() && !root_addrs_after.contains(&a) {
            root_addrs_after.push(a);
        }
    }
    if own_window(&root_title_after, &root_addrs_after) {
        return Err(OWN_PAGE.into());
    }
    if let Some(app) = check_places {
        let after_unaddressed = root_win_after.unaddressed_web_area || has_unaddressed_web_area(&raw_after);
        if let Some(why) = places::refused_window_checked(app, &root_title_after, &root_addrs_after, after_unaddressed) {
            return Err(why);
        }
    }
    let (privacy_after, frames_after) = privacy_snapshot_of(desk, &raw_after);
    if frames_after != frames_before {
        return Err("the window moved while capturing the picture, so sensitive fields could not be aligned and no picture was sent".into());
    }
    if privacy_after != privacy_before {
        return Err("the window contents changed while capturing the picture, so sensitive fields could not be verified and no picture was sent".into());
    }
    // Re-query `AXBoundsForRange` after capture so an internal scroll inside a fixed-frame `AXTextArea` mid-capture
    // falls back to painting the whole control instead of painting the wrong scrolled line.
    let lines_after = query_link_lines(&nodes, &plan.link_lines);
    let resolved_lines: Vec<(usize, Option<Vec<[i64; 4]>>)> = lines_before
        .into_iter()
        .zip(lines_after)
        .map(|((idx, before), (_, after))| (idx, if before == after { after } else { None }))
        .collect();
    // Second net: run Apple Vision text & barcode recognition BEFORE painting AX masks so partial AX masks can never
    // obscure a link's path prefix from Vision. Fails closed if Vision cannot run or takes longer than 1 second.
    let vision_rects = desk.scan_picture_links(&rgba, super::vision::VISION_TIMEOUT)?;
    let focus = focus_on(desk, pid);
    privacy::paint_sensitive_regions_with_plan(&mut rgba, &nodes, &frames_after, focus.as_ref(), &plan, &resolved_lines, &vision_rects, complete)?;
    Ok((rgba, nodes))
}

/// Waits for window `window` (bound by `window_number` when known) of `app` to settle locally (capped at 2s; instant
/// virtual clock on `Stand`), verifying refused-place rules before and after each frame capture so a reordered or
/// newly navigated refused window is never captured.
fn settle_window_on<A: Fn() -> bool>(
    desk: &dyn Desk,
    app: &App,
    window_number: Option<u32>,
    window: usize,
    should_abort: A,
) -> SettleOutcome {
    let capture_frame = |budget: Duration| -> Option<RgbaFrame> {
        match window_number {
            Some(wid) => {
                verify_window_state_not_refused(desk, app, wid, || false).ok()?;
                let (frame, captured_wid) = desk.capture_rgba_by_number_within(app.pid, wid, budget).ok().flatten()?;
                if captured_wid != wid {
                    return None;
                }
                verify_window_state_not_refused(desk, app, wid, || false).ok()?;
                Some(frame)
            }
            None => {
                let before = desk.window_state(app.pid, window).ok()?;
                let title = clean(&before.title);
                let addrs: Vec<String> = before.addresses.into_iter().map(|a| clean(&a)).collect();
                if own_window(&title, &addrs)
                    || places::refused_window_checked(app, &title, &addrs, before.unaddressed_web_area).is_some()
                {
                    return None;
                }
                let frame = desk.capture_rgba_within(app.pid, window, budget).ok().flatten()?;
                let after = desk.window_state(app.pid, window).ok()?;
                let title_after = clean(&after.title);
                let addrs_after: Vec<String> = after.addresses.into_iter().map(|a| clean(&a)).collect();
                if own_window(&title_after, &addrs_after)
                    || places::refused_window_checked(app, &title_after, &addrs_after, after.unaddressed_web_area).is_some()
                {
                    return None;
                }
                Some(frame)
            }
        }
    };
    if desk.fast_clock() {
        let clock = std::cell::Cell::new(0u64);
        return settle::wait_for_calm_with_clock(
            capture_frame,
            should_abort,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            settle::QUIET_MS,
            settle::MAX_SETTLE_MS,
            settle::POLL_MS,
        );
    }
    settle::wait_for_calm(capture_frame, should_abort)
}

/// Maximum time to wait for a target app to come forward after Manut activates it for a key press.
const ACTIVATE_TIMEOUT: Duration = Duration::from_millis(500);
const ACTIVATE_POLL: Duration = Duration::from_millis(20);
const ACTIVATE_FAST_TICKS: usize = 25;

/// Brings `pid` to the front ONLY from Manut AI (`front == Some(own_pid)`), refusing immediately if the person has
/// moved on to a third app, and waiting at most half a second for `pid` to become active. Drops its `SelfActivateGuard`
/// before returning (setting a short grace window only on `Ok`, clearing immediately on error/abort).
fn ensure_target_active_for_key_on(
    desk: &dyn Desk,
    gate: &stop::MutationGate,
    pid: i32,
    app_name: &str,
) -> Result<(), String> {
    if gate.is_aborted() {
        return Err(gate.abort_reason());
    }
    let own = desk.own_pid();
    let front = desk.front();
    if front == Some(pid) {
        return Ok(());
    }
    if front != Some(own) {
        return Err("Another app is in front now, so the key was not pressed. Look again and ask again.".into());
    }
    let mut guard = gate.begin_self_activate(pid);
    if gate.is_aborted() {
        return Err(gate.abort_reason());
    }
    desk.activate(pid)?;
    if gate.is_aborted() {
        return Err(gate.abort_reason());
    }
    if desk.front() == Some(pid) {
        guard.mark_succeeded();
        return Ok(());
    }
    if desk.fast_clock() {
        for _ in 0..ACTIVATE_FAST_TICKS {
            if gate.is_aborted() {
                return Err(gate.abort_reason());
            }
            let cur = desk.front();
            if cur == Some(pid) {
                guard.mark_succeeded();
                return Ok(());
            }
            if cur.is_some_and(|p| p != pid && p != own) {
                return Err("You switched to another app, so the key was not pressed. Look again and ask again.".into());
            }
        }
        return Err(format!("{app_name} did not come to the front within half a second, so the key was not pressed."));
    }
    let start = Instant::now();
    while !gate.is_aborted() && start.elapsed() < ACTIVATE_TIMEOUT {
        let cur = desk.front();
        if cur == Some(pid) {
            guard.mark_succeeded();
            return Ok(());
        }
        if cur.is_some_and(|p| p != pid && p != own) {
            return Err("You switched to another app, so the key was not pressed. Look again and ask again.".into());
        }
        let rem = ACTIVATE_TIMEOUT.saturating_sub(start.elapsed());
        if rem.is_zero() {
            break;
        }
        std::thread::sleep(rem.min(ACTIVATE_POLL));
    }
    if gate.is_aborted() {
        return Err(gate.abort_reason());
    }
    if desk.front() == Some(pid) {
        guard.mark_succeeded();
        Ok(())
    } else {
        Err(format!("{app_name} did not come to the front within half a second, so the key was not pressed."))
    }
}

/// Observes the target window after an action using ONE authoritative `desk.window_numbers(pid)` enumeration: when the
/// window was open before the action and that single successful enumeration confirms the window number is absent,
/// reports `window_closed = true`. Enumeration errors stay unknown (`Observation::default()`), never closed.
fn observe_after_window_on(desk: &dyn Desk, pid: i32, window_number: Option<u32>, had_before: bool, with_frame: bool, frame_budget: Duration) -> Observation {
    if let Some(target) = window_number {
        match desk.window_numbers(pid) {
            Ok(nums) => {
                if let Some(w) = nums.iter().position(|n| *n == Some(target)) {
                    return observe_window_on_within(desk, pid, w, Some(target), with_frame, frame_budget);
                }
                if had_before {
                    return Observation { window_closed: true, ..Default::default() };
                }
                return Observation::default();
            }
            Err(_) => return Observation::default(),
        }
    }
    if let Some(w) = window_index_for_number(desk, pid, window_number) {
        return observe_window_on_within(desk, pid, w, window_number, with_frame, frame_budget);
    }
    Observation::default()
}

/// Maximum time to watch for a post-action change after any mutating action (including observation work).
const AFTER_ACTION_TIMEOUT: Duration = Duration::from_secs(1);
const AFTER_ACTION_POLL: Duration = Duration::from_millis(80);
const AFTER_ACTION_FAST_TICKS: usize = 5;

/// Polls `probe` for up to 1 second starting BEFORE the first probe (or `AFTER_ACTION_FAST_TICKS` instant iterations on
/// `fast_clock()`), passing the remaining time budget into each probe and returning immediately once `Outcome::changed`
/// is true or Stop/TakeOver aborts the action.
fn poll_outcome_after_action_on<F>(desk: &dyn Desk, gate: &stop::MutationGate, mut probe: F) -> outcome::Outcome
where
    F: FnMut(Duration) -> outcome::Outcome,
{
    let start = Instant::now();
    let mut last = probe(AFTER_ACTION_TIMEOUT);
    if last.changed || gate.is_aborted() {
        return last;
    }
    if desk.fast_clock() {
        for _ in 0..AFTER_ACTION_FAST_TICKS {
            if gate.is_aborted() {
                break;
            }
            last = probe(AFTER_ACTION_TIMEOUT);
            if last.changed {
                return last;
            }
        }
        return last;
    }
    while !gate.is_aborted() {
        let rem = AFTER_ACTION_TIMEOUT.saturating_sub(start.elapsed());
        if rem.is_zero() {
            break;
        }
        std::thread::sleep(rem.min(AFTER_ACTION_POLL));
        if gate.is_aborted() {
            break;
        }
        let probe_budget = AFTER_ACTION_TIMEOUT.saturating_sub(start.elapsed());
        if probe_budget.is_zero() {
            break;
        }
        last = probe(probe_budget);
        if last.changed {
            return last;
        }
    }
    last
}

/// Captures a lightweight, privacy-masked [`Observation`] of window `window` of `pid` for before/after outcome diffing.
fn observe_window_on(desk: &dyn Desk, pid: i32, window: usize, expected_wid: Option<u32>, with_frame: bool) -> Observation {
    observe_window_on_within(desk, pid, window, expected_wid, with_frame, AFTER_ACTION_TIMEOUT)
}

/// True when any `AXWebArea` node in `nodes` omitted a verified external HTTP/HTTPS origin.
fn has_unaddressed_web_area(nodes: &[Node]) -> bool {
    nodes
        .iter()
        .any(|n| n.role == "AXWebArea" && !n.address.as_deref().is_some_and(places::is_verified_web_origin))
}

/// True when `text` (a browser tab's label, descendant text, or value) names Manut AI or a listed refused place,
/// either by title or by bare hostname/URL (e.g., `seller.shopee.co.th`, `scb.co.th`, `checkout.stripe.com`).
fn is_hidden_tab_text(text: &str) -> bool {
    let cleaned = clean(text);
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return false;
    }
    if own_window(trimmed, &[])
        || own_address(trimmed)
        || places::refused_title(trimmed).is_some()
        || places::refused_address(trimmed).is_some()
    {
        return true;
    }
    for raw_tok in trimmed.split_whitespace() {
        let tok = raw_tok.trim_matches(|c: char| matches!(c, '(' | ')' | '[' | ']' | '{' | '}' | '<' | '>' | ',' | '"' | '\'' | '…' | ':' | ';' | '-' | '|' | '•'));
        if tok.contains('.') && (own_address(tok) || places::refused_address(tok).is_some()) {
            return true;
        }
    }
    false
}

fn node_matches_hidden_tab(n: &Node) -> bool {
    is_hidden_tab_text(&n.label) || n.value.as_deref().is_some_and(is_hidden_tab_text)
}

fn tab_subtree_end(nodes: &[Node], tab_idx: usize) -> usize {
    let tab_depth = nodes[tab_idx].depth;
    let mut end = tab_idx + 1;
    while end < nodes.len() && nodes[end].depth > tab_depth {
        end += 1;
    }
    end
}

/// Returns true if any background browser tab (or any of its descendant `AXStaticText` / close-button nodes) in
/// `nodes` matches Manut AI or a listed refused place by title or hostname/URL.
fn has_hidden_browser_tab(nodes: &[Node]) -> bool {
    let mut i = 0;
    while i < nodes.len() {
        let is_tab = nodes[i].role == "AXTab" || nodes[i].subrole == "AXTabButton";
        if is_tab {
            let end = tab_subtree_end(nodes, i);
            if nodes[i..end].iter().any(node_matches_hidden_tab) {
                return true;
            }
            i = end;
        } else {
            i += 1;
        }
    }
    false
}

/// Blanks titles and descendant labels (`depth > tab.depth`) of background browser tabs matching Manut AI or a listed
/// refused place (by title or hostname/URL), returning true if any tab was hidden.
fn blank_hidden_browser_tabs(nodes: &mut [Node]) -> bool {
    let mut blanked = false;
    let mut i = 0;
    while i < nodes.len() {
        let is_tab = nodes[i].role == "AXTab" || nodes[i].subrole == "AXTabButton";
        if is_tab {
            let end = tab_subtree_end(nodes, i);
            if nodes[i..end].iter().any(node_matches_hidden_tab) {
                for n in &mut nodes[i..end] {
                    n.label = "(not shown)".into();
                    n.value = None;
                }
                blanked = true;
            }
            i = end;
        } else {
            i += 1;
        }
    }
    blanked
}

/// Verifies window `wid` of `app` by stable ID via `Desk::window_state_by_id`, refusing if closed, incomplete,
/// Manut AI's own page, or a refused place. Evaluates `is_allowed` lazily after the probe and returns
/// `UNALLOWED_WINDOW` without naming the site when look permission is absent or expired.
fn verify_window_state_not_refused(
    desk: &dyn Desk,
    app: &App,
    wid: u32,
    is_allowed: impl FnOnce() -> bool,
) -> Result<Win, String> {
    let win = desk.window_state_by_id(app.pid, wid)?;
    let title = clean(&win.title);
    let addresses: Vec<String> = win.addresses.iter().map(|a| clean(a)).collect();
    if own_window(&title, &addresses) {
        return Err(if is_allowed() { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
    }
    if let Some(why) = places::refused_window_checked(app, &title, &addresses, win.unaddressed_web_area) {
        return Err(if is_allowed() { why } else { UNALLOWED_WINDOW.into() });
    }
    Ok(Win { number: win.number, title, addresses, unaddressed_web_area: win.unaddressed_web_area })
}

fn observe_window_on_within(
    desk: &dyn Desk,
    pid: i32,
    window: usize,
    expected_wid: Option<u32>,
    with_frame: bool,
    frame_budget: Duration,
) -> Observation {
    let Ok(app) = still_app_on(desk, pid) else {
        return Observation::default();
    };
    let Ok(win_state) = (match expected_wid {
        Some(id) => desk.window_state_by_id(pid, id),
        None => desk.window_state(pid, window),
    }) else {
        return Observation::default();
    };
    let raw_title = clean(&win_state.title);
    let mut state_addrs: Vec<String> = win_state.addresses.into_iter().map(|a| clean(&a)).collect();
    let mut unaddressed_web = win_state.unaddressed_web_area;
    // Check own_window and refused places BEFORE calling `desk.tree_checked*` so refused windows are never walked or captured.
    if own_window(&raw_title, &state_addrs)
        || places::refused_window_checked(&app, &raw_title, &state_addrs, unaddressed_web).is_some()
    {
        return Observation::default();
    }
    let Ok((list, complete)) = (match win_state.number {
        Some(id) => desk.tree_checked_by_id(pid, id),
        None => desk.tree_checked(pid, window),
    }) else {
        return Observation::default();
    };
    if !complete {
        return Observation::default();
    }
    let mut nodes: Vec<Node> = list.into_iter().map(Room::tidy).collect();
    nodes.truncate(MAX_NODES);
    unaddressed_web |= has_unaddressed_web_area(&nodes);
    for a in nodes.iter().filter_map(|n| n.address.clone()) {
        if !state_addrs.contains(&a) {
            state_addrs.push(a);
        }
    }
    if own_window(&raw_title, &state_addrs)
        || places::refused_window_checked(&app, &raw_title, &state_addrs, unaddressed_web).is_some()
    {
        return Observation::default();
    }
    let blanked_tab = if places::is_browser(&app) { blank_hidden_browser_tabs(&mut nodes) } else { false };
    let observed_win_num = win_state
        .number
        .or_else(|| nodes.first().and_then(|r| desk.window_of(&r.handle).and_then(|w| w.number).or_else(|| desk.place(&r.handle).and_then(|p| p.window))));
    let _ = privacy::mask_nodes(&mut nodes);
    let nodes = Some(nodes);
    let title = Some(sanitize_reply_text(&raw_title));
    // Verify focused window is not refused and never surface an unblanked hidden browser tab label in `Focus moved to …`.
    let mut focus = focus_on(desk, pid);
    if let Some(ref mut f) = focus {
        if own_window(&f.window.title, &f.window.addresses)
            || places::refused_window_checked(&app, &f.window.title, &f.window.addresses, f.window.unaddressed_web_area).is_some()
        {
            return Observation::default();
        }
        if places::is_browser(&app) {
            if let Some((ref mut ctrl, _)) = f.control {
                if node_matches_hidden_tab(ctrl) {
                    ctrl.label = "(not shown)".into();
                    ctrl.value = None;
                }
            }
        }
    }
    // Capture strictly by stable window ID and re-verify window state afterwards so a reorder/close race can never
    // diff against a refused window.
    let frame = if with_frame && !frame_budget.is_zero() && !blanked_tab {
        match observed_win_num {
            Some(wid) => {
                let captured = desk
                    .capture_rgba_by_number_within(pid, wid, frame_budget)
                    .ok()
                    .flatten()
                    .filter(|(_, captured_wid)| *captured_wid == wid)
                    .map(|(f, _)| f);
                if captured.is_some() && verify_window_state_not_refused(desk, &app, wid, || false).is_err() {
                    return Observation::default();
                }
                captured
            }
            None => None,
        }
    } else {
        None
    };
    Observation::from_masked(title, nodes.as_deref(), observed_win_num, focus.as_ref(), frame)
}

fn still_app_on(desk: &dyn Desk, pid: i32) -> Result<App, String> {
    let app = desk
        .apps()
        .into_iter()
        .map(|a| App { name: clean(&a.name), bundle: clean(&a.bundle), ..a })
        .find(|a| a.pid == pid)
        .ok_or("The app is no longer open, so nothing was done.")?;
    if let Some(why) = refused(&app, desk.own_pid()) {
        return Err(format!("Computer use never looks at or works {why}."));
    }
    if let Some(why) = places::refused_app(&app) {
        return Err(why);
    }
    Ok(app)
}

fn window_of_on(desk: &dyn Desk, app: &App, handle: &Handle, is_allowed: impl FnOnce() -> bool) -> Result<Win, String> {
    let w = desk.window_of(handle).ok_or(NO_WINDOW)?;
    let w = Win { title: clean(&w.title), addresses: w.addresses.iter().map(|a| clean(a)).collect(), ..w };
    if own_window(&w.title, &w.addresses) {
        return Err(if is_allowed() { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
    }
    if let Some(why) = places::refused_window_checked(app, &w.title, &w.addresses, w.unaddressed_web_area) {
        return Err(if is_allowed() { why } else { UNALLOWED_WINDOW.into() });
    }
    Ok(w)
}

fn tidy_focus_raw(f: Focus) -> Focus {
    let window = Win { title: clean(&f.window.title), addresses: f.window.addresses.iter().map(|a| clean(a)).collect(), ..f.window };
    Focus { window, control: f.control.map(|(n, p)| (Room::tidy(n), p)) }
}

fn focus_on(desk: &dyn Desk, pid: i32) -> Option<Focus> {
    let f = desk.focus(pid)?;
    f.window.number?;
    Some(tidy_focus_raw(f))
}

fn front_not_own_on(desk: &dyn Desk, app: &App, is_allowed: impl FnOnce() -> bool) -> Result<(), String> {
    let Some(f) = desk.focus(app.pid) else {
        return Err(NO_FOCUS.into());
    };
    let title = clean(&f.window.title);
    let addresses: Vec<String> = f.window.addresses.iter().map(|a| clean(a)).collect();
    if own_window(&title, &addresses) {
        return Err(if is_allowed() { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
    }
    if let Some(why) = places::refused_window_checked(app, &title, &addresses, f.window.unaddressed_web_area) {
        return Err(if is_allowed() { why } else { UNALLOWED_WINDOW.into() });
    }
    Ok(())
}

/// Adds explicit do-not-repeat guidance when a desk action timed out or returned an unclear outcome.
fn unclear_if_ambiguous(err: String) -> String {
    if err.contains("stopped by the person") || err.contains("person took over") || err.contains("the person said more") || err.contains("unclear") {
        return err;
    }
    if err.contains("may not have happened") || err.contains("did not answer in time") {
        return format!("{err} {UNCLEAR_GUIDANCE}");
    }
    err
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
        {"name": LOOK, "title": "Look at an app's window", "description": "Reads one window of an app as an accessibility tree of numbered elements (tree first; waits up to 2s for calm). Only returns a picture when picture is true, with password fields, card/bank/ID/phone numbers and approval links painted over. The first look at each app in a chat asks the person, and that permission lasts for up to 2 hours without use and 24 hours at most before asking again.",
         "inputSchema": {"type": "object", "properties": {"app": app, "window": {"type": "integer", "minimum": 1, "description": "The window's number from list_windows; the frontmost when left out."}, "picture": {"type": "boolean", "description": "Also return a masked picture of the window. Leave false unless the tree is not enough."}}, "required": ["app"]},
         "annotations": {"readOnlyHint": true}},
        {"name": WAIT_UNTIL, "title": "Wait for a control or text", "description": "Polls an allowed app's accessibility tree until a matching element or text appears (up to 10 seconds), matching only on masked text. The first look at each app in a chat asks the person, and that permission lasts for up to 2 hours without use and 24 hours at most before asking again.",
         "inputSchema": {"type": "object", "properties": {"app": app, "element": {"type": "string", "maxLength": SHOWN_CHARS, "description": "Control role or label text to wait for."}, "text": {"type": "string", "maxLength": SHOWN_CHARS, "description": "Visible window or control text to wait for."}, "window": {"type": "integer", "minimum": 1}, "timeout_ms": {"type": "integer", "minimum": 100, "maximum": MAX_WAIT_UNTIL_MS}}, "required": ["app"]},
         "annotations": {"readOnlyHint": true}},
        {"name": CLICK, "title": "Click a control", "description": "Presses one element from the latest get_app_state after the window is calm, then reports what changed. Asks the person first, every time.",
         "inputSchema": {"type": "object", "properties": {"app": app, "element_index": element}, "required": ["app", "element_index"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": SET, "title": "Replace or set a field", "description": "Puts text into one text field from the latest get_app_state. An empty field is typed into; a field that holds anything has all of it replaced by the text, and the person's card says so, how many characters it holds, and for a text area that bold, colours and links are lost. Asks the person first, every time. Never a password field.",
         "inputSchema": {"type": "object", "properties": {"app": app, "element_index": element, "value": {"type": "string", "maxLength": TEXT_CHARS}}, "required": ["app", "element_index", "value"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": TYPE_TEXT, "title": "Add text to the end of a field", "description": "Adds text to the end of one text field from the latest get_app_state by inserting at the end without replacing what it already holds or its formatting. Refuses if the field does not allow inserting (use set_value instead). Asks the person first, every time. Never a password field.",
         "inputSchema": {"type": "object", "properties": {"app": app, "element_index": element, "value": {"type": "string", "minLength": 1, "maxLength": TEXT_CHARS}}, "required": ["app", "element_index", "value"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": KEY, "title": "Press a key", "description": "Presses one key, with modifiers if any (\"Return\", \"Escape\", \"Cmd+S\"), in the control that has the keyboard in the app's focused window. A letter, digit or punctuation mark is the character the key types on the Mac's keyboard layout. Asks the person first, every time. Shortcuts that quit, log out, lock the screen, force quit or empty the Trash are never sent, on any layout.",
         "inputSchema": {"type": "object", "properties": {"app": app, "key": {"type": "string"}}, "required": ["app", "key"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": MENU, "title": "Choose a menu item", "description": "Chooses one item from the app's menu bar by its path of titles, such as [\"File\", \"Save…\"]. Asks the person first, every time. Never the Apple menu.",
         "inputSchema": {"type": "object", "properties": {"app": app, "menu": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": MENU_DEPTH}}, "required": ["app", "menu"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": SCROLL, "title": "Scroll a window or control", "description": "Scrolls up, down, left or right in the window (or on a named element) and reports whether content moved. Asks the person first, every time.",
         "inputSchema": {"type": "object", "properties": {"app": app, "direction": {"type": "string", "enum": ["up", "down", "left", "right"]}, "amount": {"type": "integer", "minimum": 1, "maximum": MAX_SCROLL_AMOUNT}, "element_index": element}, "required": ["app", "direction"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": CLICK_AT, "title": "Click a spot not in the tree", "description": "Clicks global Quartz screen coordinates (x, y) inside the looked window ONLY for a control that does not appear in the accessibility tree. Always asks with a masked picture of the spot (requires Screen capture and readable frames), refuses if another window covers the spot or a tree control/password field is there, and refuses to click a moving window.",
         "inputSchema": {"type": "object", "properties": {"app": app, "x": {"type": "number"}, "y": {"type": "number"}}, "required": ["app", "x", "y"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
    ])
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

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
        assert_eq!(a.shown, Shown { act: "look", app: "TextEdit".into(), window: None, control: None, text: None, keys: None, menu: None, replaces: None, rich: None, brings_front: None, picture: None, risk: None });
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
        assert!(r.run(CLICK, &click).text.contains("changed after this card was shown"));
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
        let pic = r.run(LOOK, &args).image.expect("picture returned with Screen capture on");
        assert!(pic.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(r.run(LOOK, &json!({"app": "TextEdit"})).image, None);
        let s = Arc::new(Stand::new().no_screen());
        let r = Room::new(s.clone());
        let a = card(&r, LOOK, &args);
        r.answered(LOOK, &args, &a);
        let out = r.run(LOOK, &args);
        assert!(out.image.is_none() && out.text.contains("Screen capture"));
        assert!(!s.calls().iter().any(|c| c.starts_with("picture") || c.starts_with("capture")));
    }

    #[test]
    fn a_key_is_pressed_in_the_window_the_card_named_and_never_a_blocked_shortcut() {
        let (s, r) = room();
        let args = json!({"app": "TextEdit", "key": "cmd+s"});
        let a = card(&r, KEY, &args);
        assert_eq!(a.shown.title(), "Press Cmd+S in TextEdit?");
        assert_eq!(a.shown.lines(), "App: TextEdit\nWindow: Untitled\nKeys: Cmd+S\nTextEdit will be brought to the front.");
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
        let pic_b64 = a.shown.picture.as_deref().expect("click card should carry a masked control picture");
        assert!(pic_b64.starts_with("iVBORw0KGgo"), "expected valid PNG base64: {pic_b64}");
        assert!(s.calls().iter().any(|c| c == &format!("capture_wid {TEXTEDIT} {}", crate::computer::stand::window_number(TEXTEDIT, 0))));
        assert_eq!(serde_json::to_value(&a.shown).unwrap()["picture"], json!(pic_b64));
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
        assert!(!s.calls().iter().any(|c| c.starts_with("capture")));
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
        assert_eq!(serde_json::to_value(&a.shown).unwrap()["rich"], json!(true));
        assert!(a.shown.lines().contains("Bold, colours and links in it are lost."), "{}", a.shown.lines());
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
        assert_eq!(a.shown.lines(), "App: TextEdit\nWindow: Untitled\nControl: text field “Name”\nKeys: Return\nTextEdit will be brought to the front.");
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

    /// Lookalike letters from Cyrillic, Greek, Armenian, dotted/dotless Latin, or fullwidth ASCII cannot disguise an
    /// approval link, leave a split link token readable, or bypass Manut AI's own window/app/address refusals.
    #[test]
    fn lookalike_letters_cannot_expose_links_or_bypass_stopped_words() {
        // Approval links whose path or token contains Cyrillic, Greek, or fullwidth lookalikes are hidden whole.
        for text in [
            "https://app.manut.xyz/join/K37M9\u{0425}9H74",
            "https://app.manut.xyz/\u{0430}pprove/K37M9\u{0425}9H74",
            "https://app.manut.xyz/j\u{043E}in/S3cr3t",
            "https://app.manut.xyz/d\u{0435}lete/S3cr3t",
            "https://app.manut.xyz/\u{03B1}pprove/S3cr3t",
            "https://app.manut.xyz/\u{FF41}pprove/S3cr3t",
            "https://app.manut.xyz/%D0%B0pprove/K37M9%D0%A59H74",
            "https://app.manut.xyz/\u{FF05}61pprove/S3cr3t",
            "\u{FF05}\u{FF12}\u{FF26}approve\u{FF05}\u{FF12}\u{FF26}S3cr3t",
            "https://app.manut.xyz/%EF%BC%8561pprove/S3cr3t",
            "https://app.manut.xyz\u{2044}approve\u{2215}\u{212A}37M9\u{2169}9H74",
            "https://app.manut.xyz/\u{1D41A}\u{1D429}\u{1D429}\u{1D42B}\u{1D428}\u{1D42F}\u{1D41E}/S3cr3t",
            "https://app.manut.xyz/app%E2%80%8Brove/S3cr3t",
            "https://app.manut.xyz/approve/S3c\u{200B}r3t",
            r"https://app.manut.xyz/\u0430pprove/S3cr3t",
            "https://app.manut.xyz/&#x0430;pprove/S3cr3t",
        ] {
            let out = hide_links(&format!("Open {text} now"));
            assert!(!out.contains("K37M9") && !out.contains("37M9") && !out.contains("9H74") && !out.contains("S3cr3t") && !out.contains("r3t"), "{text} -> {out}");
            assert!(out.contains('…') && out.starts_with("Open ") && out.ends_with(" now"), "{text} -> {out}");
            let spans = link_full_spans(text);
            assert_eq!(spans.len(), 1, "{text} -> {spans:?}");
            assert_eq!(spans[0].1, text.len(), "full span must reach end of token for {text}: {spans:?}");
        }
        // Multi-byte lookalikes at start/end, format chars, invalid UTF-8 percent-escapes, empty/bare paths, and trailing Thai stay safe.
        assert_eq!(hide_links("/approve/\u{200B}S3cr3t"), "/approve/\u{200B}…");
        assert_eq!(hide_links("/approve/\u{0425}9H74"), "/approve/…");
        assert_eq!(hide_links("/approve/abc\u{0425}"), "/approve/…");
        assert_eq!(hide_links("/approve/abcไทย"), "/approve/…ไทย");
        assert_eq!(hide_links("/approve/abc\u{0425}ไทย"), "/approve/…ไทย");
        assert_eq!(hide_links("/approve/abc%D0%A5ไทย"), "/approve/…ไทย");
        assert_eq!(hide_links("/approve/abc%D0def"), "/approve/…");
        assert_eq!(hide_links("/approve/a%FF%FEb"), "/approve/…");
        assert_eq!(hide_links(""), "");
        assert_eq!(hide_links("/\u{0430}pprove/"), "/\u{0430}pprove/");
        // Ordinary non-Latin prose and near misses stay untouched.
        for plain in ["Привет мир", "สวัสดีครับ", "/\u{0430}pproved/S3cr3t", "approve \u{0425}9H74"] {
            assert_eq!(hide_links(plain), plain, "{plain}");
        }
        // Stopped titles, app names, bundles, terminals, and addresses still match with lookalike letters.
        for title in [
            "M\u{0430}nut AI",
            "M\u{0410}NUT AI",
            "\u{0391}pprove a reply",
            "J\u{043E}in a workspace",
            "D\u{0435}lete your shop's data",
            "\u{FF2D}\u{FF41}\u{FF4E}\u{FF55}\u{FF54} AI",
            "\u{1D40C}\u{1D41A}\u{1D427}\u{1D42E}\u{1D42D} \u{1D400}\u{1D408}",
        ] {
            assert!(own_window(title, &[]), "{title}");
        }
        for addr in [
            "https://m\u{0430}nut.xyz/",
            "https://M\u{0410}NUT.XYZ/app",
            "https://m%D0%B0nut.xyz/",
            "https://manut.xyz\u{2044}account",
            "https://a\u{2044}b@manut.xyz/",
            "https://a\u{2215}b@manut.xyz/",
            "\u{2044}approve\u{2044}tok",
            "https://example.com/\u{0430}pprove/tok",
            "https://example.com/\u{FF0F}\u{0430}pprove/tok",
            "https://example.com/%EF%BC%8561pprove/tok",
            "https://example.com\u{2044}approve\u{2215}tok",
            "https://example.com%E2%81%84approve%E2%88%95tok",
            "https://example.com/j\u{03BF}in/tok",
        ] {
            assert!(own_address(addr), "{addr}");
        }
        assert!(super::refused(&App { pid: 999, name: "M\u{0430}nut AI".into(), bundle: "com.other.app".into(), path: "/Applications/Other.app/Contents/MacOS/Other".into(), mine: true }, 1).is_some());
        assert!(super::refused(&App { pid: 999, name: "Other".into(), bundle: "xyz\u{3002}m\u{0430}nut\u{3002}desktop".into(), path: "/Applications/Other.app/Contents/MacOS/Other".into(), mine: true }, 1).is_some());
        assert!(super::refused(&App { pid: 999, name: "Other".into(), bundle: "com.other.app".into(), path: "/usr/local/bin/m\u{0430}nut".into(), mine: true }, 1).is_some());
        assert!(super::refused(&App { pid: 999, name: "Keychain".into(), bundle: "com.\u{0430}pple.\u{212A}eychainaccess".into(), path: "/Applications/Other.app/Contents/MacOS/Other".into(), mine: true }, 1).is_some());
        assert!(is_key_refused_terminal("com\u{3002}\u{0430}pple\u{3002}terminal", ""));
        assert!(apple_menu("\u{0410}pple"));
        let (s, r) = room();
        assert_eq!(blocked_menu_item_on(s.as_ref(), TEXTEDIT, &["File".into(), "Qu\u{0456}t TextEdit".into()]), Some("quit the app"));
        assert_eq!(blocked_menu_item_on(s.as_ref(), TEXTEDIT, &["File".into(), "\u{051A}uit TextEdit".into()]), Some("quit the app"));
        assert_eq!(blocked_menu_item_on(s.as_ref(), TEXTEDIT, &["File".into(), "\u{1D410}\u{1D42E}\u{1D422}\u{1D42D}".into()]), Some("quit the app"));
        assert_eq!(blocked_menu_item_on(s.as_ref(), TEXTEDIT, &["W\u{0456}ndow".into(), "Qu\u{0456}t".into()]), Some("quit the app"));
        // KEY ask and Target::Key run refuse a chord bound to a lookalike blocked menu item even when duplicate paths skip Menu conversion.
        let key_args = json!({"app": "TextEdit", "key": "Cmd+K"});
        let ask_key = card(&r, KEY, &key_args);
        r.answered(KEY, &key_args, &ask_key);
        let lookalike_quit = MenuShortcut {
            path: vec!["File".into(), "Qu\u{0456}t TextEdit".into()],
            enabled: true,
            cmd_char: Some("K".into()),
            virtual_key: None,
            modifiers: 0,
        };
        s.set_menu_shortcuts(TEXTEDIT, vec![lookalike_quit.clone(), lookalike_quit]);
        assert!(r.run(KEY, &key_args).error);
        assert!(s.acts().is_empty());
        assert!(matches!(r.ask(KEY, &key_args), Decision::Refuse(_)));
        assert!(!own_window("Shopee Seller Centre", &[]));
        assert!(!own_address("https://evilm\u{0430}nut.xyz/"));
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
        assert!(link_secret_spans("").is_empty());
        assert!(link_secret_spans("/approve/").is_empty());
        assert_eq!(link_secret_spans("/approve/secret-token-123").len(), 1);
    }

    /// A yes given before a stop cannot be spent after it, even after a fresh turn starts, and a late answer to an ask
    /// made before a stop records no yes either.
    #[test]
    fn a_yes_given_before_a_stop_cannot_be_spent_after_it() {
        let (s, r) = room();
        look(&r, "TextEdit");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a1 = card(&r, CLICK, &click);
        let a2 = card(&r, CLICK, &click);
        assert!(r.answered(CLICK, &click, &a1));
        let before = r.run_number();
        assert_eq!(r.stop(), before + 1);
        assert!(s.calls().contains(&"release_held".to_string()));
        // Immediate attempt after stop says "stopped by the person" and does nothing.
        let out = r.run(CLICK, &click);
        assert!(out.error && out.text.contains("stopped by the person"), "{}", out.text);
        // A late answer for an ask created before the stop is rejected.
        assert!(!r.answered(CLICK, &click, &a2));
        // Even after a fresh turn starts and looks again, the yes from before the stop is gone.
        r.begin_turn();
        look(&r, "TextEdit");
        let after = r.run(CLICK, &click);
        assert_eq!(after.text, NO_YES);
        assert!(s.acts().is_empty());
    }

    /// After take over (pause), the first call must be a look: any action before a look is refused. Working in another
    /// app never pauses a background job.
    #[test]
    fn after_take_over_first_call_must_be_a_look_and_other_apps_do_not_pause() {
        use crate::computer::stop::{Decision as InputDecision, InputArbiter, UserEvent, UserEventKind};
        let (s, r) = room();
        look(&r, "TextEdit");
        let mut arbiter = InputArbiter::new();
        // Working in another app (in_worked_window = false) while TextEdit runs in background does not pause.
        let other = UserEvent { kind: UserEventKind::KeyDown { escape: false }, tag: 0, t: 1.0, in_worked_window: false };
        assert_eq!(r.observe_input(&mut arbiter, other), InputDecision::Ignore);
        // Pressing a key in the worked window pauses and raises the run number.
        let in_win = UserEvent { kind: UserEventKind::KeyDown { escape: false }, tag: 0, t: 2.0, in_worked_window: true };
        assert_eq!(r.observe_input(&mut arbiter, in_win), InputDecision::Pause);
        // Any write action (even press_key or choose_menu_item, which do not need an element index) is refused before a look.
        assert!(refused(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"})).contains("look"));
        assert!(refused(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Save…"]})).contains("look"));
        assert!(r.run(KEY, &json!({"app": "TextEdit", "key": "Cmd+S"})).text.contains("look"));
        // Calling get_app_state clears the pause so actions can be asked again.
        assert!(!look(&r, "TextEdit").error);
        // Three pointer moves within 0.25s while holding the real pointer pause; while not holding it, they do not.
        for t in [3.0, 3.05, 3.1] {
            let mv = UserEvent { kind: UserEventKind::MouseMove, tag: 0, t, in_worked_window: false };
            assert_eq!(r.observe_input(&mut arbiter, mv), InputDecision::Ignore);
        }
        r.control.set_holds_pointer(true);
        assert_eq!(r.observe_input(&mut arbiter, UserEvent { kind: UserEventKind::MouseMove, tag: 0, t: 4.0, in_worked_window: false }), InputDecision::Ignore);
        assert_eq!(r.observe_input(&mut arbiter, UserEvent { kind: UserEventKind::MouseMove, tag: 0, t: 4.05, in_worked_window: false }), InputDecision::Ignore);
        assert_eq!(r.observe_input(&mut arbiter, UserEvent { kind: UserEventKind::MouseMove, tag: 0, t: 4.1, in_worked_window: false }), InputDecision::Pause);
        assert!(!look(&r, "TextEdit").error);
        let key_args = json!({"app": "TextEdit", "key": "Cmd+S"});
        let a = card(&r, KEY, &key_args);
        assert!(r.answered(KEY, &key_args, &a));
        assert!(!r.run(KEY, &key_args).error);
        assert_eq!(s.acts().len(), 1);
    }

    /// Manut's own Escape sent to an app is tagged and never stops the job, whereas the person's Esc twice stops it.
    #[test]
    fn manuts_own_escape_does_not_stop_the_job() {
        use crate::computer::stop::{Decision as InputDecision, InputArbiter, UserEvent, UserEventKind, EVENT_TAG};
        let (s, r) = room();
        look(&r, "TextEdit");
        let mut arbiter = InputArbiter::new();
        let esc = json!({"app": "TextEdit", "key": "Escape"});
        let a = card(&r, KEY, &esc);
        assert!(r.answered(KEY, &esc, &a));
        assert!(!r.run(KEY, &esc).error);
        // Two tagged Escape events (Manut's own) within 0.1s are ignored.
        for t in [1.0, 1.1] {
            let ev = UserEvent { kind: UserEventKind::KeyDown { escape: true }, tag: EVENT_TAG, t, in_worked_window: true };
            assert_eq!(r.observe_input(&mut arbiter, ev), InputDecision::Ignore);
        }
        // Job can still proceed cleanly.
        let a2 = card(&r, KEY, &esc);
        assert!(r.answered(KEY, &esc, &a2));
        assert!(!r.run(KEY, &esc).error);
        assert_eq!(s.acts().len(), 2);
        // Two untagged Escape events (the person's) stop it immediately.
        assert_eq!(r.observe_input(&mut arbiter, UserEvent { kind: UserEventKind::KeyDown { escape: true }, tag: 0, t: 2.0, in_worked_window: false }), InputDecision::Ignore);
        assert_eq!(r.observe_input(&mut arbiter, UserEvent { kind: UserEventKind::KeyDown { escape: true }, tag: 0, t: 2.4, in_worked_window: false }), InputDecision::KillAll);
        assert!(r.run(LIST, &json!({})).text.contains("stopped by the person"));
    }

    /// Redirect finishes the action in hand, raises the run number, and answers the next call with "the person said more".
    #[test]
    fn redirect_finishes_action_in_hand_and_answers_next_call_with_person_said_more() {
        use std::sync::Condvar;
        let (s, r) = room();
        let r = Arc::new(r);
        look(&r, "TextEdit");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a = card(&r, CLICK, &click);
        assert!(r.answered(CLICK, &click, &a));

        let entered = Arc::new((Mutex::new(false), Condvar::new()));
        let finish = Arc::new((Mutex::new(false), Condvar::new()));
        let entered_h = Arc::clone(&entered);
        let finish_h = Arc::clone(&finish);
        s.on_press(Some(Arc::new(move || {
            {
                let mut e = entered_h.0.lock().unwrap();
                *e = true;
                entered_h.1.notify_all();
            }
            let mut f = finish_h.0.lock().unwrap();
            while !*f {
                f = finish_h.1.wait(f).unwrap();
            }
            Ok(())
        })));

        let r_run = Arc::clone(&r);
        let click_run = click.clone();
        let worker = std::thread::spawn(move || r_run.run(CLICK, &click_run));

        {
            let mut e = entered.0.lock().unwrap();
            while !*e {
                e = entered.1.wait(e).unwrap();
            }
        }
        // New message arrives while the click is in hand: redirect raises run number, lets the click finish.
        r.redirect();
        *finish.0.lock().unwrap() = true;
        finish.1.notify_all();
        let finished = worker.join().unwrap();
        assert!(!finished.error, "action in hand should finish: {}", finished.text);
        // Next call tells the agent "the person said more" once, and then follow-up calls work after reading it.
        let next = r.run(LOOK, &json!({"app": "TextEdit"}));
        assert!(next.error && next.text.contains("the person said more"), "{}", next.text);
        assert!(matches!(r.ask(LIST, &json!({})), Decision::Free));
    }

    /// An unclear action result (timeout or mismatch) is never repeated by Room and explicitly says it is unclear.
    #[test]
    fn unclear_action_result_is_never_repeated_and_says_unclear() {
        let (s, r) = room();
        look(&r, "TextEdit");
        s.on_press(Some(Arc::new(|| Err("The app did not answer in time, so the click may not have happened.".into()))));
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a = card(&r, CLICK, &click);
        assert!(r.answered(CLICK, &click, &a));
        let out = r.run(CLICK, &click);
        assert!(out.error && out.text.contains("unclear"), "{}", out.text);
        assert_eq!(s.acts().len(), 1, "room must never repeat an unclear action by itself");
        // And the yes was spent, so it cannot run again without asking.
        assert_eq!(r.run(CLICK, &click).text, NO_YES);
    }

    /// A stop is felt within one second with a slow fake desk through Room::run, and tells the agent whether the
    /// in-flight click took effect is unclear.
    #[test]
    fn stop_is_felt_within_one_second_with_a_slow_fake_desk_in_room() {
        use std::sync::Condvar;
        let (s, r) = room();
        let r = Arc::new(r);
        look(&r, "TextEdit");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a = card(&r, CLICK, &click);
        assert!(r.answered(CLICK, &click, &a));

        let entered = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let entered_h = Arc::clone(&entered);
        let release_h = Arc::clone(&release);
        s.on_press(Some(Arc::new(move || {
            {
                let mut e = entered_h.0.lock().unwrap();
                *e = true;
                entered_h.1.notify_all();
            }
            let done = release_h.0.lock().unwrap();
            let _ = release_h.1.wait_timeout_while(done, Duration::from_secs(5), |d| !*d);
            Ok(())
        })));

        let r_run = Arc::clone(&r);
        let click_run = click.clone();
        let worker = std::thread::spawn(move || r_run.run(CLICK, &click_run));
        {
            let mut e = entered.0.lock().unwrap();
            while !*e {
                e = entered.1.wait(e).unwrap();
            }
        }
        let t0 = Instant::now();
        r.stop();
        let out = worker.join().unwrap();
        assert!(t0.elapsed() < Duration::from_secs(1), "stop took {:?}", t0.elapsed());
        assert!(out.error && out.text.contains("stopped by the person") && out.text.contains("unclear"), "{}", out.text);
        *release.0.lock().unwrap() = true;
        release.1.notify_all();
    }

    /// Every place group (bank, payment, no_bots, passwords, remote_control) is refused for look, wait_until, click,
    /// set_value, type_text, scroll, click_at, key and menu before any card, and hidden from the window list (both
    /// refused apps and refused window titles).
    #[test]
    fn every_place_group_refuses_look_click_typing_key_and_menu_before_any_card() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        s.add_app(App { pid: 700, name: "1Password".into(), bundle: "com.1password.1password".into(), path: "/Applications/1Password.app/Contents/MacOS/1Password".into(), mine: true });
        s.add_app(App { pid: 701, name: "AnyDesk".into(), bundle: "com.philandro.anydesk".into(), path: "/Applications/AnyDesk.app/Contents/MacOS/AnyDesk".into(), mine: true });
        s.add_window(700, "Private Vault", vec![f("AXWindow", "Private Vault"), f("AXButton", "Copy")]);
        s.add_window(701, "Remote Desk 123", vec![f("AXWindow", "Remote Desk 123"), f("AXButton", "Connect")]);

        // Password managers and remote control apps are refused before any card across every tool and omitted from list_windows.
        for (app_name, expected_word) in [("1Password", "password managers"), ("AnyDesk", "remote control")] {
            for (tool, args) in [
                (LOOK, json!({"app": app_name})),
                (WAIT_UNTIL, json!({"app": app_name, "text": "Vault"})),
                (CLICK, json!({"app": app_name, "element_index": 2})),
                (SET, json!({"app": app_name, "element_index": 2, "value": "hi"})),
                (TYPE_TEXT, json!({"app": app_name, "element_index": 2, "value": "hi"})),
                (SCROLL, json!({"app": app_name, "direction": "down"})),
                (CLICK_AT, json!({"app": app_name, "x": 150, "y": 150})),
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
        s.front_app(Some(SAFARI));
        assert!(!look(&r, "Safari").error);

        let click = json!({"app": "Safari", "element_index": 3});
        let typing = json!({"app": "Safari", "element_index": 4, "value": "hello"});
        let append = json!({"app": "Safari", "element_index": 4, "value": "world"});
        let scroll = json!({"app": "Safari", "direction": "down"});
        let click_at = json!({"app": "Safari", "x": 300, "y": 300});
        let wait_until = json!({"app": "Safari", "text": "Next"});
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
            let wait_run = r.run(WAIT_UNTIL, &wait_until);
            assert!(wait_run.error, "wait_until {title}");
            for w in &expected_words {
                assert!(look_ask_why.contains(w), "ask look {title}: {look_ask_why}");
                assert!(look_run.text.contains(w), "run look {title}: {}", look_run.text);
                assert!(wait_run.text.contains(w), "run wait_until {title}: {}", wait_run.text);
            }
            for (tool, args) in [
                (WAIT_UNTIL, &wait_until),
                (CLICK, &click),
                (SET, &typing),
                (TYPE_TEXT, &append),
                (SCROLL, &scroll),
                (CLICK_AT, &click_at),
                (KEY, &key),
                (MENU, &menu),
            ] {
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
    /// subdomains, userinfo/ports and encoded URLs) before the action runs — across click, set_value, type_text,
    /// scroll, click_at, key and menu.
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
        s.front_app(Some(SAFARI));
        assert!(!look(&r, "Safari").error);

        let click = json!({"app": "Safari", "element_index": 3});
        let typing = json!({"app": "Safari", "element_index": 4, "value": "demo"});
        let append = json!({"app": "Safari", "element_index": 4, "value": "more"});
        let scroll = json!({"app": "Safari", "direction": "down"});
        let click_at = json!({"app": "Safari", "x": 300, "y": 300});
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
            for (tool, args) in [
                (CLICK, &click),
                (SET, &typing),
                (TYPE_TEXT, &append),
                (SCROLL, &scroll),
                (CLICK_AT, &click_at),
                (KEY, &key),
                (MENU, &menu),
            ] {
                let a = card(&r, tool, args);
                r.answered(tool, args, &a);
            }
            // Tab navigates to the listed host before any action runs, keeping the same title and control tree.
            s.change(SAFARI, 0, 1, |x| x.address = Some(next_url.into()));
            for (tool, args) in [
                (CLICK, &click),
                (SET, &typing),
                (TYPE_TEXT, &append),
                (SCROLL, &scroll),
                (CLICK_AT, &click_at),
                (KEY, &key),
                (MENU, &menu),
            ] {
                let reply = r.run(tool, args);
                assert!(reply.error, "{tool} ran after navigating to {next_url}: {}", reply.text);
            }
        }
        assert!(s.acts().is_empty());
    }

    /// Hardening checks: menus fail closed when focus is unknown (ask and run); unallowed browsers never reveal which
    /// bank is open; windows with more than MAX_NODES elements before the web area are still refused; pictures re-check
    /// after capture; background browser tab titles matching listed places are blanked in look and wait_until and
    /// withhold whole-window pictures; and ordinary non-browser documents or browser pages with known non-listed
    /// addresses are not falsely refused by title.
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

        // Menus fail closed when the focused window cannot be told (both ask and run).
        s.focus_window(SAFARI, None);
        assert!(refused(&r, MENU, &json!({"app": "Safari", "menu": ["File", "Print…"]})).contains("cannot tell which window"));
        s.focus_window(TEXTEDIT, None);
        assert!(refused(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Save…"]})).contains("cannot tell which window"));
        s.focus_window(TEXTEDIT, Some(0));
        let te_menu = json!({"app": "TextEdit", "menu": ["File", "Save…"]});
        let te_ask = card(&r, MENU, &te_menu);
        assert!(r.answered(MENU, &te_menu, &te_ask));
        s.focus_window(TEXTEDIT, None);
        let te_run = r.run(MENU, &te_menu);
        assert!(te_run.error && te_run.text.contains("cannot tell which window"), "{}", te_run.text);
        s.focus_window(TEXTEDIT, Some(0));
        s.focus_window(SAFARI, Some(0));

        // Ordinary documents in non-browser apps (TextEdit) are never refused by title.
        s.add_window(TEXTEDIT, "thaimart-orders.csv", vec![f("AXWindow", "thaimart-orders.csv"), f("AXButton", "Save")]);
        assert!(!look(&r, "TextEdit").error);
        let csv_look = r.run(LOOK, &json!({"app": "TextEdit", "window": 3}));
        assert!(!csv_look.error, "{}", csv_look.text);

        // Browser page with known non-listed address and listed-sounding title (Google Sheets) stays allowed, and
        // background tabs matching listed places are blanked in look and wait_until output.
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

        // wait_until cannot oracle-probe a hidden background browser tab title.
        let wait_bg = r.run(WAIT_UNTIL, &json!({"app": "Safari", "window": 2, "text": "K BIZ", "timeout_ms": 100}));
        assert!(wait_bg.error && wait_bg.text.contains("Timed out"), "wait_until matched hidden background tab: {}", wait_bg.text);

        // With a hidden background tab present, requesting a picture omits the image so the tab strip does not leak it.
        let hidden_pic = r.run(LOOK, &json!({"app": "Safari", "window": 2, "picture": true}));
        assert!(!hidden_pic.error && hidden_pic.image.is_none(), "picture leaked hidden background tab: {:?}", hidden_pic);
        assert!(hidden_pic.text.contains("background tab"), "{}", hidden_pic.text);

        // Once no background tab is hidden, a tab that navigates to a listed host DURING capture_rgba_by_number is
        // refused and never returns the image.
        s.change(SAFARI, 1, 2, |x| x.label = "Notes".into());
        s.on_capture(|st| st.change(SAFARI, 1, 1, |x| x.address = Some("https://kbiz.kasikornbank.com/".into())));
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
    /// looking and every action, and window closures or reorderings before or during capture never capture or validate
    /// another window at the same ordinal.
    #[test]
    fn incomplete_address_scans_window_reorders_and_blanked_tabs_fail_closed() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut p1 = f("AXWebArea", "Allowed A");
        p1.address = Some("https://example.com/a".into());
        let mut field = f("AXTextField", "Search");
        field.value = Some(String::new());
        let mut p2 = f("AXWebArea", "Bank B");
        p2.address = Some("https://kbiz.kasikornbank.com/".into());
        let mut p3 = f("AXWebArea", "Allowed C");
        p3.address = Some("https://example.com/c".into());
        s.add_window(SAFARI, "Allowed A", vec![f("AXWindow", "Allowed A"), p1, f("AXButton", "Go"), field]);
        s.add_window(SAFARI, "Bank B", vec![f("AXWindow", "Bank B"), p2]);
        s.add_window(SAFARI, "Allowed C", vec![f("AXWindow", "Allowed C"), p3]);

        let look_w1 = json!({"app": "Safari", "window": 1});
        let a = card(&r, LOOK, &look_w1);
        r.answered(LOOK, &look_w1, &a);
        assert!(!r.run(LOOK, &look_w1).error);

        // 1. Oversized chrome (> MAX_ADDRESS_SCAN) hiding a bank web area fails closed everywhere.
        let mut oversized = vec![f("AXWindow", "Account Summary")];
        for i in 0..=MAX_ADDRESS_SCAN {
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

        // 3. Reordering BEFORE capture: [A (slot 0, allowed), B (slot 1, refused bank), C (slot 2, allowed)], w = 1.
        // Slot 0 closes right after tree_checked_by_id and before capture, moving slot 1 (bank) into index 0.
        // capture_rgba_by_number looks up A's stable ID, so B is never captured and no PNG is returned.
        let calls_before = s.calls().len();
        s.on_after_tree(|st| {
            st.close_window(SAFARI, 0);
        });
        let reordered_before = r.run(LOOK, &json!({"app": "Safari", "window": 1, "picture": true}));
        assert!(reordered_before.image.is_none(), "refused window B's picture must never be returned: {:?}", reordered_before);
        let new_calls = &s.calls()[calls_before..];
        let bank_id = crate::computer::stand::window_number(SAFARI, 1);
        assert!(!new_calls.iter().any(|c| c == &format!("capture_wid {SAFARI} {bank_id}") || c == &format!("capture {SAFARI} 0")), "captured bank window: {new_calls:?}");

        // 4. Reordering DURING capture: fresh [A2 (slot 0, allowed), B2 (slot 1, refused), C2 (slot 2, allowed)] ->
        // during capture_rgba_by_number, slots 0 and 1 close so allowed C2 slides into index 0. window_state_by_id
        // looks up A2's stable ID (gone) rather than validating C2 at index 0, so no PNG is returned.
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
        s2.on_capture(|st| {
            st.close_window(SAFARI, 0);
            st.close_window(SAFARI, 1);
        });
        let reordered_during = r2.run(LOOK, &json!({"app": "Safari", "window": 1, "picture": true}));
        assert!(reordered_during.error && reordered_during.image.is_none(), "post-check must not validate C2 at index 0: {:?}", reordered_during);
    }

    /// Regression tests for fail-closed window listing, non-web URL title fallback, incomplete trees, tab descendants,
    /// and focus observation:
    /// - `Room::list` TOCTOU never leaks a closed bank window's stale title via a swapped window's URL.
    /// - `about:blank`, `chrome://`, `chrome-extension://`, and sibling unaddressed `AXWebArea`s never skip title fallback.
    /// - Incomplete `tree_checked_by_id` fails closed across browser `look`, `wait_until`, `click_at`, and observation.
    /// - Pre-capture reorder inside `capture_masked_window_checked_on` and mid-settle closure never capture a bank window.
    /// - Background browser tab descendants and hostname-titled tabs are blanked, and `observe_window_on_within` never
    ///   surfaces unblanked hidden tab or refused-window focus labels.
    #[test]
    fn list_toctou_non_web_urls_incomplete_trees_tab_descendants_and_focus_observation_fail_closed() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });

        // Window 0 (slot 0): bank title with no address (refused via title fallback).
        // Window 1 (slot 1): allowed docs window with https URL.
        let mut docs_web = f("AXWebArea", "Docs");
        docs_web.address = Some("https://docs.example.test/".into());
        let mut go_btn = f("AXButton", "Go");
        go_btn.frame = [140, 140, 80, 28];
        s.add_window(SAFARI, "K BIZ - Secret Account 9999", vec![f("AXWindow", "K BIZ - Secret Account 9999")]);
        s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), docs_web, go_btn]);
        // Allow Safari using window 2 (Docs).
        let look_w2 = json!({"app": "Safari", "window": 2});
        let ask_s = card(&r, LOOK, &look_w2);
        r.answered(LOOK, &look_w2, &ask_s);
        assert!(!r.run(LOOK, &look_w2).error);

        // 1. Room::list TOCTOU: slot 0 (bank) closes right after windows() reads its stale title, sliding Docs
        // (https://docs.example.test/) into index 0. list_windows must render Docs from window_state, never the stale
        // bank title.
        s.on_windows(|st| st.close_window(SAFARI, 0));
        let listed = r.run(LIST, &json!({})).text;
        assert!(!listed.contains("K BIZ") && !listed.contains("Secret Account"), "stale bank title leaked in list: {listed}");
        assert!(listed.contains("1. Docs"), "{listed}");

        // 2. Non-web/internal URLs (`about:blank`, `chrome://`, `chrome-extension://`) and sibling unaddressed
        // `AXWebArea` must NOT suppress browser title fallback in `look`, `wait_until`, and `list`.
        let mut blank_web = f("AXWebArea", "Popup");
        blank_web.address = Some("about:blank".into());
        s.add_window(SAFARI, "K BIZ - Kasikornbank", vec![f("AXWindow", "K BIZ - Kasikornbank"), blank_web]);
        let mut notes_web = f("AXWebArea", "Notes");
        notes_web.address = Some("https://notes.example/".into());
        let unaddr_web = f("AXWebArea", "Bank Pane"); // address == None
        s.add_window(SAFARI, "K BIZ - Split View", vec![f("AXWindow", "K BIZ - Split View"), notes_web, unaddr_web]);
        let mut notes_web2 = f("AXWebArea", "Notes 2");
        notes_web2.address = Some("https://notes.example/".into());
        let mut sibling_blank = f("AXWebArea", "Popup Pane");
        sibling_blank.address = Some("about:blank".into());
        s.add_window(SAFARI, "K BIZ - Mixed Pane", vec![f("AXWindow", "K BIZ - Mixed Pane"), notes_web2, sibling_blank]);
        assert!(refused(&r, LOOK, &json!({"app": "Safari", "window": 2})).contains("bank"));
        assert!(refused(&r, LOOK, &json!({"app": "Safari", "window": 3})).contains("bank"));
        assert!(refused(&r, LOOK, &json!({"app": "Safari", "window": 4})).contains("bank"));
        let list_non_web = r.run(LIST, &json!({})).text;
        assert!(
            list_non_web.contains("2. (not shown)")
                && list_non_web.contains("3. (not shown)")
                && list_non_web.contains("4. (not shown)"),
            "{list_non_web}"
        );

        // 3. Incomplete `tree_checked_by_id` AND tree read `Err` fail closed across browser `look` (both with Screen
        // capture off so `needs_refresh == false` and with Screen capture on), `wait_until`, `click_at`, and
        // `observe_window_on_within` (including returning `Observation::default()` on `Err`).
        s.front_app(Some(SAFARI));
        s.focus_window(SAFARI, Some(1));
        s.set_unreadable_children(true);
        s.set_screen(false);
        assert!(
            r.run(LOOK, &json!({"app": "Safari", "window": 1})).error,
            "incomplete browser tree must fail look closed even with screen capture off"
        );
        s.set_screen(true);
        assert!(r.run(LOOK, &json!({"app": "Safari", "window": 1})).error, "incomplete browser tree must fail look closed");
        assert!(
            r.run(WAIT_UNTIL, &json!({"app": "Safari", "window": 1, "text": "Docs", "timeout_ms": 100})).error,
            "incomplete browser tree must fail wait_until closed"
        );
        let click_at_err = refused(&r, CLICK_AT, &json!({"app": "Safari", "x": 350, "y": 300}));
        assert!(
            click_at_err.contains("entire window tree"),
            "incomplete tree must fail click_at closed: {click_at_err}"
        );
        let incomplete_obs = observe_window_on_within(s.as_ref(), SAFARI, 0, Some(crate::computer::stand::window_number(SAFARI, 1)), true, Duration::from_millis(200));
        assert!(incomplete_obs.nodes.is_none() && incomplete_obs.title.is_none(), "incomplete observation must return default");
        s.set_unreadable_children(false);
        s.set_fail_tree(true);
        assert!(r.run(LOOK, &json!({"app": "Safari", "window": 1})).error, "tree read error must fail look closed");
        assert!(
            r.run(WAIT_UNTIL, &json!({"app": "Safari", "window": 1, "text": "Docs", "timeout_ms": 100})).error,
            "tree read error must fail wait_until closed"
        );
        let err_obs = observe_window_on_within(s.as_ref(), SAFARI, 0, Some(crate::computer::stand::window_number(SAFARI, 1)), true, Duration::from_millis(200));
        assert!(
            err_obs.nodes.is_none() && err_obs.title.is_none() && err_obs.frame.is_none() && err_obs.focus_control.is_none(),
            "tree read error in observation must return default"
        );
        s.set_fail_tree(false);

        // 4. Background browser tab descendants (AXStaticText + close button) AND hostname-titled tabs are blanked in
        // `look`, unmatchable in `wait_until`, and withhold whole-window pictures; focused tab labels are blanked in
        // `observe_window_on_within`.
        let mut ok_web = f("AXWebArea", "App");
        ok_web.address = Some("https://docs.example.test/tabs".into());
        let mut tab_bank = f("AXTab", "K BIZ - Account 1234");
        tab_bank.depth = Some(1);
        let mut tab_bank_text = f("AXStaticText", "K BIZ - Account 1234");
        tab_bank_text.depth = Some(2);
        let mut tab_bank_close = f("AXButton", "Close K BIZ - Account 1234");
        tab_bank_close.depth = Some(2);
        let mut tab_host = f("AXTab", "");
        tab_host.depth = Some(1);
        let mut tab_host_text = f("AXStaticText", "Loading seller.shopee.co.th…");
        tab_host_text.depth = Some(2);
        let mut tab_ok = f("AXRadioButton", "Quarterly Plan");
        tab_ok.subrole = "AXTabButton";
        tab_ok.depth = Some(1);
        s.add_window(
            SAFARI,
            "Workspace",
            vec![f("AXWindow", "Workspace"), ok_web, tab_bank, tab_bank_text, tab_bank_close, tab_host, tab_host_text, tab_ok],
        );
        let tab_slot = 5usize; // slot 0 closed, slots 1..=5 exist -> window index 5 (1-based)
        let tab_look = r.run(LOOK, &json!({"app": "Safari", "window": 5, "picture": true}));
        assert!(!tab_look.error, "{}", tab_look.text);
        assert!(tab_look.image.is_none(), "picture must be withheld when descendant/hostname tab is hidden");
        assert!(tab_look.text.contains("Quarterly Plan"), "{}", tab_look.text);
        assert!(
            !tab_look.text.contains("K BIZ") && !tab_look.text.contains("seller.shopee.co.th"),
            "hidden tab descendant or hostname leaked: {}",
            tab_look.text
        );
        let wait_desc = r.run(WAIT_UNTIL, &json!({"app": "Safari", "window": 5, "text": "seller.shopee.co.th", "timeout_ms": 100}));
        assert!(wait_desc.error && wait_desc.text.contains("Timed out"), "{}", wait_desc.text);

        // Focused hidden tab label in `observe_window_on_within` is blanked (never surfaced in `Focus moved to …`).
        s.focus_window(SAFARI, Some(tab_slot));
        s.focus_control(SAFARI, tab_slot, Some(2)); // `tab_bank`
        let tab_wid = crate::computer::stand::window_number(SAFARI, tab_slot);
        let obs_tab = observe_window_on_within(s.as_ref(), SAFARI, 4, Some(tab_wid), true, Duration::from_millis(200));
        assert!(
            obs_tab.focus_control.as_deref().is_none_or(|fc| !fc.contains("K BIZ")),
            "focused hidden tab leaked in observation: {:?}",
            obs_tab.focus_control
        );
        assert!(obs_tab.frame.is_none(), "observation must not capture window with hidden tabs");

        // Focused refused window returns `Observation::default()`.
        s.focus_window(SAFARI, Some(2)); // `K BIZ - Kasikornbank` (`about:blank`)
        let obs_refused_focus = observe_window_on_within(s.as_ref(), SAFARI, 4, Some(tab_wid), false, Duration::from_millis(200));
        assert!(obs_refused_focus.focus_control.is_none() && obs_refused_focus.nodes.is_none(), "refused focus leaked observation");

        // 5. Window reorder SPECIFICALLY inside `capture_masked_window_checked_on`'s pre-capture `tree_checked_by_id`
        // (skipping `look`'s initial and post-settle `tree_checked_by_id` calls, so `skip = 2`) and during
        // `settle_window_on` never capture the bank window sliding into slot 0.
        let (s3, r3) = room();
        s3.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut a3 = f("AXWebArea", "A3");
        a3.address = Some("https://example.com/a3".into());
        let mut b3 = f("AXWebArea", "B3");
        b3.address = Some("https://kbiz.kasikornbank.com/".into());
        s3.add_window(SAFARI, "A3", vec![f("AXWindow", "A3"), a3]);
        s3.add_window(SAFARI, "B3", vec![f("AXWindow", "B3"), b3]);
        let w1 = json!({"app": "Safari", "window": 1});
        let ask3 = card(&r3, LOOK, &w1);
        r3.answered(LOOK, &w1, &ask3);
        let calls_before = s3.calls().len();
        s3.on_after_nth_tree(2, |st| st.close_window(SAFARI, 0));
        let pic_reordered = r3.run(LOOK, &json!({"app": "Safari", "window": 1, "picture": true}));
        assert!(pic_reordered.error && pic_reordered.image.is_none(), "{:?}", pic_reordered);
        let bank_wid3 = crate::computer::stand::window_number(SAFARI, 1);
        let new_calls3 = &s3.calls()[calls_before..];
        assert!(
            !new_calls3.iter().any(|c| c.contains(&format!("{bank_wid3}")) || c == &format!("capture {SAFARI} 0")),
            "bank window captured during pre-capture reorder: {new_calls3:?}"
        );

        // Mid-settle closure fails closed without capturing bank window sliding into slot 0.
        let (s4, r4) = room();
        s4.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut a4 = f("AXWebArea", "A4");
        a4.address = Some("https://example.com/a4".into());
        let mut b4 = f("AXWebArea", "B4");
        b4.address = Some("https://kbiz.kasikornbank.com/".into());
        s4.add_window(SAFARI, "A4", vec![f("AXWindow", "A4"), a4]);
        s4.add_window(SAFARI, "B4", vec![f("AXWindow", "B4"), b4]);
        let ask4 = card(&r4, LOOK, &w1);
        r4.answered(LOOK, &w1, &ask4);
        let calls_before4 = s4.calls().len();
        s4.on_settle_capture(|st| st.close_window(SAFARI, 0));
        let settle_closed = r4.run(LOOK, &json!({"app": "Safari", "window": 1}));
        assert!(settle_closed.error, "mid-settle closure must fail closed: {:?}", settle_closed);
        let bank_wid4 = crate::computer::stand::window_number(SAFARI, 1);
        let new_calls4 = &s4.calls()[calls_before4..];
        assert!(
            !new_calls4.iter().any(|c| c.contains(&format!("{bank_wid4}")) || c == &format!("capture {SAFARI} 0")),
            "bank window captured during settle: {new_calls4:?}"
        );
    }

    /// Click, menu and key asks carry the shell's risk class on `tool.computer.risk` (item 392); look, set, append,
    /// replace and scroll asks leave it absent, and every write still asks on its card as before.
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

        // Coordinate clicks (`click_at`) carry conservative `unknown` risk.
        let spot_click = card(&r, CLICK_AT, &json!({"app": "TextEdit", "x": 300, "y": 300}));
        assert_eq!(spot_click.shown.risk.as_deref(), Some("unknown"));

        // Typing (set, replace, append) and scroll keep risk absent.
        let set_ask = card(&r, SET, &json!({"app": "TextEdit", "element_index": 6, "value": "Mint"}));
        assert_eq!(set_ask.shown.risk, None);
        let replace_ask = card(&r, SET, &json!({"app": "TextEdit", "element_index": 3, "value": "Hi"}));
        assert_eq!(replace_ask.shown.risk, None);
        let append_ask = card(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " more"}));
        assert_eq!(append_ask.shown.risk, None);
        let scroll_ask = card(&r, SCROLL, &json!({"app": "TextEdit", "direction": "down"}));
        assert_eq!(scroll_ask.shown.risk, None);

        // Menu asks carry risk across the menu path.
        let print_menu = card(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Print…"]}));
        assert_eq!(print_menu.shown.risk.as_deref(), Some("print"));
        let open_menu = card(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Open"]}));
        assert_eq!(open_menu.shown.risk.as_deref(), Some("plain"));
        let save_menu = card(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Save…"]}));
        assert_eq!(save_menu.shown.risk.as_deref(), Some("unknown"));

        // Key asks carry risk from the chord and the focused control, including shortcuts converted to menu choices.
        s.set_menu_shortcuts(
            TEXTEDIT,
            vec![
                MenuShortcut { path: vec!["Edit".into(), "Paste".into()], enabled: true, cmd_char: Some("V".into()), virtual_key: None, modifiers: 0 },
                MenuShortcut { path: vec!["File".into(), "Open".into()], enabled: true, cmd_char: Some("O".into()), virtual_key: None, modifiers: 0 },
            ],
        );
        let paste_converted = card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+V"}));
        assert_eq!(paste_converted.shown.act, "menu");
        assert_eq!(paste_converted.shown.risk.as_deref(), Some("overwrite"));
        let open_converted = card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+O"}));
        assert_eq!(open_converted.shown.act, "menu");
        assert_eq!(open_converted.shown.risk.as_deref(), Some("plain"));

        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Escape"})).shown.risk.as_deref(), Some("plain"));
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+P"})).shown.risk.as_deref(), Some("print"));
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+Return"})).shown.risk.as_deref(), Some("send"));
        s.change(TEXTEDIT, 0, 1, |x| x.label = "ลบข้อมูล".into());
        s.focus_control(TEXTEDIT, 0, Some(1));
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Return"})).shown.risk.as_deref(), Some("delete"));
    }

    #[derive(Clone)]
    struct FakeClock {
        wall_ms: Arc<AtomicU64>,
        mono_ms: Arc<AtomicU64>,
    }

    impl FakeClock {
        fn set_both(&self, wall: u64, mono: u64) {
            self.wall_ms.store(wall, Ordering::SeqCst);
            self.mono_ms.store(mono, Ordering::SeqCst);
        }

        fn advance(&self, delta_ms: u64) {
            self.wall_ms.fetch_add(delta_ms, Ordering::SeqCst);
            self.mono_ms.fetch_add(delta_ms, Ordering::SeqCst);
        }

        fn set_wall(&self, wall: u64) {
            self.wall_ms.store(wall, Ordering::SeqCst);
        }

        fn set_mono(&self, mono: u64) {
            self.mono_ms.store(mono, Ordering::SeqCst);
        }
    }

    fn fake_clock(start_wall_ms: u64) -> (FakeClock, Arc<dyn Fn() -> ClockSample + Send + Sync>) {
        let ctl = FakeClock {
            wall_ms: Arc::new(AtomicU64::new(start_wall_ms)),
            mono_ms: Arc::new(AtomicU64::new(0)),
        };
        let w = Arc::clone(&ctl.wall_ms);
        let m = Arc::clone(&ctl.mono_ms);
        (ctl, Arc::new(move || ClockSample { wall_ms: w.load(Ordering::SeqCst), mono_ms: m.load(Ordering::SeqCst) }))
    }

    /// Permission to look at an app stays valid within 2 hours without use, does NOT refresh on list/ask,
    /// expires at the exact 2-hour idle boundary (pruning cached looks too), and asks again via the normal card.
    #[test]
    fn look_permission_valid_within_2h_and_expires_at_exact_2h_idle() {
        const T0: u64 = 1_700_000_000_000;
        const TWO_HOURS_MS: u64 = 2 * 60 * 60 * 1_000;
        let (clk, clock) = fake_clock(T0);
        let s = Arc::new(Stand::new());
        let r = Room::with_clock(s.clone(), clock);

        let args = json!({"app": "TextEdit"});
        let ask = card(&r, LOOK, &args);
        assert_eq!(
            ask.shown.lines(),
            "App: TextEdit\nIt may read the text and controls of TextEdit's windows and take their picture until this chat ends, for 24 hours at most. After 2 hours without use it asks again. Never what a password field holds."
        );
        assert!(r.answered(LOOK, &args, &ask));

        // 1 ms before 2h idle: still valid without any look in between.
        clk.set_both(T0 + TWO_HOURS_MS - 1, TWO_HOURS_MS - 1);
        assert!(matches!(r.ask(LOOK, &args), Decision::Free));
        assert!(matches!(r.ask(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Save"})), Decision::Free));
        let list_before = r.run(LIST, &json!({})).text;
        assert!(list_before.contains("TextEdit (com.apple.TextEdit), allowed in this chat"), "{list_before}");
        assert!(list_before.contains("Letter to the bank.rtf"), "{list_before}");

        // Neither `ask` nor `list_windows` refreshed `last_used_at`: 1 ms later (exact 2h boundary), grant expires.
        clk.advance(1);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "must ask again at exact 2h idle");
        assert!(matches!(r.ask(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Save"})), Decision::Card(_)));
        let calls_before = s.calls().len();
        let expired_look = r.run(LOOK, &args);
        assert!(expired_look.error && expired_look.text.contains("has not let this chat look at TextEdit"), "{expired_look:?}");
        let expired_wait = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Save", "timeout_ms": 100}));
        assert!(expired_wait.error, "{expired_wait:?}");
        assert_eq!(s.calls().len(), calls_before, "expired look/wait must not read any windows");
        let list_after = r.run(LIST, &json!({})).text;
        assert!(!list_after.contains("allowed in this chat"), "{list_after}");
        assert!(!list_after.contains("Letter to the bank.rtf"), "{list_after}");

        // Re-approving via the normal single approval flow works, populates `st.looks`, then expires again after 2h idle
        // and clears cached `st.looks` so stale element indices cannot be clicked after look expiry.
        let ask2 = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask2));
        assert!(!r.run(LOOK, &args).error);
        assert!(matches!(r.ask(CLICK, &json!({"app": "TextEdit", "element_index": 2})), Decision::Card(_)));

        clk.advance(TWO_HOURS_MS);
        let calls_before_stale = s.calls().len();
        let stale_click = refused(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
        assert!(stale_click.contains("Call `get_app_state` for TextEdit first"), "{stale_click}");
        // Clear focus too so reverting SCROLL's `front_not_own` reorder fails with `NO_FOCUS` instead of look error.
        s.focus_window(TEXTEDIT, None);
        let stale_scroll = refused(&r, SCROLL, &json!({"app": "TextEdit", "direction": "down", "amount": 3}));
        assert!(stale_scroll.contains("Call `get_app_state` for TextEdit first"), "{stale_scroll}");
        assert_eq!(s.calls().len(), calls_before_stale, "expired click/scroll asks must not read desk focus or windows");
    }

    /// Executing looks refreshes `last_used_at` (extending past 2h), failed/refused looks and timed-out `wait_until`
    /// do NOT refresh `last_used_at`, and repeated looks can NEVER stretch past the 24-hour hard cap.
    #[test]
    fn look_permission_active_use_refreshes_idle_but_cannot_bypass_24h_hard_cap() {
        const T0: u64 = 1_700_000_000_000;
        const ONE_HOUR_MS: u64 = 60 * 60 * 1_000;
        const TWO_HOURS_MS: u64 = 2 * ONE_HOUR_MS;
        const DAY_MS: u64 = 24 * ONE_HOUR_MS;
        let (clk, clock) = fake_clock(T0);
        let s = Arc::new(Stand::new());
        let r = Room::with_clock(s.clone(), clock);

        let args = json!({"app": "TextEdit"});
        let ask = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask));

        // A failed look (invalid window number) OR a timed-out `wait_until` at +1h must NOT refresh `last_used_at`.
        clk.advance(ONE_HOUR_MS);
        assert!(r.run(LOOK, &json!({"app": "TextEdit", "window": 99})).error);
        assert!(r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "NeverAppearsTextXYZ", "timeout_ms": 100})).error);
        // At +2h from T0, the grant must still expire because neither failed call refreshed idle time.
        clk.advance(ONE_HOUR_MS);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "failed look / timed-out wait_until must not refresh idle TTL");

        // Fresh grant at +2h; look every 1h for 23 hours, then again at 24h - 1ms.
        let ask1 = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask1));
        for h in 1..=23u64 {
            clk.advance(ONE_HOUR_MS);
            assert!(matches!(r.ask(LOOK, &args), Decision::Free), "hour {h} should stay free");
            let res = r.run(LOOK, &args);
            assert!(!res.error, "hour {h} look failed: {}", res.text);
        }
        clk.advance(ONE_HOUR_MS - 1);
        assert!(matches!(r.ask(LOOK, &args), Decision::Free), "24h - 1ms should still be free");
        assert!(!r.run(LOOK, &args).error, "24h - 1ms look should succeed");

        // Exactly 24h since granted (only 1ms after last look!): hard cap MUST win.
        clk.advance(1);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "exact 24h cap must require fresh card");
        let calls_before = s.calls().len();
        let capped = r.run(LOOK, &args);
        assert!(capped.error, "exact 24h cap must refuse look");
        assert_eq!(s.calls().len(), calls_before, "24h expired look must not read desk");
        assert!(!r.run(LIST, &json!({})).text.contains("allowed in this chat"));
        assert_eq!(DAY_MS, LOOK_MAX_TTL_MS);

        // Re-granting through the normal approval card works after expiry.
        let ask_renew = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask_renew));
        assert!(!r.run(LOOK, &args).error);
        let _ = TWO_HOURS_MS;
    }

    /// Dual-clock enforcement: a monotonic clock catches mid-window wall-clock rollbacks while awake (e.g. 09:00 ->
    /// 10:50 set back to 09:10), while the wall clock catches elapsed time across Mac sleep when monotonic pauses;
    /// whichever clock says the 2h idle or 24h max window has ended wins.
    #[test]
    fn look_permission_dual_clock_catches_mid_window_wall_rollback_and_sleep() {
        const T0: u64 = 1_700_000_000_000;
        const MIN_MS: u64 = 60 * 1_000;
        const HOUR_MS: u64 = 60 * MIN_MS;
        let args = json!({"app": "TextEdit"});

        // Case A: Mid-window wall rollback after last look (09:00 look -> 10:50 rolled back to 09:10 -> 10m later).
        // Wall clock thinks only 20m passed, but monotonic clock hits exact 2h idle and expires it.
        {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            let r = Room::with_clock(s, clock);
            let ask = card(&r, LOOK, &args);
            assert!(r.answered(LOOK, &args, &ask));
            assert!(!r.run(LOOK, &args).error);

            // Real 1h 50m elapses, then wall clock is set back to T0 + 10m (after last_used_at = T0).
            clk.set_both(T0 + 10 * MIN_MS, HOUR_MS + 50 * MIN_MS);
            assert!(matches!(r.ask(LOOK, &args), Decision::Free), "1h50m real idle should still be active");

            // 10 more real minutes pass: wall is only T0 + 20m, but mono hits exact 2h -> MUST EXPIRE.
            clk.advance(10 * MIN_MS);
            assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "monotonic 2h idle must expire despite wall rollback");
            assert!(r.run(LOOK, &args).error);
        }

        // Case B: Monotonic 24h hard cap expires even if wall clock moves slower than real time.
        {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            let r = Room::with_clock(s, clock);
            let ask = card(&r, LOOK, &args);
            assert!(r.answered(LOOK, &args, &ask));
            for h in 1..=23u64 {
                clk.set_both(T0 + h * 30 * MIN_MS, h * HOUR_MS);
                assert!(!r.run(LOOK, &args).error, "hour {h}");
            }
            // At mono == 24h (wall age is only 12h): monotonic 24h hard cap MUST win.
            clk.set_both(T0 + 12 * HOUR_MS, 24 * HOUR_MS);
            assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "monotonic 24h cap must expire even when wall age < 24h");
            assert!(r.run(LOOK, &args).error);
        }

        // Case C: Sleep where monotonic advances only 10m while wall advances 2h -> wall idle wins.
        {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            let r = Room::with_clock(s, clock);
            let ask = card(&r, LOOK, &args);
            assert!(r.answered(LOOK, &args, &ask));
            clk.set_both(T0 + 2 * HOUR_MS, 10 * MIN_MS);
            assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "wall 2h idle across sleep must expire");
            assert!(r.run(LOOK, &args).error);
        }

        // Case D: Sleep across the 24h hard cap (last look at +23h, then wall +1h while mono +5m) -> wall cap wins.
        {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            let r = Room::with_clock(s, clock);
            let ask = card(&r, LOOK, &args);
            assert!(r.answered(LOOK, &args, &ask));
            for h in 1..=23u64 {
                clk.set_both(T0 + h * HOUR_MS, h * HOUR_MS);
                assert!(!r.run(LOOK, &args).error);
            }
            clk.set_both(T0 + 24 * HOUR_MS, 23 * HOUR_MS + 5 * MIN_MS);
            assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "wall 24h cap across sleep must expire");
            assert!(r.run(LOOK, &args).error);
        }
    }

    /// Clock jumps backwards (`now < last_used_at` or `now < granted_at` on either clock) and zero clocks fail closed
    /// permanently (pruning the grant so later clock recovery never revives it), zero-clock refusal reports a truthful
    /// clock reason, and expired apps hide refused site names and reflect expiry in tool descriptions.
    #[test]
    fn look_permission_backwards_clock_and_zero_clock_fail_closed() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        const T0: u64 = 1_700_000_000_000;
        const TEN_MIN_MS: u64 = 10 * 60 * 1_000;
        let (clk, clock) = fake_clock(T0);
        let s = Arc::new(Stand::new());
        let r = Room::with_clock(s.clone(), clock);

        let args = json!({"app": "TextEdit"});
        let ask = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask));
        clk.advance(TEN_MIN_MS);
        assert!(!r.run(LOOK, &args).error);

        // Case A: wall clock jumps backwards between `granted_at` and `last_used_at` (`granted_at <= now < last_used_at`).
        clk.set_wall(T0 + TEN_MIN_MS / 2);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "wall < last_used_at must fail closed");
        assert!(r.run(LOOK, &args).error);
        // Even if the clock later moves forward again, the pruned grant MUST NOT revive.
        clk.set_wall(T0 + TEN_MIN_MS + 1_000);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "pruned grant must not revive after clock recovery");

        // Case B: wall clock jumps backwards before `granted_at` by 1 ms.
        let t_b = T0 + TEN_MIN_MS + 1_000;
        let ask_b = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask_b));
        clk.set_wall(t_b - 1);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "wall < granted_at must fail closed");
        assert!(r.run(LOOK, &args).error);
        clk.set_wall(t_b + 5_000);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)));

        // Case C: monotonic rollback fails closed permanently too.
        clk.set_both(T0 + 2 * TEN_MIN_MS, 2 * TEN_MIN_MS);
        let ask_m = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &ask_m));
        clk.set_mono(2 * TEN_MIN_MS - 1);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "mono < granted_mono must fail closed");
        clk.set_mono(2 * TEN_MIN_MS + 1_000);
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "pruned mono-skew grant must not revive");

        // Case D: broken zero wall clock refuses granting and looking, prunes pre-existing grants and cached looks
        // for other apps permanently (even if the clock later recovers), reports a truthful clock reason once, and
        // yields to stop if a stop happens before `stale_reason` is read.
        clk.set_both(T0 + 3 * TEN_MIN_MS, 3 * TEN_MIN_MS);
        let te_pre = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &te_pre));
        assert!(!r.run(LOOK, &args).error);
        let notes_args = json!({"app": "Notes"});
        let ask_notes_z = card(&r, LOOK, &notes_args);
        clk.set_wall(0);
        assert!(!r.answered(LOOK, &notes_args, &ask_notes_z), "zero clock must fail closed on grant");
        clk.set_wall(T0 + 3 * TEN_MIN_MS + 1_000);
        let zero_reason = r.stale_reason(ask_notes_z.run);
        assert!(zero_reason.contains("clock"), "zero clock reason must mention clock: {zero_reason}");
        assert!(!zero_reason.contains("earlier run"), "zero clock must not blame earlier run: {zero_reason}");
        assert!(!r.stale_reason(ask_notes_z.run).contains("clock"), "clock reason must be consumed once");
        // Pre-existing TextEdit grant and cached look MUST stay permanently revoked after clock recovery.
        assert!(matches!(r.ask(LOOK, &args), Decision::Card(_)), "zero-clock answered() must prune existing grants permanently");
        assert!(r.run(LOOK, &args).error);
        assert!(
            refused(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2})).contains("Call `get_app_state` for TextEdit first"),
            "zero-clock answered() must prune existing cached looks permanently"
        );
        {
            let (clk_s, clock_s) = fake_clock(0);
            let r_stop = Room::with_clock(Arc::new(Stand::new()), clock_s);
            let ask_s = card(&r_stop, LOOK, &args);
            assert!(!r_stop.answered(LOOK, &args, &ask_s));
            r_stop.stop();
            clk_s.set_wall(T0);
            let stopped_reason = r_stop.stale_reason(ask_s.run);
            assert!(!stopped_reason.contains("clock"), "stop must supersede clock error: {stopped_reason}");
        }

        // Case E: after expiry, KEY/MENU refusals on a refused browser window hide the bank name (`UNALLOWED_WINDOW`),
        // a refused look never refreshes `last_used_at`, and `wait_until` match refreshes idle TTL.
        clk.set_both(T0, 0);
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut docs_web = f("AXWebArea", "Docs");
        docs_web.address = Some("https://docs.example.test/".into());
        let mut bank_web = f("AXWebArea", "Bank");
        bank_web.address = Some("https://kbiz.kasikornbank.com/".into());
        s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), docs_web]);
        s.add_window(SAFARI, "K BIZ", vec![f("AXWindow", "K BIZ"), bank_web]);
        s.focus_window(SAFARI, Some(1));
        let saf_ask = card(&r, LOOK, &json!({"app": "Safari"}));
        assert!(r.answered(LOOK, &json!({"app": "Safari"}), &saf_ask));
        // Refused look on bank window at +1h must NOT refresh `last_used_at`.
        clk.advance(60 * 60 * 1_000);
        assert!(r.run(LOOK, &json!({"app": "Safari", "window": 2})).error);
        // While allowed, refusal names the group ("bank"); after 2h idle expiry, it falls back to UNALLOWED_WINDOW.
        assert!(refused(&r, KEY, &json!({"app": "Safari", "key": "Return"})).contains("bank"));
        clk.advance(60 * 60 * 1_000);
        assert_eq!(refused(&r, KEY, &json!({"app": "Safari", "key": "Return"})), UNALLOWED_WINDOW);
        assert_eq!(refused(&r, MENU, &json!({"app": "Safari", "menu": ["File", "Save…"]})), UNALLOWED_WINDOW);

        // Matched `wait_until` refreshes `last_used_at` on a valid look.
        clk.set_both(T0 + 3 * 60 * 60 * 1_000, 3 * 60 * 60 * 1_000);
        let te_ask = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &te_ask));
        clk.advance(60 * 60 * 1_000);
        assert!(!r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Save", "timeout_ms": 100})).error);
        // Still valid 1h 30m after matched `wait_until` (2h 30m since grant).
        clk.advance(90 * 60 * 1_000);
        assert!(matches!(r.ask(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Save"})), Decision::Free));

        // Tool descriptions and `list_windows` header mention the 2h idle / 24h max limits.
        let list_txt = r.run(LIST, &json!({})).text;
        assert!(list_txt.contains("2 hours") && list_txt.contains("24 hours"), "{list_txt}");
        let defs = tools();
        for name in [LOOK, WAIT_UNTIL] {
            let desc = defs.as_array().unwrap().iter().find(|d| d["name"] == name).unwrap()["description"].as_str().unwrap();
            assert!(desc.contains("2 hours") && desc.contains("24 hours"), "{name}: {desc}");
        }
    }

    /// Invalid/missing/zero/non-monotonic/future `LookGrant` timestamps fail closed on both clocks without overflow,
    /// and granting `MAX_LOOK_GRANTS + 1` (257) distinct apps evicts the least-recently-used grant and its cached look.
    #[test]
    fn look_permission_invalid_grants_and_cap_eviction() {
        use crate::computer::stand::f;
        const T0: u64 = 1_700_000_000_000;

        // `LookGrant::new` fails closed on zero wall clock; `mono_ms == 0` is valid at room start.
        assert!(LookGrant::new(ClockSample { wall_ms: 0, mono_ms: 0 }).is_none());
        assert!(LookGrant::new(ClockSample { wall_ms: 0, mono_ms: 500 }).is_none());
        assert!(LookGrant::new(ClockSample { wall_ms: T0, mono_ms: 0 }).is_some());

        // Extreme, zero, non-monotonic, future, and boundary values across both clocks never panic or fail open.
        for (grant, now, want) in [
            (LookGrant { granted_at_ms: 0, last_used_at_ms: 0, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 0, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 0, last_used_at_ms: 1, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 1, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 0, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 1, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 0, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 10, last_used_at_ms: 5, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 15, mono_ms: 10 }, false),
            (LookGrant { granted_at_ms: 10, last_used_at_ms: 10, granted_mono_ms: 20, last_used_mono_ms: 10 }, ClockSample { wall_ms: 15, mono_ms: 30 }, false),
            (LookGrant { granted_at_ms: u64::MAX, last_used_at_ms: u64::MAX, granted_mono_ms: u64::MAX, last_used_mono_ms: u64::MAX }, ClockSample { wall_ms: u64::MAX, mono_ms: u64::MAX }, true),
            (LookGrant { granted_at_ms: u64::MAX, last_used_at_ms: u64::MAX, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: u64::MAX - 1, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 1 + LOOK_IDLE_TTL_MS - 1, mono_ms: LOOK_IDLE_TTL_MS - 1 }, true),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 1 + LOOK_IDLE_TTL_MS, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 1, mono_ms: LOOK_IDLE_TTL_MS }, false),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1 + LOOK_MAX_TTL_MS - 1_000, granted_mono_ms: 0, last_used_mono_ms: LOOK_MAX_TTL_MS - 1_000 }, ClockSample { wall_ms: 1 + LOOK_MAX_TTL_MS - 1, mono_ms: LOOK_MAX_TTL_MS - 1 }, true),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1 + LOOK_MAX_TTL_MS - 1_000, granted_mono_ms: 0, last_used_mono_ms: 0 }, ClockSample { wall_ms: 1 + LOOK_MAX_TTL_MS, mono_ms: 0 }, false),
            (LookGrant { granted_at_ms: 1, last_used_at_ms: 1, granted_mono_ms: 0, last_used_mono_ms: LOOK_MAX_TTL_MS - 1_000 }, ClockSample { wall_ms: 1, mono_ms: LOOK_MAX_TTL_MS }, false),
        ] {
            assert_eq!(grant.is_active_at(now), want, "grant={grant:?} now={now:?}");
        }

        // MAX_LOOK_GRANTS + 1 (257) eviction cap test: evicts least-recently-used app and prunes its cached look.
        let (clk, clock) = fake_clock(T0);
        let s = Arc::new(Stand::new());
        let total = MAX_LOOK_GRANTS + 1;
        for i in 0..total {
            let pid = 10_000 + i as i32;
            s.add_app(App {
                pid,
                name: format!("CapApp{i}"),
                bundle: format!("test.cap.app{i}"),
                path: format!("/Applications/CapApp{i}.app/Contents/MacOS/CapApp{i}"),
                mine: true,
            });
            s.add_window(pid, &format!("Win{i}"), vec![f("AXWindow", &format!("Win{i}")), f("AXButton", "Go")]);
        }
        let r = Room::with_clock(s, clock);

        for i in 0..MAX_LOOK_GRANTS {
            clk.advance(10);
            let args = json!({"app": format!("test.cap.app{i}")});
            let ask = card(&r, LOOK, &args);
            assert!(r.answered(LOOK, &args, &ask));
            if i == 0 {
                // Populate a cached look for app 0 while it stays the oldest-used grant.
                assert!(!r.run(LOOK, &args).error);
            }
        }
        // Touch app 1 so it stays newer than app 0; app 0 remains strictly least-recently-used.
        clk.advance(10);
        assert!(!r.run(LOOK, &json!({"app": "test.cap.app1"})).error);
        clk.advance(10);
        let args_256 = json!({"app": format!("test.cap.app{}", MAX_LOOK_GRANTS)});
        let ask_256 = card(&r, LOOK, &args_256);
        assert!(r.answered(LOOK, &args_256, &ask_256));
        assert_eq!(r.state.lock().unwrap().allowed.len(), MAX_LOOK_GRANTS);
        assert!(r.state.lock().unwrap().looks.get(&10_000).is_none(), "evicted app0 cached look must be pruned");
        assert!(matches!(r.ask(LOOK, &json!({"app": "test.cap.app0"})), Decision::Card(_)), "oldest grant (app0) must be evicted at MAX_LOOK_GRANTS + 1");
        assert!(matches!(r.ask(LOOK, &json!({"app": "test.cap.app1"})), Decision::Free), "recently looked app1 must survive eviction");
        assert!(matches!(r.ask(LOOK, &args_256), Decision::Free), "newly granted 257th app must survive");
    }

    /// Source audit & no-panic compliance: verifies TTL constants, zero disk-store helpers, `checked_sub` enforcement
    /// (never `saturating_sub`) in `LookGrant::is_active_at`, and zero panic calls across look-grant enforcement,
    /// pruning, touch, `Room::new`/`with_clock`, `stale_reason`, and `answered`.
    #[test]
    fn look_permission_source_audit_and_no_panic_compliance() {
        assert_eq!(LOOK_IDLE_TTL, Duration::from_secs(2 * 60 * 60));
        assert_eq!(LOOK_MAX_TTL, Duration::from_secs(24 * 60 * 60));

        let src = include_str!("room.rs");
        let prod = src.split("#[cfg(test)]\nmod tests").next().unwrap();

        // Confirm unused disk store stays removed (permissions live strictly in memory).
        for removed in ["parse_look_grants_json", "load_look_grants_from_path", "save_look_grants_to_path", "with_clock_and_store"] {
            assert!(!prod.contains(removed), "disk store helper {removed} must stay removed");
        }

        // Scan ALL three look-permission production regions (including pruning, touch, `Room::new`, `stale_reason`, `answered`).
        let regions = [
            ("ClockSample..Room", "pub struct ClockSample", "pub struct Room"),
            ("Room::new..run_number", "pub fn new(desk: Arc<dyn Desk>)", "pub fn run_number(&self)"),
            ("stale_reason..forget", "pub fn stale_reason(&self", "pub fn forget(&self"),
        ];
        for (label, start_pat, end_pat) in regions {
            let start = prod.find(start_pat).unwrap_or_else(|| panic!("missing {start_pat} in {label}"));
            let end = prod[start..].find(end_pat).unwrap_or_else(|| panic!("missing {end_pat} in {label}")) + start;
            let code: String = prod[start..end].lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
            for banned in [".unwrap()", ".expect(", "panic!(", "todo!(", "unimplemented!("] {
                assert!(!code.contains(banned), "{label} production code must not contain {banned}");
            }
        }

        let grant_start = prod.find("pub fn is_active_at").expect("is_active_at");
        let grant_end = prod[grant_start..].find("pub fn touch").expect("touch after is_active_at") + grant_start;
        let active_fn: String = prod[grant_start..grant_end].lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        assert!(active_fn.contains("checked_sub"), "is_active_at must use checked_sub");
        assert!(!active_fn.contains("saturating_sub"), "is_active_at must never use saturating_sub");
    }

    /// All seven write tools (`click`, `set_value`, `type_text`, `press_key`, `choose_menu_item`, `scroll`, `click_at`)
    /// check look permission right before every read (after the queue wait): when a card is answered 3 hours later after
    /// look permission ended (or expires during the queue wait or mid-action), the allowed action still runs, nothing
    /// about the window comes back (no title, focused control, changed labels or field readback), and any refusal on a
    /// blocked site uses `UNALLOWED_WINDOW` without naming the site.
    #[test]
    fn look_permission_expired_write_tools_hide_window_observations_and_site_names() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        const T0: u64 = 1_700_000_000_000;
        const THREE_HOURS_MS: u64 = 3 * 60 * 60 * 1_000;

        // Helper for one fresh room with TextEdit allowed and looked at at T0.
        let setup_textedit = || {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            s.front_app(Some(TEXTEDIT));
            s.focus_window(TEXTEDIT, Some(0));
            let r = Room::with_clock(s.clone(), clock);
            let look_args = json!({"app": "TextEdit"});
            let ask_look = card(&r, LOOK, &look_args);
            assert!(r.answered(LOOK, &look_args, &ask_look));
            assert!(!r.run(LOOK, &look_args).error);
            (clk, s, r)
        };

        // Helper for one fresh room with Safari ("Docs" at https://docs.example.test/) allowed and looked at at T0,
        // ready to navigate window 0 to a listed bank after card creation + 3h expiry.
        let setup_safari = || {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
            let mut web = f("AXWebArea", "Docs");
            web.address = Some("https://docs.example.test/".into());
            let mut btn = f("AXButton", "Save");
            btn.frame = [120, 120, 80, 28];
            let mut empty_field = f("AXTextField", "Name");
            empty_field.value = Some(String::new());
            empty_field.frame = [120, 160, 140, 24];
            let mut body_field = f("AXTextArea", "Body");
            body_field.value = Some("Hello".into());
            body_field.insert_settable = true;
            body_field.frame = [120, 200, 160, 40];
            s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), web, btn, empty_field, body_field]);
            s.front_app(Some(SAFARI));
            s.focus_window(SAFARI, Some(0));
            let r = Room::with_clock(s.clone(), clock);
            let look_args = json!({"app": "Safari"});
            let ask_look = card(&r, LOOK, &look_args);
            assert!(r.answered(LOOK, &look_args, &ask_look));
            assert!(!r.run(LOOK, &look_args).error);
            (clk, s, r)
        };
        let navigate_to_bank = |s: &Arc<Stand>| {
            s.set_title(SAFARI, 0, "K BIZ - Kasikornbank");
            s.change(SAFARI, 0, 1, |x| x.address = Some("https://kbiz.kasikornbank.com/".into()));
        };

        // 1. click (3h expiry before run, mid-action expiry right before post-action read, and bank refusal)
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "element_index": 2});
            let ask = card(&r, CLICK, &args);
            let s_hook = s.clone();
            s.on_press(Some(Arc::new(move || {
                s_hook.set_title(TEXTEDIT, 0, "SecretClickTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "SecretClickLabel"));
                Ok(())
            })));
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(CLICK, &args, &ask));
            let rep = r.run(CLICK, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "click leaked observation: {}", rep.text);
            assert!(!rep.text.contains("SecretClickTitle") && !rep.text.contains("SecretClickLabel"), "{}", rep.text);
            assert!(s.acts().iter().any(|a| a.starts_with("press ")));

            // Mid-action expiry: active before press, expires inside press -> no post-action observation.
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "element_index": 2});
            let ask = card(&r, CLICK, &args);
            assert!(r.answered(CLICK, &args, &ask));
            let clk_hook = clk.clone();
            let s_hook = s.clone();
            s.on_press(Some(Arc::new(move || {
                clk_hook.advance(THREE_HOURS_MS);
                s_hook.set_title(TEXTEDIT, 0, "MidActionClickTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "MidActionClickLabel"));
                Ok(())
            })));
            let rep = r.run(CLICK, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "mid-action click leaked observation: {}", rep.text);
            assert!(!rep.text.contains("MidActionClickTitle") && !rep.text.contains("MidActionClickLabel"), "{}", rep.text);

            // Mid-poll expiry: active at start of poll tick, expires DURING `observe_window_on_within` while
            // `changed == true` -> post-probe guard discards observation and returns no-observation note.
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "element_index": 2});
            let ask = card(&r, CLICK, &args);
            assert!(r.answered(CLICK, &args, &ask));
            let clk_hook = clk.clone();
            let s_press = s.clone();
            s.on_press(Some(Arc::new(move || {
                let clk_tree = clk_hook.clone();
                s_press.on_tree(Some(Arc::new(move |_, _| {
                    clk_tree.advance(THREE_HOURS_MS);
                })));
                s_press.set_title(TEXTEDIT, 0, "MidPollClickTitle");
                s_press.push_node(TEXTEDIT, 0, f("AXStaticText", "MidPollClickLabel"));
                Ok(())
            })));
            let rep = r.run(CLICK, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "mid-poll click leaked observation: {}", rep.text);
            assert!(!rep.text.contains("MidPollClickTitle") && !rep.text.contains("MidPollClickLabel"), "{}", rep.text);

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "element_index": 3});
            let ask = card(&r, CLICK, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(CLICK, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(CLICK, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "click bank refusal leaked site: {}", rep.text);
        }

        // 2. set_value
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "element_index": 6, "value": "Mint"});
            let ask = card(&r, SET, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(SET, &args, &ask));
            let rep = r.run(SET, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "set_value leaked observation: {}", rep.text);
            assert!(!rep.text.contains("now holds") && !rep.text.contains("Untitled"), "{}", rep.text);
            assert!(s.acts().iter().any(|a| a.starts_with("set ")));

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "element_index": 4, "value": "Mint"});
            let ask = card(&r, SET, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(SET, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(SET, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "set_value bank refusal leaked site: {}", rep.text);
        }

        // 3. type_text
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "element_index": 3, "value": " more"});
            let ask = card(&r, TYPE_TEXT, &args);
            let s_hook = s.clone();
            s.on_type_text(Some(Arc::new(move |_, _, _, _| {
                s_hook.set_title(TEXTEDIT, 0, "SecretTypeTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "SecretTypeLabel"));
                Ok(())
            })));
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(TYPE_TEXT, &args, &ask));
            let rep = r.run(TYPE_TEXT, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "type_text leaked observation: {}", rep.text);
            assert!(!rep.text.contains("SecretTypeTitle") && !rep.text.contains("SecretTypeLabel") && !rep.text.contains("now holds"), "{}", rep.text);
            assert!(s.acts().iter().any(|a| a.starts_with("type_text ")));

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "element_index": 5, "value": " more"});
            let ask = card(&r, TYPE_TEXT, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(TYPE_TEXT, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(TYPE_TEXT, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "type_text bank refusal leaked site: {}", rep.text);
        }

        // 4. press_key (3h expiry + queue-wait expiry + bank refusal)
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "key": "Return"});
            let ask = card(&r, KEY, &args);
            let s_hook = s.clone();
            s.on_key(Some(Arc::new(move |_, _, _| {
                s_hook.set_title(TEXTEDIT, 0, "SecretKeyTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "SecretKeyLabel"));
                Ok(())
            })));
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(KEY, &args, &ask));
            let rep = r.run(KEY, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "press_key leaked observation: {}", rep.text);
            assert!(!rep.text.contains("SecretKeyTitle") && !rep.text.contains("SecretKeyLabel"), "{}", rep.text);

            // Queue-wait expiry: `press_key` enters `run` while look is STILL active, deterministically enters
            // `Control::enter_action`'s queue behind `click`, clock advances 3h while queued, then `press_key` runs
            // and MUST NOT observe the window.
            let (clk, s, r) = setup_textedit();
            let r = Arc::new(r);
            let click_args = json!({"app": "TextEdit", "element_index": 2});
            let key_args = json!({"app": "TextEdit", "key": "Return"});
            let click_ask = card(&r, CLICK, &click_args);
            let key_ask = card(&r, KEY, &key_args);
            assert!(r.answered(CLICK, &click_args, &click_ask));
            assert!(r.answered(KEY, &key_args, &key_ask));
            let in_press = Arc::new(std::sync::Barrier::new(2));
            let in_press_hook = Arc::clone(&in_press);
            let r_hook = Arc::clone(&r);
            let clk_hook = clk.clone();
            s.on_press(Some(Arc::new(move || {
                in_press_hook.wait();
                r_hook.control.wait_queued(1);
                clk_hook.advance(THREE_HOURS_MS);
                Ok(())
            })));
            let s_hook = s.clone();
            s.on_key(Some(Arc::new(move |_, _, _| {
                s_hook.set_title(TEXTEDIT, 0, "QueuedKeyTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "QueuedKeyLabel"));
                Ok(())
            })));
            let r1 = Arc::clone(&r);
            let t1 = std::thread::spawn(move || r1.run(CLICK, &click_args));
            in_press.wait();
            let r2 = Arc::clone(&r);
            let t2 = std::thread::spawn(move || r2.run(KEY, &key_args));
            assert!(!t1.join().unwrap().error);
            let key_rep = t2.join().unwrap();
            assert!(!key_rep.error, "{}", key_rep.text);
            assert!(key_rep.text.contains("no after-action observation"), "queued press_key leaked observation: {}", key_rep.text);
            assert!(!key_rep.text.contains("QueuedKeyTitle") && !key_rep.text.contains("QueuedKeyLabel"), "{}", key_rep.text);

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "key": "Return"});
            let ask = card(&r, KEY, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(KEY, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(KEY, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "press_key bank refusal leaked site: {}", rep.text);
        }

        // 5. choose_menu_item (3h expiry + queue-wait expiry + bank refusal)
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "menu": ["File", "Save…"]});
            let ask = card(&r, MENU, &args);
            let s_hook = s.clone();
            s.on_menu(Some(Arc::new(move |_, _| {
                s_hook.set_title(TEXTEDIT, 0, "SecretMenuTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "SecretMenuLabel"));
                Ok(())
            })));
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(MENU, &args, &ask));
            let rep = r.run(MENU, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "choose_menu_item leaked observation: {}", rep.text);
            assert!(!rep.text.contains("SecretMenuTitle") && !rep.text.contains("SecretMenuLabel"), "{}", rep.text);

            // Deterministic queue-wait expiry for `choose_menu_item`.
            let (clk, s, r) = setup_textedit();
            let r = Arc::new(r);
            let click_args = json!({"app": "TextEdit", "element_index": 2});
            let menu_args = json!({"app": "TextEdit", "menu": ["File", "Save…"]});
            let click_ask = card(&r, CLICK, &click_args);
            let menu_ask = card(&r, MENU, &menu_args);
            assert!(r.answered(CLICK, &click_args, &click_ask));
            assert!(r.answered(MENU, &menu_args, &menu_ask));
            let in_press = Arc::new(std::sync::Barrier::new(2));
            let in_press_hook = Arc::clone(&in_press);
            let r_hook = Arc::clone(&r);
            let clk_hook = clk.clone();
            s.on_press(Some(Arc::new(move || {
                in_press_hook.wait();
                r_hook.control.wait_queued(1);
                clk_hook.advance(THREE_HOURS_MS);
                Ok(())
            })));
            let s_hook = s.clone();
            s.on_menu(Some(Arc::new(move |_, _| {
                s_hook.set_title(TEXTEDIT, 0, "QueuedMenuTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "QueuedMenuLabel"));
                Ok(())
            })));
            let r1 = Arc::clone(&r);
            let t1 = std::thread::spawn(move || r1.run(CLICK, &click_args));
            in_press.wait();
            let r2 = Arc::clone(&r);
            let t2 = std::thread::spawn(move || r2.run(MENU, &menu_args));
            assert!(!t1.join().unwrap().error);
            let menu_rep = t2.join().unwrap();
            assert!(!menu_rep.error, "{}", menu_rep.text);
            assert!(menu_rep.text.contains("no after-action observation"), "queued choose_menu_item leaked observation: {}", menu_rep.text);
            assert!(!menu_rep.text.contains("QueuedMenuTitle") && !menu_rep.text.contains("QueuedMenuLabel"), "{}", menu_rep.text);

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "menu": ["File", "Save…"]});
            let ask = card(&r, MENU, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(MENU, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(MENU, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "choose_menu_item bank refusal leaked site: {}", rep.text);
        }

        // 6. scroll
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "direction": "down", "amount": 3});
            let ask = card(&r, SCROLL, &args);
            let s_hook = s.clone();
            s.on_scroll(Some(Arc::new(move |_, _, _, _, _| {
                s_hook.set_title(TEXTEDIT, 0, "SecretScrollTitle");
                s_hook.push_node(TEXTEDIT, 0, f("AXStaticText", "SecretScrollLabel"));
                Ok(())
            })));
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(SCROLL, &args, &ask));
            let rep = r.run(SCROLL, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "scroll leaked observation: {}", rep.text);
            assert!(!rep.text.contains("SecretScrollTitle") && !rep.text.contains("SecretScrollLabel"), "{}", rep.text);

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "direction": "down", "amount": 3});
            let ask = card(&r, SCROLL, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(SCROLL, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(SCROLL, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "scroll bank refusal leaked site: {}", rep.text);
        }

        // 7. click_at
        {
            let (clk, s, r) = setup_textedit();
            let args = json!({"app": "TextEdit", "x": 300, "y": 300});
            let ask = card(&r, CLICK_AT, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(CLICK_AT, &args, &ask));
            let rep = r.run(CLICK_AT, &args);
            assert!(!rep.error, "{}", rep.text);
            assert!(rep.text.contains("no after-action observation"), "click_at leaked observation: {}", rep.text);
            assert!(!rep.text.contains("Untitled") && !rep.text.contains("No visible change"), "{}", rep.text);
            assert!(s.acts().iter().any(|a| a.starts_with("click_at ")));

            let (clk, s, r) = setup_safari();
            let args = json!({"app": "Safari", "x": 300, "y": 300});
            let ask = card(&r, CLICK_AT, &args);
            clk.advance(THREE_HOURS_MS);
            assert!(r.answered(CLICK_AT, &args, &ask));
            navigate_to_bank(&s);
            let rep = r.run(CLICK_AT, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "click_at bank refusal leaked site: {}", rep.text);
        }
    }

    /// Mid-probe expiry across `window_of_on`, `front_not_own_on`, `ask_inner` (`LOOK`/`WAIT_UNTIL`), `Room::look`,
    /// `Room::wait_until`, and mid-capture expiry in `card_picture` / `spot_card_picture` all fail closed: refusals
    /// return `UNALLOWED_WINDOW` without naming any site, `ask_inner` falls through to `Decision::Card` rather than
    /// returning stale `Decision::Free`, and expired card pictures return `None`.
    #[test]
    fn look_permission_mid_probe_and_mid_capture_expiry_fail_closed() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        const T0: u64 = 1_700_000_000_000;
        const THREE_HOURS_MS: u64 = 3 * 60 * 60 * 1_000;

        type OneShotHook = Mutex<Option<Box<dyn FnOnce() + Send>>>;

        struct ProbeHookDesk {
            inner: Arc<Stand>,
            on_window_of: OneShotHook,
            on_window_state: OneShotHook,
            on_focus: OneShotHook,
        }

        impl ProbeHookDesk {
            fn new(inner: Arc<Stand>) -> Self {
                Self {
                    inner,
                    on_window_of: Mutex::new(None),
                    on_window_state: Mutex::new(None),
                    on_focus: Mutex::new(None),
                }
            }
        }

        impl Desk for ProbeHookDesk {
            fn accessibility(&self) -> bool { self.inner.accessibility() }
            fn screen(&self) -> bool { self.inner.screen() }
            fn locked(&self) -> bool { self.inner.locked() }
            fn own_pid(&self) -> i32 { self.inner.own_pid() }
            fn apps(&self) -> Vec<App> { self.inner.apps() }
            fn windows(&self, pid: i32) -> Result<Vec<String>, String> { self.inner.windows(pid) }
            fn window_state(&self, pid: i32, window: usize) -> Result<Win, String> {
                let res = self.inner.window_state(pid, window);
                if let Some(hook) = self.on_window_state.lock().unwrap().take() {
                    hook();
                }
                res
            }
            fn window_state_by_id(&self, pid: i32, id: u32) -> Result<Win, String> { self.inner.window_state_by_id(pid, id) }
            fn window_numbers(&self, pid: i32) -> Result<Vec<Option<u32>>, String> { self.inner.window_numbers(pid) }
            fn tree(&self, pid: i32, window: usize) -> Result<Vec<Node>, String> { self.inner.tree(pid, window) }
            fn tree_checked(&self, pid: i32, window: usize) -> Result<(Vec<Node>, bool), String> { self.inner.tree_checked(pid, window) }
            fn tree_checked_by_id(&self, pid: i32, id: u32) -> Result<(Vec<Node>, bool), String> { self.inner.tree_checked_by_id(pid, id) }
            fn capture_rgba(&self, pid: i32, window: usize) -> Result<Option<RgbaFrame>, String> { self.inner.capture_rgba(pid, window) }
            fn capture_rgba_within(&self, pid: i32, window: usize, budget: Duration) -> Result<Option<RgbaFrame>, String> {
                self.inner.capture_rgba_within(pid, window, budget)
            }
            fn capture_rgba_by_number(&self, pid: i32, target_wid: u32) -> Result<Option<(RgbaFrame, u32)>, String> {
                self.inner.capture_rgba_by_number(pid, target_wid)
            }
            fn capture_rgba_by_number_within(&self, pid: i32, target_wid: u32, budget: Duration) -> Result<Option<(RgbaFrame, u32)>, String> {
                self.inner.capture_rgba_by_number_within(pid, target_wid, budget)
            }
            fn text_bounds(&self, handle: &Handle, utf16_start: usize, utf16_len: usize) -> Option<[i64; 4]> {
                self.inner.text_bounds(handle, utf16_start, utf16_len)
            }
            fn scan_picture_links(&self, frame: &RgbaFrame, budget: Duration) -> Result<Vec<[f64; 4]>, String> {
                self.inner.scan_picture_links(frame, budget)
            }
            fn can_insert_text(&self, handle: &Handle) -> bool { self.inner.can_insert_text(handle) }
            fn encode_png(&self, frame: &RgbaFrame) -> Result<Vec<u8>, String> { self.inner.encode_png(frame) }
            fn window_at_point(&self, x: f64, y: f64) -> Option<(i32, u32)> { self.inner.window_at_point(x, y) }
            fn again(&self, handle: &Handle) -> Option<Node> { self.inner.again(handle) }
            fn place(&self, handle: &Handle) -> Option<Place> { self.inner.place(handle) }
            fn window_of(&self, handle: &Handle) -> Option<Win> {
                let res = self.inner.window_of(handle);
                if let Some(hook) = self.on_window_of.lock().unwrap().take() {
                    hook();
                }
                res
            }
            fn focus(&self, pid: i32) -> Option<Focus> {
                let res = Desk::focus(self.inner.as_ref(), pid);
                if let Some(hook) = self.on_focus.lock().unwrap().take() {
                    hook();
                }
                res
            }
            fn front(&self) -> Option<i32> { self.inner.front() }
            fn activate(&self, pid: i32) -> Result<(), String> { self.inner.activate(pid) }
            fn menu_shortcuts(&self, pid: i32) -> (Vec<MenuShortcut>, bool) { self.inner.menu_shortcuts(pid) }
            fn menu_item_shortcut(&self, pid: i32, path: &[String]) -> Option<MenuShortcut> { self.inner.menu_item_shortcut(pid, path) }
            fn press(&self, handle: &Handle) -> Result<(), String> { self.inner.press(handle) }
            fn set_value(&self, handle: &Handle, text: &str) -> Result<(), String> { self.inner.set_value(handle, text) }
            fn keyboard(&self) -> Result<Keyboard, String> { self.inner.keyboard() }
            fn key(&self, pid: i32, chord: &Chord, code: u16) -> Result<(), String> { self.inner.key(pid, chord, code) }
            fn menu(&self, pid: i32, path: &[String]) -> Result<(), String> { self.inner.menu(pid, path) }
            fn scroll(&self, pid: i32, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> { self.inner.scroll(pid, x, y, dx, dy) }
            fn type_text(&self, handle: &Handle, pid: i32, expected_before: &str, text: &str) -> Result<(), String> {
                self.inner.type_text(handle, pid, expected_before, text)
            }
            fn click_at(&self, pid: i32, x: f64, y: f64) -> Result<(), String> { self.inner.click_at(pid, x, y) }
            fn fast_clock(&self) -> bool { self.inner.fast_clock() }
            fn release_held(&self) { self.inner.release_held() }
        }

        let setup_safari_hooked = || {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
            let mut web = f("AXWebArea", "Docs");
            web.address = Some("https://docs.example.test/".into());
            let mut btn = f("AXButton", "Save");
            btn.frame = [120, 120, 80, 28];
            s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), web, btn]);
            s.front_app(Some(SAFARI));
            s.focus_window(SAFARI, Some(0));
            let desk = Arc::new(ProbeHookDesk::new(s.clone()));
            let r = Room::with_clock(desk.clone(), clock);
            let look_args = json!({"app": "Safari"});
            let ask_look = card(&r, LOOK, &look_args);
            assert!(r.answered(LOOK, &look_args, &ask_look));
            assert!(!r.run(LOOK, &look_args).error);
            (clk, s, desk, r)
        };
        let to_bank = |s: &Arc<Stand>| {
            s.set_title(SAFARI, 0, "K BIZ - Kasikornbank");
            s.change(SAFARI, 0, 1, |x| x.address = Some("https://kbiz.kasikornbank.com/".into()));
        };

        // 1. Mid-probe expiry inside `window_of_on` during `click` must return `UNALLOWED_WINDOW`, never site name.
        {
            let (clk, s, desk, r) = setup_safari_hooked();
            let args = json!({"app": "Safari", "element_index": 3});
            let ask = card(&r, CLICK, &args);
            assert!(r.answered(CLICK, &args, &ask));
            to_bank(&s);
            let clk_h = clk.clone();
            *desk.on_window_of.lock().unwrap() = Some(Box::new(move || clk_h.advance(THREE_HOURS_MS)));
            let rep = r.run(CLICK, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "mid-probe window_of_on leaked site: {}", rep.text);
        }

        // 2. Mid-probe expiry inside `front_not_own_on` during `scroll` must return `UNALLOWED_WINDOW`.
        {
            let (clk, s, desk, r) = setup_safari_hooked();
            let args = json!({"app": "Safari", "direction": "down", "amount": 3});
            let ask = card(&r, SCROLL, &args);
            assert!(r.answered(SCROLL, &args, &ask));
            to_bank(&s);
            let clk_h = clk.clone();
            *desk.on_focus.lock().unwrap() = Some(Box::new(move || clk_h.advance(THREE_HOURS_MS)));
            let rep = r.run(SCROLL, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "mid-probe front_not_own_on leaked site: {}", rep.text);
        }

        // 3. Mid-probe expiry inside `ask_inner` (`LOOK` & `WAIT_UNTIL`):
        //    - on a refused bank window -> `Decision::Refuse(UNALLOWED_WINDOW)` (never site name)
        //    - on a normal window -> falls through to `Decision::Card(_)` (never stale `Decision::Free`).
        for (tool, args_refused, args_normal) in [
            (LOOK, json!({"app": "Safari"}), json!({"app": "TextEdit"})),
            (WAIT_UNTIL, json!({"app": "Safari", "text": "Docs"}), json!({"app": "TextEdit", "text": "Save"})),
        ] {
            let (clk, s, desk, r) = setup_safari_hooked();
            to_bank(&s);
            let clk_h = clk.clone();
            *desk.on_window_state.lock().unwrap() = Some(Box::new(move || clk_h.advance(THREE_HOURS_MS)));
            assert_eq!(refused(&r, tool, &args_refused), UNALLOWED_WINDOW, "{tool} ask leaked site on mid-probe expiry");

            let (clk, s, desk, r) = setup_safari_hooked();
            let te_look = json!({"app": "TextEdit"});
            let te_ask = card(&r, LOOK, &te_look);
            assert!(r.answered(LOOK, &te_look, &te_ask));
            let _ = s;
            let clk_h = clk.clone();
            *desk.on_window_state.lock().unwrap() = Some(Box::new(move || clk_h.advance(THREE_HOURS_MS)));
            assert!(
                matches!(r.ask(tool, &args_normal), Decision::Card(_)),
                "{tool} ask returned stale Decision::Free after mid-probe expiry"
            );
        }

        // 4. Mid-probe expiry inside `Room::look` and `Room::wait_until` on a bank window returns `UNALLOWED_WINDOW`.
        for (tool, args) in [
            (LOOK, json!({"app": "Safari"})),
            (WAIT_UNTIL, json!({"app": "Safari", "text": "Docs", "timeout_ms": 100})),
        ] {
            let (clk, s, desk, r) = setup_safari_hooked();
            to_bank(&s);
            let clk_h = clk.clone();
            *desk.on_window_state.lock().unwrap() = Some(Box::new(move || clk_h.advance(THREE_HOURS_MS)));
            let rep = r.run(tool, &args);
            assert!(rep.error && rep.text == UNALLOWED_WINDOW, "{tool} run leaked site on mid-probe expiry: {}", rep.text);
        }

        // 5. Mid-capture expiry in `card_picture` and `spot_card_picture` returns `None`.
        {
            let (clk, clock) = fake_clock(T0);
            let s = Arc::new(Stand::new());
            let r = Room::with_clock(s.clone(), clock);
            let look_args = json!({"app": "TextEdit"});
            let ask_look = card(&r, LOOK, &look_args);
            assert!(r.answered(LOOK, &look_args, &ask_look));
            assert!(!r.run(LOOK, &look_args).error);
            let te_app = App { pid: TEXTEDIT, name: "TextEdit".into(), bundle: "com.apple.TextEdit".into(), path: "/Applications/TextEdit.app/Contents/MacOS/TextEdit".into(), mine: true };
            let win_num = s.window_state(TEXTEDIT, 0).unwrap().number;
            let place = Place { window: win_num, path: vec![0], frame: Some([100, 130, 80, 24]) };
            // Positive control while active: picture succeeds.
            assert!(r.card_picture(&te_app, win_num, &place).is_some(), "active card_picture should succeed");
            // Expire during capture -> `card_picture` returns `None`.
            let clk_h = clk.clone();
            s.on_capture(move |_| clk_h.advance(THREE_HOURS_MS));
            assert!(r.card_picture(&te_app, win_num, &place).is_none(), "mid-capture expired card_picture must return None");

            // Re-grant and verify `spot_card_picture` positive control + mid-capture expiry returning `None`.
            let ask_look2 = card(&r, LOOK, &look_args);
            assert!(r.answered(LOOK, &look_args, &ask_look2));
            assert!(r.spot_card_picture(&te_app, win_num, [100, 80, 600, 400], 300.0, 300.0).is_some(), "active spot_card_picture should succeed");
            let clk_h = clk.clone();
            s.on_capture(move |_| clk_h.advance(THREE_HOURS_MS));
            assert!(r.spot_card_picture(&te_app, win_num, [100, 80, 600, 400], 300.0, 300.0).is_none(), "mid-capture expired spot_card_picture must return None");
        }
    }
}
