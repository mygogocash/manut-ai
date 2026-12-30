//! A stand-in Mac for the tests: a few apps with windows and controls, and a record of everything asked of it. Nothing
//! here touches the real screen.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use super::capture::RgbaFrame;
use super::keys::{char_codes, Chord, Keyboard, Layout};
use super::room::{App, Desk, Focus, Handle, MenuShortcut, Node, Place, Win, APPEND_HELD_CHANGED, INSERT_NOT_SETTABLE, MAX_ADDRESS_SCAN};
use crate::lock::LockOrRecover;

#[derive(Clone)]
pub struct Facts {
    pub role: &'static str,
    pub subrole: &'static str,
    pub label: String,
    pub value: Option<String>,
    pub enabled: bool,
    /// The address it shows (a web area's page, a window's document).
    pub address: Option<String>,
    /// Where it is: its index among its siblings from the window down, and its frame on screen.
    pub path: Vec<usize>,
    pub frame: [i64; 4],
    /// How deep the tree reads it, when a test sets it; else the window is level 0 and the rest level 1.
    pub depth: Option<usize>,
    /// Whether `AXSelectedTextRange` and `AXSelectedText` are settable on this control (`type_text` insert support).
    pub insert_settable: bool,
    /// Current selection `(utf16_start, utf16_len)`, preserved across `type_text`.
    pub selected_range: Option<(usize, usize)>,
    /// Optional per-range `AXBoundsForRange` replies `(utf16_start, utf16_len, [x, y, w, h])`.
    pub line_bounds: Vec<(usize, usize, [i64; 4])>,
}

pub fn f(role: &'static str, label: &str) -> Facts {
    Facts {
        role,
        subrole: "",
        label: label.into(),
        value: None,
        enabled: true,
        address: None,
        path: Vec::new(),
        frame: [0, 0, 80, 24],
        depth: None,
        insert_settable: true,
        selected_range: None,
        line_bounds: Vec::new(),
    }
}

/// The stand-in window numbers: app `pid`'s window `w` is `pid * 10 + w`.
pub fn window_number(pid: i32, w: usize) -> u32 {
    pid as u32 * 10 + w as u32
}

pub const OWN: i32 = 1;
pub const TEXTEDIT: i32 = 100;
pub const SETTINGS: i32 = 200;
pub const KEYCHAIN: i32 = 300;
pub const NOTES: i32 = 400;
/// A stand-in layout from one of the tables below.
pub fn layout(name: &str, keys: &[(u16, Option<char>, Option<char>)]) -> Layout {
    assert!(keys.iter().map(|k| k.0).eq(char_codes()), "a table names every key that types a character, in order");
    Layout { name: name.into(), keys: keys.to_vec() }
}

/// A browser the tests add with `add_app`, and where macOS keeps it.
pub const SAFARI: i32 = 600;
pub const SAFARI_PATH: &str = "/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari";

/// Keyboard layouts as this Mac's own layout data types each key that types a character: (the key's virtual key code,
/// the character it types alone, the character it types with Command held), read with `UCKeyTranslate` from the
/// layouts' `uchr` data through `TISCreateInputSourceList` on 26 Nov 2026 (macOS 27.2), nothing typed or posted. A
/// French Mac's key in the US "A" place types Q; Dvorak's key in the US "X" place types Q; "Dvorak - QWERTY Command"
/// types Dvorak alone and QWERTY with Command; Thai types Thai alone and QWERTY with Command.
pub const US: [(u16, Option<char>, Option<char>); 48] = [
    (0x00, Some('a'), Some('a')), (0x01, Some('s'), Some('s')), (0x02, Some('d'), Some('d')), (0x03, Some('f'), Some('f')),
    (0x04, Some('h'), Some('h')), (0x05, Some('g'), Some('g')), (0x06, Some('z'), Some('z')), (0x07, Some('x'), Some('x')),
    (0x08, Some('c'), Some('c')), (0x09, Some('v'), Some('v')), (0x0A, Some('\u{A7}'), Some('\u{A7}')), (0x0B, Some('b'), Some('b')),
    (0x0C, Some('q'), Some('q')), (0x0D, Some('w'), Some('w')), (0x0E, Some('e'), Some('e')), (0x0F, Some('r'), Some('r')),
    (0x10, Some('y'), Some('y')), (0x11, Some('t'), Some('t')), (0x12, Some('1'), Some('1')), (0x13, Some('2'), Some('2')),
    (0x14, Some('3'), Some('3')), (0x15, Some('4'), Some('4')), (0x16, Some('6'), Some('6')), (0x17, Some('5'), Some('5')),
    (0x18, Some('='), Some('=')), (0x19, Some('9'), Some('9')), (0x1A, Some('7'), Some('7')), (0x1B, Some('-'), Some('-')),
    (0x1C, Some('8'), Some('8')), (0x1D, Some('0'), Some('0')), (0x1E, Some(']'), Some(']')), (0x1F, Some('o'), Some('o')),
    (0x20, Some('u'), Some('u')), (0x21, Some('['), Some('[')), (0x22, Some('i'), Some('i')), (0x23, Some('p'), Some('p')),
    (0x25, Some('l'), Some('l')), (0x26, Some('j'), Some('j')), (0x27, Some('\''), Some('\'')), (0x28, Some('k'), Some('k')),
    (0x29, Some(';'), Some(';')), (0x2A, Some('\\'), Some('\\')), (0x2B, Some(','), Some(',')), (0x2C, Some('/'), Some('/')),
    (0x2D, Some('n'), Some('n')), (0x2E, Some('m'), Some('m')), (0x2F, Some('.'), Some('.')), (0x32, Some('`'), Some('`')),
];
pub const FRENCH: [(u16, Option<char>, Option<char>); 48] = [
    (0x00, Some('q'), Some('q')), (0x01, Some('s'), Some('s')), (0x02, Some('d'), Some('d')), (0x03, Some('f'), Some('f')),
    (0x04, Some('h'), Some('h')), (0x05, Some('g'), Some('g')), (0x06, Some('w'), Some('w')), (0x07, Some('x'), Some('x')),
    (0x08, Some('c'), Some('c')), (0x09, Some('v'), Some('v')), (0x0A, Some('@'), Some('@')), (0x0B, Some('b'), Some('b')),
    (0x0C, Some('a'), Some('a')), (0x0D, Some('z'), Some('z')), (0x0E, Some('e'), Some('e')), (0x0F, Some('r'), Some('r')),
    (0x10, Some('y'), Some('y')), (0x11, Some('t'), Some('t')), (0x12, Some('&'), Some('&')), (0x13, Some('\u{E9}'), Some('\u{E9}')),
    (0x14, Some('"'), Some('"')), (0x15, Some('\''), Some('\'')), (0x16, Some('\u{A7}'), Some('\u{A7}')), (0x17, Some('('), Some('(')),
    (0x18, Some('-'), Some('-')), (0x19, Some('\u{E7}'), Some('\u{E7}')), (0x1A, Some('\u{E8}'), Some('\u{E8}')), (0x1B, Some(')'), Some(')')),
    (0x1C, Some('!'), Some('!')), (0x1D, Some('\u{E0}'), Some('\u{E0}')), (0x1E, Some('$'), Some('$')), (0x1F, Some('o'), Some('o')),
    (0x20, Some('u'), Some('u')), (0x21, Some('^'), Some('^')), (0x22, Some('i'), Some('i')), (0x23, Some('p'), Some('p')),
    (0x25, Some('l'), Some('l')), (0x26, Some('j'), Some('j')), (0x27, Some('\u{F9}'), Some('\u{F9}')), (0x28, Some('k'), Some('k')),
    (0x29, Some('m'), Some('m')), (0x2A, Some('`'), Some('`')), (0x2B, Some(';'), Some(';')), (0x2C, Some('='), Some('=')),
    (0x2D, Some('n'), Some('n')), (0x2E, Some(','), Some(',')), (0x2F, Some(':'), Some(':')), (0x32, Some('<'), Some('<')),
];
pub const DVORAK: [(u16, Option<char>, Option<char>); 48] = [
    (0x00, Some('a'), Some('a')), (0x01, Some('o'), Some('o')), (0x02, Some('e'), Some('e')), (0x03, Some('u'), Some('u')),
    (0x04, Some('d'), Some('d')), (0x05, Some('i'), Some('i')), (0x06, Some(';'), Some(';')), (0x07, Some('q'), Some('q')),
    (0x08, Some('j'), Some('j')), (0x09, Some('k'), Some('k')), (0x0A, Some('\u{A7}'), Some('\u{A7}')), (0x0B, Some('x'), Some('x')),
    (0x0C, Some('\''), Some('\'')), (0x0D, Some(','), Some(',')), (0x0E, Some('.'), Some('.')), (0x0F, Some('p'), Some('p')),
    (0x10, Some('f'), Some('f')), (0x11, Some('y'), Some('y')), (0x12, Some('1'), Some('1')), (0x13, Some('2'), Some('2')),
    (0x14, Some('3'), Some('3')), (0x15, Some('4'), Some('4')), (0x16, Some('6'), Some('6')), (0x17, Some('5'), Some('5')),
    (0x18, Some(']'), Some(']')), (0x19, Some('9'), Some('9')), (0x1A, Some('7'), Some('7')), (0x1B, Some('['), Some('[')),
    (0x1C, Some('8'), Some('8')), (0x1D, Some('0'), Some('0')), (0x1E, Some('='), Some('=')), (0x1F, Some('r'), Some('r')),
    (0x20, Some('g'), Some('g')), (0x21, Some('/'), Some('/')), (0x22, Some('c'), Some('c')), (0x23, Some('l'), Some('l')),
    (0x25, Some('n'), Some('n')), (0x26, Some('h'), Some('h')), (0x27, Some('-'), Some('-')), (0x28, Some('t'), Some('t')),
    (0x29, Some('s'), Some('s')), (0x2A, Some('\\'), Some('\\')), (0x2B, Some('w'), Some('w')), (0x2C, Some('z'), Some('z')),
    (0x2D, Some('b'), Some('b')), (0x2E, Some('m'), Some('m')), (0x2F, Some('v'), Some('v')), (0x32, Some('`'), Some('`')),
];
pub const DVORAK_QWERTY_CMD: [(u16, Option<char>, Option<char>); 48] = [
    (0x00, Some('a'), Some('a')), (0x01, Some('o'), Some('s')), (0x02, Some('e'), Some('d')), (0x03, Some('u'), Some('f')),
    (0x04, Some('d'), Some('h')), (0x05, Some('i'), Some('g')), (0x06, Some(';'), Some('z')), (0x07, Some('q'), Some('x')),
    (0x08, Some('j'), Some('c')), (0x09, Some('k'), Some('v')), (0x0A, Some('\u{A7}'), Some('\u{A7}')), (0x0B, Some('x'), Some('b')),
    (0x0C, Some('\''), Some('q')), (0x0D, Some(','), Some('w')), (0x0E, Some('.'), Some('e')), (0x0F, Some('p'), Some('r')),
    (0x10, Some('f'), Some('y')), (0x11, Some('y'), Some('t')), (0x12, Some('1'), Some('1')), (0x13, Some('2'), Some('2')),
    (0x14, Some('3'), Some('3')), (0x15, Some('4'), Some('4')), (0x16, Some('6'), Some('6')), (0x17, Some('5'), Some('5')),
    (0x18, Some(']'), Some('=')), (0x19, Some('9'), Some('9')), (0x1A, Some('7'), Some('7')), (0x1B, Some('['), Some('-')),
    (0x1C, Some('8'), Some('8')), (0x1D, Some('0'), Some('0')), (0x1E, Some('='), Some(']')), (0x1F, Some('r'), Some('o')),
    (0x20, Some('g'), Some('u')), (0x21, Some('/'), Some('[')), (0x22, Some('c'), Some('i')), (0x23, Some('l'), Some('p')),
    (0x25, Some('n'), Some('l')), (0x26, Some('h'), Some('j')), (0x27, Some('-'), Some('\'')), (0x28, Some('t'), Some('k')),
    (0x29, Some('s'), Some(';')), (0x2A, Some('\\'), Some('\\')), (0x2B, Some('w'), Some(',')), (0x2C, Some('z'), Some('/')),
    (0x2D, Some('b'), Some('n')), (0x2E, Some('m'), Some('m')), (0x2F, Some('v'), Some('.')), (0x32, Some('`'), Some('`')),
];
pub const THAI: [(u16, Option<char>, Option<char>); 48] = [
    (0x00, Some('\u{E1F}'), Some('a')), (0x01, Some('\u{E2B}'), Some('s')), (0x02, Some('\u{E01}'), Some('d')), (0x03, Some('\u{E14}'), Some('f')),
    (0x04, Some('\u{E49}'), Some('h')), (0x05, Some('\u{E40}'), Some('g')), (0x06, Some('\u{E1C}'), Some('z')), (0x07, Some('\u{E1B}'), Some('x')),
    (0x08, Some('\u{E41}'), Some('c')), (0x09, Some('\u{E2D}'), Some('v')), (0x0A, None, None), (0x0B, Some('\u{E34}'), Some('b')),
    (0x0C, Some('\u{E46}'), Some('q')), (0x0D, Some('\u{E44}'), Some('w')), (0x0E, Some('\u{E33}'), Some('e')), (0x0F, Some('\u{E1E}'), Some('r')),
    (0x10, Some('\u{E31}'), Some('y')), (0x11, Some('\u{E30}'), Some('t')), (0x12, Some('\u{E45}'), Some('1')), (0x13, Some('/'), Some('2')),
    (0x14, Some('_'), Some('3')), (0x15, Some('\u{E20}'), Some('4')), (0x16, Some('\u{E38}'), Some('6')), (0x17, Some('\u{E16}'), Some('5')),
    (0x18, Some('\u{E0A}'), Some('=')), (0x19, Some('\u{E15}'), Some('9')), (0x1A, Some('\u{E36}'), Some('7')), (0x1B, Some('\u{E02}'), Some('-')),
    (0x1C, Some('\u{E04}'), Some('8')), (0x1D, Some('\u{E08}'), Some('0')), (0x1E, Some('\u{E25}'), Some(']')), (0x1F, Some('\u{E19}'), Some('o')),
    (0x20, Some('\u{E35}'), Some('u')), (0x21, Some('\u{E1A}'), Some('[')), (0x22, Some('\u{E23}'), Some('i')), (0x23, Some('\u{E22}'), Some('p')),
    (0x25, Some('\u{E2A}'), Some('l')), (0x26, Some('\u{E48}'), Some('j')), (0x27, Some('\u{E07}'), Some('\'')), (0x28, Some('\u{E32}'), Some('k')),
    (0x29, Some('\u{E27}'), Some(';')), (0x2A, Some('\u{E03}'), Some('\\')), (0x2B, Some('\u{E21}'), Some(',')), (0x2C, Some('\u{E1D}'), Some('/')),
    (0x2D, Some('\u{E37}'), Some('n')), (0x2E, Some('\u{E17}'), Some('m')), (0x2F, Some('\u{E43}'), Some('.')), (0x32, Some('-'), Some('`')),
];

pub struct Stand {
    ax: AtomicBool,
    screen: AtomicBool,
    locked: AtomicBool,
    apps: Mutex<Vec<App>>,
    windows: Mutex<HashMap<i32, Vec<String>>>,
    /// Optional ordering of logical window slots per pid, simulating macOS `AXWindows` reordering on focus changes.
    window_order: Mutex<HashMap<i32, Vec<usize>>>,
    nodes: Mutex<HashMap<(i32, usize), Vec<Facts>>>,
    /// Which window of each app has the keyboard, by its logical slot; None for none that can be told. An app not here
    /// has its first window focused.
    focused: Mutex<HashMap<i32, Option<usize>>>,
    /// The control that has the keyboard in each window, by its index; a window not here has the focus itself.
    focused_control: Mutex<HashMap<(i32, usize), usize>>,
    /// The layout in use and the others turned on; None when it cannot be read.
    keyboard: Mutex<Option<Keyboard>>,
    /// The app that has the keyboard on the Mac, by its process; None for none that can be told.
    front: Mutex<Option<i32>>,
    /// Per-app menu bar items with their AX shortcuts (`Desk::menu_shortcuts`) and optional truncation flag.
    menu_shortcuts: Mutex<HashMap<i32, Vec<MenuShortcut>>>,
    menu_shortcuts_truncated: Mutex<HashMap<i32, bool>>,
    /// Direct menu items reachable via `menu_item_shortcut(pid, path)` even when omitted by a truncated full walk.
    direct_menu_items: Mutex<HashMap<(i32, Vec<String>), MenuShortcut>>,
    /// Optional hook run inside `activate(pid)` so tests can simulate slow activation or a third-app switch.
    activate_hook: Mutex<Option<Arc<dyn Fn(i32) -> Result<(), String> + Send + Sync>>>,
    /// Optional hook run inside `key(pid, chord, code)` so tests can simulate app reactions (sheets, value changes).
    key_hook: Mutex<Option<Arc<dyn Fn(i32, &Chord, u16) -> Result<(), String> + Send + Sync>>>,
    /// Optional hook run inside `menu(pid, path)` so tests can simulate menu actions changing window state.
    menu_hook: Mutex<Option<Arc<dyn Fn(i32, &[String]) -> Result<(), String> + Send + Sync>>>,
    /// Records every attempted `Desk::activate(pid)` together with `front` at the moment of the attempt.
    activate_attempts: Mutex<Vec<(i32, Option<i32>)>>,
    /// Records every attempted `Desk::key(pid, ...)` BEFORE checking `front == Some(pid)` (proving `room.rs` itself
    /// never calls `Desk::key` while another app is active).
    key_attempted_fronts: Mutex<Vec<(i32, Option<i32>)>>,
    /// Records `(target_pid, front_pid_at_post)` atomically under `front`'s lock on every posted `Desk::key`.
    key_posted_fronts: Mutex<Vec<(i32, Option<i32>)>>,
    calls: Mutex<Vec<String>>,
    /// Optional hook run inside `press` so tests can simulate a slow desk or an unclear failure.
    press_hook: Mutex<Option<Arc<dyn Fn() -> Result<(), String> + Send + Sync>>>,
    /// Optional frame producer for `(pid, window)` so tests can render custom RGBA bitmaps or moving windows.
    frame_hook: Mutex<Option<Arc<dyn Fn(i32, usize) -> Option<RgbaFrame> + Send + Sync>>>,
    /// Optional hook run inside `scroll` so tests can update scrolled tree/frames.
    scroll_hook: Mutex<Option<Arc<dyn Fn(i32, f64, f64, i32, i32) -> Result<(), String> + Send + Sync>>>,
    /// Optional hook invoked at the start of `tree(pid, window)` so tests can simulate async UI updates or races.
    tree_hook: Mutex<Option<Arc<dyn Fn(i32, usize) + Send + Sync>>>,
    /// Optional Vision link/barcode scan hook for testing real Apple Vision, timeouts, and failures.
    vision_hook: Mutex<Option<Arc<dyn Fn(&RgbaFrame, std::time::Duration) -> Result<Vec<[f64; 4]>, String> + Send + Sync>>>,
    /// Optional hook run inside `type_text` (e.g. to simulate partial/corrupted readback).
    type_text_hook: Mutex<Option<Arc<dyn Fn(i32, usize, usize, &str) -> Result<(), String> + Send + Sync>>>,
    /// When true, `place()` returns `frame: None` to test fail-closed picture masking when frames cannot be read.
    hide_frames: AtomicBool,
    /// Optional occluding window `(pid, window_number, [x, y, w, h])` positioned on top of other windows at `(x, y)`.
    occluder: Mutex<Option<(i32, u32, [i64; 4])>>,
    /// When true, `window_at_point` returns `None` to test fail-closed occlusion handling.
    no_window_at_point: AtomicBool,
    /// When true, `tree()` returns `Err` to test failed post-action AX observation handling.
    fail_tree: AtomicBool,
    /// When true, `window_numbers()` returns `Err` to test unreadable window enumeration handling.
    fail_window_numbers: AtomicBool,
    /// Optional window ID returned by `capture_rgba_by_number` instead of `target_wid` to test mismatch refusal.
    capture_window_id_override: Mutex<Option<u32>>,
    /// When true, `tree_checked()` marks the tree incomplete (simulating unreadable AXChildren).
    unreadable_children: AtomicBool,
    /// Per-(pid, slot) simulated accessibility address read failures for fail-closed place verification tests.
    fail_addresses: Mutex<HashMap<(i32, usize), bool>>,
    /// Optional one-shot hook run right after `tree_checked_by_id` to simulate windows closing or reordering before capture.
    on_after_tree: Mutex<Option<(usize, Box<dyn Fn(&Stand) + Send + Sync>)>>,
    /// Optional one-shot hook run right after `windows()` reads titles (simulates `Room::list` TOCTOU).
    on_windows: Mutex<Option<Box<dyn Fn(&Stand) + Send + Sync>>>,
    /// Optional one-shot hook run during `capture_rgba_by_number` to simulate navigation or window closure during capture.
    on_capture: Mutex<Option<Box<dyn Fn(&Stand) + Send + Sync>>>,
    /// Optional one-shot hook run during `capture_rgba_by_number_within` (simulates navigation/closure during settle/observe).
    on_settle_capture: Mutex<Option<Box<dyn Fn(&Stand) + Send + Sync>>>,
}

impl Stand {
    pub fn new() -> Stand {
        let app = |pid, name: &str, bundle: &str| App { pid, name: name.into(), bundle: bundle.into(), path: format!("/Applications/{name}.app/Contents/MacOS/{name}"), mine: true };
        let apps = vec![
            app(OWN, "Manut AI", "xyz.manut.desktop"),
            app(TEXTEDIT, "TextEdit", "com.apple.TextEdit"),
            app(SETTINGS, "System Settings", "com.apple.systempreferences"),
            app(KEYCHAIN, "Keychain Access", "com.apple.keychainaccess"),
            app(NOTES, "Notes", "com.apple.Notes"),
        ];
        let mut windows = HashMap::new();
        windows.insert(OWN, vec!["Manut AI".to_string()]);
        windows.insert(TEXTEDIT, vec!["Untitled".to_string(), "Letter to the bank.rtf".to_string()]);
        windows.insert(SETTINGS, vec!["Privacy & Security".to_string()]);
        windows.insert(KEYCHAIN, vec!["login".to_string()]);
        windows.insert(NOTES, vec!["Groceries".to_string()]);
        let mut nodes = HashMap::new();
        let mut secure = f("AXTextField", "Password");
        secure.subrole = "AXSecureTextField";
        // the stand-in hands back a password field's value, which a real look never reads, so the room's own scrub shows
        secure.value = Some("hunter2".into());
        let mut area = f("AXTextArea", "");
        area.value = Some("Dear bank,".into());
        let mut cancel = f("AXButton", "Cancel");
        cancel.enabled = false;
        // an empty text field holds the empty text, as the Mac reads one
        let mut name = f("AXTextField", "Name");
        name.value = Some(String::new());
        nodes.insert((TEXTEDIT, 0), vec![f("AXWindow", "Untitled"), f("AXButton", "Save"), area, secure, cancel, name]);
        nodes.insert((TEXTEDIT, 1), vec![f("AXWindow", "Letter to the bank.rtf")]);
        nodes.insert((NOTES, 0), vec![f("AXWindow", "Groceries"), f("AXButton", "New Note")]);
        nodes.insert((OWN, 0), vec![f("AXWindow", "Manut AI"), f("AXButton", "Allow once")]);
        nodes.insert((SETTINGS, 0), vec![f("AXWindow", "Privacy & Security"), f("AXCheckBox", "Manut AI")]);
        // each control at its own place: the window is the root, the rest its children in order, one under another
        for list in nodes.values_mut() {
            for (i, x) in list.iter_mut().enumerate() {
                if i > 0 {
                    x.path = vec![i - 1];
                    x.frame = [100, 100 + 30 * i as i64, 80, 24];
                } else {
                    x.frame = [100, 80, 600, 400];
                }
            }
        }
        Stand {
            ax: AtomicBool::new(true),
            screen: AtomicBool::new(true),
            locked: AtomicBool::new(false),
            apps: Mutex::new(apps),
            windows: Mutex::new(windows),
            window_order: Mutex::new(HashMap::new()),
            nodes: Mutex::new(nodes),
            focused: Mutex::new(HashMap::new()),
            focused_control: Mutex::new(HashMap::new()),
            keyboard: Mutex::new(Some(Keyboard { current: layout("U.S.", &US), others: Vec::new() })),
            front: Mutex::new(Some(TEXTEDIT)),
            menu_shortcuts: Mutex::new(HashMap::new()),
            menu_shortcuts_truncated: Mutex::new(HashMap::new()),
            direct_menu_items: Mutex::new(HashMap::new()),
            activate_hook: Mutex::new(None),
            key_hook: Mutex::new(None),
            menu_hook: Mutex::new(None),
            activate_attempts: Mutex::new(Vec::new()),
            key_attempted_fronts: Mutex::new(Vec::new()),
            key_posted_fronts: Mutex::new(Vec::new()),
            calls: Mutex::new(Vec::new()),
            press_hook: Mutex::new(None),
            frame_hook: Mutex::new(None),
            scroll_hook: Mutex::new(None),
            tree_hook: Mutex::new(None),
            vision_hook: Mutex::new(None),
            type_text_hook: Mutex::new(None),
            hide_frames: AtomicBool::new(false),
            occluder: Mutex::new(None),
            no_window_at_point: AtomicBool::new(false),
            fail_tree: AtomicBool::new(false),
            fail_window_numbers: AtomicBool::new(false),
            capture_window_id_override: Mutex::new(None),
            unreadable_children: AtomicBool::new(false),
            fail_addresses: Mutex::new(HashMap::new()),
            on_after_tree: Mutex::new(None),
            on_windows: Mutex::new(None),
            on_capture: Mutex::new(None),
            on_settle_capture: Mutex::new(None),
        }
    }

    /// Simulates a failed accessibility address read on window `window` (0-based logical slot) of app `pid`.
    pub fn fail_addresses(&self, pid: i32, window: usize, fail: bool) {
        self.fail_addresses.lock_or_recover().insert((pid, window), fail);
    }

    /// One-shot hook invoked right after `tree_checked_by_id` (simulates window reorder/closure before capture).
    pub fn on_after_tree(&self, hook: impl Fn(&Stand) + Send + Sync + 'static) {
        *self.on_after_tree.lock_or_recover() = Some((0, Box::new(hook)));
    }

    /// One-shot hook invoked after skipping `skip` calls to `tree_checked_by_id`.
    pub fn on_after_nth_tree(&self, skip: usize, hook: impl Fn(&Stand) + Send + Sync + 'static) {
        *self.on_after_tree.lock_or_recover() = Some((skip, Box::new(hook)));
    }

    /// One-shot hook invoked right after `windows()` snapshots titles (simulates `Room::list` TOCTOU).
    pub fn on_windows(&self, hook: impl Fn(&Stand) + Send + Sync + 'static) {
        *self.on_windows.lock_or_recover() = Some(Box::new(hook));
    }

    /// One-shot hook invoked inside `capture_rgba_by_number` (simulates navigation or closure during capture).
    pub fn on_capture(&self, hook: impl Fn(&Stand) + Send + Sync + 'static) {
        *self.on_capture.lock_or_recover() = Some(Box::new(hook));
    }

    /// One-shot hook invoked inside `capture_rgba_by_number_within` (simulates navigation or closure during settle/observe).
    pub fn on_settle_capture(&self, hook: impl Fn(&Stand) + Send + Sync + 'static) {
        *self.on_settle_capture.lock_or_recover() = Some(Box::new(hook));
    }

    /// Sets a hook invoked inside `press` (to test slow desks and unclear failures).
    pub fn on_press(&self, hook: Option<Arc<dyn Fn() -> Result<(), String> + Send + Sync>>) {
        *self.press_hook.lock_or_recover() = hook;
    }

    /// Sets a custom RGBA frame producer for `(pid, window)` (used by masking, settle, and outcome tests).
    pub fn on_frame(&self, hook: Option<Arc<dyn Fn(i32, usize) -> Option<RgbaFrame> + Send + Sync>>) {
        *self.frame_hook.lock_or_recover() = hook;
    }

    /// Sets a hook invoked inside `scroll`.
    pub fn on_scroll(&self, hook: Option<Arc<dyn Fn(i32, f64, f64, i32, i32) -> Result<(), String> + Send + Sync>>) {
        *self.scroll_hook.lock_or_recover() = hook;
    }

    /// Sets a hook invoked at the start of `tree(pid, window)` (used to simulate async UI appearing or mid-step races).
    pub fn on_tree(&self, hook: Option<Arc<dyn Fn(i32, usize) + Send + Sync>>) {
        *self.tree_hook.lock_or_recover() = hook;
    }

    /// Sets a hook invoked for `scan_picture_links` (used by 60-window Vision + timeout/failure tests).
    pub fn on_vision_scan(
        &self,
        hook: Option<Arc<dyn Fn(&RgbaFrame, std::time::Duration) -> Result<Vec<[f64; 4]>, String> + Send + Sync>>,
    ) {
        *self.vision_hook.lock_or_recover() = hook;
    }

    /// Sets an optional hook overriding `type_text` mutation (e.g. to test unclear readback).
    pub fn on_type_text(&self, hook: Option<Arc<dyn Fn(i32, usize, usize, &str) -> Result<(), String> + Send + Sync>>) {
        *self.type_text_hook.lock_or_recover() = hook;
    }

    /// Reads the stored `selected_range` of control `i` in window `window` of `pid`.
    pub fn selected_range(&self, pid: i32, window: usize, i: usize) -> Option<(usize, usize)> {
        self.nodes.lock_or_recover().get(&(pid, window))?.get(i)?.selected_range
    }

    /// Makes `place()` report `frame: None` so tests verify fail-closed picture refusal when frames cannot be read.
    pub fn set_hide_frames(&self, hide: bool) {
        self.hide_frames.store(hide, Ordering::SeqCst);
    }

    /// Places an occluding window `(pid, window_number, rect)` above all other windows for `window_at_point` tests.
    pub fn set_occluding_window(&self, occluder: Option<(i32, u32, [i64; 4])>) {
        *self.occluder.lock_or_recover() = occluder;
    }

    /// Forces `window_at_point` to return `None` to test fail-closed occlusion handling.
    pub fn set_no_window_at_point(&self, none: bool) {
        self.no_window_at_point.store(none, Ordering::SeqCst);
    }

    /// Reorders `AXWindows` for `pid` to return logical slots in `order` while keeping window numbers and handles stable.
    pub fn reorder_windows(&self, pid: i32, order: Vec<usize>) {
        self.window_order.lock_or_recover().insert(pid, order);
    }

    /// Toggles Accessibility dynamically (to test permission withdrawal mid-step).
    pub fn set_accessibility(&self, ax: bool) {
        self.ax.store(ax, Ordering::SeqCst);
    }

    /// Toggles Screen capture dynamically (to test permission withdrawal mid-step).
    pub fn set_screen(&self, screen: bool) {
        self.screen.store(screen, Ordering::SeqCst);
    }

    /// Makes `tree()` fail with an AX error so tests verify observation failures are never mistaken for empty windows.
    pub fn set_fail_tree(&self, fail: bool) {
        self.fail_tree.store(fail, Ordering::SeqCst);
    }

    /// Makes `window_numbers()` fail with an AX error so tests verify unreadable enumeration never claims window closed.
    pub fn set_fail_window_numbers(&self, fail: bool) {
        self.fail_window_numbers.store(fail, Ordering::SeqCst);
    }

    /// Overrides the window ID reported by `capture_rgba_by_number` to test fail-closed window-identity mismatch checks.
    pub fn set_capture_window_id_override(&self, wid: Option<u32>) {
        *self.capture_window_id_override.lock_or_recover() = wid;
    }

    /// Marks `tree_checked()` as having unreadable AX children so tests verify fail-closed picture refusal.
    pub fn set_unreadable_children(&self, unreadable: bool) {
        self.unreadable_children.store(unreadable, Ordering::SeqCst);
    }

    fn slots_for(&self, pid: i32) -> Vec<usize> {
        if let Some(ord) = self.window_order.lock_or_recover().get(&pid) {
            return ord.clone();
        }
        let n = self.windows.lock_or_recover().get(&pid).map_or(0, Vec::len);
        (0..n).collect()
    }

    fn slot_at(&self, pid: i32, win_idx: usize) -> Option<usize> {
        self.slots_for(pid).get(win_idx).copied()
    }

    /// Appends a control node to window `w` of app `pid` (e.g. simulating dynamic UI appearing for `wait_until`).
    pub fn push_node(&self, pid: i32, window: usize, mut node: Facts) {
        let mut nodes = self.nodes.lock_or_recover();
        let list = nodes.get_mut(&(pid, window)).unwrap();
        let idx = list.len();
        if node.path.is_empty() && idx > 0 {
            node.path = vec![idx - 1];
        }
        if node.frame == [0, 0, 80, 24] {
            node.frame = [100, 100 + 30 * idx as i64, 80, 24];
        }
        list.push(node);
    }

    pub fn no_accessibility(self) -> Stand {
        self.ax.store(false, Ordering::SeqCst);
        self
    }

    pub fn no_screen(self) -> Stand {
        self.screen.store(false, Ordering::SeqCst);
        self
    }

    pub fn lock(&self, locked: bool) {
        self.locked.store(locked, Ordering::SeqCst);
    }

    /// Everything asked of the Mac that would read a window or act in one, in order.
    pub fn calls(&self) -> Vec<String> {
        self.calls.lock_or_recover().clone()
    }

    /// The actions alone: what changed something on the Mac.
    pub fn acts(&self) -> Vec<String> {
        self.calls().into_iter().filter(|c| ["press", "set", "type_text", "key", "menu", "scroll", "click_at"].iter().any(|v| c.starts_with(v))).collect()
    }

    pub fn change(&self, pid: i32, window: usize, i: usize, edit: impl FnOnce(&mut Facts)) {
        edit(&mut self.nodes.lock_or_recover().get_mut(&(pid, window)).unwrap()[i]);
    }

    pub fn remove(&self, pid: i32, window: usize, i: usize) {
        self.nodes.lock_or_recover().get_mut(&(pid, window)).unwrap().truncate(i);
    }

    /// The app's first window with this title gets the keyboard.
    pub fn focus(&self, pid: i32, title: &str) {
        let w = self.windows.lock_or_recover().get(&pid).and_then(|t| t.iter().position(|x| x == title));
        self.focused.lock_or_recover().insert(pid, w);
    }

    /// Window `w` of the app gets the keyboard, or with None no window the Mac can tell.
    pub fn focus_window(&self, pid: i32, w: Option<usize>) {
        self.focused.lock_or_recover().insert(pid, w);
    }

    /// App `pid` has the keyboard on the Mac, or with None no app the Mac can tell.
    pub fn front_app(&self, pid: Option<i32>) {
        *self.front.lock_or_recover() = pid;
    }

    pub fn set_menu_shortcuts(&self, pid: i32, items: Vec<MenuShortcut>) {
        self.menu_shortcuts.lock_or_recover().insert(pid, items);
    }

    pub fn set_menu_shortcuts_truncated(&self, pid: i32, truncated: bool) {
        self.menu_shortcuts_truncated.lock_or_recover().insert(pid, truncated);
    }

    pub fn set_direct_menu_item(&self, pid: i32, item: MenuShortcut) {
        self.direct_menu_items.lock_or_recover().insert((pid, item.path.clone()), item);
    }

    pub fn on_activate(&self, hook: Option<Arc<dyn Fn(i32) -> Result<(), String> + Send + Sync>>) {
        *self.activate_hook.lock_or_recover() = hook;
    }

    pub fn on_key(&self, hook: Option<Arc<dyn Fn(i32, &Chord, u16) -> Result<(), String> + Send + Sync>>) {
        *self.key_hook.lock_or_recover() = hook;
    }

    pub fn on_menu(&self, hook: Option<Arc<dyn Fn(i32, &[String]) -> Result<(), String> + Send + Sync>>) {
        *self.menu_hook.lock_or_recover() = hook;
    }

    pub fn activate_attempts(&self) -> Vec<(i32, Option<i32>)> {
        self.activate_attempts.lock_or_recover().clone()
    }

    pub fn key_attempted_fronts(&self) -> Vec<(i32, Option<i32>)> {
        self.key_attempted_fronts.lock_or_recover().clone()
    }

    pub fn key_posted_fronts(&self) -> Vec<(i32, Option<i32>)> {
        self.key_posted_fronts.lock_or_recover().clone()
    }

    /// Removes window slot `slot` from app `pid` (simulating `Cmd+W` / `Escape` closing a window).
    pub fn close_window(&self, pid: i32, slot: usize) {
        let count = self.windows.lock_or_recover().get(&pid).map_or(0, Vec::len);
        let mut order_map = self.window_order.lock_or_recover();
        if let Some(order) = order_map.get_mut(&pid) {
            order.retain(|&s| s != slot);
        } else {
            let remaining: Vec<usize> = (0..count).filter(|&s| s != slot).collect();
            order_map.insert(pid, remaining);
        }
        drop(order_map);
        let mut focused = self.focused.lock_or_recover();
        if focused.get(&pid).copied().flatten() == Some(slot) {
            focused.insert(pid, None);
        }
    }

    /// The keyboard layouts the Mac says are in use and turned on, or None for none it can read.
    pub fn set_keyboard(&self, k: Option<Keyboard>) {
        *self.keyboard.lock_or_recover() = k;
    }

    /// Control `i` of window `w` of app `pid` has the keyboard there, or with None the window itself.
    pub fn focus_control(&self, pid: i32, w: usize, i: Option<usize>) {
        let mut f = self.focused_control.lock_or_recover();
        match i {
            Some(i) => f.insert((pid, w), i),
            None => f.remove(&(pid, w)),
        };
    }

    /// Another window for app `pid`, its controls laid out as the first window's are: the root, then one under another.
    pub fn add_window(&self, pid: i32, title: &str, mut controls: Vec<Facts>) {
        for (i, x) in controls.iter_mut().enumerate() {
            if i > 0 {
                x.path = vec![i - 1];
                x.frame = [100, 100 + 30 * i as i64, 80, 24];
            } else {
                x.frame = [100, 80, 600, 400];
            }
        }
        let mut windows = self.windows.lock_or_recover();
        let list = windows.entry(pid).or_default();
        let slot = list.len();
        list.push(title.into());
        drop(windows);
        if let Some(ord) = self.window_order.lock_or_recover().get_mut(&pid) {
            ord.push(slot);
        }
        self.nodes.lock_or_recover().insert((pid, slot), controls);
    }

    /// Window `w` of app `pid` is now called `title` (a document renamed, a browser gone to another page).
    pub fn set_title(&self, pid: i32, w: usize, title: &str) {
        self.windows.lock_or_recover().get_mut(&pid).unwrap()[w] = title.into();
        self.change(pid, w, 0, |x| x.label = title.into());
    }

    pub fn add_app(&self, app: App) {
        self.apps.lock_or_recover().push(app);
    }

    pub fn quit(&self, pid: i32) {
        self.apps.lock_or_recover().retain(|a| a.pid != pid);
    }

    fn note(&self, c: String) {
        self.calls.lock_or_recover().push(c);
    }

    fn node(&self, pid: i32, window: usize, i: usize) -> Option<Node> {
        let nodes = self.nodes.lock_or_recover();
        let x = nodes.get(&(pid, window))?.get(i)?.clone();
        Some(Node { depth: x.depth.unwrap_or(usize::from(i > 0)), role: x.role.into(), subrole: x.subrole.into(), label: x.label, value: x.value, enabled: x.enabled, address: x.address, handle: Arc::new((pid, window, i)) as Handle })
    }

    fn collect_addresses(&self, pid: i32, slot: usize) -> Result<(Vec<String>, bool), String> {
        if self.fail_addresses.lock_or_recover().get(&(pid, slot)).copied().unwrap_or(false) {
            return Err("reading the window's address failed (accessibility error -25204).".into());
        }
        let nodes = self.nodes.lock_or_recover();
        let Some(list) = nodes.get(&(pid, slot)) else {
            return Ok((Vec::new(), false));
        };
        let non_web = list.iter().filter(|x| x.role != "AXWebArea").count();
        if non_web > MAX_ADDRESS_SCAN {
            return Err("That window has too many controls to verify every page address, so computer use will not touch it.".into());
        }
        let mut out = Vec::new();
        let mut unaddressed_web_area = false;
        for x in list {
            if x.role == "AXWebArea" {
                let has_addr = x
                    .address
                    .as_deref()
                    .map(super::room::clean)
                    .as_deref()
                    .map(str::trim)
                    .is_some_and(|a| !a.is_empty());
                if !has_addr {
                    unaddressed_web_area = true;
                }
            }
            if let Some(a) = x.address.as_ref().filter(|a| !super::room::clean(a).trim().is_empty()) {
                if !out.contains(a) {
                    out.push(a.clone());
                }
            }
        }
        Ok((out, unaddressed_web_area))
    }

    fn win_state_for_slot(&self, pid: i32, slot: usize) -> Result<Win, String> {
        let title = self
            .windows
            .lock_or_recover()
            .get(&pid)
            .and_then(|l| l.get(slot))
            .cloned()
            .ok_or("That window is no longer open.")?;
        let (addresses, unaddressed_web_area) = self.collect_addresses(pid, slot)?;
        Ok(Win { number: Some(window_number(pid, slot)), title, addresses, unaddressed_web_area })
    }

    /// Window `w` of app `pid` as the Mac says it is: the stand-in's windows are flat, so every address any of its
    /// controls shows counts as one the control is in. Returns `None` when address discovery fails or overflows.
    fn win(&self, pid: i32, w: usize) -> Option<Win> {
        self.win_state_for_slot(pid, w).ok()
    }

    fn at(handle: &Handle) -> (i32, usize, usize) {
        *handle.downcast_ref::<(i32, usize, usize)>().unwrap()
    }
}

impl Desk for Stand {
    fn accessibility(&self) -> bool {
        self.ax.load(Ordering::SeqCst)
    }
    fn screen(&self) -> bool {
        self.screen.load(Ordering::SeqCst)
    }
    fn locked(&self) -> bool {
        self.locked.load(Ordering::SeqCst)
    }
    fn own_pid(&self) -> i32 {
        OWN
    }
    fn apps(&self) -> Vec<App> {
        self.apps.lock_or_recover().clone()
    }
    fn windows(&self, pid: i32) -> Result<Vec<String>, String> {
        self.note(format!("windows {pid}"));
        let slots = self.slots_for(pid);
        let out = {
            let wins = self.windows.lock_or_recover();
            let Some(list) = wins.get(&pid) else { return Ok(Vec::new()) };
            slots.into_iter().filter_map(|s| list.get(s).cloned()).collect()
        };
        let hook = self.on_windows.lock_or_recover().take();
        if let Some(f) = hook {
            f(self);
        }
        Ok(out)
    }
    fn window_state(&self, pid: i32, window: usize) -> Result<Win, String> {
        self.note(format!("window_state {pid} {window}"));
        let slot = self.slot_at(pid, window).ok_or("That window is no longer open.")?;
        self.win_state_for_slot(pid, slot)
    }
    fn window_state_by_id(&self, pid: i32, id: u32) -> Result<Win, String> {
        self.note(format!("window_state_id {pid} {id}"));
        let slot = self
            .slots_for(pid)
            .into_iter()
            .find(|&s| window_number(pid, s) == id)
            .ok_or("That window is no longer open.")?;
        self.win_state_for_slot(pid, slot)
    }
    fn window_numbers(&self, pid: i32) -> Result<Vec<Option<u32>>, String> {
        if self.fail_window_numbers.load(Ordering::SeqCst) {
            return Err("could not read the app's windows".into());
        }
        Ok(self.slots_for(pid).into_iter().map(|s| Some(window_number(pid, s))).collect())
    }
    fn tree(&self, pid: i32, window: usize) -> Result<Vec<Node>, String> {
        self.note(format!("tree {pid} {window}"));
        if let Some(hook) = self.tree_hook.lock_or_recover().clone() {
            hook(pid, window);
        }
        if self.fail_tree.load(Ordering::SeqCst) {
            return Err("accessibility tree could not be read".into());
        }
        let Some(slot) = self.slot_at(pid, window) else {
            return Ok(Vec::new());
        };
        let n = self.nodes.lock_or_recover().get(&(pid, slot)).map_or(0, Vec::len);
        Ok((0..n).filter_map(|i| self.node(pid, slot, i)).collect())
    }
    fn tree_checked(&self, pid: i32, window: usize) -> Result<(Vec<Node>, bool), String> {
        let nodes = self.tree(pid, window)?;
        Ok((nodes, !self.unreadable_children.load(Ordering::SeqCst)))
    }
    fn tree_checked_by_id(&self, pid: i32, id: u32) -> Result<(Vec<Node>, bool), String> {
        let idx = self
            .slots_for(pid)
            .into_iter()
            .position(|s| window_number(pid, s) == id)
            .ok_or("That window is no longer open.")?;
        let out = self.tree_checked(pid, idx)?;
        let hook = {
            let mut slot = self.on_after_tree.lock_or_recover();
            match slot.as_mut() {
                Some((skip, _)) if *skip > 0 => {
                    *skip -= 1;
                    None
                }
                Some(_) => slot.take().map(|(_, f)| f),
                None => None,
            }
        };
        if let Some(f) = hook {
            f(self);
        }
        Ok(out)
    }
    fn capture_rgba(&self, pid: i32, window: usize) -> Result<Option<RgbaFrame>, String> {
        self.note(format!("capture {pid} {window}"));
        let slot = self.slot_at(pid, window).unwrap_or(window);
        if let Some(hook) = self.frame_hook.lock_or_recover().clone() {
            return Ok(hook(pid, slot));
        }
        let region = self
            .nodes
            .lock_or_recover()
            .get(&(pid, slot))
            .and_then(|l| l.first())
            .map(|r| [r.frame[0] as f64, r.frame[1] as f64, r.frame[2] as f64, r.frame[3] as f64])
            .unwrap_or([100.0, 80.0, 600.0, 400.0]);
        Ok(Some(RgbaFrame::new_solid(region[2].max(1.0) as u32, region[3].max(1.0) as u32, region, [245, 245, 245, 255])))
    }
    fn capture_rgba_by_number(&self, pid: i32, target_wid: u32) -> Result<Option<(RgbaFrame, u32)>, String> {
        self.note(format!("capture_wid {pid} {target_wid}"));
        let slot = self
            .slots_for(pid)
            .into_iter()
            .find(|&s| window_number(pid, s) == target_wid)
            .ok_or("that window is no longer open")?;
        let frame = if let Some(hook) = self.frame_hook.lock_or_recover().clone() {
            hook(pid, slot)
        } else {
            let region = self
                .nodes
                .lock_or_recover()
                .get(&(pid, slot))
                .and_then(|l| l.first())
                .map(|r| [r.frame[0] as f64, r.frame[1] as f64, r.frame[2] as f64, r.frame[3] as f64])
                .unwrap_or([100.0, 80.0, 600.0, 400.0]);
            Some(RgbaFrame::new_solid(region[2].max(1.0) as u32, region[3].max(1.0) as u32, region, [245, 245, 245, 255]))
        };
        let reported_wid = self.capture_window_id_override.lock_or_recover().unwrap_or(target_wid);
        let hook = self.on_capture.lock_or_recover().take();
        if let Some(f) = hook {
            f(self);
        }
        Ok(frame.map(|f| (f, reported_wid)))
    }
    fn capture_rgba_by_number_within(
        &self,
        pid: i32,
        target_wid: u32,
        _budget: std::time::Duration,
    ) -> Result<Option<(RgbaFrame, u32)>, String> {
        self.note(format!("capture_wid_within {pid} {target_wid}"));
        let slot = self
            .slots_for(pid)
            .into_iter()
            .find(|&s| window_number(pid, s) == target_wid)
            .ok_or("that window is no longer open")?;
        let frame = if let Some(hook) = self.frame_hook.lock_or_recover().clone() {
            hook(pid, slot)
        } else {
            let region = self
                .nodes
                .lock_or_recover()
                .get(&(pid, slot))
                .and_then(|l| l.first())
                .map(|r| [r.frame[0] as f64, r.frame[1] as f64, r.frame[2] as f64, r.frame[3] as f64])
                .unwrap_or([100.0, 80.0, 600.0, 400.0]);
            Some(RgbaFrame::new_solid(region[2].max(1.0) as u32, region[3].max(1.0) as u32, region, [245, 245, 245, 255]))
        };
        let reported_wid = self.capture_window_id_override.lock_or_recover().unwrap_or(target_wid);
        let hook = self.on_settle_capture.lock_or_recover().take();
        if let Some(f) = hook {
            f(self);
        }
        Ok(frame.map(|f| (f, reported_wid)))
    }
    fn text_bounds(&self, handle: &Handle, utf16_start: usize, utf16_len: usize) -> Option<[i64; 4]> {
        let (pid, w, i) = Stand::at(handle);
        let nodes = self.nodes.lock_or_recover();
        let x = nodes.get(&(pid, w))?.get(i)?;
        x.line_bounds.iter().find(|&&(s, l, _)| s == utf16_start && l == utf16_len).map(|&(_, _, r)| r)
    }
    fn scan_picture_links(&self, frame: &RgbaFrame, budget: std::time::Duration) -> Result<Vec<[f64; 4]>, String> {
        if let Some(hook) = self.vision_hook.lock_or_recover().clone() {
            return hook(frame, budget);
        }
        Ok(Vec::new())
    }
    fn can_insert_text(&self, handle: &Handle) -> bool {
        let (pid, w, i) = Stand::at(handle);
        self.nodes.lock_or_recover().get(&(pid, w)).and_then(|l| l.get(i)).is_some_and(|x| x.insert_settable)
    }
    fn again(&self, handle: &Handle) -> Option<Node> {
        let (pid, w, i) = Stand::at(handle);
        self.node(pid, w, i)
    }
    fn place(&self, handle: &Handle) -> Option<Place> {
        let (pid, w, i) = Stand::at(handle);
        let nodes = self.nodes.lock_or_recover();
        let x = nodes.get(&(pid, w))?.get(i)?;
        let frame = (!self.hide_frames.load(Ordering::SeqCst)).then_some(x.frame);
        Some(Place { window: Some(window_number(pid, w)), path: x.path.clone(), frame })
    }
    fn window_of(&self, handle: &Handle) -> Option<Win> {
        let (pid, w, i) = Stand::at(handle);
        self.nodes.lock_or_recover().get(&(pid, w))?.get(i)?;
        self.win(pid, w)
    }
    fn window_at_point(&self, x: f64, y: f64) -> Option<(i32, u32)> {
        if self.no_window_at_point.load(Ordering::SeqCst) {
            return None;
        }
        let contains = |r: [i64; 4]| {
            r[2] > 0 && r[3] > 0 && x >= r[0] as f64 && x < (r[0] + r[2]) as f64 && y >= r[1] as f64 && y < (r[1] + r[3]) as f64
        };
        if let Some((pid, win, r)) = *self.occluder.lock_or_recover() {
            if contains(r) {
                return Some((pid, win));
            }
        }
        let check_slot = |pid: i32, slot: usize| -> Option<(i32, u32)> {
            let nodes = self.nodes.lock_or_recover();
            let root = nodes.get(&(pid, slot))?.first()?;
            contains(root.frame).then(|| (pid, window_number(pid, slot)))
        };
        let front = *self.front.lock_or_recover();
        if let Some(fpid) = front {
            if let Some(fslot) = self.focused.lock_or_recover().get(&fpid).copied().unwrap_or(Some(0)) {
                if let Some(hit) = check_slot(fpid, fslot) {
                    return Some(hit);
                }
            }
            for slot in self.slots_for(fpid) {
                if let Some(hit) = check_slot(fpid, slot) {
                    return Some(hit);
                }
            }
        }
        let app_pids: Vec<i32> = self.apps.lock_or_recover().iter().map(|a| a.pid).collect();
        for pid in app_pids {
            if Some(pid) == front || pid == OWN {
                continue;
            }
            for slot in self.slots_for(pid) {
                if let Some(hit) = check_slot(pid, slot) {
                    return Some(hit);
                }
            }
        }
        None
    }
    fn focus(&self, pid: i32) -> Option<Focus> {
        let w = self.focused.lock_or_recover().get(&pid).copied().unwrap_or(Some(0))?;
        let window = self.win(pid, w)?;
        let i = self.focused_control.lock_or_recover().get(&(pid, w)).copied();
        let control = match i {
            Some(i) => {
                let n = self.node(pid, w, i)?;
                let p = self.place(&n.handle)?;
                Some((n, p))
            }
            None => None,
        };
        Some(Focus { window, control })
    }
    fn front(&self) -> Option<i32> {
        *self.front.lock_or_recover()
    }
    fn activate(&self, pid: i32) -> Result<(), String> {
        let before_front = *self.front.lock_or_recover();
        self.activate_attempts.lock_or_recover().push((pid, before_front));
        self.note(format!("activate {pid}"));
        let hook = self.activate_hook.lock_or_recover().clone();
        if let Some(h) = hook {
            return h(pid);
        }
        *self.front.lock_or_recover() = Some(pid);
        Ok(())
    }
    fn menu_shortcuts(&self, pid: i32) -> (Vec<MenuShortcut>, bool) {
        let items = self.menu_shortcuts.lock_or_recover().get(&pid).cloned().unwrap_or_default();
        let trunc = self.menu_shortcuts_truncated.lock_or_recover().get(&pid).copied().unwrap_or(false);
        (items, trunc)
    }
    fn menu_item_shortcut(&self, pid: i32, path: &[String]) -> Option<MenuShortcut> {
        if let Some(found) = self.direct_menu_items.lock_or_recover().get(&(pid, path.to_vec())).cloned() {
            return Some(found);
        }
        self.menu_shortcuts
            .lock_or_recover()
            .get(&pid)?
            .iter()
            .find(|m| m.path.len() == path.len() && m.path.iter().zip(path).all(|(a, b)| a.trim() == b.trim()))
            .cloned()
    }
    fn press(&self, handle: &Handle) -> Result<(), String> {
        let (pid, w, i) = Stand::at(handle);
        self.note(format!("press {pid} {w} {i}"));
        let hook = self.press_hook.lock_or_recover().clone();
        if let Some(h) = hook {
            return h();
        }
        Ok(())
    }
    fn release_held(&self) {
        self.note("release_held".into());
    }
    fn set_value(&self, handle: &Handle, text: &str) -> Result<(), String> {
        let (pid, w, i) = Stand::at(handle);
        self.note(format!("set {pid} {w} {i} {text}"));
        self.change(pid, w, i, |x| x.value = Some(text.into()));
        Ok(())
    }
    fn keyboard(&self) -> Result<Keyboard, String> {
        self.keyboard.lock_or_recover().clone().ok_or_else(|| "macOS did not say which keyboard layout is in use, so no key is pressed.".into())
    }
    fn key(&self, pid: i32, chord: &Chord, code: u16) -> Result<(), String> {
        // Hold `front`'s mutex guard continuously across attempt recording, active-app check, and post recording so
        // concurrent app switches cannot slip between the check and the simulated post record.
        {
            let front_guard = self.front.lock_or_recover();
            let front = *front_guard;
            self.key_attempted_fronts.lock_or_recover().push((pid, front));
            if front != Some(pid) {
                return Err("Another app is in front now, so the key was not pressed. Look again and ask again.".into());
            }
            self.key_posted_fronts.lock_or_recover().push((pid, front));
        }
        self.note(format!("key {pid} {} 0x{code:02X}", chord.shown()));
        let hook = self.key_hook.lock_or_recover().clone();
        if let Some(h) = hook {
            return h(pid, chord, code);
        }
        Ok(())
    }
    fn menu(&self, pid: i32, path: &[String]) -> Result<(), String> {
        self.note(format!("menu {pid} {}", path.join(" › ")));
        let hook = self.menu_hook.lock_or_recover().clone();
        if let Some(h) = hook {
            return h(pid, path);
        }
        Ok(())
    }
    fn scroll(&self, pid: i32, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> {
        self.note(format!("scroll {pid} {} {} {dx} {dy}", x.round() as i64, y.round() as i64));
        let hook = self.scroll_hook.lock_or_recover().clone();
        if let Some(h) = hook {
            return h(pid, x, y, dx, dy);
        }
        Ok(())
    }
    fn type_text(&self, handle: &Handle, pid: i32, expected_before: &str, text: &str) -> Result<(), String> {
        let (p, w, i) = Stand::at(handle);
        if !self.can_insert_text(handle) {
            return Err(INSERT_NOT_SETTABLE.into());
        }
        let current = self.nodes.lock_or_recover().get(&(p, w)).and_then(|l| l.get(i)).and_then(|x| x.value.clone());
        if current.as_deref() != Some(expected_before) {
            return Err(APPEND_HELD_CHANGED.into());
        }
        self.note(format!("type_text {pid} {w} {i} {text}"));
        if let Some(hook) = self.type_text_hook.lock_or_recover().clone() {
            return hook(p, w, i, text);
        }
        self.change(p, w, i, |x| {
            let saved = x.selected_range;
            let mut cur = x.value.clone().unwrap_or_default();
            let end_utf16 = cur.encode_utf16().count();
            x.selected_range = Some((end_utf16, 0));
            cur.push_str(text);
            x.value = Some(cur);
            x.selected_range = saved;
        });
        Ok(())
    }
    fn click_at(&self, pid: i32, x: f64, y: f64) -> Result<(), String> {
        self.note(format!("click_at {pid} {} {}", x.round() as i64, y.round() as i64));
        Ok(())
    }
    fn fast_clock(&self) -> bool {
        true
    }
}
