//! Terminal lifecycle observations only. This relay never runs a command or produces hook output.
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use serde::{Deserialize, Serialize};

pub const FLAG: &str = "--terminal-status-relay";
pub const ENV: &str = "MANUT_TERMINAL_STATUS";
pub const PAYLOAD_MAX: u64 = 64 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum State { Working, NeedsYou, Done }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Record {
    pub state: State,
    pub at: u64,
}

pub fn new_key() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    format!("{}-{nanos}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed))
}

pub fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 96 && key.bytes().all(|b| b.is_ascii_digit() || b == b'-')
}

pub fn path(home: &Path, key: &str) -> Option<PathBuf> {
    (home.is_absolute() && valid_key(key))
        .then(|| home.join(".manut/terminal-status").join(format!("{key}.json")))
}

pub fn read(home: &Path, key: &str) -> Option<Record> {
    let file = std::fs::File::open(path(home, key)?).ok()?;
    serde_json::from_reader(file.take(1024)).ok()
}

/// State and destination are fixed arguments made by the app, never values or paths from the payload.
/// Invalid and oversized payloads are ignored. A subagent's work cannot clear the terminal's wait, but its ask
/// still needs the person in that terminal. No prompt, tool input or transcript path is saved.
fn record(input: impl Read, home: &Path, key: &str, state: &str) -> Option<()> {
    let state = match state { "working" => State::Working, "needs_you" => State::NeedsYou, "done" => State::Done, _ => return None };
    let dest = path(home, key)?;
    let mut bytes = Vec::new();
    input.take(PAYLOAD_MAX + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > PAYLOAD_MAX { return None; }
    let payload: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    if !payload.is_object() { return None; }
    if state != State::NeedsYou && payload.get("agent_id").is_some_and(|v| !v.is_null()) { return None; }
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
    let dir = dest.parent()?;
    std::fs::create_dir_all(dir).ok()?;
    // A short-lived sibling file keeps the reader from seeing half a record.
    let tmp = dir.join(format!(".{key}.{}.tmp", std::process::id()));
    let body = serde_json::to_vec(&Record { state, at }).ok()?;
    std::fs::write(&tmp, body).ok()?;
    if std::fs::rename(&tmp, dest).is_err() { let _ = std::fs::remove_file(tmp); }
    Some(())
}

/// Handled before the app starts. Every recognized invocation is silent and exits zero, including I/O errors.
pub fn relay(args: &[OsString]) -> Option<i32> {
    if args.get(1)?.to_str()? != FLAG { return None; }
    if let (Some(home), Some(key), Some(state)) = (std::env::var_os("HOME"), args.get(2).and_then(|v| v.to_str()), args.get(3).and_then(|v| v.to_str())) {
        let _ = record(std::io::stdin().lock(), Path::new(&home), key, state);
    }
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_input_and_separate_runs_keep_only_state_and_time() {
        let home = std::env::temp_dir().join(format!("manut-status-{}", new_key()));
        let a = new_key();
        let b = new_key();
        record(&b"{\"prompt\":\"private\",\"session_id\":\"same-conversation\"}"[..], &home, &a, "working").unwrap();
        record(&b"{}"[..], &home, &b, "needs_you").unwrap();
        assert_eq!(read(&home, &a).unwrap().state, State::Working);
        assert_eq!(read(&home, &b).unwrap().state, State::NeedsYou);
        record(&b"{}"[..], &home, &a, "done").unwrap();
        let done = read(&home, &a).unwrap();
        assert_eq!(done.state, State::Done);
        for input in [b"not json".to_vec(), vec![b' '; PAYLOAD_MAX as usize + 1], b"{\"agent_id\":\"child\"}".to_vec()] {
            assert!(record(&input[..], &home, &a, "working").is_none());
            assert_eq!(read(&home, &a), Some(done.clone()));
        }
        record(&b"{\"agent_id\":\"child\",\"hook_event_name\":\"PermissionRequest\"}"[..], &home, &a, "needs_you").unwrap();
        assert_eq!(read(&home, &a).unwrap().state, State::NeedsYou);
        let saved = std::fs::read_to_string(path(&home, &a).unwrap()).unwrap();
        assert_eq!(serde_json::from_str::<serde_json::Value>(&saved).unwrap().as_object().unwrap().len(), 2);
        assert!(!saved.contains("private"));
        for key in ["../escape", "", "/tmp/x", "a;echo"] { assert!(path(&home, key).is_none()); }
        assert!(path(Path::new("relative"), "152-1").is_none());
        let _ = std::fs::remove_dir_all(home);
    }
}
