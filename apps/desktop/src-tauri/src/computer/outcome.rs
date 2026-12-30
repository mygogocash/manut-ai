//! After-action observation and outcome summary (item 408, `docs/computer-use.md`).
//!
//! Adapted from Opensky (`saadkamal/opensky` at `6b91746`, MIT: `app/controls/outcome.js` and `app/controls/guard.js`).
//!
//! After every mutating action (`click`, `set_value`, `type_text`, `press_key`, `choose_menu_item`, `scroll`,
//! `click_at`), looks again at the masked accessibility tree (and local frame when Screen capture is on) and reports
//! clearly what changed, or says explicitly when nothing visibly changed or when an expected control state was not
//! confirmed, always reminding the agent never to repeat the action by itself.

use super::capture::{FrameGate, RgbaFrame};
use super::room::{sanitize_reply_text, Focus, Node};

/// Opensky's scroll pixel comparison verdict (`app/controls/outcome.js::compare`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScrollVerdict {
    /// Content near the scroll point moved coherently in the requested direction.
    Moved,
    /// Content near the scroll point stayed still (or moved only in the opposite direction).
    Unchanged,
    /// Much changed near the scroll point, but coherent scroll distance could not be verified.
    Ambiguous,
}

/// Action metadata supplied to [`evaluate_outcome`].
#[derive(Clone, Debug)]
pub enum ActionKind {
    Click {
        target_role: String,
        before_value: Option<String>,
        after_value: Option<String>,
        point_pt: Option<[f64; 2]>,
    },
    ClickAt {
        point_pt: [f64; 2],
    },
    SetValue {
        expected: String,
        readback: Option<String>,
    },
    TypeText {
        appended: String,
        before_value: String,
        readback: Option<String>,
    },
    Key,
    Menu,
    Scroll {
        dx: i32,
        dy: i32,
        point_pt: [f64; 2],
    },
}

/// Lightweight, already-privacy-masked snapshot taken before and after an action.
#[derive(Clone, Debug, Default)]
pub struct Observation {
    pub title: Option<String>,
    /// `Some(nodes)` when the AX tree read succeeded; `None` when the tree could not be read (never confused with an
    /// empty window).
    pub nodes: Option<Vec<NodeSummary>>,
    pub focus_window: Option<u32>,
    pub focus_control: Option<String>,
    /// True when focus was successfully read AND confirmed to be inside the observed window, distinguishing confirmed
    /// focus loss (`focus_known == true && focus_control.is_none()`) from an unreadable focus read (`focus_known == false`).
    pub focus_known: bool,
    pub frame: Option<RgbaFrame>,
    /// True when the observed window was open before the action and confirmed gone from the app's live window list
    /// afterwards (e.g. `Cmd+W` or `Escape` closed a sheet/dialog/window).
    pub window_closed: bool,
}

/// Privacy-masked summary of one accessibility element (never holds password values or unmasked sensitive digits).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NodeSummary {
    pub role: String,
    pub label: String,
    pub value: Option<String>,
    pub enabled: bool,
}

impl Observation {
    pub fn from_masked(
        title: Option<String>,
        nodes: Option<&[Node]>,
        observed_window_number: Option<u32>,
        focus: Option<&Focus>,
        frame: Option<RgbaFrame>,
    ) -> Observation {
        let title = title.map(|t| sanitize_reply_text(&t));
        let summaries = nodes.map(|list| {
            list.iter()
                .map(|n| NodeSummary {
                    role: n.role.clone(),
                    label: sanitize_reply_text(&n.label),
                    value: if n.secure() { None } else { n.value.as_deref().map(sanitize_reply_text) },
                    enabled: n.enabled,
                })
                .collect()
        });
        let focus_window = focus.and_then(|f| f.window.number);
        // Only surface a focused control's label when it belongs to the observed window (never leak another window's
        // control label), and always sanitize it through `hide_links` + numeric masking.
        let same_window = match (observed_window_number, focus_window) {
            (Some(obs), Some(fw)) => obs == fw,
            (None, _) => false,
            (Some(_), None) => false,
        };
        let focus_control = if same_window {
            focus.and_then(|f| {
                f.control.as_ref().map(|(n, _)| {
                    let safe_label = sanitize_reply_text(&n.label);
                    format!("{} “{safe_label}”", n.role)
                })
            })
        } else {
            None
        };
        Observation { title, nodes: summaries, focus_window, focus_control, focus_known: same_window, frame, window_closed: false }
    }
}

/// Opensky `guard.js::expectedState`: for a plain click on a toggleable or selectable control whose boolean/0-1 state
/// is visible in `AXValue`, returns the expected post-click state (`Some("1")` or `Some("0")`), or `None` when not
/// predictable.
pub fn expected_toggle_state(role: &str, before_value: Option<&str>) -> Option<&'static str> {
    let cur = match before_value?.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "on" | "selected" | "checked" => true,
        "0" | "false" | "off" | "unselected" | "unchecked" => false,
        _ => return None,
    };
    match role {
        "AXRadioButton" | "AXTab" => Some("1"),
        "AXCheckBox" | "AXSwitch" | "AXMenuItem" => Some(if cur { "0" } else { "1" }),
        _ => None,
    }
}

/// Pure-Rust port of Opensky's narrow-column scroll motion verifier (`app/controls/outcome.js::compare`): compares
/// vertical (or horizontal) pixel shifts near `point_pt`, ignoring flat separator lines and rejecting opposite-direction
/// motion.
pub fn compare_scroll(before: &RgbaFrame, after: &RgbaFrame, point_pt: [f64; 2], dx: i32, dy: i32) -> ScrollVerdict {
    if !before.valid() || !after.valid() || before.width != after.width || before.height != after.height {
        return ScrollVerdict::Unchanged;
    }
    if before.width < 32 || before.height < 32 || (dx == 0 && dy == 0) {
        return ScrollVerdict::Unchanged;
    }
    if before.pixels == after.pixels {
        return ScrollVerdict::Unchanged;
    }
    // Transpose into vertical scroll comparison when scrolling horizontally.
    if dy == 0 && dx != 0 {
        let bt = transpose_frame(before);
        let at = transpose_frame(after);
        let pt = [point_pt[1], point_pt[0]];
        return compare_vertical_scroll(&bt, &at, pt, dx);
    }
    compare_vertical_scroll(before, after, point_pt, dy)
}

fn transpose_frame(f: &RgbaFrame) -> RgbaFrame {
    let w = f.width as usize;
    let h = f.height as usize;
    let mut pixels = vec![0u8; w * h * 4];
    for y in 0..h {
        for x in 0..w {
            let src = (y * w + x) * 4;
            let dst = (x * h + y) * 4;
            pixels[dst..dst + 4].copy_from_slice(&f.pixels[src..src + 4]);
        }
    }
    RgbaFrame {
        width: f.height,
        height: f.width,
        region: [f.region[1], f.region[0], f.region[3], f.region[2]],
        pixels,
    }
}

fn compare_vertical_scroll(before: &RgbaFrame, after: &RgbaFrame, point_pt: [f64; 2], dy: i32) -> ScrollVerdict {
    let w = before.width as usize;
    let h = before.height as usize;
    let (cx, cy) = before.point_to_pixel(point_pt[0], point_pt[1]).unwrap_or((w / 2, h / 2));
    let wide = (w / 16).clamp(8, 32);
    let left = cx.saturating_sub(wide / 2).min(w - wide);
    let radius = (h * 45 / 100).max(16);
    let top = cy.saturating_sub(radius);
    let bottom = (cy + radius).min(h);
    let max_shift = ((bottom - top) * 3 / 4).clamp(4, h - 1);

    // Sample grayscale row signatures across the central column strip.
    let strip = |frame: &RgbaFrame| -> Vec<Vec<u8>> {
        let mut rows = Vec::with_capacity(h);
        for y in 0..h {
            let mut row = Vec::with_capacity(wide);
            for x in left..left + wide {
                let idx = (y * w + x) * 4;
                let luma = ((frame.pixels[idx] as u32 * 77 + frame.pixels[idx + 1] as u32 * 150 + frame.pixels[idx + 2] as u32 * 29) >> 8) as u8;
                row.push(luma);
            }
            rows.push(row);
        }
        rows
    };

    let rb = strip(before);
    let ra = strip(after);

    let flat = |row: &[u8]| -> bool {
        let Some(&first) = row.first() else { return true };
        row.iter().all(|&v| v.abs_diff(first) <= 4)
    };
    let row_diff = |a: &[u8], b: &[u8]| -> u32 {
        a.iter().zip(b.iter()).map(|(&x, &y)| x.abs_diff(y) as u32).sum()
    };

    // Count how many non-flat rows actually changed inside the pane strip.
    let mut changed_rows = 0usize;
    for y in top..bottom {
        if !flat(&rb[y]) && row_diff(&rb[y], &ra[y]) > (wide as u32) * 3 {
            changed_rows += 1;
        }
    }
    if changed_rows == 0 {
        return ScrollVerdict::Unchanged;
    }

    // Score candidate vertical shifts `s` in both directions: when scrolling down (`dy > 0`), content moves UP on screen
    // (`after[y - s] ≈ before[y]`, so `s_up > 0`); when scrolling up (`dy < 0`), content moves DOWN (`after[y + s] ≈ before[y]`).
    let score_dir = |content_moves_up: bool| -> (f64, usize) {
        let mut best_score = 0.0f64;
        let mut best_shift = 0usize;
        for shift in 2..=max_shift {
            let mut matched = 0usize;
            let mut compared = 0usize;
            for y in top..bottom {
                let other = if content_moves_up {
                    if y < shift { continue; }
                    y - shift
                } else {
                    if y + shift >= h { continue; }
                    y + shift
                };
                if flat(&rb[y]) {
                    continue;
                }
                compared += 1;
                if row_diff(&rb[y], &ra[other]) <= (wide as u32) * 3 {
                    matched += 1;
                }
            }
            if compared >= 4 {
                let share = matched as f64 / compared as f64;
                let score = (matched as f64) * share;
                if score > best_score {
                    best_score = score;
                    best_shift = shift;
                }
            }
        }
        (best_score, best_shift)
    };

    let want_up = dy > 0;
    let (forward, _) = score_dir(want_up);
    let (backward, _) = score_dir(!want_up);

    if forward >= 4.0 && forward > backward * 2.0 {
        ScrollVerdict::Moved
    } else if backward >= 4.0 && backward > forward * 2.0 {
        // Content moved opposite the requested direction.
        ScrollVerdict::Unchanged
    } else if changed_rows >= 4 {
        ScrollVerdict::Ambiguous
    } else {
        ScrollVerdict::Unchanged
    }
}

/// Structured result of comparing pre- and post-action observations.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome {
    /// True only when a concrete tree, focus, toggle, readback, scroll or pixel change was observed.
    pub changed: bool,
    /// Human-readable summary of what changed (or why nothing changed / result is unclear).
    pub summary: String,
}

/// Evaluates what changed between `before` and `after`, taking the cases from Opensky's `outcome.js` and `guard.js`.
/// Sets `changed = true` only when an actual visible or readback change was confirmed.
pub fn evaluate_outcome(kind: &ActionKind, before: &Observation, after: &Observation) -> Outcome {
    let mut notes: Vec<String> = Vec::new();
    let mut saw_tree_change = false;

    // 0. Target window closed after the action.
    if after.window_closed {
        notes.push("The window closed.".into());
        saw_tree_change = true;
    }

    // 1. Window title change (already sanitized through `hide_links` + numeric masking).
    if before.title != after.title {
        if let (Some(a), Some(b)) = (&before.title, &after.title) {
            let a = sanitize_reply_text(a);
            let b = sanitize_reply_text(b);
            if a != b {
                notes.push(format!("Window title changed from “{a}” to “{b}”."));
                saw_tree_change = true;
            }
        }
    }

    // 2. Focus moved elsewhere (Opensky `guard.js::elsewhereNow`).
    let focus_moved = match (before.focus_window, after.focus_window) {
        (Some(w0), Some(w1)) if w0 != w1 => {
            notes.push("Focus moved to a different window.".into());
            saw_tree_change = true;
            true
        }
        _ if before.focus_control != after.focus_control => {
            if let Some(now_c) = &after.focus_control {
                let safe_c = sanitize_reply_text(now_c);
                notes.push(format!("Focus moved to {safe_c}."));
                saw_tree_change = true;
            } else if after.focus_known && before.focus_control.is_some() && !after.window_closed && after.nodes.is_some() {
                notes.push("Focus left the control.".into());
                saw_tree_change = true;
            }
            // Only count focus movement when focus actually changed to another window/control or confirmed leaving.
            saw_tree_change
        }
        _ => false,
    };

    // 3. Tree element additions, removals, value changes, and enabled changes (only when both AX reads succeeded).
    let tree_compared = match (&before.nodes, &after.nodes) {
        (Some(bn), Some(an)) => {
            let added = an.len().saturating_sub(bn.len());
            let removed = bn.len().saturating_sub(an.len());
            if added > 0 {
                notes.push(format!("+{added} control(s) appeared."));
                saw_tree_change = true;
            } else if removed > 0 {
                notes.push(format!("-{removed} control(s) disappeared."));
                saw_tree_change = true;
            }
            let mut changed_controls = Vec::new();
            for (a, b) in bn.iter().zip(an.iter()) {
                if a.label != b.label || a.value != b.value || a.enabled != b.enabled {
                    let name = if b.label.is_empty() { b.role.clone() } else { sanitize_reply_text(&b.label) };
                    changed_controls.push(name);
                    if changed_controls.len() >= 3 {
                        break;
                    }
                }
            }
            if !changed_controls.is_empty() {
                notes.push(format!("Updated: {}.", changed_controls.join(", ")));
                saw_tree_change = true;
            }
            true
        }
        _ => false,
    };

    // 4. Action-specific Opensky checks.
    match kind {
        ActionKind::Click { target_role, before_value, after_value, point_pt } => {
            if let Some(expected) = expected_toggle_state(target_role, before_value.as_deref()) {
                let confirmed = after_value.as_deref().is_some_and(|v| {
                    let norm = v.trim().to_ascii_lowercase();
                    (expected == "1" && matches!(norm.as_str(), "1" | "true" | "on" | "selected" | "checked"))
                        || (expected == "0" && matches!(norm.as_str(), "0" | "false" | "off" | "unselected" | "unchecked"))
                });
                if !confirmed {
                    return Outcome {
                        changed: false,
                        summary: "The app did not confirm the expected state change. Do not repeat the click by itself; call `get_app_state` to check.".into(),
                    };
                }
                notes.push(format!("State confirmed ({expected})."));
                saw_tree_change = true;
            }
            if !saw_tree_change {
                if !tree_compared && before.frame.is_none() && after.frame.is_none() {
                    return Outcome {
                        changed: false,
                        summary: "Could not re-read the window tree after clicking, so the outcome could not be confirmed; do not repeat the click by itself and call `get_app_state` to check.".into(),
                    };
                }
                let (changed, summary) = classify_click_pixels(before.frame.as_ref(), after.frame.as_ref(), *point_pt);
                return Outcome { changed, summary };
            }
        }
        ActionKind::ClickAt { point_pt } => {
            if !saw_tree_change {
                if !tree_compared && before.frame.is_none() && after.frame.is_none() {
                    return Outcome {
                        changed: false,
                        summary: "Could not re-read the window tree after clicking, so the outcome could not be confirmed; do not repeat the click by itself and call `get_app_state` to check.".into(),
                    };
                }
                let (changed, summary) = classify_click_pixels(before.frame.as_ref(), after.frame.as_ref(), Some(*point_pt));
                return Outcome { changed, summary };
            }
        }
        ActionKind::Scroll { dx, dy, point_pt } => {
            if let (Some(bf), Some(af)) = (&before.frame, &after.frame) {
                match compare_scroll(bf, af, *point_pt, *dx, *dy) {
                    ScrollVerdict::Moved => {
                        if notes.is_empty() {
                            notes.push("The scrolled content moved in the requested direction.".into());
                        }
                    }
                    ScrollVerdict::Ambiguous => {
                        if !saw_tree_change {
                            return Outcome {
                                changed: true,
                                summary: "The content there changed, but Manut AI could not verify how far it scrolled. Look where it is now before deciding whether to scroll again.".into(),
                            };
                        }
                    }
                    ScrollVerdict::Unchanged => {
                        if !saw_tree_change {
                            return Outcome {
                                changed: false,
                                summary: "No visible change: could not verify scrolling in the requested direction (it may be at the boundary). Do not repeat this scroll by itself.".into(),
                            };
                        }
                    }
                }
            } else if !saw_tree_change {
                if !tree_compared {
                    return Outcome {
                        changed: false,
                        summary: "Could not re-read the window tree after scrolling, so the outcome could not be confirmed; do not repeat this scroll by itself and call `get_app_state` to check.".into(),
                    };
                }
                return Outcome {
                    changed: false,
                    summary: "No visible change in the tree after scrolling. Do not repeat this scroll by itself; call `get_app_state` to check.".into(),
                };
            }
        }
        ActionKind::SetValue { expected, readback } => {
            if readback.as_deref() == Some(expected.as_str()) {
                return Outcome { changed: true, summary: "it now holds exactly that text.".into() };
            }
            return Outcome {
                changed: false,
                summary: "The field does not read back as exactly that text, so the result is unclear; do not repeat the action by itself and check with `get_app_state` before going on.".into(),
            };
        }
        ActionKind::TypeText { appended, before_value, readback } => {
            let expected = format!("{before_value}{appended}");
            if readback.as_deref() == Some(expected.as_str()) {
                return Outcome { changed: true, summary: "Appended the text without replacing what was already in the field.".into() };
            }
            return Outcome {
                changed: false,
                summary: "The field did not read back as exactly the old text followed by the new text, so the result is unclear; do not repeat by itself and check with `get_app_state`.".into(),
            };
        }
        ActionKind::Key | ActionKind::Menu => {
            if !saw_tree_change && !focus_moved {
                if let (Some(bf), Some(af)) = (&before.frame, &after.frame) {
                    if pixel_diff_rect(bf, af).is_some_and(|r| !super::settle::is_caret_rect(r)) {
                        return Outcome {
                            changed: true,
                            summary: "The window pixels changed. Call `get_app_state` to inspect what changed.".into(),
                        };
                    }
                }
                if !tree_compared {
                    return Outcome {
                        changed: false,
                        summary: "Could not re-read the window tree after the action, so the outcome could not be confirmed; do not repeat it by itself and call `get_app_state` to check.".into(),
                    };
                }
                return Outcome {
                    changed: false,
                    summary: "No visible change. Do not repeat this action by itself; call `get_app_state` or ask the person.".into(),
                };
            }
        }
    }

    if notes.is_empty() {
        if !tree_compared {
            Outcome {
                changed: false,
                summary: "Could not re-read the window tree after the action, so the outcome could not be confirmed; call `get_app_state` to check.".into(),
            }
        } else {
            Outcome {
                changed: false,
                summary: "No visible change. Do not repeat this action by itself; call `get_app_state` or ask the person.".into(),
            }
        }
    } else {
        Outcome { changed: true, summary: notes.join(" ") }
    }
}

/// Summarizes what changed between `before` and `after` in plain words, taking the cases from Opensky's `outcome.js`
/// and `guard.js`. Always states clearly when nothing visibly changed so the agent never repeats blindly.
#[cfg(test)]
pub fn summarize_outcome(kind: &ActionKind, before: &Observation, after: &Observation) -> String {
    evaluate_outcome(kind, before, after).summary
}

fn pixel_diff_rect(before: &RgbaFrame, after: &RgbaFrame) -> Option<[i32; 4]> {
    if !before.valid() || !after.valid() || before.width != after.width || before.height != after.height {
        return None;
    }
    let mut gate = FrameGate::default();
    let g1 = FrameGate::grid_rgba(&before.pixels, before.width as usize, before.height as usize);
    let _ = gate.feed(&g1, before.width as i32, before.height as i32);
    let g2 = FrameGate::grid_rgba(&after.pixels, after.width as usize, after.height as usize);
    gate.feed(&g2, after.width as i32, after.height as i32)
}

/// Opensky `guard.js` click-pixel classification: change near click vs change elsewhere (`nearby`) vs no visible change
/// (`uncertainClick`). Returns `(changed, summary)`.
fn classify_click_pixels(before: Option<&RgbaFrame>, after: Option<&RgbaFrame>, point_pt: Option<[f64; 2]>) -> (bool, String) {
    let (Some(bf), Some(af)) = (before, after) else {
        return (false, "No visible change in the tree. Do not repeat the click by itself; call `get_app_state` to check.".into());
    };
    let Some([rx, ry, rw, rh]) = pixel_diff_rect(bf, af).filter(|&r| !super::settle::is_caret_rect(r)) else {
        return (false, "No visible change near the click. Do not repeat the click or assume it worked; call `get_app_state` to check.".into());
    };
    if let Some([x, y]) = point_pt {
        if let Some((px, py)) = bf.point_to_pixel(x, y) {
            let margin = 48i32;
            let near = (px as i32) >= rx - margin
                && (px as i32) <= rx + rw + margin
                && (py as i32) >= ry - margin
                && (py as i32) <= ry + rh + margin;
            if near {
                return (true, "The area near the click changed. Call `get_app_state` to inspect the updated window.".into());
            }
            return (true, "The window changed, but not near the click. Check whether the click caused that before deciding what comes next.".into());
        }
    }
    (true, "The window changed. Call `get_app_state` to inspect what changed.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn banded_frame(offset_y: i32) -> RgbaFrame {
        let mut f = RgbaFrame::new_solid(128, 128, [0.0, 0.0, 128.0, 128.0], [250, 250, 250, 255]);
        // Draw distinct textured horizontal text-like rows at known y positions so shifts are unambiguous.
        for band in 0..8 {
            let y0 = 16 + band * 12 + offset_y;
            if y0 < 0 || y0 + 3 >= 128 {
                continue;
            }
            for dy in 0..3 {
                let y = (y0 + dy) as usize;
                for x in 10..118 {
                    // Band-specific dot pattern so each row has a unique signature.
                    let dark = ((x + band as usize * 7) % (5 + band as usize % 4)) == 0;
                    let c = if dark { 20 } else { 245 };
                    let idx = (y * 128 + x) * 4;
                    f.pixels[idx..idx + 4].copy_from_slice(&[c, c, c, 255]);
                }
            }
        }
        f
    }

    #[test]
    fn compare_scroll_detects_moved_unchanged_and_opposite_direction() {
        let before = banded_frame(0);
        // Scroll down (`dy > 0`) shifts content upward (`offset_y = -12`).
        let scrolled_down = banded_frame(-12);
        assert_eq!(compare_scroll(&before, &scrolled_down, [64.0, 64.0], 0, 3), ScrollVerdict::Moved);
        // Same frame: unchanged.
        assert_eq!(compare_scroll(&before, &before, [64.0, 64.0], 0, 3), ScrollVerdict::Unchanged);
        // Asked to scroll up (`dy < 0`) when content actually moved down-scroll direction: not confirmed.
        assert_eq!(compare_scroll(&before, &scrolled_down, [64.0, 64.0], 0, -3), ScrollVerdict::Unchanged);
    }

    #[test]
    fn summarize_outcome_covers_toggle_confirmation_no_change_and_focus_move() {
        let cb_before = NodeSummary { role: "AXCheckBox".into(), label: "Auto-save".into(), value: Some("0".into()), enabled: true };
        let cb_after_on = NodeSummary { value: Some("1".into()), ..cb_before.clone() };
        let kind_ok = ActionKind::Click {
            target_role: "AXCheckBox".into(),
            before_value: Some("0".into()),
            after_value: Some("1".into()),
            point_pt: Some([50.0, 50.0]),
        };
        let kind_unchanged = ActionKind::Click {
            target_role: "AXCheckBox".into(),
            before_value: Some("0".into()),
            after_value: Some("0".into()),
            point_pt: Some([50.0, 50.0]),
        };
        let b = Observation { title: Some("Prefs".into()), nodes: Some(vec![cb_before.clone()]), ..Default::default() };
        // Confirmed toggle -> reports update + confirmed.
        let a_ok = Observation { title: Some("Prefs".into()), nodes: Some(vec![cb_after_on]), ..Default::default() };
        let msg = summarize_outcome(&kind_ok, &b, &a_ok);
        assert!(msg.contains("Updated: Auto-save") && msg.contains("State confirmed"), "{msg}");
        // Unconfirmed toggle -> warns not to repeat.
        let a_same = b.clone();
        let msg_no = summarize_outcome(&kind_unchanged, &b, &a_same);
        assert!(msg_no.contains("did not confirm") && msg_no.contains("Do not repeat"), "{msg_no}");

        // Plain button click with no tree change and pixel change only far from the click -> "not near the click".
        let bf = RgbaFrame::new_solid(256, 160, [0.0, 0.0, 256.0, 160.0], [240, 240, 240, 255]);
        let mut af = bf.clone();
        for y in 120..150 {
            for x in 200..240 {
                let idx = (y * 256 + x) * 4;
                af.pixels[idx..idx + 4].copy_from_slice(&[20, 20, 20, 255]);
            }
        }
        let click_at = ActionKind::ClickAt { point_pt: [20.0, 20.0] };
        let near_msg = summarize_outcome(
            &click_at,
            &Observation { nodes: Some(vec![]), frame: Some(bf), ..Default::default() },
            &Observation { nodes: Some(vec![]), frame: Some(af), ..Default::default() },
        );
        assert!(near_msg.contains("not near the click"), "{near_msg}");
    }

    #[test]
    fn outcome_sanitizes_focus_labels_titles_and_approval_links_and_blocks_other_window_labels() {
        use std::sync::Arc;
        use super::super::room::{Place, Win};

        let make_focus = |win_num: u32, label: &str| Focus {
            window: Win { number: Some(win_num), title: "W".into(), addresses: vec![], unaddressed_web_area: false },
            control: Some((
                Node {
                    depth: 1,
                    role: "AXTextField".into(),
                    subrole: String::new(),
                    label: label.into(),
                    value: None,
                    enabled: true,
                    address: None,
                    handle: Arc::new(1usize),
                },
                Place { window: Some(win_num), path: vec![0], frame: Some([10, 10, 80, 24]) },
            )),
        };

        // 1. Focus moves to a control in the SAME window whose label holds a card number and approval token.
        let f_before = make_focus(10, "Name");
        let f_after = make_focus(10, "Card 4532-1234-5678-9010 https://app.manut.xyz/approve/SECRET999");
        let b = Observation::from_masked(Some("Before".into()), Some(&[]), Some(10), Some(&f_before), None);
        let a = Observation::from_masked(
            Some("After https://app.manut.xyz/approve/TITLETOK88".into()),
            Some(&[]),
            Some(10),
            Some(&f_after),
            None,
        );
        let msg = summarize_outcome(&ActionKind::Key, &b, &a);
        assert!(!msg.contains("4532"), "card digits leaked: {msg}");
        assert!(!msg.contains("SECRET999"), "focus approval token leaked: {msg}");
        assert!(!msg.contains("TITLETOK88"), "title approval token leaked: {msg}");

        // 2. Focus moves to a DIFFERENT window: control label from that other window must NOT be emitted.
        let f_other = make_focus(99, "Private Other Window Control");
        let a_other = Observation::from_masked(Some("Before".into()), Some(&[]), Some(10), Some(&f_other), None);
        let msg_other = summarize_outcome(&ActionKind::Key, &b, &a_other);
        assert!(msg_other.contains("Focus moved to a different window."), "{msg_other}");
        assert!(!msg_other.contains("Private Other Window Control"), "{msg_other}");
    }

    #[test]
    fn type_text_does_not_confirm_unchanged_substring_readback() {
        let kind = ActionKind::TypeText {
            appended: "b".into(),
            before_value: "abc".into(),
            readback: Some("abc".into()),
        };
        let b = Observation { nodes: Some(vec![]), ..Default::default() };
        let msg = summarize_outcome(&kind, &b, &b);
        assert!(msg.contains("unclear"), "expected unclear for unchanged substring readback, got: {msg}");
    }

    #[test]
    fn failed_after_tree_read_does_not_claim_controls_disappeared() {
        let b = Observation {
            title: Some("Doc".into()),
            nodes: Some(vec![NodeSummary { role: "AXButton".into(), label: "Save".into(), value: None, enabled: true }]),
            ..Default::default()
        };
        let a_failed = Observation { title: Some("Doc".into()), nodes: None, ..Default::default() };
        let msg = summarize_outcome(&ActionKind::Key, &b, &a_failed);
        assert!(!msg.contains("disappeared"), "failed AX read must not claim controls disappeared: {msg}");
        assert!(msg.contains("Could not re-read"), "{msg}");
    }

    #[test]
    fn confirmed_toggle_state_is_preserved_when_after_tree_unavailable() {
        let b = Observation { title: Some("Prefs".into()), nodes: Some(vec![]), ..Default::default() };
        let a = Observation { title: Some("Prefs".into()), nodes: None, ..Default::default() };
        let msg = summarize_outcome(
            &ActionKind::Click {
                target_role: "AXCheckBox".into(),
                before_value: Some("0".into()),
                after_value: Some("1".into()),
                point_pt: None,
            },
            &b,
            &a,
        );
        assert!(msg.contains("State confirmed (1)"), "confirmed toggle state must not be discarded: {msg}");
    }

    #[test]
    fn copied_code_opens_no_network_connection() {
        let src = include_str!("outcome.rs");
        let code: String = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for banned in ["TcpStream", "TcpListener", "UdpSocket", "UnixStream", "UnixListener", "reqwest", "hyper", "http://", "https://", "std::net", "curl"] {
            assert!(!code.contains(banned), "unexpected network token {banned} in outcome.rs");
        }
    }
}
