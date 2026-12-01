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
pub(crate) mod health;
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

/// What the page may read of the terminal helper (rule S12): the switch, its state, its version, how many terminals this
/// app keeps in it and what it said of its own health. Read only: it never connects, starts, asks or reads the keychain.
#[tauri::command]
pub(crate) async fn daemon_status(shell: tauri::State<'_, crate::Shell>) -> Result<settings::Status, String> {
    let home = crate::user_home().unwrap_or_default();
    Ok(shell.sessions.helper_status(&home))
}

/// The one press that ends a helper's terminals on purpose (rule S9): Stop everything and a degraded helper's Restart both
/// come here. `count` is the number the card showed; the shell ends exactly that many or none, and says which.
#[tauri::command]
pub(crate) async fn daemon_stop(shell: tauri::State<'_, crate::Shell>, count: usize) -> Result<settings::StopResult, String> {
    let sessions = shell.sessions.clone();
    tauri::async_runtime::spawn_blocking(move || sessions.stop_helper(count))
        .await
        .map_err(|e| e.to_string())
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
