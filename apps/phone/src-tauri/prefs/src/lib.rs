//! Non-secret UI preferences for the iPhone and iPad app (item 335c). Its work is on the Swift side
//! (ios/Sources/PrefsPlugin.swift over core/Sources/PrefsCore): strictly allowlisted display and pin choices kept in
//! iOS UserDefaults under a dedicated suite so preferences persist across launches despite the incognito WebView,
//! without ever touching Keychain or triggering Face ID. Rust only registers the Swift plugin; the page calls
//! `plugin:manut-prefs|read`, `write` and `remove`, which Tauri forwards to it.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_prefs);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-prefs")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_prefs)?;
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
    fn registers_under_the_manut_prefs_name() {
        let plugin = init::<tauri::Wry>();
        assert_eq!(plugin.name(), "manut-prefs");
    }
}
