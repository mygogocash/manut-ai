//! Closing the window keeps manut running (Settings › General "When the window closes", on by default): the close
//! (red button, Alt+F4, ⌘W reaching the window) hides the window instead, and a tray / menu bar icon offers
//! "Open Manut AI" and "Quit Manut AI". The TERMINALS ptys, the bridge and the bots go on while the window is hidden.
//! Real quits stay real: ⌘Q, the app menu's Quit, the tray's Quit and the updater's restart all go through the
//! normal exit (`RunEvent::Exit` in lib.rs), which stops the bridge and kills every pty. With the setting off, the
//! close quits as before.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Runtime, WindowEvent};

pub const OPEN_ID: &str = "manut-tray-open";
pub const QUIT_ID: &str = "manut-tray-quit";
pub const MACHINE_ID: &str = "manut-tray-machine";
/// The page hears this each time the close hid the window (it shows the one-time "still running" note).
pub const HIDDEN_EVENT: &str = "window-hidden";

/// Whether the window's close hides it (the page sends the setting at start and on each change).
pub struct TrayState {
    hide: AtomicBool,
}

impl Default for TrayState {
    fn default() -> Self {
        TrayState { hide: AtomicBool::new(true) }
    }
}

impl TrayState {
    pub fn hides(&self) -> bool {
        self.hide.load(Ordering::Relaxed)
    }
    pub fn set_hides(&self, on: bool) {
        self.hide.store(on, Ordering::Relaxed);
    }
}

/// What a close of the main window does.
#[derive(Debug, PartialEq, Eq)]
pub enum OnClose {
    Hide,
    Close,
}

pub fn on_close(label: &str, hides: bool) -> OnClose {
    if label == "main" && hides {
        OnClose::Hide
    } else {
        OnClose::Close
    }
}

/// What a tray menu item does.
#[derive(Debug, PartialEq, Eq)]
pub enum Item {
    Open,
    Quit,
    Other,
}

pub fn item(id: &str) -> Item {
    match id {
        OPEN_ID => Item::Open,
        QUIT_ID => Item::Quit,
        _ => Item::Other,
    }
}

/// Show and focus the main window (tray click, "Open Manut AI", the Dock icon, a second launch).
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    present(&mut Surface(app), false);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// The window's close: hide it when the setting says so (`CloseRequested` -> `prevent_close` + `hide`).
pub fn window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    let app = window.app_handle();
    let machine = app.try_state::<crate::run_as_machine::Machine>().is_some_and(|s| s.on()) && app.try_state::<TrayMenu<R>>().is_some();
    let hides = machine || app.try_state::<TrayState>().is_some_and(|s| s.hides());
    if on_close(window.label(), hides) == OnClose::Hide {
        api.prevent_close();
        let _ = window.hide();
        if window.app_handle().try_state::<crate::run_as_machine::Machine>().is_some_and(|s| s.on()) {
            set_policy(window.app_handle(), true);
        }
        let _ = window.app_handle().emit(HIDDEN_EVENT, ());
    }
}

/// The tray icon and its menu (English until the page sends its labels).
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let open = MenuItem::with_id(app, OPEN_ID, "Open Manut AI", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, "Quit Manut AI", true, None::<&str>)?;
    let machine = MenuItem::with_id(app, MACHINE_ID, "Manut AI is running as a machine", false, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])?;
    if app.state::<crate::run_as_machine::Machine>().on() {
        menu.prepend(&machine)?;
    }
    let mut b = TrayIconBuilder::with_id("manut-tray")
        .tooltip("Manut AI")
        .menu(&menu)
        // macOS: a click opens the menu (the menu bar way); Windows and Linux: a click opens the window
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, ev| match item(ev.id().as_ref()) {
            Item::Open => show_main(app),
            Item::Quit => app.exit(0),
            Item::Other => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                if !cfg!(target_os = "macos") {
                    show_main(tray.app_handle());
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    let tray = b.build(app)?;
    let machine_on = app.state::<crate::run_as_machine::Machine>().on();
    app.manage(TrayMenu { tray, menu, machine, machine_on: AtomicBool::new(machine_on), open, quit });
    Ok(())
}

/// The built tray, kept so the page's setting and language can change it.
pub struct TrayMenu<R: Runtime> {
    tray: tauri::tray::TrayIcon<R>,
    menu: tauri::menu::Menu<R>,
    machine: tauri::menu::MenuItem<R>,
    machine_on: AtomicBool,
    open: tauri::menu::MenuItem<R>,
    quit: tauri::menu::MenuItem<R>,
}

impl<R: Runtime> TrayMenu<R> {
    /// The icon shows only while the close hides the window; the labels follow the page's language.
    pub fn apply(&self, hides: bool, open: &str, quit: &str) {
        let _ = self.tray.set_visible(hides || self.machine_on.load(Ordering::Relaxed));
        if !open.is_empty() {
            let _ = self.open.set_text(open);
        }
        if !quit.is_empty() {
            let _ = self.quit.set_text(quit);
        }
    }

    pub fn machine(&self, on: bool, label: &str) {
        if !label.is_empty() { let _ = self.machine.set_text(label); }
        if self.machine_on.swap(on, Ordering::Relaxed) != on {
            if on { let _ = self.menu.prepend(&self.machine); }
            else { let _ = self.menu.remove(&self.machine); }
        }
        if on { let _ = self.tray.set_visible(true); }
    }
}

/// The same presentation rule drives startup and its stand-in. A reopen always restores the ordinary app policy.
pub trait Presentation {
    fn accessory(&mut self, on: bool);
    fn visible(&mut self, on: bool);
}

pub fn present(surface: &mut impl Presentation, hidden: bool) {
    surface.accessory(hidden);
    surface.visible(!hidden);
}

struct Surface<'a, R: Runtime>(&'a AppHandle<R>);
impl<R: Runtime> Presentation for Surface<'_, R> {
    fn accessory(&mut self, on: bool) { set_policy(self.0, on); }
    fn visible(&mut self, on: bool) {
        if let Some(w) = self.0.get_webview_window("main") {
            if on { let _ = w.show(); } else { let _ = w.hide(); }
        }
    }
}

fn set_policy<R: Runtime>(app: &AppHandle<R>, accessory: bool) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(if accessory { tauri::ActivationPolicy::Accessory } else { tauri::ActivationPolicy::Regular });
    #[cfg(not(target_os = "macos"))]
    let _ = (app, accessory);
}

pub fn start<R: Runtime>(app: &AppHandle<R>, hidden: bool) {
    present(&mut Surface(app), hidden);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_start_uses_accessory_policy_and_reopen_restores_the_dock() {
        #[derive(Default)]
        struct Fake(Vec<(&'static str, bool)>);
        impl Presentation for Fake {
            fn accessory(&mut self, on: bool) { self.0.push(("accessory", on)); }
            fn visible(&mut self, on: bool) { self.0.push(("visible", on)); }
        }
        let mut hidden = Fake::default();
        present(&mut hidden, true);
        assert_eq!(hidden.0, [("accessory", true), ("visible", false)]);
        present(&mut hidden, false);
        assert_eq!(&hidden.0[2..], [("accessory", false), ("visible", true)]);
        let mut ordinary = Fake::default();
        present(&mut ordinary, false);
        assert_eq!(ordinary.0, [("accessory", false), ("visible", true)]);
    }

    #[test]
    fn the_main_windows_close_hides_only_while_the_setting_is_on() {
        assert_eq!(on_close("main", true), OnClose::Hide);
        assert_eq!(on_close("main", false), OnClose::Close);
        assert_eq!(on_close("other", true), OnClose::Close);
        assert!(TrayState::default().hides(), "on by default");
        let s = TrayState::default();
        s.set_hides(false);
        assert!(!s.hides());
    }

    #[test]
    fn tray_items() {
        assert_eq!(item("manut-tray-open"), Item::Open);
        assert_eq!(item("manut-tray-quit"), Item::Quit);
        assert_eq!(item("manut-close"), Item::Other);
        assert_eq!(item(MACHINE_ID), Item::Other);
    }
}
