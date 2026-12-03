//! The phone's vault (item 240, docs/ios-design.md, questions 2 and 7). Its work is all on the Swift side
//! (ios/Sources/VaultPlugin.swift over core/Sources/VaultCore): one Keychain item holding the paired Macs, readable only
//! while the phone is unlocked, on this device, and after Face ID or the passcode; and a cover over the screen whenever
//! the app leaves the foreground, so the picture iOS keeps for the app switcher never shows a chat. Rust only registers
//! the Swift plugin; the page calls `plugin:manut-vault|read`, `write` and `remove`, which Tauri forwards to it.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_vault);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-vault")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_vault)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}
