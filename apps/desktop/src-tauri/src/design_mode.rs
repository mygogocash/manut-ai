//! Item 156's public, credential-free picker. Tauri's own IPC initialization stays main-frame-only.

/// The exact method was read in locked tauri 2.12.7's src/webview/webview_window.rs:1053.
/// `create: false` prevents automatic creation, so this builder preserves the configured main window's options.
pub fn main_window<R: tauri::Runtime>(app: &tauri::App<R>) -> tauri::Result<tauri::WebviewWindow<R>> {
    let config = app.config().app.windows.iter().find(|w| w.label == super::MAIN)
        .expect("the main window is configured");
    tauri::WebviewWindowBuilder::from_config(app, config)?
        .initialization_script_for_all_frames(script())
        .build()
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
}
