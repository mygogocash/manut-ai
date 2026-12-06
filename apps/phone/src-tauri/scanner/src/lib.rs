//! The phone's camera QR reader (item 347, docs/remote-access.md, "The phone's side"). The work is all on the Swift
//! side (ios/Sources/ScannerPlugin.swift over core/Sources/ScannerCore): a native full-screen reader with a Cancel
//! button that asks for the camera only when `scan` is called and stops it the moment a code is read. Rust only
//! registers the Swift plugin; the page calls `plugin:manut-scanner|scan` (apps/phone/src/scanner.ts), which Tauri
//! forwards. Nothing here sees a frame or a code.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_scanner);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-scanner")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_scanner)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}
