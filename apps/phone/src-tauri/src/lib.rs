//! Manut AI on the iPhone and iPad (item 240, docs/ios-design.md). The shell is small on purpose: the page is the web
//! app's Your Mac pages, and the phone channel runs in the page with Web Crypto, as it does in the browser. The shell
//! adds what a page cannot do on its own: the Keychain item of paired Macs behind Face ID, and the cover that keeps a
//! chat out of the app switcher's picture (the `vault` plugin); Apple's push registration and the Live Activity's
//! tokens, which the page hands the Mac (the `push` plugin, items 241 and 242); and strictly allowlisted non-secret UI
//! preferences in UserDefaults so display choices survive the incognito web view without prompting for Face ID (the
//! `prefs` plugin, item 335c).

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
        .plugin(tauri_plugin_manut_prefs::init());
    #[cfg(feature = "spike")]
    let builder = builder.invoke_handler(tauri::generate_handler![spike_report]);
    builder.run(tauri::generate_context!()).expect("the app could not start");
}

#[cfg(test)]
mod tests {
    use tauri::plugin::Plugin;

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
}
