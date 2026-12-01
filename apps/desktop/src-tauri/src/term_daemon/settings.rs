//! The saved switch gates eligible native terminal starts. There is no page writer until 153f.
use std::io::Read;
use std::path::Path;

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

/// The helper as the page may read it, and nothing more: no path, key, frame or descriptor (rule S12). `health` is what the
/// helper said of its own context when this app connected (`healthy`, `degraded`), or `unknown` while there is no
/// connection to ask.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub state: &'static str,
    pub version: Option<String>,
    pub sessions: usize,
    pub health: &'static str,
}

impl Status {
    /// The helper that is not there: what a page sees with the switch off, and what `machine_status` says with nothing
    /// to ask.
    pub fn off() -> Self {
        Self {
            enabled: false,
            state: "off",
            version: None,
            sessions: 0,
            health: "unknown",
        }
    }
}

/// What a press of Stop everything or a degraded helper's Restart did, as the page may be told it: a word and counts,
/// never an identity (rule S12).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum StopResult {
    /// Every running terminal the card named was hung up, and the helper, holding none, ended.
    Stopped { ended: usize },
    /// The number changed since the card was drawn, so nothing was ended: the card names the new one and asks again.
    CountChanged { now: usize },
    /// Some terminals did not end in time and the helper was left as it is.
    StillRunning { left: usize },
    /// This app has no connection to a helper.
    NoHelper,
}

/// Reads only metadata. No socket request, keychain access, directory creation or process start occurs here.
pub fn status(home: &Path) -> Status {
    let enabled = enabled(home);
    let mut status = Status {
        enabled,
        ..Status::off()
    };
    if !cfg!(target_os = "macos") || crate::app_store::APP_STORE {
        status.state = "unavailable";
    } else if enabled {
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    /// Every string in `value` is a short word, a number's text or a version: no path, key, frame or descriptor can ride in
    /// what the page is given (rule S12).
    fn only_words(value: &Value) {
        match value {
            Value::String(s) => assert!(s.len() <= 32 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.'), "{s}"),
            Value::Object(map) => map.values().for_each(only_words),
            Value::Array(items) => items.iter().for_each(only_words),
            _ => {}
        }
    }

    #[test]
    fn s12_the_page_is_given_words_and_counts_and_nothing_else() {
        let status = Status {
            enabled: true,
            state: "running",
            version: Some("0.1.1".into()),
            sessions: 3,
            health: "degraded",
        };
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(value, json!({ "enabled": true, "state": "running", "version": "0.1.1", "sessions": 3, "health": "degraded" }));
        only_words(&value);
        for result in [
            StopResult::Stopped { ended: 3 },
            StopResult::CountChanged { now: 4 },
            StopResult::StillRunning { left: 1 },
            StopResult::NoHelper,
        ] {
            only_words(&serde_json::to_value(&result).unwrap());
        }
        assert_eq!(serde_json::to_value(StopResult::Stopped { ended: 3 }).unwrap(), json!({ "result": "stopped", "ended": 3 }));
        assert_eq!(serde_json::to_value(StopResult::CountChanged { now: 4 }).unwrap(), json!({ "result": "count_changed", "now": 4 }));
        assert_eq!(serde_json::to_value(StopResult::NoHelper).unwrap(), json!({ "result": "no_helper" }));
    }

    #[test]
    fn a_helper_that_is_not_there_reads_as_off_and_unknown() {
        let value = serde_json::to_value(Status::off()).unwrap();
        assert_eq!(value, json!({ "enabled": false, "state": "off", "version": null, "sessions": 0, "health": "unknown" }));
    }
}
