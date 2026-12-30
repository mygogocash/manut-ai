//! UI Automation elements to normalized accessibility nodes, pure.
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/windows/src/uia.rs`.
//!
//! Changes for Manut AI (item 413):
//! - Walk bounds match `computer/room.rs`: `MAX_NODES = 400`, `MAX_DEPTH = 30`.
//! - All acting types and functions (`Patterns`, `UiaAct`, `plan_act`, `locate`)
//!   are removed so this crate is read-only.
//! - Hardened password protection: `read_subtree` never descends into the
//!   children of a password element and immediately returns `None` if
//!   `under_password` is true, so nothing under a password box is ever read.

use crate::types::{AxNode, TargetBinding};

/// `UIA_*ControlTypeId` values.
pub mod control {
    pub const BUTTON: i32 = 50000;
    pub const CHECK_BOX: i32 = 50002;
    pub const COMBO_BOX: i32 = 50003;
    pub const EDIT: i32 = 50004;
    pub const HYPERLINK: i32 = 50005;
    pub const IMAGE: i32 = 50006;
    pub const LIST_ITEM: i32 = 50007;
    pub const MENU_ITEM: i32 = 50011;
    pub const RADIO_BUTTON: i32 = 50013;
    pub const SLIDER: i32 = 50015;
    pub const SPINNER: i32 = 50016;
    pub const TAB_ITEM: i32 = 50019;
    pub const TEXT: i32 = 50020;
    pub const TREE_ITEM: i32 = 50024;
    pub const DATA_ITEM: i32 = 50029;
    pub const DOCUMENT: i32 = 50030;
    pub const SPLIT_BUTTON: i32 = 50031;
    pub const WINDOW: i32 = 50032;
}

pub fn role(control_type: i32) -> &'static str {
    use control::*;
    match control_type {
        BUTTON | SPLIT_BUTTON => "button",
        EDIT => "field",
        DOCUMENT => "document",
        HYPERLINK => "link",
        TAB_ITEM => "tab",
        MENU_ITEM => "menuitem",
        DATA_ITEM => "cell",
        LIST_ITEM | TREE_ITEM => "row",
        CHECK_BOX => "checkbox",
        RADIO_BUTTON => "radio",
        COMBO_BOX => "combobox",
        SLIDER | SPINNER => "slider",
        TEXT => "text",
        IMAGE => "image",
        WINDOW => "window",
        _ => "group",
    }
}

/// `UIA_*PropertyId` values cached in one UI Automation cache request.
///
/// Security: NO text properties (`Name`, `AutomationId`, `ClassName`,
/// `HelpText`, `ValuePattern.Value`) are ever cached across the subtree. Text
/// is fetched per element only after verifying the element belongs to the
/// bound process and is neither a password field nor under one.
pub mod property {
    pub const BOUNDING_RECTANGLE: i32 = 30001;
    pub const PROCESS_ID: i32 = 30002;
    pub const CONTROL_TYPE: i32 = 30003;
    pub const NAME: i32 = 30005;
    pub const HAS_KEYBOARD_FOCUS: i32 = 30008;
    pub const IS_ENABLED: i32 = 30010;
    pub const AUTOMATION_ID: i32 = 30011;
    pub const CLASS_NAME: i32 = 30012;
    pub const HELP_TEXT: i32 = 30013;
    pub const IS_PASSWORD: i32 = 30019;
    pub const NATIVE_WINDOW_HANDLE: i32 = 30020;
    pub const IS_OFFSCREEN: i32 = 30022;
    /// `ValuePattern.Value` (30045): never cached.
    pub const VALUE_VALUE: i32 = 30045;
    /// `WindowPattern.IsModal`.
    pub const WINDOW_IS_MODAL: i32 = 30077;
    /// Windows 10 1809 and later; added best-effort when supported.
    pub const IS_DIALOG: i32 = 30174;

    /// Non-text structural metadata cached across the subtree.
    pub const CACHED: [i32; 8] = [
        BOUNDING_RECTANGLE,
        PROCESS_ID,
        CONTROL_TYPE,
        HAS_KEYBOARD_FOCUS,
        IS_ENABLED,
        IS_PASSWORD,
        NATIVE_WINDOW_HANDLE,
        IS_OFFSCREEN,
    ];

    /// Non-text boolean dialog flags cached best-effort; unknown reads as false.
    pub const DIALOG: [i32; 2] = [WINDOW_IS_MODAL, IS_DIALOG];
}

/// The window class of a classic Win32 dialog box (`MessageBox`, `DialogBox`).
pub const DIALOG_CLASS: &str = "#32770";

/// Whether an element represents a dialog or modal alert.
pub fn is_dialog(e: &UiaElement) -> bool {
    !e.is_password && (e.is_dialog || e.is_modal || (e.control_type == control::WINDOW && e.class_name == DIALOG_CLASS))
}

/// Longest field value kept in an element table.
pub const MAX_VALUE_CHARS: usize = 200;

/// Longest element text property (`name`, `help_text`, `automation_id`,
/// `class_name`) retained per node in Unicode scalar values.
pub const MAX_TEXT_CHARS: usize = 512;

/// Whether a control's value may be read: plain text fields and combo boxes
/// only, never a password field, never anything under one.
pub fn reads_value(control_type: i32, is_password: bool, under_password: bool) -> bool {
    !is_password && !under_password && matches!(control_type, control::EDIT | control::COMBO_BOX)
}

/// A field value clipped to `MAX_VALUE_CHARS` Unicode scalar values.
pub fn clip_value(v: &str) -> String {
    v.chars().take(MAX_VALUE_CHARS).collect()
}

/// An element text property clipped to `MAX_TEXT_CHARS` Unicode scalar values,
/// always preserving valid UTF-8 boundaries.
pub fn clip_text(s: &str) -> String {
    s.chars().take(MAX_TEXT_CHARS).collect()
}

/// Cached UIA properties extracted for one element.
#[derive(Debug, Clone, Default)]
pub struct UiaElement {
    pub control_type: i32,
    pub name: String,
    pub automation_id: String,
    pub help_text: String,
    /// `ValuePattern.Value`; never read for password fields or their descendants.
    pub value: Option<String>,
    pub is_enabled: bool,
    /// `UIA_IsPasswordPropertyId` (unknown counts as `true`).
    pub is_password: bool,
    /// `UIA_HasKeyboardFocusPropertyId`, or the target's focus window.
    pub has_keyboard_focus: bool,
    /// `UIA_NativeWindowHandlePropertyId` (0 for windowless elements).
    pub native_window: isize,
    pub process_id: u32,
    /// Bounding rectangle mapped to frame pixels.
    pub rect: [i64; 4],
    /// `UIA_ClassNamePropertyId`.
    pub class_name: String,
    /// `UIA_IsDialogPropertyId`.
    pub is_dialog: bool,
    /// `UIA_WindowIsModalPropertyId`.
    pub is_modal: bool,
    /// Scrolled or collapsed out of view.
    pub offscreen: bool,
    /// Among the first `MAX_NODES` elements inspected.
    pub first_read: bool,
    pub children: Vec<UiaElement>,
}

/// Walk bounds matching `apps/desktop/src-tauri/src/computer/room.rs`: at most
/// 400 kept elements and 30 levels deep, plus a hard scan cap (`MAX_SEEN`) so
/// huge offscreen lists cannot stall a read.
pub const MAX_NODES: usize = 400;
pub const MAX_DEPTH: usize = 30;
pub const MAX_SEEN: usize = 10_000;

/// Running counts against one read's walk bounds.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Budget {
    pub kept: usize,
    pub seen: usize,
}

impl Budget {
    fn spent(&self) -> bool {
        self.kept >= MAX_NODES || self.seen >= MAX_SEEN
    }
}

/// One element of a window's cached UIA subtree as `read_subtree` walks it.
pub trait Cached: Sized {
    /// `UIA_ProcessIdPropertyId`; unreadable MUST return `0` (treated as foreign).
    fn process_id(&self) -> u32;
    /// `UIA_IsOffscreenPropertyId`; `None` when unreadable.
    fn is_offscreen(&self) -> Option<bool>;
    /// `UIA_IsPasswordPropertyId`; unknown MUST return `true` (fail closed).
    fn is_password(&self) -> bool;
    /// `UIA_HasKeyboardFocusPropertyId`, or the target's focus window.
    fn has_focus(&self) -> bool;
    /// `BoundingRectangle` as `[left, top, width, height]` in screen pixels.
    fn rect(&self) -> [i64; 4];
    fn children(&self) -> impl Iterator<Item = Self>;
}

fn shown(rect: [i64; 4], view: Option<[i64; 4]>) -> bool {
    let (cx, cy) = (rect[0] + rect[2] / 2, rect[1] + rect[3] / 2);
    rect[2] > 1 && rect[3] > 1 && view.is_none_or(|v| cx >= v[0] && cy >= v[1] && cx < v[0] + v[2] && cy < v[1] + v[3])
}

fn narrow(view: Option<[i64; 4]>, rect: [i64; 4]) -> Option<[i64; 4]> {
    if rect[2] <= 0 || rect[3] <= 0 {
        return view;
    }
    let Some(v) = view else { return Some(rect) };
    let (left, top) = (v[0].max(rect[0]), v[1].max(rect[1]));
    let (right, bottom) = (
        (v[0] + v[2]).min(rect[0] + rect[2]),
        (v[1] + v[3]).min(rect[1] + rect[3]),
    );
    Some(if right > left && bottom > top {
        [left, top, right - left, bottom - top]
    } else {
        rect
    })
}

/// Walk a window's cached UIA subtree into pure `UiaElement` structs, bounded
/// by `MAX_NODES`, `MAX_DEPTH` and `MAX_SEEN`.
///
/// Security guarantees:
/// - If `under_password` is true, returns `None` immediately without reading
///   any property or descendant.
/// - Every inspected candidate increments `budget.seen` BEFORE foreign-process
///   rejection so many foreign children cannot bypass `MAX_SEEN`.
/// - If `target_pid == 0` or `e.process_id() != target_pid`, returns `None`
///   immediately without calling `read` or descending into foreign-process
///   subtrees (such as `SetParent` children, WebView2 or embedded vaults).
/// - If `e.is_password()` is true (cached or live; unknown fails closed),
///   passes `force_password = true` to `read`, does NOT descend into
///   `e.children()`, and forces all text fields blank and `value = None`.
/// - For kept (`listed || first_read`) parents, `read(e, false)` runs BEFORE
///   descending into children; if the parent's live check flips to password,
///   traversal stops immediately and zero descendants are visited.
pub fn read_subtree<E: Cached>(
    e: &E,
    target_pid: u32,
    under_password: bool,
    depth: usize,
    view: Option<[i64; 4]>,
    budget: &mut Budget,
    read: &mut dyn FnMut(&E, bool) -> UiaElement,
) -> Option<UiaElement> {
    if under_password || budget.spent() {
        return None;
    }
    // Charge every inspected candidate against MAX_SEEN before rejecting foreign PIDs.
    budget.seen += 1;
    let first_read = budget.seen <= MAX_NODES;
    if target_pid == 0 || e.process_id() != target_pid {
        return None;
    }
    let is_password = e.is_password();
    let rect = e.rect();
    let in_view = depth == 0 || e.is_offscreen() != Some(true) || shown(rect, view);
    let listed = in_view || is_password || e.has_focus();
    if listed {
        budget.kept += 1;
    }
    if is_password {
        // Never descend under a password element and scrub every text field.
        let mut out = read(e, true);
        scrub_password_element(&mut out);
        out.offscreen = !listed;
        out.first_read = first_read;
        return Some(out);
    }
    // For any node that will be retained (`listed || first_read`), perform the
    // parent's live read/password check BEFORE traversing children so a parent
    // that flipped to password after caching never has any descendant read.
    if listed || first_read {
        let mut out = read(e, false);
        if out.is_password {
            scrub_password_element(&mut out);
            out.offscreen = !listed;
            out.first_read = first_read;
            return Some(out);
        }
        let mut children = Vec::new();
        if depth < MAX_DEPTH && !budget.spent() {
            let view = if in_view { narrow(view, rect) } else { view };
            for c in e.children() {
                if budget.spent() {
                    break;
                }
                children.extend(read_subtree(&c, target_pid, false, depth + 1, view, budget, read));
            }
        }
        out.offscreen = !listed;
        out.first_read = first_read;
        out.children = children;
        return Some(out);
    }
    // Offscreen container past MAX_NODES: `e.is_password()` already ran live
    // before descent; only materialize `e` if a visible descendant survived.
    let mut children = Vec::new();
    if depth < MAX_DEPTH && !budget.spent() {
        for c in e.children() {
            if budget.spent() {
                break;
            }
            children.extend(read_subtree(&c, target_pid, false, depth + 1, view, budget, read));
        }
    }
    if children.is_empty() {
        return None;
    }
    let mut out = read(e, false);
    if out.is_password {
        scrub_password_element(&mut out);
    } else {
        out.children = children;
    }
    out.offscreen = true;
    out.first_read = false;
    Some(out)
}

fn scrub_password_element(out: &mut UiaElement) {
    out.is_password = true;
    out.name.clear();
    out.automation_id.clear();
    out.help_text.clear();
    out.class_name.clear();
    out.value = None;
    out.is_dialog = false;
    out.is_modal = false;
    out.children.clear();
}

fn non_empty(s: &str) -> Option<String> {
    (!s.trim().is_empty()).then(|| clip_text(s))
}

/// Convert a `UiaElement` tree to `AxNode`, tagging each node with its owning
/// `TargetBinding` via `start_time` and scrubbing password nodes a second time
/// as defense-in-depth.
pub fn to_ax(e: &UiaElement, start_time: &dyn Fn(u32) -> Option<u64>) -> AxNode {
    if e.is_password {
        return AxNode {
            role: role(e.control_type).to_string(),
            title: None,
            label: None,
            placeholder: None,
            id: None,
            value: None,
            enabled: e.is_enabled,
            secure: true,
            focused: e.has_keyboard_focus,
            owner: start_time(e.process_id).map(|start_time| TargetBinding {
                pid: e.process_id,
                start_time,
            }),
            rect: e.rect,
            dialog: false,
            offscreen: e.offscreen,
            first_read: e.first_read,
            children: Vec::new(),
        };
    }
    AxNode {
        role: role(e.control_type).to_string(),
        title: non_empty(&e.name),
        label: non_empty(&e.help_text),
        placeholder: None,
        id: non_empty(&e.automation_id),
        value: e.value.clone(),
        enabled: e.is_enabled,
        secure: false,
        focused: e.has_keyboard_focus,
        owner: start_time(e.process_id).map(|start_time| TargetBinding {
            pid: e.process_id,
            start_time,
        }),
        rect: e.rect,
        dialog: is_dialog(e),
        offscreen: e.offscreen,
        first_read: e.first_read,
        children: e.children.iter().map(|c| to_ax(c, start_time)).collect(),
    }
}

/// Convert a `UiaElement` tree to `AxNode` for `target`, dropping any node
/// (and its subtree) whose resolved `owner` does not equal `Some(target)`.
pub fn to_ax_for_target(
    e: &UiaElement,
    target: TargetBinding,
    start_time: &dyn Fn(u32) -> Option<u64>,
) -> Option<AxNode> {
    let owner = start_time(e.process_id).map(|start_time| TargetBinding {
        pid: e.process_id,
        start_time,
    });
    if owner != Some(target) {
        return None;
    }
    if e.is_password {
        return Some(AxNode {
            role: role(e.control_type).to_string(),
            title: None,
            label: None,
            placeholder: None,
            id: None,
            value: None,
            enabled: e.is_enabled,
            secure: true,
            focused: e.has_keyboard_focus,
            owner,
            rect: e.rect,
            dialog: false,
            offscreen: e.offscreen,
            first_read: e.first_read,
            children: Vec::new(),
        });
    }
    Some(AxNode {
        role: role(e.control_type).to_string(),
        title: non_empty(&e.name),
        label: non_empty(&e.help_text),
        placeholder: None,
        id: non_empty(&e.automation_id),
        value: e.value.clone(),
        enabled: e.is_enabled,
        secure: false,
        focused: e.has_keyboard_focus,
        owner,
        rect: e.rect,
        dialog: is_dialog(e),
        offscreen: e.offscreen,
        first_read: e.first_read,
        children: e
            .children
            .iter()
            .filter_map(|c| to_ax_for_target(c, target, start_time))
            .collect(),
    })
}

/// Mark a password edit as focused when `GetGUIThreadInfo` reports it as the
/// target thread's focus window (even while another app holds the foreground).
pub fn mark_focus_window(e: &mut UiaElement, hwnd: isize) {
    if hwnd != 0 && e.native_window == hwnd && e.is_password {
        e.has_keyboard_focus = true;
    }
    for c in &mut e.children {
        mark_focus_window(c, hwnd);
    }
}

/// Map a screen-pixel `BoundingRectangle` (`[left, top, width, height]`) into
/// pixels of the frame showing `region` at `frame` size.
pub fn frame_rect(screen: [f64; 4], region: [f64; 4], frame: [u32; 2]) -> [i64; 4] {
    if region[2] <= 0.0 || region[3] <= 0.0 {
        return [0, 0, 0, 0];
    }
    let sx = frame[0] as f64 / region[2];
    let sy = frame[1] as f64 / region[3];
    [
        ((screen[0] - region[0]) * sx).round() as i64,
        ((screen[1] - region[1]) * sy).round() as i64,
        (screen[2] * sx).round() as i64,
        (screen[3] * sy).round() as i64,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::privacy::{SECURE_ROLE, element_table, focused_element, types_into_secure};

    const LIST: i32 = 50008;
    const TOOL_BAR: i32 = 50021;
    const GROUP: i32 = 50026;

    #[derive(Default)]
    struct Fake {
        control_type: i32,
        name: String,
        value: Option<String>,
        offscreen: Option<bool>,
        password: Option<bool>, // None = unknown (must fail closed as password!)
        focused: bool,
        process_id: u32,
        rect: [i64; 4],
        children: Vec<Fake>,
    }

    impl Cached for &Fake {
        fn process_id(&self) -> u32 {
            self.process_id
        }
        fn is_offscreen(&self) -> Option<bool> {
            self.offscreen
        }
        fn is_password(&self) -> bool {
            // Unknown counts as a password (fail closed).
            self.password.unwrap_or(true)
        }
        fn has_focus(&self) -> bool {
            self.focused
        }
        fn rect(&self) -> [i64; 4] {
            self.rect
        }
        fn children(&self) -> impl Iterator<Item = Self> {
            self.children.iter()
        }
    }

    fn fake(control_type: i32, name: &str, rect: [i64; 4], children: Vec<Fake>) -> Fake {
        Fake {
            control_type,
            name: name.into(),
            offscreen: Some(false),
            password: Some(false),
            process_id: 10,
            rect,
            children,
            ..Default::default()
        }
    }

    fn out(mut e: Fake) -> Fake {
        e.offscreen = Some(true);
        e.children = e.children.into_iter().map(out).collect();
        e
    }

    fn read_fake(root: &Fake) -> (UiaElement, Budget, Vec<String>) {
        let (mut budget, mut visited) = (Budget::default(), Vec::new());
        let e = read_subtree(&root, 10, false, 0, None, &mut budget, &mut |e: &&Fake, force_pw| {
            visited.push(e.name.clone());
            let pw = force_pw || e.is_password();
            UiaElement {
                control_type: e.control_type,
                name: if pw { String::new() } else { e.name.clone() },
                value: if reads_value(e.control_type, pw, false) {
                    e.value.clone()
                } else {
                    None
                },
                is_enabled: true,
                is_password: pw,
                has_keyboard_focus: e.focused,
                process_id: e.process_id,
                rect: e.rect,
                ..Default::default()
            }
        })
        .expect("a window's root is always kept");
        (e, budget, visited)
    }

    fn listed(e: &UiaElement, frame: [u32; 2]) -> Vec<String> {
        let me = TargetBinding {
            pid: 10,
            start_time: 99,
        };
        let (table, _) = element_table(&[to_ax(e, &|_| Some(99))], me, frame);
        table
            .iter()
            .map(|e| format!("{} {}", e.role, e.title.as_deref().unwrap_or_default()))
            .collect()
    }

    #[test]
    fn walk_bounds_match_room_rs() {
        assert_eq!(MAX_NODES, 400);
        assert_eq!(MAX_DEPTH, 30);
    }

    #[test]
    fn values_are_read_for_plain_fields_only_and_no_text_property_is_cached() {
        assert!(reads_value(control::EDIT, false, false));
        assert!(reads_value(control::COMBO_BOX, false, false));
        assert!(!reads_value(control::EDIT, true, false));
        assert!(!reads_value(control::EDIT, false, true));
        assert!(!reads_value(control::BUTTON, false, false));
        assert!(!reads_value(control::DOCUMENT, false, false));
        assert_eq!(clip_value(&"x".repeat(500)).len(), MAX_VALUE_CHARS);
        // No text property (Value, Name, AutomationId, ClassName, HelpText)
        // is cached across the subtree, so password text is never prefetched.
        for text_prop in [
            property::VALUE_VALUE,
            property::NAME,
            property::AUTOMATION_ID,
            property::CLASS_NAME,
            property::HELP_TEXT,
        ] {
            assert!(
                !property::CACHED.contains(&text_prop) && !property::DIALOG.contains(&text_prop),
                "text property {text_prop} must not be cached across the subtree"
            );
        }
    }

    #[test]
    fn foreign_process_subtrees_are_never_visited_or_returned() {
        let mut vault_child = fake(control::EDIT, "VaultMasterSecret", [20, 60, 100, 20], vec![]);
        vault_child.process_id = 777;
        vault_child.value = Some("foreign-secret-val".into());

        let mut foreign_pane = fake(GROUP, "EmbeddedVault", [10, 50, 200, 100], vec![vault_child]);
        foreign_pane.process_id = 777;

        let mut unknown_pid = fake(control::EDIT, "UnknownPid", [10, 160, 200, 20], vec![]);
        unknown_pid.process_id = 0;

        let ok_btn = fake(control::BUTTON, "OK", [10, 10, 80, 24], vec![]);
        let window = fake(
            control::WINDOW,
            "Host",
            [0, 0, 400, 300],
            vec![ok_btn, foreign_pane, unknown_pid],
        );
        let (e, _, visited) = read_fake(&window);
        assert!(!visited.contains(&"EmbeddedVault".to_string()));
        assert!(!visited.contains(&"VaultMasterSecret".to_string()));
        assert!(!visited.contains(&"UnknownPid".to_string()));

        let me = TargetBinding {
            pid: 10,
            start_time: 99,
        };
        let ax = to_ax_for_target(&e, me, &|pid| (pid == 10).then_some(99)).expect("target root");
        let dumped = format!("{e:?} / {ax:?}");
        for leaked in ["EmbeddedVault", "VaultMasterSecret", "foreign-secret-val", "UnknownPid"] {
            assert!(!dumped.contains(leaked), "foreign text `{leaked}` leaked");
        }
        assert_eq!(ax.children.len(), 1);
        assert_eq!(ax.children[0].title.as_deref(), Some("OK"));
    }

    #[test]
    fn live_flip_to_password_inside_read_stops_before_reading_descendants() {
        let mut inner = fake(control::EDIT, "ChildSecret", [12, 52, 80, 20], vec![]);
        inner.value = Some("child-secret".into());
        let parent = fake(control::EDIT, "FlippedBox", [10, 50, 200, 24], vec![inner]);
        let window = fake(control::WINDOW, "Win", [0, 0, 400, 300], vec![parent]);
        let root = &window;
        let mut budget = Budget::default();
        let mut descendant_reads = 0usize;
        let e = read_subtree(&root, 10, false, 0, None, &mut budget, &mut |f: &&Fake, force_pw| {
            if f.name == "ChildSecret" {
                descendant_reads += 1;
            }
            let flipped = force_pw || f.name == "FlippedBox";
            UiaElement {
                control_type: f.control_type,
                name: f.name.clone(),
                value: f.value.clone(),
                is_enabled: true,
                is_password: flipped,
                process_id: f.process_id,
                rect: f.rect,
                ..Default::default()
            }
        })
        .expect("root");
        assert_eq!(descendant_reads, 0, "descendant text must never be read under a flipped parent");
        let dumped = format!("{e:?}");
        assert!(!dumped.contains("FlippedBox"));
        assert!(!dumped.contains("ChildSecret"));
        assert!(!dumped.contains("child-secret"));
        assert_eq!(e.children.len(), 1);
        assert!(e.children[0].is_password);
        assert!(e.children[0].children.is_empty());
    }

    #[test]
    fn foreign_children_are_charged_against_max_seen_limit_plus_one() {
        let mut children: Vec<Fake> = (0..MAX_SEEN + 1)
            .map(|i| {
                let mut f = fake(control::BUTTON, &format!("Foreign {i}"), [0, 0, 10, 10], vec![]);
                f.process_id = 777;
                f
            })
            .collect();
        children.push(fake(control::BUTTON, "TrailingSamePid", [0, 0, 10, 10], vec![]));
        let window = fake(control::WINDOW, "Host", [0, 0, 100, 100], children);
        let (e, budget, visited) = read_fake(&window);
        assert_eq!(budget.seen, MAX_SEEN);
        assert_eq!(budget.kept, 1);
        assert!(e.children.is_empty());
        assert!(!visited.contains(&"TrailingSamePid".to_string()));
    }

    #[test]
    fn text_properties_are_clipped_on_utf8_boundaries() {
        let long_thai = "น้ำทำต่ำ".repeat(200);
        assert!(long_thai.chars().count() > MAX_TEXT_CHARS);
        let clipped = clip_text(&long_thai);
        assert_eq!(clipped.chars().count(), MAX_TEXT_CHARS);
        let elem = UiaElement {
            control_type: control::TEXT,
            name: long_thai.clone(),
            help_text: long_thai.clone(),
            automation_id: long_thai,
            is_enabled: true,
            process_id: 10,
            rect: [0, 0, 100, 20],
            ..Default::default()
        };
        let me = TargetBinding {
            pid: 10,
            start_time: 99,
        };
        let ax = to_ax_for_target(&elem, me, &|_| Some(99)).expect("target node");
        assert_eq!(ax.title.as_deref().unwrap().chars().count(), MAX_TEXT_CHARS);
        assert_eq!(ax.label.as_deref().unwrap().chars().count(), MAX_TEXT_CHARS);
        assert_eq!(ax.id.as_deref().unwrap().chars().count(), MAX_TEXT_CHARS);
    }

    #[test]
    fn unknown_is_password_fails_closed_and_never_reads_descendants() {
        let mut child_field = fake(control::EDIT, "NestedPin", [12, 52, 80, 20], vec![]);
        child_field.value = Some("nested-secret-xyz".into());

        // Container whose is_password is unknown (None -> true).
        let unknown_pw = Fake {
            password: None,
            value: Some("top-secret-abc".into()),
            ..fake(control::EDIT, "SecretBox", [10, 50, 200, 24], vec![child_field])
        };

        let mut plain = fake(control::EDIT, "Name", [10, 10, 200, 24], vec![]);
        plain.value = Some("Mint".into());

        let window = fake(
            control::WINDOW,
            "Sign in",
            [0, 0, 400, 300],
            vec![plain, unknown_pw],
        );
        let (e, _, visited) = read_fake(&window);

        // The child under the unknown/password element was NEVER even visited!
        assert!(!visited.contains(&"NestedPin".to_string()), "descendant visited: {visited:?}");

        let ax = to_ax(&e, &|_| Some(99));
        let dumped_uia = format!("{e:?}");
        let dumped_ax = format!("{ax:?}");
        for secret in ["nested-secret-xyz", "top-secret-abc", "NestedPin", "SecretBox"] {
            assert!(!dumped_uia.contains(secret), "leaked into UiaElement");
            assert!(!dumped_ax.contains(secret), "leaked into AxNode");
        }

        let me = TargetBinding {
            pid: 10,
            start_time: 99,
        };
        let (table, _) = element_table(&[ax], me, [400, 300]);
        assert_eq!(table.len(), 2);
        assert_eq!(table[0].role, "field");
        assert_eq!(table[0].value.as_deref(), Some("Mint"));
        assert_eq!(table[1].role, SECURE_ROLE);
        assert_eq!(table[1].title, None);
        assert_eq!(table[1].value, None);
    }

    #[test]
    fn explicit_password_box_never_reads_nested_plain_edit_even_when_focused() {
        let mut nested = fake(control::EDIT, "InnerEdit", [12, 52, 80, 20], vec![]);
        nested.value = Some("inner-plain-secret".into());
        nested.focused = true;

        let mut pw = fake(control::EDIT, "Password", [10, 50, 200, 24], vec![nested]);
        pw.password = Some(true);
        pw.value = Some("outer-pw-secret".into());
        pw.focused = true;

        let window = fake(control::WINDOW, "Auth", [0, 0, 400, 300], vec![pw]);
        let (e, _, visited) = read_fake(&window);
        assert!(!visited.contains(&"InnerEdit".to_string()));
        let ax = to_ax(&e, &|_| Some(99));
        let me = TargetBinding {
            pid: 10,
            start_time: 99,
        };
        assert_eq!(focused_element(&[ax.clone()], me), Some((SECURE_ROLE.into(), String::new())));
        assert!(types_into_secure(&[ax.clone()], me, None));
        let dumped = format!("{ax:?}");
        for secret in ["inner-plain-secret", "outer-pw-secret", "InnerEdit", "Password"] {
            assert!(!dumped.contains(secret), "secret leaked into AxNode");
        }
    }

    #[test]
    fn a_read_ends_at_max_nodes_max_seen_and_max_depth() {
        let buttons = |n: usize, y: i64| -> Vec<Fake> {
            (0..n)
                .map(|i| fake(control::BUTTON, &format!("Button {i}"), [0, y, 10, 10], vec![]))
                .collect()
        };
        // Limit + 100 in view: stops at MAX_NODES (400).
        let wide = fake(control::WINDOW, "Wide", [0, 0, 10, 10], buttons(MAX_NODES + 100, 0));
        let (e, budget, _) = read_fake(&wide);
        assert_eq!(e.children.len(), MAX_NODES - 1);
        assert_eq!(
            budget,
            Budget {
                kept: MAX_NODES,
                seen: MAX_NODES
            }
        );

        // All out of view: stops at MAX_SEEN.
        let mut children: Vec<Fake> = buttons(MAX_SEEN + 50, -100).into_iter().map(out).collect();
        children.push(fake(control::BUTTON, "Last", [0, 0, 10, 10], vec![]));
        let (e, budget, _) = read_fake(&fake(control::WINDOW, "Long", [0, 0, 10, 10], children));
        assert!(e.children.iter().all(|c| c.offscreen && c.name != "Last"));
        assert_eq!(
            budget,
            Budget {
                kept: 1,
                seen: MAX_SEEN
            }
        );

        // Deeper than MAX_DEPTH (30): cut at depth 30.
        let mut deep = fake(GROUP, "Deepest", [0, 0, 10, 10], vec![]);
        for _ in 0..MAX_DEPTH + 5 {
            deep = fake(GROUP, "Group", [0, 0, 10, 10], vec![deep]);
        }
        assert_eq!(read_fake(&deep).1.kept, MAX_DEPTH + 1);
    }

    #[test]
    fn what_is_scrolled_out_of_view_is_not_listed() {
        let options = fake(
            LIST,
            "Country",
            [120, 424, 200, 40],
            vec![
                fake(control::LIST_ITEM, "Alpha", [120, 424, 200, 20], vec![]),
                fake(control::LIST_ITEM, "Beta", [120, 444, 200, 20], vec![]),
            ],
        );
        let window = fake(
            control::WINDOW,
            "Example",
            [0, 0, 1280, 800],
            vec![
                fake(
                    TOOL_BAR,
                    "Toolbar",
                    [0, 30, 1280, 60],
                    vec![fake(control::BUTTON, "Back", [8, 40, 32, 32], vec![])],
                ),
                fake(
                    control::DOCUMENT,
                    "Example",
                    [0, 90, 1280, 710],
                    vec![
                        out(fake(control::HYPERLINK, "Pricing", [120, 50, 80, 20], vec![])),
                        fake(control::HYPERLINK, "Docs", [120, 300, 60, 20], vec![]),
                        fake(control::COMBO_BOX, "Country", [120, 400, 200, 24], vec![out(options)]),
                    ],
                ),
            ],
        );
        let (e, _, _) = read_fake(&window);
        assert_eq!(
            listed(&e, [1280, 800]),
            ["button Back", "document Example", "link Docs", "combobox Country"]
        );
    }

    #[test]
    fn rects_map_into_the_frame() {
        assert_eq!(
            frame_rect([300.0, 200.0, 100.0, 40.0], [100.0, 100.0, 2560.0, 1600.0], [1280, 800]),
            [100, 50, 50, 20]
        );
        assert_eq!(frame_rect([10.0, 10.0, 20.0, 20.0], [0.0, 0.0, 0.0, 0.0], [100, 100]), [0, 0, 0, 0]);
    }

    #[test]
    fn focus_window_marks_password_edit_focused() {
        let mut pw = UiaElement {
            control_type: control::EDIT,
            is_password: true,
            is_enabled: true,
            native_window: 0x1234,
            process_id: 10,
            rect: [10, 50, 200, 24],
            ..Default::default()
        };
        mark_focus_window(&mut pw, 0x1234);
        assert!(pw.has_keyboard_focus);
        let ax = to_ax(&pw, &|_| Some(99));
        let me = TargetBinding {
            pid: 10,
            start_time: 99,
        };
        assert!(types_into_secure(&[ax], me, None));
    }
}
