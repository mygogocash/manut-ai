//! The macOS menu bar, as Tauri's default one, with two changes. File › Close Window and Window › Close Window (⌘W)
//! are manut's own item instead of the system's. The system item closes the window at once; manut's asks the page
//! first. The shell hands the request to the one window that has the keyboard and tells that window alone (`menu-close`,
//! windows/focus.rs: not an event for every window, and none when no window of the app has the keyboard). In the main
//! window the page closes the focused split pane when a split has the keyboard (TERMINALS or the bottom panel) and
//! otherwise asks back to close the window (`window_close`); in the second window it gives its lane or terminal back to
//! main and closes. The Window menu lists the app's windows by their titles, which macOS does of the submenu named by
//! `WINDOW_SUBMENU_ID`, and the second window's title is its lane's (windows/focus.rs). And Quit (⌘Q) is manut's own item: the
//! system's sends `terminate:`, which tao turns straight into the app's exit with no `ExitRequested`, so a quit the
//! terminal helper's card should ask about (item 153f) went ahead without asking. Manut's quits through the app's
//! own path, as the tray's Quit does (`AppHandle::exit`, which raises `ExitRequested`). Other systems keep Tauri's
//! default menu (their Close is Alt+F4, which no split uses).

/// The id of manut's Close Window item.
pub const CLOSE_ID: &str = "manut-close";
/// The event the page hears when it is chosen (or ⌘W reaches the menu).
pub const CLOSE_EVENT: &str = "menu-close";

/// Whether a menu event is manut's Close Window.
pub fn is_close(id: &str) -> bool {
    id == CLOSE_ID
}

/// The id of manut's Quit item.
pub const QUIT_ID: &str = "manut-quit";

/// Whether a menu event is manut's Quit, which `lib.rs` answers with the app's own exit.
pub fn is_quit(id: &str) -> bool {
    id == QUIT_ID
}

#[cfg(target_os = "macos")]
pub fn build<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
    let pkg = app.package_info();
    let about = AboutMetadata { name: Some(pkg.name.clone()), version: Some(pkg.version.to_string()), ..Default::default() };
    let close = || MenuItem::with_id(app, CLOSE_ID, "Close Window", true, Some("CmdOrCtrl+W"));
    let quit = MenuItem::with_id(app, QUIT_ID, format!("Quit {}", pkg.name), true, Some("CmdOrCtrl+Q"))?;
    let window = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?, &PredefinedMenuItem::separator(app)?, &close()?],
    )?;
    let help = Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Help", true, &[])?;
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                pkg.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &quit,
                ],
            )?,
            &Submenu::with_items(app, "File", true, &[&close()?])?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?,
            &window,
            &help,
        ],
    )
}

#[cfg(test)]
mod tests {
    /// The menu's Quit, and with it ⌘Q, goes through the app's own exit, so `ExitRequested` runs and the terminal helper's
    /// card can ask (item 153f): the system's Quit item is not in the menu, and the event handler answers this one with
    /// `exit`, as the tray's Quit does.
    #[test]
    fn quit_is_manuts_own_item_and_goes_through_the_apps_exit() {
        let menu = include_str!("app_menu.rs");
        let built = &menu[menu.find("pub fn build").unwrap()..menu.find("#[cfg(test)]").unwrap()];
        assert!(!built.contains("PredefinedMenuItem::quit"));
        assert!(built.contains("MenuItem::with_id(app, QUIT_ID,"));
        assert!(built.contains("Some(\"CmdOrCtrl+Q\")"));
        assert!(super::is_quit("manut-quit"));
        assert!(!super::is_quit("quit") && !super::is_quit(super::CLOSE_ID));
        let lib = include_str!("lib.rs");
        let handler = &lib[lib.find(".on_menu_event(").unwrap()..];
        let handler = &handler[..handler.find("})").unwrap()];
        assert!(handler.contains("app_menu::is_quit(id)"), "{handler}");
        assert!(handler.contains("app.exit(0)"), "{handler}");
    }

    #[test]
    fn only_manuts_close_item_counts() {
        assert!(super::is_close("manut-close"));
        assert!(!super::is_close("close"));
        assert!(!super::is_close(""));
        assert_eq!(super::CLOSE_EVENT, "menu-close");
    }
}
