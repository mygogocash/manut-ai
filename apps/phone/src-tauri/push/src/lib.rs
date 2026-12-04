//! The phone's notifications and Live Activity (items 241 and 242, docs/remote-access.md, "Push to the iPhone app" and
//! "The Live Activity"). Its work is all on the Swift side (ios/Sources/PushPlugin.swift over core/Sources/PushCore):
//! asking iOS for permission from the person's tap, registering with Apple for the device token, and following
//! ActivityKit's push-to-start token and the running activity's token. The page hands all three to the Mac inside the
//! encrypted channel, and the Mac to the relay, which sends the pushes; nothing here talks to a server. Rust only
//! registers the Swift plugin; the page calls `plugin:manut-push|current`, `register`, `unregister` and `show`, which
//! Tauri forwards to it.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_push);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-push")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_push)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}
