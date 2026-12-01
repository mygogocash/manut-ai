//! The saved switch gates eligible native terminal starts, and holds what a quit does with what the helper keeps. Both
//! live in `~/.manut/term-daemon.json`. Every read here is bounded and refuses a link, and the one writer replaces the file
//! atomically at 0600, so a half-written or planted file can only ever mean "off" and "ask".
use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};

#[cfg(target_os = "macos")]
pub(crate) static HANDOVER_PENDING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// What a quit does with the terminals the helper keeps (Settings, Terminal). Ask is the default: nothing the person
/// has running is ended or left running without their having been asked.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Quit {
    #[default]
    Ask,
    Keep,
    Stop,
}

fn read_value(home: &Path) -> Option<serde_json::Value> {
    let mut bytes = Vec::new();
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC);
    }
    let file = options.open(home.join(".manut/term-daemon.json")).ok()?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return None;
    }
    if file.take(4097).read_to_end(&mut bytes).is_err() || bytes.len() > 4096 {
        return None;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes).ok()
}

pub fn enabled(home: &Path) -> bool {
    read_value(home)
        .and_then(|v| v.get("on").and_then(|v| v.as_bool()))
        .unwrap_or(false)
}

/// The saved answer to a quit; anything missing, unknown or unreadable is Ask.
pub fn quit(home: &Path) -> Quit {
    read_value(home)
        .and_then(|v| serde_json::from_value(v.get("quit")?.clone()).ok())
        .unwrap_or_default()
}

/// Saves the switch and/or the quit answer, keeping whichever is not given as it is now. Written beside the file and
/// renamed over it, at 0600, so a reader sees the old file or the new one and never a part. Only the page-facing
/// `daemon_set` calls this.
pub fn write(home: &Path, on: Option<bool>, quit_to: Option<Quit>) -> Result<(), String> {
    use std::io::Write;
    let on = on.unwrap_or_else(|| enabled(home));
    let quit_to = quit_to.unwrap_or_else(|| quit(home));
    let dir = home.join(".manut");
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&dir)
            .map_err(|_| "storage".to_string())?;
    }
    #[cfg(not(unix))]
    std::fs::create_dir_all(&dir).map_err(|_| "storage".to_string())?;
    let tmp = dir.join("term-daemon.json.tmp");
    // a leftover or a planted link goes first: the file below is made new, never opened through a link
    let _ = std::fs::remove_file(&tmp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
    }
    let mut file = options.open(&tmp).map_err(|_| "storage".to_string())?;
    let body = serde_json::json!({ "on": on, "quit": quit_to });
    let wrote = serde_json::to_vec(&body)
        .map_err(|_| "storage".to_string())
        .and_then(|bytes| {
            file.write_all(&bytes)
                .and_then(|_| file.sync_all())
                .map_err(|_| "storage".to_string())
        });
    drop(file);
    if let Err(e) = wrote {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    std::fs::rename(&tmp, dir.join("term-daemon.json")).map_err(|_| {
        let _ = std::fs::remove_file(&tmp);
        "storage".to_string()
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub state: &'static str,
    pub version: Option<String>,
    /// How many programs the helper keeps running. Read from the helper itself (`page::status`), so 0 where this app is
    /// not connected to one.
    pub sessions: usize,
    pub quit: Quit,
    /// What the helper holds, as the page may know it (`page::Held`). Empty where this app is not connected.
    pub held: Vec<super::page::Held>,
}

/// Reads only metadata. No socket request, keychain access, directory creation or process start occurs here; the
/// page-facing `daemon_status` adds what the helper holds, only when the switch is on and a helper already runs.
pub fn status(home: &Path) -> Status {
    let enabled = enabled(home);
    let mut status = Status {
        enabled,
        state: "off",
        version: None,
        sessions: 0,
        quit: quit(home),
        held: Vec::new(),
    };
    if !cfg!(target_os = "macos") || crate::app_store::APP_STORE {
        status.state = "unavailable";
    } else if enabled {
        #[cfg(target_os = "macos")]
        if HANDOVER_PENDING.load(std::sync::atomic::Ordering::Acquire) {
            status.state = "update_pending";
            return status;
        }
        status.state = "not_running";
        #[cfg(target_os = "macos")]
        for path in [home.join(".manut/term-daemon"), super::os::fallback()] {
            if let Ok(lock) = super::door::inspect(&path) {
                status.state = "running";
                status.version = Some(lock.version);
                break;
            }
        }
    }
    status
}
