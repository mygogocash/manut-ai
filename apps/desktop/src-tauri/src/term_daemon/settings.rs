//! The saved switch gates eligible native terminal starts. There is no page writer until 153f.
use std::io::Read;
use std::path::Path;

#[cfg(target_os = "macos")]
pub(crate) static HANDOVER_PENDING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

pub fn enabled(home: &Path) -> bool {
    let mut bytes = Vec::new();
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC);
    }
    let Ok(file) = options.open(home.join(".manut/term-daemon.json")) else {
        return false;
    };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return false;
    }
    if file.take(4097).read_to_end(&mut bytes).is_err() || bytes.len() > 4096 {
        return false;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|v| v.get("on").and_then(|v| v.as_bool()))
        .unwrap_or(false)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub state: &'static str,
    pub version: Option<String>,
    pub sessions: usize,
}

/// Reads only metadata. No socket request, keychain access, directory creation or process start occurs here.
pub fn status(home: &Path) -> Status {
    let enabled = enabled(home);
    let mut status = Status {
        enabled,
        state: "off",
        version: None,
        sessions: 0,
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
