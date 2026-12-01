//! Item 156's public, credential-free picker, and item 163f's one builder of the app's own windows. Tauri's own IPC
//! initialization stays main-frame-only.

use tauri::utils::config::WindowConfig;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

/// The secondary's size, in logical pixels: a little under main's, so the two are told apart on one screen. It opens centered,
/// since a position of main's would need main's own, and remembering where it was is left until the owner has reviewed bounds
/// (docs/second-window.md, "Reopen secondary automatically after quit/update").
const SECONDARY_SIZE: (f64, f64) = (1100.0, 760.0);
/// The product's name, which no language translates; a title in the person's language would need the page's dictionaries.
const SECONDARY_TITLE: &str = "Manut AI";

/// The one place a window of the app is built: main in `setup`, and the secondary on the command main calls (windows.rs
/// `open_secondary`). Both receive the same protections, and no window of the app is made without them: the credential-free
/// picker in every frame, and a refusal of every window a page asks for. The exact methods were read in locked tauri 2.12.7,
/// in src/webview/webview_window.rs: `from_config` (:150, whose own example clones the config and changes its label),
/// `initialization_script_for_all_frames` (:1053) and `on_new_window` (:315).
fn app_window<R: Runtime, M: Manager<R>>(manager: &M, config: &WindowConfig) -> tauri::Result<WebviewWindow<R>> {
    WebviewWindowBuilder::from_config(manager, config)?
        .initialization_script_for_all_frames(script())
        .on_new_window(|url, _features| refuse_new_window(&url))
        .build()
}

/// The answer to a page's own request for another window (`window.open`, a link with a target): none, whatever address it names.
/// Locked wry 0.57.1 already opens nothing without a handler on macOS (src/wkwebview/class/wry_web_view_ui_delegate.rs:178) and on
/// Windows (src/webview2/mod.rs:862), and leaves Linux to WebKitGTK, but that is a dependency's default. Written here, the refusal
/// holds across an upgrade, and no window that no capability, navigation guard or caller check has judged can appear.
fn refuse_new_window<R: Runtime>(_url: &tauri::Url) -> NewWindowResponse<R> {
    NewWindowResponse::Deny
}

/// The configured main window's entry. `create: false` prevents automatic creation, so the builder keeps its options.
fn main_config<R: Runtime, M: Manager<R>>(manager: &M) -> &WindowConfig {
    manager.config().app.windows.iter().find(|w| w.label == super::MAIN).expect("the main window is configured")
}

/// Builds the configured main window, once, in `setup`. A second call fails, since the label is taken.
pub fn main_window<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<WebviewWindow<R>> {
    app_window(app, main_config(app))
}

/// Main's config, cloned, with only a label, a title, bounds and a startup visibility of its own, so the secondary opens the same
/// local entry with the same content protections and limits (its `url`, drag and drop, minimum size and the rest stay main's).
fn secondary_config(template: &WindowConfig, visible: bool) -> WindowConfig {
    let mut config = template.clone();
    config.label = super::windows::SECONDARY.into();
    config.title = SECONDARY_TITLE.into();
    (config.width, config.height) = SECONDARY_SIZE;
    config.center = true;
    (config.x, config.y) = (None, None);
    config.visible = visible;
    config
}

/// Builds the fixed second window. Only `windows::open_secondary` calls it, after registering the window with the shell, so the
/// page's first question to the shell finds its answer. It fails while a window by that label exists.
pub fn secondary_window<R: Runtime>(app: &AppHandle<R>, visible: bool) -> tauri::Result<WebviewWindow<R>> {
    app_window(app, &secondary_config(main_config(app), visible))
}

fn script() -> String {
    include_str!("../../src/code/designModeScript.js")
        .replace("__MANUT_DESIGN_POLICY__", include_str!("../../src/code/designModePolicy.json"))
        .replace("__MANUT_MASK_SPEC__", include_str!("../../../../packages/mask-secrets/src/secrets.json"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Manager;

    #[test]
    fn the_configured_main_window_is_created_once_with_the_public_picker() {
        let app = tauri::test::mock_builder().build(tauri::generate_context!(test = true)).unwrap();
        let config = app.config().app.windows.iter().find(|w| w.label == crate::MAIN).unwrap();
        assert!(!config.create);
        let main = main_window(&app).unwrap();
        assert_eq!(main.label(), crate::MAIN);
        assert!(app.get_webview_window(crate::MAIN).is_some());
        assert!(main_window(&app).is_err());
    }

    #[test]
    fn only_public_policy_is_substituted_and_no_ipc_script_is_lifted() {
        let script = script();
        assert!(!script.contains("__MANUT_DESIGN_POLICY__"));
        assert!(!script.contains("__MANUT_MASK_SPEC__"));
        // The same words designMode.test.tsx keeps out of the script's source. That test runs in CI's desktop job for any change under
        // apps/desktop, which this one does not (a change to the script alone starts no Rust job), so the list is in both.
        for forbidden in [
            "__TAURI", "invoke(", "ipc://", "eval(", "Function(", "innerHTML", "outerHTML", "document.cookie", "localStorage",
            "sessionStorage", "fetch(", "XMLHttpRequest", "WebSocket", "window.open", "location.href =", "location.assign",
            "location.replace",
        ] {
            assert!(!script.contains(forbidden), "{forbidden}");
        }
        assert!(script.contains("window.location.origin !== address.origin"));
        assert!(script.contains("window.parent.postMessage(message, config.parentOrigin)"));
    }

    #[test]
    fn main_and_the_secondary_are_each_built_once_by_the_one_builder() {
        let app = tauri::test::mock_builder()
            .build(tauri::generate_context!(test = true))
            .unwrap();
        // The configured windows are main alone, which is not made on its own: nothing of the config creates a second one.
        assert_eq!(app.config().app.windows.len(), 1);
        assert!(
            app.get_webview_window(crate::MAIN).is_none()
                && app.get_webview_window(crate::windows::SECONDARY).is_none()
        );
        main_window(&app).unwrap();
        let secondary = secondary_window(app.handle(), true).unwrap();
        assert_eq!(secondary.label(), crate::windows::SECONDARY);
        assert_eq!(secondary.label(), "secondary");
        assert!(
            app.get_webview_window(crate::MAIN).is_some()
                && app.get_webview_window("secondary").is_some()
        );
        // Each label is taken once: a second call makes no second window.
        assert!(main_window(&app).is_err());
        assert!(secondary_window(app.handle(), true).is_err());
        let mut labels: Vec<String> = app.webview_windows().keys().cloned().collect();
        labels.sort();
        assert_eq!(labels, ["main", "secondary"]);
    }

    #[test]
    fn the_secondary_is_mains_config_with_only_its_own_label_title_bounds_and_visibility() {
        let app = tauri::test::mock_builder()
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let template = main_config(&app);
        for visible in [true, false] {
            let secondary = secondary_config(template, visible);
            assert_eq!(secondary.label, "secondary");
            assert_eq!(
                (
                    secondary.title.as_str(),
                    secondary.width,
                    secondary.height,
                    secondary.visible
                ),
                ("Manut AI", 1100.0, 760.0, visible)
            );
            assert!(secondary.center && secondary.x.is_none() && secondary.y.is_none());
            // Everything else is main's, field for field, so a field added to the config later is main's in both windows.
            let rest = |config: &WindowConfig| {
                let mut value = serde_json::to_value(config).unwrap();
                for own in [
                    "label", "title", "width", "height", "center", "x", "y", "visible",
                ] {
                    value.as_object_mut().unwrap().remove(own);
                }
                value
            };
            assert_eq!(rest(&secondary), rest(template));
            // and the template itself is not touched by making the clone
            assert_eq!(template.label, "main");
            assert_eq!((template.width, template.height), (1280.0, 820.0));
        }
    }

    #[test]
    fn a_secondary_is_visible_when_asked_though_a_machine_hid_main_in_the_config() {
        // `run_as_machine::prepare_start` edits main's `visible` before the app is built, on a Mac that starts hidden
        let app = tauri::test::mock_builder()
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let mut hidden = main_config(&app).clone();
        hidden.visible = false;
        assert!(secondary_config(&hidden, true).visible);
        assert!(!secondary_config(&hidden, false).visible);
        assert!(!hidden.visible, "the template is not touched");
    }

    #[test]
    fn a_pages_request_for_another_window_is_refused_whatever_it_names() {
        for url in [
            "about:blank",
            "tauri://localhost/",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "http://localhost:5207/",
            "http://127.0.0.1:8080/",
            "https://example.com/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "manut://terminal/1",
        ] {
            let answer =
                refuse_new_window::<tauri::test::MockRuntime>(&tauri::Url::parse(url).unwrap());
            assert!(matches!(answer, NewWindowResponse::Deny), "{url}");
        }
    }

    /// The mock runtime keeps neither a window's scripts nor its handlers, so what builds the windows is read from the source: the
    /// protections are in `app_window` and nowhere else, and neither entry point builds a window of its own.
    #[test]
    fn the_protections_are_in_the_one_builder_and_both_entries_use_it() {
        let source = include_str!("design_mode.rs");
        let source = &source[..source.find("#[cfg(test)]").unwrap()];
        let body = |name: &str| {
            let from = source
                .find(&format!("fn {name}"))
                .unwrap_or_else(|| panic!("fn {name}"));
            let rest = &source[from..];
            &rest[..rest.find("\n}\n").unwrap()]
        };
        let builder = body("app_window");
        for protection in [
            "from_config(manager, config)",
            ".initialization_script_for_all_frames(script())",
            ".on_new_window(|url, _features| refuse_new_window(&url))",
            ".build()",
        ] {
            assert!(builder.contains(protection), "{protection}");
        }
        for entry in ["main_window", "secondary_window"] {
            let text = body(entry);
            assert!(
                text.contains("app_window("),
                "{entry} does not use the one builder"
            );
            assert!(
                !text.contains("WebviewWindowBuilder"),
                "{entry} builds a window of its own"
            );
        }
        assert_eq!(
            source.matches("WebviewWindowBuilder::").count(),
            1,
            "another builder of an app window"
        );
        assert_eq!(source.matches(".build()").count(), 1);
    }
}
