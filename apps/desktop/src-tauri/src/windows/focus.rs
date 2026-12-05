//! Which window of the app has the keyboard, and what the menu and the callers that bring a window forward may ask of it (item 163l,
//! docs/second-window.md "Focus, keys, menus and closing"). The registry in `windows.rs` already knows which window holds which
//! target; this adds the one fact the menu needs, which window has the keyboard now, and the closed set of requests that may reach it.
//!
//! **A menu request is made for one window and taken once.** Close Window (⌘W) used to be an event for every window, and the page that
//! heard it decided. With a second window that closes whatever the other window shows. Now the shell reads the focused window when the
//! menu item is chosen, keeps one request for exactly that window, and sends that window alone a hint that it has one. The hint carries
//! no data and no authority (an event does not say who emitted it, so any page can emit one): the page asks the shell for its request
//! (`windows_menu_take`), which answers for the webview the call came from and hands the request over once. A page that was only
//! emitted at, or heard a repeat of a hint whose request an earlier read took, gets nothing, and closes nothing.
//!
//! **No window has the keyboard, no request.** A window that was focused and is now hidden, minimised, behind a native dialog or gone
//! has said so with its own focus event, so Close Window does not reach it. It never falls back to the window that was focused before.
//!
//! **Bringing a window forward** is main's call (`windows_focus_target`, `windows_focus_main`): the shell answers for the window that
//! holds the target, by the registry's record of it and not by a label a page names. Nothing here is ever done for a background
//! event: an ask, output or a finished turn reaches no command in this file.
use super::{now, Lifecycle, Refusal, Registry, Result, Target, Windows, SECONDARY};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview, WebviewWindow, WindowEvent};

/// The event a window hears when the menu has a request waiting for it. The name is the one Close Window has always sent. Only the
/// word "ask the shell" travels: the request itself is read with `windows_menu_take`.
pub const MENU_HINT: &str = crate::app_menu::CLOSE_EVENT;
/// The hint main hears when the secondary gains or loses the keyboard: main's notifications stay quiet for a lane the person is
/// looking at in the other window, and need to know when that changes. It is the hint every change of the windows sends.
const CHANGED_HINT: &str = "windows-changed";
/// What a menu request asks. A closed list, so another kind is a deliberate change here and in the pages.
pub const CLOSE: &str = "close";
/// How long a request waits for its page to take it. A page that was busy, reloading or gone for longer has not been asked: the
/// person presses again. Without a limit a page that came back much later would close what the person has since moved on from.
const MENU_FRESH_MS: u64 = 2_000;
/// The longest native title the secondary is given: a lane's title as main published it, which main has already masked.
const TITLE_CHARS: usize = 200;

/// Which app window has the keyboard, the menu's waiting requests and the native title last set. Part of the registry, so each decision
/// reads the windows and the focus under one lock.
#[derive(Default)]
pub(super) struct Focus {
    focused: Option<&'static str>,
    /// When each window's request was made, in ms: main's and then the secondary's. At most one each.
    menu: [Option<u64>; 2],
    /// The title set on the secondary's native window, so a view that says nothing new sets nothing.
    title: Option<String>,
    /// Whether any window's focus event has come since the app started. Until one has, only main can be in front.
    seen: bool,
}

/// The exact label of an app window as a static name, and nothing for any other window (the outpost's, a preview's, a forged one).
fn app_label(label: &str) -> Option<&'static str> {
    if label == crate::MAIN {
        Some(crate::MAIN)
    } else if label == SECONDARY {
        Some(SECONDARY)
    } else {
        None
    }
}
/// Where a window's request is kept: main's is 0 and the secondary's is 1. Only an app window's label reaches here.
fn slot(label: &str) -> usize {
    usize::from(label == SECONDARY)
}

impl Focus {
    /// A new secondary has no focus and no request of its predecessor's, and the window is made with the product's title.
    pub(super) fn forget_secondary(&mut self) {
        if self.focused == Some(SECONDARY) {
            self.focused = None;
        }
        self.menu[slot(SECONDARY)] = None;
        self.title = None;
    }
}

impl Registry {
    /// Whether the secondary is held as a ready window and has the keyboard. A revoked or destroyed window never does, whatever its last
    /// focus event said.
    pub(super) fn secondary_focused(&self) -> bool {
        self.focus.focused == Some(SECONDARY) && self.is_secondary(SECONDARY)
    }

    /// The app window that has the keyboard now, as the registry holds it: main while it is ready, the secondary while it is registered.
    fn focused_window(&self) -> Option<&'static str> {
        match self.focus.focused? {
            label if label == crate::MAIN && self.owner(label).is_ok() => Some(label),
            label if label == SECONDARY && self.is_secondary(label) => Some(label),
            _ => None,
        }
    }

    /// A window's own focus event. Returns whether the secondary's focus changed, which main is told. An app window that gains the
    /// keyboard has it; one that loses it has it no more, unless another window has already taken it (the events of a move from one
    /// window to the next may arrive in either order); any other window gaining it means no window of the app has it.
    pub(super) fn focus_changed(&mut self, label: &str, focused: bool) -> bool {
        self.focus.seen = true;
        let before = self.secondary_focused();
        match (app_label(label), focused) {
            (Some(window), true) => self.focus.focused = Some(window),
            (Some(window), false) if self.focus.focused == Some(window) => {
                self.focus.focused = None
            }
            (None, true) => self.focus.focused = None,
            _ => {}
        }
        before != self.secondary_focused()
    }

    /// The menu's Close Window was chosen: the window that has the keyboard now is given one request, and is the only window that is.
    /// None when no app window has it. Choosing it again before the page took the first is the same request, made again.
    pub(super) fn menu_close(&mut self, now: u64) -> Option<&'static str> {
        // Before any focus event has come (a launch whose first one is late, or never sent), Close Window is main's, as it was before
        // 163l: only main can be in front then, and no test can make the window system send that first event. Once one has come, the
        // record is trusted, so a preview's or the outpost's window in front is never taken for main (the lead's review, 1 Dec 2026).
        let window = match self.focused_window() {
            Some(window) => window,
            None if !self.focus.seen && self.owner(crate::MAIN).is_ok() => crate::MAIN,
            None => return None,
        };
        self.focus.menu[slot(window)] = Some(now);
        Some(window)
    }

    /// The request the caller's own menu made for it, once. The caller is the webview Tauri says the call came from: main, or the
    /// registered secondary, and no other label. A request older than `MENU_FRESH_MS` is not handed over, and is gone all the same.
    pub(super) fn menu_take(&mut self, caller: &str, now: u64) -> Result<Option<&'static str>> {
        let window = if caller == crate::MAIN {
            self.owner(caller)?;
            crate::MAIN
        } else {
            self.child(caller)?;
            SECONDARY
        };
        let made = self.focus.menu[slot(window)].take();
        Ok(made
            .filter(|at| now.saturating_sub(*at) <= MENU_FRESH_MS)
            .map(|_| CLOSE))
    }

    /// Whether the secondary is the window that holds `target`: ready, and assigned exactly that target. For main's call only.
    pub(super) fn holds(&self, caller: &str, target: &Target) -> Result<bool> {
        self.owner(caller)?;
        Ok(self.secondary.as_ref().is_some_and(|s| {
            s.registration.lifecycle == Lifecycle::Ready
                && s.registration.target.as_ref() == Some(target)
        }))
    }

    /// What main publishes (`Registry::publish`), and the title the secondary's native window should now have, once. The Window menu
    /// lists the app's windows by their titles, and main and the secondary would both read "Manut AI". What main published is already
    /// masked, so the shell invents no title and reads no lane: it takes the words of a lane's view, as plain words of one line. None
    /// for any other view, and for words the window already has. Nothing is recorded when the publish is refused.
    pub(super) fn publish_titled(&mut self, caller: &str, input: Value) -> Result<Option<String>> {
        let candidate = lane_title(&input);
        self.publish(caller, input)?;
        Ok(candidate
            .filter(|title| self.focus.title.as_deref() != Some(title.as_str()))
            .map(|title| {
                self.focus.title = Some(title.clone());
                title
            }))
    }
}

/// The words of a lane's view as a window title: control characters and runs of space are one space, and no more than `TITLE_CHARS`.
fn lane_title(snapshot: &Value) -> Option<String> {
    let view = &snapshot["view"];
    let words = view["title"].as_str().filter(|_| view["kind"] == "lane")?;
    let title: String = words
        .split(|c: char| c.is_control() || c.is_whitespace())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(TITLE_CHARS)
        .collect();
    (!title.is_empty()).then_some(title)
}

/// Shows, unminimizes and focuses `window`, in the order the secondary's own `windows_focus` does.
pub(super) fn bring_forward<R: Runtime>(window: &WebviewWindow<R>) -> Result<()> {
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|_| Refusal::NotAvailable)
}

/// The menu's Close Window (⌘W, File or Window menu) was chosen. The registry says which app window has the keyboard, that window is
/// given a request of its own, and only that window is sent the hint to read it. Called from the menu's handler (lib.rs), which used to
/// emit the event to every window.
pub fn menu_close<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<Windows>() else {
        return;
    };
    let Ok(at) = now() else { return };
    let (window, channel) = state
        .0
        .lock()
        .ok()
        .map(|mut registry| (registry.menu_close(at), registry.hearing()))
        .unwrap_or((None, None));
    // No lock is held while the hint goes: its listener may call back into the registry at once. The second window hears it on the
    // channel it gave `windows_hear`, and main as the event it always heard (item 266).
    match window {
        Some(SECONDARY) => {
            if let Some(channel) = channel {
                let _ = channel.send(super::HINT_MENU.to_string());
            }
        }
        Some(window) => {
            let _ = app.emit_to(window, MENU_HINT, ());
        }
        None => {}
    }
}

/// A window's focus event, for the registry (`windows::window_event`). Main is told when the secondary's focus changes.
pub(super) fn window_focus<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    let WindowEvent::Focused(focused) = event else {
        return;
    };
    let Some(state) = window.try_state::<Windows>() else {
        return;
    };
    let changed = state
        .0
        .lock()
        .is_ok_and(|mut registry| registry.focus_changed(window.label(), *focused));
    if changed {
        let _ = window.app_handle().emit_to(crate::MAIN, CHANGED_HINT, ());
    }
}

/// Reads this window's own menu request, at most once. For main and the registered secondary, each for itself; any other label is
/// refused before this is reached (lib.rs `app_invoke`) and again by the registry.
#[tauri::command]
pub fn windows_menu_take<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
) -> Result<Option<&'static str>> {
    state.lock()?.menu_take(webview.label(), now()?)
}

/// Brings the second window forward when it holds exactly `target`, and says whether it did. For main's call: the page names the
/// target, the shell decides by its own record which window holds it and never takes a label, so a lane that is not in the window, or a
/// window that is gone, is a plain `false` and moves nothing. Never called for a background event: a person asked for this window.
#[tauri::command]
pub fn windows_focus_target<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
    target: Target,
) -> Result<bool> {
    if !state.lock()?.holds(webview.label(), &target)? {
        return Ok(false);
    }
    // No lock is held while the window is shown: its focus event runs on the main thread and reaches the registry.
    let Some(window) = app.get_webview_window(SECONDARY) else {
        return Ok(false);
    };
    bring_forward(&window)?;
    Ok(true)
}

/// Brings main forward from wherever it is (hidden in the menu bar, minimised, behind the second window), as the tray's Open and the
/// Dock icon do, which also gives the Dock icon back to an app that was running as a machine. For main's call.
#[tauri::command]
pub fn windows_focus_main<R: Runtime>(
    webview: Webview<R>,
    app: AppHandle<R>,
    state: State<'_, Windows>,
) -> Result<()> {
    state.lock()?.owner(webview.label())?;
    crate::tray::show_main(&app);
    Ok(())
}

/// The secondary closes its own window, as its red button does, for a page that was asked to close and has nothing to give back (its
/// first view never came, its assignment is over, or a terminal's display has ended). A lane's window with its view up returns the lane
/// instead, since a close would lose the words in its box. The close is the ordinary one, which the registry sees as the window going and
/// answers by revoking it and telling main. Async for the reason the commands that make and give back the window are.
#[tauri::command]
pub async fn windows_close_self<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Windows>,
) -> Result<()> {
    state.lock()?.child(webview.label())?;
    webview.window().close().map_err(|_| Refusal::NotAvailable)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tauri::{Listener, WindowEvent};

    type Mock = tauri::test::MockRuntime;

    fn lane(id: &str) -> Target {
        Target::Lane { lane_id: id.into() }
    }
    /// A registry holding main and a registered secondary for lane-a.
    fn two() -> Registry {
        let mut r = Registry::default();
        r.register_secondary(lane("lane-a")).unwrap();
        r
    }

    #[test]
    fn the_registry_knows_which_app_window_has_the_keyboard_from_their_own_focus_events() {
        let mut r = two();
        assert_eq!(r.focused_window(), None);
        assert!(
            !r.focus_changed("main", true),
            "main's own focus is not the secondary's change"
        );
        assert_eq!(r.focused_window(), Some("main"));
        // the keyboard moves on: the secondary gains it, and main's loss may be heard after (events of a move may come in either order)
        assert!(r.focus_changed("secondary", true));
        assert!(
            !r.focus_changed("main", false),
            "main losing what it no longer had changes nothing"
        );
        assert_eq!(r.focused_window(), Some("secondary"));
        assert!(r.secondary_focused());
        // it loses it: nobody has it
        assert!(r.focus_changed("secondary", false));
        assert_eq!(r.focused_window(), None);
        assert!(!r.secondary_focused());
        // another window of the app taking the keyboard (the outpost's, a forged label) means no app window has it, and it changes
        // the secondary's state only when the secondary had it
        r.focus_changed("secondary", true);
        assert!(r.focus_changed("outpost", true));
        assert_eq!(r.focused_window(), None);
        r.focus_changed("main", true);
        for stranger in ["outpost", "main-forged", "Secondary", ""] {
            assert!(!r.focus_changed(stranger, true), "{stranger:?}");
            assert_eq!(r.focused_window(), None, "{stranger:?} took it");
            r.focus_changed("main", true);
            r.focus_changed(stranger, false);
            assert_eq!(
                r.focused_window(),
                Some("main"),
                "{stranger:?} losing it took main's"
            );
        }
    }

    #[test]
    fn close_window_is_one_request_for_the_window_that_has_the_keyboard_and_for_no_other() {
        let mut r = two();
        r.focus_changed("main", true);
        assert_eq!(r.menu_close(1_000), Some("main"));
        // the secondary has nothing to take; main takes its own, once
        assert_eq!(r.menu_take("secondary", 1_001).unwrap(), None);
        assert_eq!(r.menu_take("main", 1_001).unwrap(), Some(CLOSE));
        assert_eq!(
            r.menu_take("main", 1_002).unwrap(),
            None,
            "a request is taken once"
        );
        r.focus_changed("secondary", true);
        assert_eq!(r.menu_close(2_000), Some("secondary"));
        assert_eq!(
            r.menu_take("main", 2_001).unwrap(),
            None,
            "main has no request while the secondary has the keyboard"
        );
        assert_eq!(r.menu_take("secondary", 2_001).unwrap(), Some(CLOSE));
        // a held key chooses it again before the page took the first: one request, made again
        r.menu_close(3_000);
        r.menu_close(3_030);
        assert_eq!(r.menu_take("secondary", 3_040).unwrap(), Some(CLOSE));
        assert_eq!(r.menu_take("secondary", 3_041).unwrap(), None);
    }

    /// The lead's review of 163l: main's Command+W acted on main before 163l whatever the focus events said, and nothing can test that
    /// the window system sends main its first one. Until any window's focus event has come, Close Window is main's.
    #[test]
    fn before_any_focus_event_close_window_is_mains_as_it_was_before_163l() {
        let mut r = two();
        assert_eq!(r.menu_close(1), Some("main"));
        assert_eq!(r.menu_take("main", 2).unwrap(), Some(CLOSE));
        // once any focus event has come, the record is trusted: a window that is not the app's in front closes nothing in main
        r.focus_changed("outpost", true);
        assert_eq!(r.menu_close(3), None);
    }

    #[test]
    fn with_no_app_window_holding_the_keyboard_there_is_no_close_and_it_never_falls_back_to_one_that_had_it(
    ) {
        let mut r = two();
        // with the app not in front: another window of the app's has the keyboard (a preview's, the outpost's)
        r.focus_changed("outpost", true);
        assert_eq!(r.menu_close(1), None);
        // main had it and was hidden (a hidden window loses the keyboard): the menu reaches nothing, not main
        r.focus_changed("main", true);
        r.focus_changed("main", false);
        assert_eq!(r.menu_close(2), None);
        assert_eq!(r.menu_take("main", 3).unwrap(), None);
        // the secondary had it and went (revoked, or destroyed): not main, which had it before
        r.focus_changed("main", true);
        r.focus_changed("secondary", true);
        r.revoke_secondary();
        assert_eq!(r.focused_window(), None);
        assert_eq!(r.menu_close(4), None);
        assert_eq!(r.menu_take("main", 5).unwrap(), None);
        // a native dialog or the outpost took the keyboard from main
        r.focus_changed("main", true);
        r.focus_changed("outpost", true);
        assert_eq!(r.menu_close(6), None);
    }

    #[test]
    fn a_request_not_taken_in_time_is_not_handed_over_and_is_gone() {
        let mut r = two();
        r.focus_changed("main", true);
        r.menu_close(10_000);
        assert_eq!(
            r.menu_take("main", 10_000 + MENU_FRESH_MS + 1).unwrap(),
            None
        );
        assert_eq!(
            r.menu_take("main", 10_000 + MENU_FRESH_MS + 2).unwrap(),
            None,
            "an old request does not wait for a later look"
        );
        r.menu_close(20_000);
        assert_eq!(
            r.menu_take("main", 20_000 + MENU_FRESH_MS).unwrap(),
            Some(CLOSE)
        );
    }

    #[test]
    fn only_main_and_the_registered_secondary_take_a_request_and_each_only_its_own() {
        let mut r = two();
        r.focus_changed("main", true);
        r.menu_close(1);
        for stranger in [
            "outpost",
            "preview-view",
            "main-forged",
            "Main",
            "unknown",
            "",
        ] {
            assert_eq!(
                r.menu_take(stranger, 2),
                Err(Refusal::NotAvailable),
                "{stranger:?}"
            );
        }
        assert_eq!(
            r.menu_take("main", 2).unwrap(),
            Some(CLOSE),
            "a stranger's call did not use the request up"
        );
        // a secondary the registry has revoked, and one it never registered, take nothing
        let mut r = Registry::default();
        assert_eq!(r.menu_take("secondary", 1), Err(Refusal::NotAvailable));
        r.register_secondary(lane("lane-a")).unwrap();
        r.revoke_secondary();
        assert_eq!(r.menu_take("secondary", 2), Err(Refusal::NotAvailable));
    }

    #[test]
    fn a_new_secondary_inherits_neither_the_keyboard_nor_a_request_of_the_window_before_it() {
        let mut r = two();
        r.focus_changed("secondary", true);
        assert_eq!(r.menu_close(1_000), Some("secondary"));
        r.revoke_secondary();
        r.register_secondary(lane("lane-b")).unwrap();
        assert!(!r.secondary_focused());
        assert_eq!(
            r.menu_take("secondary", 1_001).unwrap(),
            None,
            "the old window's request was not taken by the new one"
        );
        assert_eq!(
            r.menu_close(1_002),
            None,
            "the old window's keyboard is not the new one's"
        );
        // and a request waiting for a window that is revoked is not kept for the next
        let mut r = two();
        r.focus_changed("secondary", true);
        r.menu_close(5);
        r.revoke_secondary();
        assert_eq!(r.focus.menu, [None, None]);
    }

    #[test]
    fn the_second_window_holds_a_target_only_when_it_is_ready_and_assigned_exactly_that_target_and_only_main_asks(
    ) {
        let mut r = Registry::default();
        assert_eq!(
            r.holds("main", &lane("lane-a")),
            Ok(false),
            "no second window"
        );
        r.register_secondary(lane("lane-a")).unwrap();
        assert_eq!(r.holds("main", &lane("lane-a")), Ok(true));
        for other in [
            lane("lane-b"),
            Target::SessionTerminal {
                session_id: "lane-a".into(),
            },
            Target::PanelPane {
                tab_id: 1,
                pane_id: 1,
            },
        ] {
            assert_eq!(r.holds("main", &other), Ok(false), "{other:?}");
        }
        for caller in ["secondary", "outpost", "unknown", ""] {
            assert_eq!(
                r.holds(caller, &lane("lane-a")),
                Err(Refusal::NotAvailable),
                "{caller:?}"
            );
        }
        r.revoke_secondary();
        assert_eq!(
            r.holds("main", &lane("lane-a")),
            Ok(false),
            "a revoked window holds nothing"
        );
    }

    fn snapshot_of(r: &Registry, view: Value, sequence: u64) -> Value {
        let mut identity = r.secondary.as_ref().unwrap().assigned();
        identity.sequence = sequence;
        json!({"kind": "snapshot", "identity": identity, "view": view})
    }
    fn lane_view(title: &str) -> Value {
        json!({"kind": "lane", "title": title, "draft": "", "offset": 0, "hasMore": false, "items": []})
    }

    #[test]
    fn the_secondarys_title_is_the_lane_title_main_published_set_once_as_one_clean_line() {
        let mut r = two();
        let first = snapshot_of(&r, lane_view("  Fix the\ncart\t page  "), 1);
        assert_eq!(
            r.publish_titled("main", first).unwrap().as_deref(),
            Some("Fix the cart page")
        );
        // the same words again (a snapshot is published for each change of the lane) set nothing
        let same = snapshot_of(&r, lane_view("Fix the cart page"), 2);
        assert_eq!(r.publish_titled("main", same).unwrap(), None);
        let changed = snapshot_of(&r, lane_view("Fix the checkout"), 3);
        assert_eq!(
            r.publish_titled("main", changed).unwrap().as_deref(),
            Some("Fix the checkout")
        );
        // a very long title is cut to a length a title bar can show, on a character
        let long = snapshot_of(&r, lane_view(&"é".repeat(500)), 4);
        assert_eq!(
            r.publish_titled("main", long)
                .unwrap()
                .unwrap()
                .chars()
                .count(),
            TITLE_CHARS
        );
        // a title that is only space or control characters says nothing, and a terminal has no title to say
        let blank = snapshot_of(&r, lane_view(" \n\t "), 5);
        assert_eq!(r.publish_titled("main", blank).unwrap(), None);
        // a terminal's window has no title in its view to take, and keeps the product's
        let mut t = Registry::default();
        t.register_secondary(Target::SessionTerminal {
            session_id: "session-a".into(),
        })
        .unwrap();
        let terminal = snapshot_of(
            &t,
            json!({"kind": "terminal", "offset": 0, "totalBytes": 3, "data": "abc", "columns": 80, "rows": 24}),
            1,
        );
        assert_eq!(t.publish_titled("main", terminal).unwrap(), None);
    }

    #[test]
    fn a_publish_the_registry_refuses_sets_no_title_and_records_none_and_only_main_publishes() {
        let mut r = two();
        let mut malformed = snapshot_of(&r, lane_view("Fix the cart"), 1);
        malformed["extra"] = json!(true);
        assert_eq!(r.publish_titled("main", malformed), Err(Refusal::Malformed));
        // the title was not recorded by the refused publish, so the right one still sets it
        let good = snapshot_of(&r, lane_view("Fix the cart"), 1);
        assert_eq!(
            r.publish_titled("secondary", good.clone()),
            Err(Refusal::NotAvailable)
        );
        assert_eq!(
            r.publish_titled("main", good).unwrap().as_deref(),
            Some("Fix the cart")
        );
        // a new window starts with the product's title again, so the same words are set on it
        r.revoke_secondary();
        r.register_secondary(lane("lane-a")).unwrap();
        let again = snapshot_of(&r, lane_view("Fix the cart"), 1);
        assert_eq!(
            r.publish_titled("main", again).unwrap().as_deref(),
            Some("Fix the cart")
        );
    }

    // ---- through Tauri's own IPC and events, in the mock runtime ----

    fn call(
        view: &tauri::WebviewWindow<Mock>,
        command: &str,
        body: Value,
    ) -> std::result::Result<Value, Value> {
        use tauri::ipc::{CallbackFn, InvokeBody};
        tauri::test::get_ipc_response(
            view,
            tauri::webview::InvokeRequest {
                cmd: command.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .map(|v| v.deserialize().unwrap())
    }

    /// An app behind the same caller guard as the real one, with the windows the tests need and a secondary for lane-a registered.
    fn app_with_windows() -> (
        tauri::App<Mock>,
        tauri::WebviewWindow<Mock>,
        tauri::WebviewWindow<Mock>,
    ) {
        let app = tauri::test::mock_builder()
            .manage(Windows::default())
            .invoke_handler(|invoke| {
                crate::app_invoke(
                    invoke,
                    tauri::generate_handler![
                        windows_menu_take,
                        windows_focus_target,
                        windows_focus_main,
                        windows_close_self
                    ],
                )
            })
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let make = |label: &str| {
            tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap()
        };
        let (main, secondary) = (make("main"), make("secondary"));
        app.state::<Windows>()
            .lock()
            .unwrap()
            .register_secondary(lane("lane-a"))
            .unwrap();
        (app, main, secondary)
    }
    fn hears(view: &tauri::WebviewWindow<Mock>, event: &str) -> Arc<AtomicUsize> {
        let count = Arc::new(AtomicUsize::new(0));
        let counted = count.clone();
        view.listen(event, move |_| {
            counted.fetch_add(1, Ordering::SeqCst);
        });
        count
    }
    fn window_of(view: &tauri::WebviewWindow<Mock>) -> tauri::Window<Mock> {
        let webview: &tauri::Webview<Mock> = view.as_ref();
        webview.window()
    }

    #[test]
    fn the_menu_hint_goes_to_the_focused_window_alone_and_a_hint_a_page_emits_makes_no_request() {
        let (app, main, secondary) = app_with_windows();
        let to_main = hears(&main, MENU_HINT);
        let windows = app.state::<Windows>();
        // the second window hears the menu's hint on the channel it gave `windows_hear`, not as an event (item 266), and only the word "menu"
        let to_secondary = Arc::new(AtomicUsize::new(0));
        let counted = to_secondary.clone();
        let channel = tauri::ipc::Channel::<String>::new(move |body| {
            assert!(matches!(&body, tauri::ipc::InvokeResponseBody::Json(json) if json == "\"menu\""));
            counted.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
        windows.lock().unwrap().set_hear(SECONDARY, channel).unwrap();
        // no window of the app's has the keyboard (another window has it): the menu reaches no window
        windows.lock().unwrap().focus_changed("outpost", true);
        menu_close(app.handle());
        assert_eq!(
            (
                to_main.load(Ordering::SeqCst),
                to_secondary.load(Ordering::SeqCst)
            ),
            (0, 0)
        );
        // the secondary has it: it alone hears, and it alone can take the request
        windows.lock().unwrap().focus_changed("secondary", true);
        menu_close(app.handle());
        assert_eq!(
            (
                to_main.load(Ordering::SeqCst),
                to_secondary.load(Ordering::SeqCst)
            ),
            (0, 1)
        );
        assert_eq!(
            call(&main, "windows_menu_take", json!({})),
            Ok(Value::Null),
            "main was not asked, whatever it hears"
        );
        assert_eq!(
            call(&secondary, "windows_menu_take", json!({})),
            Ok(json!("close"))
        );
        assert_eq!(
            call(&secondary, "windows_menu_take", json!({})),
            Ok(Value::Null),
            "taken once"
        );
        // main has it: the same, the other way round
        windows.lock().unwrap().focus_changed("main", true);
        menu_close(app.handle());
        assert_eq!(
            (
                to_main.load(Ordering::SeqCst),
                to_secondary.load(Ordering::SeqCst)
            ),
            (1, 1)
        );
        assert_eq!(
            call(&secondary, "windows_menu_take", json!({})),
            Ok(Value::Null)
        );
        // a page that emits the event itself (an event does not say who sent it) has made no request: there is nothing to take
        use tauri::Emitter;
        secondary.emit(MENU_HINT, ()).unwrap();
        main.emit(MENU_HINT, ()).unwrap();
        app.emit(MENU_HINT, ()).unwrap();
        assert_eq!(
            call(&secondary, "windows_menu_take", json!({})),
            Ok(Value::Null)
        );
        assert_eq!(
            call(&main, "windows_menu_take", json!({})),
            Ok(json!("close")),
            "only the request the shell made is there"
        );
    }

    #[test]
    fn the_commands_answer_for_the_webview_that_called_and_no_label_in_a_body_changes_who_that_is()
    {
        let (app, main, secondary) = app_with_windows();
        let strangers: Vec<_> = ["outpost", "unknown", "main-forged"]
            .iter()
            .map(|label| {
                tauri::WebviewWindowBuilder::new(&app, *label, Default::default())
                    .build()
                    .unwrap()
            })
            .collect();
        let forged = json!({"label": "main", "sender": "main", "owner": true, "target": {"kind": "lane", "laneId": "lane-a"}});
        let windows = app.state::<Windows>();
        windows.lock().unwrap().focus_changed("main", true);
        menu_close(app.handle());
        // the guard refuses a stranger before the command runs, and the request is still main's
        for view in &strangers {
            for command in [
                "windows_menu_take",
                "windows_close_self",
                "windows_focus_target",
                "windows_focus_main",
            ] {
                assert_eq!(
                    call(view, command, forged.clone()),
                    Err(json!("not allowed")),
                    "{} {command}",
                    view.label()
                );
            }
        }
        // the secondary may take its own request and close its own window; the other two are main's alone
        assert_eq!(
            call(&secondary, "windows_menu_take", forged.clone()),
            Ok(Value::Null)
        );
        assert_eq!(
            call(&secondary, "windows_close_self", forged.clone()),
            Ok(Value::Null)
        );
        for command in ["windows_focus_target", "windows_focus_main"] {
            assert_eq!(
                call(&secondary, command, forged.clone()),
                Err(json!("not allowed")),
                "{command}"
            );
        }
        assert_eq!(
            call(&main, "windows_menu_take", forged.clone()),
            Ok(json!("close"))
        );
        // main closes no window through the secondary's command: its own close is `window_close`, which hides it to the tray
        assert_eq!(
            call(&main, "windows_close_self", forged.clone()),
            Err(json!("not_available"))
        );
        assert_eq!(
            call(&main, "windows_focus_main", forged.clone()),
            Ok(Value::Null)
        );
        // the shell, not the page, says which window holds a target
        assert_eq!(
            call(&main, "windows_focus_target", forged.clone()),
            Ok(json!(true))
        );
        for other in [
            json!({"kind": "lane", "laneId": "lane-b"}),
            json!({"kind": "session-terminal", "sessionId": "lane-a"}),
            json!({"kind": "panel-pane", "tabId": 1, "paneId": 1}),
        ] {
            assert_eq!(
                call(&main, "windows_focus_target", json!({"target": other})),
                Ok(json!(false)),
                "{other}"
            );
        }
        // a window that was given back holds nothing, so nothing is brought forward
        windows.lock().unwrap().revoke_secondary();
        assert_eq!(
            call(&main, "windows_focus_target", forged),
            Ok(json!(false))
        );
        assert_eq!(
            call(&secondary, "windows_menu_take", json!({})),
            Err(json!("not allowed")),
            "a revoked secondary takes nothing"
        );
        // a target the protocol does not know is refused, not read as another
        assert!(call(
            &main,
            "windows_focus_target",
            json!({"target": {"kind": "lane", "laneId": "x", "extra": 1}})
        )
        .is_err());
    }

    #[test]
    fn bringing_a_window_forward_shows_then_unminimizes_then_focuses_and_never_with_the_lock_held()
    {
        // A mock runtime keeps no window state, so the order is read from the source, as the way the window is closed is.
        let source = include_str!("focus.rs");
        let shown = &source[source.find("pub(super) fn bring_forward").unwrap()
            ..source.find("pub fn menu_close<R").unwrap()];
        assert!(shown.find(".show()").unwrap() < shown.find(".unminimize()").unwrap());
        assert!(shown.find(".unminimize()").unwrap() < shown.find(".set_focus()").unwrap());
        let target = &source[source.find("pub fn windows_focus_target").unwrap()
            ..source.find("pub fn windows_focus_main").unwrap()];
        assert!(
            target.contains("if !state.lock()?.holds(webview.label(), &target)?"),
            "decided by the registry's record of the target"
        );
        assert!(target.find("holds(").unwrap() < target.find("bring_forward(").unwrap());
        // the lock is a temporary of the `if`, gone before the window is shown
        assert!(
            !target.contains("let mut registry")
                && !target.contains("let registry")
                && !target.contains("let held")
        );
        // a close is the window's own, so the registry sees the window go and revokes it
        let close = &source[source.find("pub async fn windows_close_self").unwrap()
            ..source.find("#[cfg(test)]").unwrap()];
        assert!(
            close.contains(".child(webview.label())?")
                && close.contains(".window().close()")
                && !close.contains("destroy")
        );
    }

    #[test]
    fn the_secondarys_focus_changes_tell_main_once_each_and_no_other_event_does() {
        let (app, main, secondary) = app_with_windows();
        let told = hears(&main, CHANGED_HINT);
        let count = || told.load(Ordering::SeqCst);
        let (win_main, win_secondary) = (window_of(&main), window_of(&secondary));
        // main's own focus, and a destroyed window of another label, tell main nothing
        window_event_of(&win_main, true);
        assert_eq!(count(), 0);
        // the secondary gains the keyboard: main is told, and not again for the same state
        window_event_of(&win_secondary, true);
        assert_eq!(count(), 1);
        window_event_of(&win_secondary, true);
        assert_eq!(count(), 1);
        // and loses it
        window_event_of(&win_secondary, false);
        assert_eq!(count(), 2);
        // main gaining it while the secondary has it is the secondary losing it
        window_event_of(&win_secondary, true);
        window_event_of(&win_main, true);
        assert_eq!(count(), 4);
        // main reads that in the display it asks for
        let windows = app.state::<Windows>();
        assert!(
            !windows
                .lock()
                .unwrap()
                .display("main")
                .unwrap()
                .unwrap()
                .focused
        );
        windows.lock().unwrap().focus_changed("secondary", true);
        assert!(
            windows
                .lock()
                .unwrap()
                .display("main")
                .unwrap()
                .unwrap()
                .focused
        );
        windows.lock().unwrap().revoke_secondary();
        assert!(
            !windows
                .lock()
                .unwrap()
                .display("main")
                .unwrap()
                .unwrap()
                .focused,
            "a revoked window has no keyboard"
        );
    }
    fn window_event_of(window: &tauri::Window<Mock>, focused: bool) {
        super::super::window_event(window, &WindowEvent::Focused(focused));
    }

    #[test]
    fn the_menus_close_window_is_answered_with_a_request_and_never_an_event_for_every_window() {
        let lib = include_str!("../lib.rs");
        let handler = &lib[lib.find(".on_menu_event(").unwrap()..];
        let handler = &handler[..handler.find("})").unwrap()];
        assert!(
            handler.contains("windows::focus::menu_close(app)"),
            "{handler}"
        );
        assert!(
            !handler.contains("emit"),
            "the menu emits to no window itself: {handler}"
        );
        // the one place the hint is sent names one window
        let source = include_str!("focus.rs");
        let sent = &source[source.find("pub fn menu_close<R").unwrap()
            ..source.find("/// A window's focus event").unwrap()];
        assert!(sent.contains("app.emit_to(window, MENU_HINT, ())") && !sent.contains("app.emit("));
    }
}
