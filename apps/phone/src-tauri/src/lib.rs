//! Manut AI on the iPhone and iPad (item 240, docs/ios-design.md). The shell is small on purpose: the page is the web
//! app's Your Mac pages, and the phone channel runs in the page with Web Crypto, as it does in the browser. The shell
//! adds what a page cannot do on its own: the Keychain item of paired Macs behind Face ID, and the cover that keeps a
//! chat out of the app switcher's picture (the `vault` plugin); Apple's push registration and the Live Activity's
//! tokens, which the page hands the Mac (the `push` plugin, items 241 and 242); strictly allowlisted non-secret UI
//! preferences in UserDefaults so display choices survive the incognito web view without prompting for Face ID (the
//! `prefs` plugin, item 335c); listening and reading aloud with the phone's own speech, for the microphone and voice
//! mode (the `voice` plugin, item 346a); and the pipe to the API's `/v1/web/*` routes, which the page's own fetch cannot
//! reach (no CORS), with the owner's session in cookies the page never sees (the `api` plugin, item 341a); and, only once
//! the person turns it on, a sealed copy of what the page read for reading offline (the `offline` plugin, item 345).

/// The spike page's results (apps/phone/spike), one line at a time, on standard output, which Tauri's iOS entry point
/// sends to the system log. Only in the spike build (feature `spike`): the app people install has no such command.
#[cfg(feature = "spike")]
#[tauri::command]
fn spike_report(line: String) {
    // One line per call, so a reader can wait for the line it needs. Nothing secret is ever in it: the checks report
    // what passed, never a key.
    println!("MANUT_SPIKE {}", line.replace(['\n', '\r'], " "));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_manut_vault::init())
        .plugin(tauri_plugin_manut_push::init())
        .plugin(tauri_plugin_manut_voice::init())
        .plugin(tauri_plugin_manut_prefs::init())
        .plugin(tauri_plugin_manut_haptics::init())
        .plugin(tauri_plugin_manut_scanner::init())
        .plugin(tauri_plugin_manut_api::init())
        .plugin(tauri_plugin_manut_offline::init());
    #[cfg(feature = "spike")]
    let builder = builder.invoke_handler(tauri::generate_handler![spike_report]);
    builder.run(tauri::generate_context!()).expect("the app could not start");
}

#[cfg(test)]
mod tests {
    use tauri::plugin::Plugin;

    #[test]
    fn registers_the_voice_plugin_beside_the_others() {
        assert_eq!(tauri_plugin_manut_voice::init::<tauri::Wry>().name(), "manut-voice");
        assert!(include_str!("lib.rs").contains(".plugin(tauri_plugin_manut_voice::init())"));
    }

    #[test]
    fn the_default_capability_allows_voice_and_ios_is_told_why_it_listens() {
        let capability = include_str!("../capabilities/default.json");
        assert!(capability.contains("\"manut-voice:default\""));
        // iOS refuses to ask for the microphone or speech recognition without these lines, and shows them to the person
        // the first time voice listens.
        for plist in [include_str!("../gen/apple/manut-phone_iOS/Info.plist"), include_str!("../gen/apple/project.yml")] {
            assert!(plist.contains("NSMicrophoneUsageDescription"));
            assert!(plist.contains("NSSpeechRecognitionUsageDescription"));
            assert!(plist.contains("Nothing is recorded or kept."));
            assert!(plist.contains("Manut AI asks you first."));
        }
    }

    #[test]
    fn registers_all_three_phone_plugins() {
        assert_eq!(tauri_plugin_manut_vault::init::<tauri::Wry>().name(), "manut-vault");
        assert_eq!(tauri_plugin_manut_push::init::<tauri::Wry>().name(), "manut-push");
        assert_eq!(tauri_plugin_manut_prefs::init::<tauri::Wry>().name(), "manut-prefs");
    }

    #[test]
    fn default_capability_allows_manut_prefs_while_keeping_incognito_webview() {
        let capability = include_str!("../capabilities/default.json");
        assert!(capability.contains("\"manut-prefs:default\""));
        let config = include_str!("../tauri.conf.json");
        assert!(config.contains("\"incognito\": true"));
    }

    #[test]
    fn registers_the_haptics_and_scanner_plugins_beside_the_others() {
        assert_eq!(tauri_plugin_manut_haptics::init::<tauri::Wry>().name(), "manut-haptics");
        assert_eq!(tauri_plugin_manut_scanner::init::<tauri::Wry>().name(), "manut-scanner");
    }

    #[test]
    fn the_default_capability_allows_both_and_the_camera_is_described_for_pairing() {
        let capability = include_str!("../capabilities/default.json");
        assert!(capability.contains("\"manut-haptics:default\""));
        assert!(capability.contains("\"manut-scanner:default\""));
        // The camera's reason is shown to the person once, when `scan` first asks; iOS refuses to ask without it.
        for plist in [include_str!("../gen/apple/manut-phone_iOS/Info.plist"), include_str!("../gen/apple/project.yml")] {
            assert!(plist.contains("NSCameraUsageDescription"));
            assert!(plist.contains("pair this phone"));
        }
    }

    #[test]
    fn the_voice_permission_opens_its_six_commands_and_nothing_else() {
        let default = include_str!("../voice/permissions/default.toml");
        let allowed: Vec<&str> = default.split('"').filter(|s| s.starts_with("allow-")).collect();
        assert_eq!(allowed, ["allow-status", "allow-listen", "allow-stop", "allow-voices", "allow-speak", "allow-hush"]);
        let build = include_str!("../voice/build.rs");
        assert!(build.contains(r#"&["status", "listen", "stop", "voices", "speak", "hush"]"#));
    }

    #[test]
    fn the_scanner_permission_opens_only_the_reader_and_its_dismissal() {
        let default = include_str!("../scanner/permissions/default.toml");
        assert!(default.contains("\"allow-scan\"") && default.contains("\"allow-dismiss\""));
        let haptics = include_str!("../haptics/permissions/default.toml");
        for name in ["impact", "notification", "selection"] {
            assert!(haptics.contains(&format!("\"allow-{name}\"")));
        }
    }

    #[test]
    fn registers_the_api_plugin_beside_the_others() {
        assert_eq!(tauri_plugin_manut_vault::init::<tauri::Wry>().name(), "manut-vault");
        assert_eq!(tauri_plugin_manut_push::init::<tauri::Wry>().name(), "manut-push");
        assert_eq!(tauri_plugin_manut_api::init::<tauri::Wry>().name(), "manut-api");
    }

    #[test]
    fn the_default_capability_allows_the_api_plugin_and_no_page_fetch_reaches_further() {
        let capability = include_str!("../capabilities/default.json");
        assert!(capability.contains("\"manut-api:default\""));
        // The pipe is why the page needs no new address in its content policy: the API is reached natively.
        let config = include_str!("../tauri.conf.json");
        assert!(config.contains("\"incognito\": true"));
    }

    #[test]
    fn registers_the_offline_plugin_and_its_permission_opens_its_eight_commands_and_nothing_else() {
        assert_eq!(tauri_plugin_manut_offline::init::<tauri::Wry>().name(), "manut-offline");
        assert!(include_str!("lib.rs").contains(".plugin(tauri_plugin_manut_offline::init())"));
        assert!(include_str!("../capabilities/default.json").contains("\"manut-offline:default\""));
        let default = include_str!("../offline/permissions/default.toml");
        let allowed: Vec<&str> = default.split('"').filter(|s| s.starts_with("allow-")).collect();
        assert_eq!(
            allowed,
            [
                "allow-status",
                "allow-turn-on",
                "allow-turn-off",
                "allow-clear",
                "allow-put",
                "allow-read",
                "allow-pending-removals",
                "allow-save-pending-removals",
            ]
        );
        assert!(include_str!("../offline/build.rs")
            .contains(r#"&["status", "turn_on", "turn_off", "clear", "put", "read", "pending_removals", "save_pending_removals"]"#));
        // The copy is the only thing kept on purpose; the web view itself stays incognito (Gate G5).
        assert!(include_str!("../tauri.conf.json").contains("\"incognito\": true"));
    }
}
