//! Privacy rules for read-only accessibility trees and password manager
//! detection.
//!
//! Adapted from Freefall (`walidboulanouar/freefall`, commit
//! `b619728a38d37d1a084d00f8411d0ddbf82c67bb`, MIT, Copyright (c) 2026 Freefall
//! contributors): `clients/core/src/privacy.rs`. Capture scopes, screen-frame
//! blackouts (`black_out`, `visible_vaults_for`, `plan_capture`, `FrameGuard`),
//! and wire state helpers are left out so this crate only reads accessibility
//! trees.

use crate::types::{AxElement, AxNode, TargetBinding};

/// Password managers and the system's password windows, by process name
/// (the executable file stem, case and punctuation ignored).
pub const PASSWORD_MANAGER_APPS: &[&str] = &[
    "1password",
    "bitwarden",
    "keepassxc",
    "keepass",
    "dashlane",
    "lastpass",
    "protonpass",
    // Windows: the credential prompt (Windows Security).
    "credentialuibroker",
    // Linux entries kept from upstream for shared test parity.
    "seahorse",
    "gcrprompter",
    "kwalletmanager",
];

/// System password windows owned by a general process, by the exact window
/// title (case and punctuation ignored), and only for these owners: Explorer
/// shows Credential Manager, GNOME's Seahorse "Passwords and Keys", KDE's
/// wallet daemon "KDE Wallet". A browser page with the same words in its
/// title is not matched by this rule.
pub const PASSWORD_MANAGER_TITLES: &[(&str, &str)] = &[
    ("explorer", "credentialmanager"),
    ("seahorse", "passwordsandkeys"),
    ("kwalletd", "kdewallet"),
];

pub(crate) fn squash(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Strip a trailing `.exe` extension regardless of ASCII case.
pub(crate) fn strip_exe_suffix(file: &str) -> &str {
    match file.rsplit_once('.') {
        Some((stem, ext)) if ext.eq_ignore_ascii_case("exe") && !stem.is_empty() => stem,
        _ => file,
    }
}

/// Whether a window belongs to a password manager: `exe` is the owner's
/// executable path or name, `title` the window's title.
pub fn is_password_manager(exe: &str, title: &str) -> bool {
    let file = exe.rsplit(['/', '\\']).next().unwrap_or(exe);
    let stem = strip_exe_suffix(file);
    let app = squash(stem);
    if !app.is_empty() && PASSWORD_MANAGER_APPS.iter().any(|m| app.starts_with(m)) {
        return true;
    }
    let title = squash(title);
    PASSWORD_MANAGER_TITLES
        .iter()
        .any(|(owner, t)| app.starts_with(owner) && title == *t)
}

/// Longest `dialog` text, in characters.
pub const DIALOG_LIMIT: usize = 200;
/// Nodes read under a dialog for its text.
const DIALOG_NODES: usize = 80;

/// A dialog's title (its name, else its description), then the text nodes
/// under it, whitespace collapsed, repeats dropped, on one line and capped
/// at `DIALOG_LIMIT` characters. A bounded walk that never reads under a
/// secure field nor into another process's nodes.
pub fn dialog_text(d: &AxNode, binding: TargetBinding) -> String {
    let own = d
        .title
        .as_deref()
        .filter(|t| !t.trim().is_empty())
        .or(d.label.as_deref());
    let mut parts: Vec<&str> = own.into_iter().collect();
    let mut stack: Vec<&AxNode> = d.children.iter().rev().collect();
    let mut seen = 0;
    while let Some(n) = stack.pop() {
        if seen >= DIALOG_NODES {
            break;
        }
        seen += 1;
        if n.secure || n.owner != Some(binding) {
            continue; // never descend into a password field or foreign process
        }
        if n.role == "text"
            && let Some(t) = n.title.as_deref().or(n.value.as_deref())
        {
            parts.push(t);
        }
        stack.extend(n.children.iter().rev());
    }
    let mut out: Vec<String> = Vec::new();
    for p in parts {
        let p = p.split_whitespace().collect::<Vec<_>>().join(" ");
        if !p.is_empty() && !out.contains(&p) {
            out.push(p);
        }
    }
    out.join(" ").chars().take(DIALOG_LIMIT).collect()
}

/// Maximum number of elements returned in a numbered element table.
pub const MAX_ELEMENTS: usize = 150;
/// Role assigned to a password field in the element table (role and frame only;
/// never its name, value, dialog text, or descendants).
pub const SECURE_ROLE: &str = "password";
/// Error tag for operations that would touch a secure password field.
pub const SECURE_FIELD: &str = "secure_field";

const CONTROLS: [&str; 13] = [
    "button", "field", "link", "tab", "menuitem", "cell", "row", "checkbox", "radio", "combobox", "slider", "document",
    "terminal",
];
const CONTENT: [&str; 2] = ["text", "image"];

/// Build the numbered element table of the bound target: enabled controls,
/// then disabled ones, then text and images, each in reading order; at most
/// `MAX_ELEMENTS` (`truncated` when more). Nodes of other processes and their
/// subtrees, everything under a password field, nodes whose centre is outside
/// the frame, and nodes out of view (`AxNode::offscreen`, though not what is in
/// view under them) are dropped. A password field itself is listed by role
/// (`SECURE_ROLE`) and frame only: its name, value, id, and descendants never
/// leave. A node needs positive dimensions to be listed, while its children can
/// qualify independently.
pub fn element_table(roots: &[AxNode], binding: TargetBinding, frame: [u32; 2]) -> (Vec<AxElement>, bool) {
    let found = rows(roots, binding, frame, &|n| !n.offscreen);
    let truncated = found.len() > MAX_ELEMENTS;
    (number(found), truncated)
}

/// Rows out of view that were among the first `MAX_NODES` read, unnumbered,
/// less the rows `table` already holds, capped at `MAX_ELEMENTS`. Existing
/// `table` rows are excluded BEFORE applying `MAX_ELEMENTS` so visible rows
/// cannot displace retained offscreen rows. Never names a password field or
/// another process.
pub fn gate_table(roots: &[AxNode], binding: TargetBinding, frame: [u32; 2], table: &[AxElement]) -> Vec<AxElement> {
    let same = |a: &AxElement, b: &AxElement| {
        (&a.role, &a.title, &a.label, &a.placeholder, &a.id, a.x, a.y, a.w, a.h)
            == (&b.role, &b.title, &b.label, &b.placeholder, &b.id, b.x, b.y, b.w, b.h)
    };
    rows(roots, binding, frame, &|n| n.first_read)
        .into_iter()
        .map(|(_, n, dialog)| to_element(n, dialog, None))
        .filter(|e| !table.iter().any(|t| same(t, e)))
        .take(MAX_ELEMENTS)
        .collect()
}

type Found<'a> = Vec<(u8, &'a AxNode, Option<String>)>;

fn rows<'a>(
    roots: &'a [AxNode],
    binding: TargetBinding,
    frame: [u32; 2],
    listed: &dyn Fn(&AxNode) -> bool,
) -> Found<'a> {
    let mut found: Found = Vec::new();
    fn walk<'a>(
        n: &'a AxNode,
        binding: TargetBinding,
        frame: [u32; 2],
        listed: &dyn Fn(&AxNode) -> bool,
        dialog: Option<&str>,
        out: &mut Found<'a>,
    ) {
        if n.owner != Some(binding) {
            return; // drop the whole foreign subtree
        }
        let [x, y, w, h] = n.rect;
        let (cx, cy) = (x + w / 2, y + h / 2);
        let inside = w > 0 && h > 0 && cx >= 0 && cy >= 0 && cx < frame[0] as i64 && cy < frame[1] as i64 && listed(n);
        if n.secure {
            if inside && w > 1 && h > 1 {
                out.push((if n.enabled { 0 } else { 1 }, n, None));
            }
            return; // never descend under a password field
        }
        let group = if CONTROLS.contains(&n.role.as_str()) {
            Some(if n.enabled { 0 } else { 1 })
        } else if CONTENT.contains(&n.role.as_str()) {
            Some(2)
        } else {
            None
        };
        if let (Some(g), true) = (group, inside) {
            out.push((g, n, dialog.map(str::to_string)));
        }
        let own = n.dialog.then(|| dialog_text(n, binding)).filter(|t| !t.is_empty());
        let inner = own.as_deref().or(dialog);
        for c in &n.children {
            walk(c, binding, frame, listed, inner, out);
        }
    }
    for r in roots {
        walk(r, binding, frame, listed, None, &mut found);
    }
    found.sort_by_key(|(g, n, _)| (*g, n.rect[1], n.rect[0]));
    found
}

fn to_element(n: &AxNode, dialog: Option<String>, number: Option<u32>) -> AxElement {
    if n.secure {
        // Role and frame only: no name, value, id, or dialog text.
        AxElement {
            n: number,
            role: SECURE_ROLE.to_string(),
            x: n.rect[0],
            y: n.rect[1],
            w: n.rect[2],
            h: n.rect[3],
            ..Default::default()
        }
    } else {
        AxElement {
            n: number,
            role: n.role.clone(),
            title: n.title.clone(),
            label: n.label.clone(),
            placeholder: n.placeholder.clone(),
            id: n.id.clone(),
            value: n.value.clone(),
            enabled: (!n.enabled).then_some(false),
            dialog,
            x: n.rect[0],
            y: n.rect[1],
            w: n.rect[2],
            h: n.rect[3],
        }
    }
}

fn number(found: Found) -> Vec<AxElement> {
    found
        .into_iter()
        .take(MAX_ELEMENTS)
        .enumerate()
        .map(|(i, (_, n, dialog))| to_element(n, dialog, Some(i as u32 + 1)))
        .collect()
}

/// Whether keyboard focus or a given point sits inside a password field of the
/// bound target. Only roles, frames and focus are checked; foreign processes
/// are skipped.
pub fn types_into_secure(roots: &[AxNode], binding: TargetBinding, clicked: Option<(i64, i64)>) -> bool {
    fn walk(n: &AxNode, binding: TargetBinding, clicked: Option<(i64, i64)>) -> bool {
        if n.owner != Some(binding) {
            return false;
        }
        if n.secure {
            let [x, y, w, h] = n.rect;
            return n.focused || clicked.is_some_and(|(cx, cy)| cx >= x && cy >= y && cx < x + w && cy < y + h);
        }
        n.children.iter().any(|c| walk(c, binding, clicked))
    }
    roots.iter().any(|r| walk(r, binding, clicked))
}

/// Longest name `focused_element` reports, in characters.
pub const FOCUS_NAME_LIMIT: usize = 120;

/// The bound target's focused element: its role and name (title, label or
/// placeholder, else the nearest named ancestor's), never its value. A password
/// field is reported by role only (`SECURE_ROLE`, empty name), also when
/// something under it has focus. Foreign processes are skipped.
pub fn focused_element(roots: &[AxNode], binding: TargetBinding) -> Option<(String, String)> {
    fn own_name(n: &AxNode) -> Option<String> {
        [&n.title, &n.label, &n.placeholder]
            .into_iter()
            .flatten()
            .map(|s| s.split_whitespace().collect::<Vec<_>>().join(" "))
            .find(|s| !s.is_empty())
    }
    fn any_focused(n: &AxNode) -> bool {
        n.focused || n.children.iter().any(any_focused)
    }
    fn walk(n: &AxNode, binding: TargetBinding, named: Option<&str>) -> Option<(String, String)> {
        if n.owner != Some(binding) {
            return None;
        }
        if n.secure {
            return any_focused(n).then(|| (SECURE_ROLE.to_string(), String::new()));
        }
        let own = own_name(n);
        let named = own.as_deref().or(named);
        if let Some(inner) = n.children.iter().find_map(|c| walk(c, binding, named)) {
            return Some(inner);
        }
        n.focused.then(|| {
            let name = named.unwrap_or_default().chars().take(FOCUS_NAME_LIMIT).collect();
            (n.role.clone(), name)
        })
    }
    roots.iter().find_map(|r| walk(r, binding, None))
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: TargetBinding = TargetBinding {
        pid: 42,
        start_time: 1000,
    };
    const OTHER: TargetBinding = TargetBinding { pid: 7, start_time: 5 };

    fn node(role: &str, title: &str, owner: TargetBinding, rect: [i64; 4]) -> AxNode {
        AxNode {
            role: role.into(),
            title: Some(title.into()),
            enabled: true,
            owner: Some(owner),
            rect,
            ..Default::default()
        }
    }

    #[test]
    fn element_table_holds_only_the_target_and_lists_password_fields_by_role_and_frame_only() {
        let mut login = node("group", "login", APP, [0, 0, 400, 300]);
        let mut password = node("field", "Password", APP, [10, 50, 200, 20]);
        password.secure = true;
        password.label = Some("Your password".into());
        password.placeholder = Some("sample-pw-hint".into());
        password.id = Some("pw".into());
        password.value = Some("sample-secret-123".into());
        password.children.push(node("text", "inner-secret-456", APP, [12, 52, 10, 10]));
        let mut other_pw = node("field", "Other password", OTHER, [10, 250, 200, 20]);
        other_pw.secure = true;
        let mut disabled = node("button", "Later", APP, [10, 10, 50, 20]);
        disabled.enabled = false;
        login.children = vec![
            node("text", "Welcome", APP, [10, 0, 80, 10]),
            password,
            node("button", "Sign in", APP, [100, 100, 60, 20]),
            disabled,
            node("field", "User", APP, [10, 20, 200, 20]),
            node("button", "Other app", OTHER, [10, 200, 60, 20]),
            other_pw,
            node("button", "Offscreen", APP, [5000, 5000, 10, 10]),
        ];
        let (table, truncated) = element_table(&[login], APP, [400, 300]);
        let names: Vec<_> = table
            .iter()
            .map(|e| (e.n.unwrap(), e.role.as_str(), e.title.clone(), e.enabled))
            .collect();
        assert_eq!(
            names,
            vec![
                (1, "field", Some("User".to_string()), None),
                (2, SECURE_ROLE, None, None),
                (3, "button", Some("Sign in".to_string()), None),
                (4, "button", Some("Later".to_string()), Some(false)),
                (5, "text", Some("Welcome".to_string()), None),
            ]
        );
        assert_eq!(
            table[1],
            AxElement {
                n: Some(2),
                role: "password".into(),
                x: 10,
                y: 50,
                w: 200,
                h: 20,
                ..Default::default()
            }
        );
        let dumped = format!("{table:?}");
        for secret in ["sample-secret-123", "Your password", "inner-secret-456", "Other password"] {
            assert!(!dumped.contains(secret), "secret leaked into element table");
        }
        assert!(!truncated);
        let many: Vec<AxNode> = (0..200).map(|i| node("button", "b", APP, [i, 0, 1, 1])).collect();
        let (table, truncated) = element_table(&many, APP, [400, 300]);
        assert_eq!((table.len(), truncated), (MAX_ELEMENTS, true));
    }

    #[test]
    fn elements_in_a_dialog_carry_its_title_and_text_and_skip_passwords() {
        let mut win = node("window", "Reports", APP, [0, 0, 400, 300]);
        let mut dialog = node("group", "Delete report", APP, [50, 50, 300, 200]);
        dialog.dialog = true;
        let mut pw = node("field", "Password", APP, [60, 100, 100, 20]);
        pw.secure = true;
        pw.children.push(node("text", "hidden-child-val", APP, [60, 100, 10, 10]));
        dialog.children = vec![
            node("text", "Delete  \"Report 12\"?", APP, [60, 60, 200, 20]),
            node("text", "This cannot\nbe undone.", APP, [60, 80, 200, 20]),
            node("text", "Delete report", APP, [60, 90, 200, 5]),
            pw,
            node("text", "Other app", OTHER, [60, 120, 50, 10]),
            node("button", "OK", APP, [60, 150, 50, 20]),
        ];
        win.children = vec![node("button", "New", APP, [10, 10, 50, 20]), dialog];
        let (table, _) = element_table(&[win], APP, [400, 300]);
        let ok = table.iter().find(|e| e.title.as_deref() == Some("OK")).unwrap();
        let text = "Delete report Delete \"Report 12\"? This cannot be undone.";
        assert_eq!(ok.dialog.as_deref(), Some(text));
        let new = table.iter().find(|e| e.title.as_deref() == Some("New")).unwrap();
        assert_eq!(new.dialog, None);
        let pw = table.iter().find(|e| e.role == SECURE_ROLE).unwrap();
        assert_eq!((pw.title.as_deref(), pw.dialog.as_deref()), (None, None));
        assert!(!format!("{table:?}").contains("hidden-child-val"));
    }

    #[test]
    fn dialog_text_is_capped_and_empty_inner_dialog_keeps_outer() {
        let mut outer = node("window", "Erase disk?", APP, [0, 0, 400, 300]);
        outer.dialog = true;
        let mut inner = node("group", "", APP, [0, 0, 400, 300]);
        inner.title = None;
        inner.dialog = true;
        inner.children = vec![node("button", "Erase", APP, [10, 10, 50, 20])];
        outer.children = vec![inner];
        let (table, _) = element_table(&[outer], APP, [400, 300]);
        assert_eq!(table[0].dialog.as_deref(), Some("Erase disk?"));
        let mut long = node("window", &"x".repeat(500), APP, [0, 0, 400, 300]);
        long.dialog = true;
        assert_eq!(dialog_text(&long, APP).chars().count(), DIALOG_LIMIT);
    }

    #[test]
    fn focused_element_reports_password_by_role_only_and_never_values() {
        let mut window = node("window", "Untitled - Notepad", APP, [0, 0, 400, 300]);
        let mut editor = node("document", "", APP, [0, 20, 400, 280]);
        editor.value = Some("private draft".into());
        editor.focused = true;
        let mut foreign = node("button", "Send", OTHER, [0, 0, 10, 10]);
        foreign.focused = true;
        window.children = vec![foreign, editor];
        let roots = [window];
        assert_eq!(
            focused_element(&roots, APP),
            Some(("document".to_string(), "Untitled - Notepad".to_string()))
        );
        let mut password = node("field", "Password", APP, [10, 50, 200, 20]);
        password.secure = true;
        let mut inner = node("text", "nested-secret", APP, [10, 50, 200, 20]);
        inner.focused = true;
        password.children = vec![inner];
        assert_eq!(
            focused_element(&[password], APP),
            Some((SECURE_ROLE.to_string(), String::new()))
        );
    }

    #[test]
    fn password_managers_are_known_by_process_name_or_system_title() {
        for exe in [
            r"C:\Program Files\1Password\app\8\1Password.exe",
            r"C:\Program Files\1Password\1Password.Exe",
            r"C:\Program Files\Bitwarden\Bitwarden.exe",
            r"C:\Program Files\KeePassXC\KeePassXC.exe",
            r"C:\Program Files\KeePass Password Safe 2\KeePass.exe",
            "Dashlane.exe",
            "LastPass.exe",
            r"C:\Program Files\Proton\Pass\Proton Pass.exe",
            r"C:\Windows\System32\CredentialUIBroker.exe",
        ] {
            assert!(is_password_manager(exe, ""), "{exe}");
        }
        assert!(is_password_manager(r"C:\Windows\explorer.exe", "Credential Manager"));
        for (exe, title) in [
            (r"C:\Windows\System32\notepad.exe", "passwords.txt - Notepad"),
            (r"C:\Program Files\Mozilla Firefox\firefox.exe", "Bitwarden blog"),
            (r"C:\Program Files\Mozilla Firefox\firefox.exe", "Credential Manager"),
            (r"C:\Windows\explorer.exe", "Credential Manager tips"),
            ("", ""),
        ] {
            assert!(!is_password_manager(exe, title), "{exe} {title}");
        }
    }

    #[test]
    fn thai_text_round_trips_unchanged_in_element_table() {
        let label = "ชื่อร้านค้าและผู้ดูแล";
        let value = "ผู้ซื้อกุ้งญี่ปุ่นน้ำปั่น";
        let mut field = node("field", label, APP, [10, 20, 200, 26]);
        field.value = Some(value.into());
        let (table, _) = element_table(&[field], APP, [400, 300]);
        assert_eq!(table.len(), 1);
        assert_eq!(table[0].title.as_deref().unwrap().as_bytes(), label.as_bytes());
        assert_eq!(table[0].value.as_deref().unwrap().as_bytes(), value.as_bytes());
    }

    #[test]
    fn gate_table_excludes_existing_table_rows_before_applying_max_elements_cap() {
        let mut nodes: Vec<AxNode> = (0..MAX_ELEMENTS)
            .map(|i| {
                let mut n = node("button", &format!("Visible {i}"), APP, [i as i64, 0, 2, 2]);
                n.first_read = true;
                n
            })
            .collect();
        let mut extra = node("button", "Offscreen Gate", APP, [0, 50, 10, 10]);
        extra.offscreen = true;
        extra.first_read = true;
        nodes.push(extra);

        let (table, truncated) = element_table(&nodes, APP, [400, 300]);
        assert_eq!((table.len(), truncated), (MAX_ELEMENTS, false));

        let gated = gate_table(&nodes, APP, [400, 300], &table);
        assert_eq!(gated.len(), 1);
        assert_eq!(gated[0].n, None);
        assert_eq!(gated[0].title.as_deref(), Some("Offscreen Gate"));

        // More than MAX_ELEMENTS offscreen first_read rows stay capped at MAX_ELEMENTS.
        for i in 0..MAX_ELEMENTS + 10 {
            let mut n = node("button", &format!("Extra {i}"), APP, [i as i64, 80, 2, 2]);
            n.offscreen = true;
            n.first_read = true;
            nodes.push(n);
        }
        let gated_many = gate_table(&nodes, APP, [400, 300], &table);
        assert_eq!(gated_many.len(), MAX_ELEMENTS);
        assert!(gated_many.iter().all(|e| e.n.is_none()));
    }
}
