//! The pure protocol, modes and histories, plus the macOS daemon door, terminal loop and native client.
//! Only `os` may use unsafe code.
#![deny(unsafe_code)]

#[cfg(target_os = "macos")]
pub(crate) mod client;
#[cfg(target_os = "macos")]
pub mod door;
#[cfg(target_os = "macos")]
pub(crate) mod handover;
#[cfg(target_os = "macos")]
pub(crate) mod health;
#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod os;
pub mod page;
pub mod settings;
#[cfg(target_os = "macos")]
pub(crate) mod terminals;

pub mod frame;
pub mod mask_screen;
pub mod mask_stream;
pub mod messages;
pub mod modes;
pub mod proof;
pub mod records;
pub mod ring;
#[cfg(target_os = "macos")]
mod history;
pub mod scanner;

#[cfg(test)]
mod tests;

/// The tests that run a real helper behind a framed client take turns (item 153f). Each client is two threads that wake every
/// millisecond or two, and on CI's Mac, three cores under the whole suite, a dozen of them at once slow the credit tests of the same
/// kind past the helper's own 30 second rule. One lock, held for a whole test, never nested: no test makes two clients.
#[cfg(test)]
pub(crate) fn serial() -> std::sync::MutexGuard<'static, ()> {
    static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}

pub const MAX_FRAME: usize = 1024 * 1024;

/// Tauri's nightly --config overrides the bundle version without changing Cargo.toml.
/// Read the same compile-time merge's version without initializing Tauri in a headless daemon.
pub fn app_version() -> &'static str {
    static VERSION: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    VERSION.get_or_init(|| {
        configured_version(
            include_str!("../../tauri.conf.json"),
            option_env!("TAURI_CONFIG"),
            env!("CARGO_PKG_VERSION"),
        )
        .unwrap_or_default()
    })
}

fn configured_version(base: &str, overlay: Option<&str>, cargo: &str) -> Option<String> {
    let base: serde_json::Value = serde_json::from_str(base).ok()?;
    let overlay: serde_json::Value = match overlay {
        Some(value) => serde_json::from_str(value).ok()?,
        None => serde_json::Value::Null,
    };
    let version = overlay.get("version").or_else(|| base.get("version"));
    match version {
        None | Some(serde_json::Value::Null) => Some(cargo.to_owned()),
        Some(serde_json::Value::String(version)) if !version.is_empty() && version.len() <= 128 => {
            Some(version.clone())
        }
        _ => None,
    }
}

#[cfg(test)]
mod version_tests {
    use super::*;
    #[test]
    fn daemon_uses_the_compiled_bundle_version_including_tauris_nightly_merge() {
        let base = r#"{"version":"0.1.1"}"#;
        assert_eq!(
            configured_version(base, None, "0.1.1").as_deref(),
            Some("0.1.1")
        );
        assert_eq!(
            configured_version(
                base,
                Some(r#"{"version":"0.1.2-nightly.20261201"}"#),
                "0.1.1"
            )
            .as_deref(),
            Some("0.1.2-nightly.20261201")
        );
        assert_eq!(
            configured_version(base, Some(r#"{"plugins":{}}"#), "0.1.1").as_deref(),
            Some("0.1.1")
        );
        assert_eq!(
            configured_version(base, Some(r#"{"version":null}"#), "0.1.1").as_deref(),
            Some("0.1.1")
        );
        assert!(configured_version(base, Some("truncated"), "0.1.1").is_none());
    }
}

/// Called once before any application worker can create a process. No key is read here.
pub fn prepare_app_spawn() {
    #[cfg(target_os = "macos")]
    if !crate::app_store::APP_STORE {
        os::prepare_app_spawn();
    }
}

/// Headless mode is recognised even on unsupported builds, so it can never fall through to the app.
pub fn daemon_main(args: &[std::ffi::OsString]) -> Option<i32> {
    if args.get(1).and_then(|s| s.to_str()) != Some("--terminal-daemon") {
        return None;
    }
    #[cfg(target_os = "macos")]
    if !crate::app_store::APP_STORE {
        return Some(door::main(args));
    }
    Some(1)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    TooLarge,
    Truncated,
    TrailingBytes,
    InvalidLength,
    InvalidJson,
    InvalidRecord,
    UnsupportedVersion,
    UnexpectedTail,
    Authentication,
}

#[cfg(all(test, target_os = "macos"))]
mod lanes_tests;
