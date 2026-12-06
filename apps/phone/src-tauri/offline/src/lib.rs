//! The phone's sealed offline copy (item 345, docs/decisions/345-offline-cache.md). Off until the person turns it on in
//! Settings › Storage (Gate G5 keeps chats in memory only by default). With it on, what the page read from the workspace
//! is sealed with AES-256-GCM under a key in the Keychain (this device only, never synchronized, Face ID once a launch),
//! bound to the person and workspace, and kept in one file of at most 11 MiB with the oldest dropped first; turning it
//! off, Clear and signing out delete the file and wipe the key. The work is all on the Swift side
//! (ios/Sources/OfflinePlugin.swift over core/Sources/OfflineCore); Rust only registers the plugin, and the page calls
//! `plugin:manut-offline|status`, `turn_on`, `turn_off`, `clear`, `put` and `read`.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_offline);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown, which
/// the page reads as a phone that keeps no copy.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-offline")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_offline)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::init;
    use tauri::plugin::Plugin;

    #[test]
    fn registers_under_the_manut_offline_name() {
        assert_eq!(init::<tauri::Wry>().name(), "manut-offline");
    }
}
