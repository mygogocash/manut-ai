//! The pure protocol, retained state and terminal modes, which perform no I/O, and the macOS daemon door. Sessions are
//! added in item 153e. Only `os` may use unsafe code.
#![deny(unsafe_code)]

#[cfg(target_os = "macos")]
pub mod door;
#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod os;
pub mod settings;

pub mod frame;
pub mod messages;
pub mod modes;
pub mod proof;
pub mod records;
pub mod ring;
pub mod scanner;

#[cfg(test)]
mod tests;

pub const MAX_FRAME: usize = 1024 * 1024;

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

#[tauri::command]
pub fn daemon_status() -> settings::Status {
    settings::status(&crate::user_home().unwrap_or_default())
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
