//! The phone's voice (item 346a, docs/voice.md, "The phone and the web"; Gate G6: the phone's own speech, no paid
//! service). Its work is all on the Swift side (ios/Sources/VoicePlugin.swift over core/Sources/VoiceCore): listening
//! with `SFSpeechRecognizer`, on the phone whenever the language allows it and on Apple's servers only after the person's
//! yes, and reading aloud with `AVSpeechSynthesizer`. Rust only registers the Swift plugin; the page
//! (apps/phone/src/voice.ts) calls `plugin:manut-voice|status`, `listen`, `stop`, `voices`, `speak` and `hush`, which
//! Tauri forwards to it.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_voice);

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-voice")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            api.register_ios_plugin(init_plugin_voice)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}
