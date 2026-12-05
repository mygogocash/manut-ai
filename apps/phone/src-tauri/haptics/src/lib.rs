//! The phone's haptics (item 347, docs/ios-design.md). The work is all on the Swift side
//! (ios/Sources/HapticsPlugin.swift over core/Sources/HapticsCore): UIKit's three feedback generators, prepared before
//! use, and nothing at all while the person has Reduce Motion on. Rust only registers the Swift plugin; the page calls
//! `plugin:manut-haptics|impact`, `notification` and `selection` (apps/phone/src/haptics.ts), which Tauri forwards.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_haptics);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-haptics")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_haptics)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}
