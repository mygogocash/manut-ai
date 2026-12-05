//! The phone's pipe to the API (item 341a, docs/decisions/341a-phone-api.md). The desktop reaches the API through the
//! system's `curl` (apps/desktop/src-tauri/src/api_link.rs), which no iOS app may run, and the API answers no CORS, so
//! the page's own fetch cannot reach it either. The work is all on the Swift side (ios/Sources/ApiPlugin.swift over
//! core/Sources/ApiCore): URLSession, with the owner's web session in a cookie jar the page never sees, kept in one
//! Keychain item. The page speaks the web app's `/v1/web/*` contract (docs/pilot-api.md), and the session's rules stay
//! in one place, the API's `web-session.ts`.
//!
//! Rust registers the Swift plugin, and first hands it the one API origin it may reach, fixed when the app is built: the
//! page calls `plugin:manut-api|request`, `clear` and `signed_in`, and names no host.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_api);

#[cfg(target_os = "ios")]
extern "C" {
    /// The Swift plugin's one setting (ApiPlugin.swift, `setBuiltOrigin`): it copies the text at once and takes only the
    /// first call. Null is a build with no API, which answers every request `failed`.
    fn manut_api_set_origin(origin: *const std::os::raw::c_char);
}

/// The API the page's build reaches (`VITE_API_ORIGIN`, apps/phone/src/setup.ts and scripts/ios-sim.mjs), read when this
/// crate is built, so the page and the pipe always name the same one.
const BUILT_ORIGIN: Option<&str> = option_env!("VITE_API_ORIGIN");

/// The origin the pipe may reach, by the page's own rule (`apiOriginOf`) and the content policy's: `https://`, manut.xyz
/// or a name under it, the default port, and nothing after the host but one optional slash. Anything else is no API.
pub fn checked_origin(text: Option<&str>) -> Option<String> {
    let text = text?.trim();
    let host = text.strip_prefix("https://")?;
    let host = host.strip_suffix('/').unwrap_or(host).to_ascii_lowercase();
    // The default port may be spelled out, as the page's `apiOriginOf` allows; any other port stays refused below.
    let host = host.strip_suffix(":443").unwrap_or(&host);
    if host.is_empty() || host.starts_with('.') || host.starts_with('-') || host.contains("..") {
        return None;
    }
    if !host.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-') {
        return None;
    }
    if host != "manut.xyz" && !host.ends_with(".manut.xyz") {
        return None;
    }
    Some(format!("https://{host}"))
}

/// The origin this build hands the Swift plugin.
pub fn built_origin() -> Option<String> {
    checked_origin(BUILT_ORIGIN)
}

/// The plugin. Off iOS (the Mac's `cargo test`) it registers nothing, and the page's calls are refused as unknown.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("manut-api")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            {
                let origin = built_origin().and_then(|origin| std::ffi::CString::new(origin).ok());
                // SAFETY: the pointer is a NUL-terminated string that lives until the end of this block, and the Swift
                // side copies it before it returns; null is allowed and means no API.
                unsafe { manut_api_set_origin(origin.as_ref().map_or(std::ptr::null(), |text| text.as_ptr())) };
                api.register_ios_plugin(init_plugin_api)?;
            }
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::plugin::Plugin;

    #[test]
    fn takes_the_content_policys_origins() {
        assert_eq!(checked_origin(Some("https://dev.manut.xyz")).as_deref(), Some("https://dev.manut.xyz"));
        assert_eq!(checked_origin(Some("https://manut.xyz/")).as_deref(), Some("https://manut.xyz"));
        assert_eq!(checked_origin(Some(" https://DEV.manut.xyz ")).as_deref(), Some("https://dev.manut.xyz"));
        assert_eq!(checked_origin(Some("https://dev.manut.xyz:443/")).as_deref(), Some("https://dev.manut.xyz"));
        assert_eq!(checked_origin(Some("https://dev.manut.xyz:443")).as_deref(), Some("https://dev.manut.xyz"));
    }

    #[test]
    fn refuses_every_other_origin() {
        for text in [
            "",
            "http://dev.manut.xyz",
            "https://dev.manut.xyz:8443",
            "https://dev.manut.xyz:4430",
            "https://dev.manut.xyz/v1",
            "https://dev.manut.xyz?x=1",
            "https://user@dev.manut.xyz",
            "https://evil.example",
            "https://manut.xyz.evil.example",
            "https://evilmanut.xyz",
            "https://.manut.xyz",
            "https://a..manut.xyz",
            "https://localhost",
            "dev.manut.xyz",
        ] {
            assert_eq!(checked_origin(Some(text)), None, "{text}");
        }
        assert_eq!(checked_origin(None), None);
    }

    #[test]
    fn the_built_origin_is_checked_too() {
        assert_eq!(built_origin(), checked_origin(BUILT_ORIGIN));
    }

    #[test]
    fn is_named_as_the_capability_names_it() {
        assert_eq!(init::<tauri::Wry>().name(), "manut-api");
    }
}
