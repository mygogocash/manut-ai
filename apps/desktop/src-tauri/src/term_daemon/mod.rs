//! The pure protocol, modes and histories, plus the macOS daemon door, terminal loop and native client.
//! Only `os` may use unsafe code.
#![deny(unsafe_code)]

#[cfg(target_os = "macos")]
pub mod door;
#[cfg(target_os = "macos")]
pub(crate) mod terminals;
#[cfg(target_os = "macos")]
pub(crate) mod client;
#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod os;
pub mod page;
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

/// The tests that run a real helper behind a framed client take turns (item 153f). Each client is two threads that wake every
/// millisecond or two, and on CI's Mac, three cores under the whole suite, a dozen of them at once slow the credit tests of the same
/// kind past the helper's own 30 second rule. One lock, held for a whole test, never nested: no test makes two clients.
#[cfg(test)]
pub(crate) fn serial() -> std::sync::MutexGuard<'static, ()> {
    static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}

pub const MAX_FRAME: usize = 1024 * 1024;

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
