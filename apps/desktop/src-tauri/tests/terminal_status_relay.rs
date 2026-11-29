// The actual app binary runs as a hook, with only stand-in payloads and a temporary home.
#![cfg(unix)]
use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn every_hook_payload_is_silent_and_exits_zero() {
    let home = std::env::temp_dir().join(format!("manut-hook-main-{}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    let cases = [
        ("working", r#"{"hook_event_name":"UserPromptSubmit","prompt":"stand-in"}"#.to_string()),
        ("working", r#"{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"echo stand-in"}}"#.to_string()),
        ("needs_you", r#"{"hook_event_name":"PermissionRequest","tool_name":"Bash"}"#.to_string()),
        ("needs_you", r#"{"hook_event_name":"Notification","notification_type":"permission_prompt"}"#.to_string()),
        ("needs_you", r#"{"hook_event_name":"Notification","notification_type":"idle_prompt"}"#.to_string()),
        ("done", r#"{"hook_event_name":"Stop","stop_hook_active":false}"#.to_string()),
        ("working", "{".to_string()),
        ("working", "null".to_string()),
        ("working", "[]".to_string()),
        ("needs_you", r#"{"decision":"allow","hookSpecificOutput":{"permissionDecision":"allow"},"message":"never echo this"}"#.to_string()),
        ("working", " ".repeat(128 * 1024)),
    ];
    for (state, payload) in cases {
        let mut child = Command::new(env!("CARGO_BIN_EXE_manut"))
            .args(["--terminal-status-relay", "152-1", state])
            .env("HOME", &home).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().unwrap();
        // Oversized input may hit EPIPE because the relay deliberately stops reading at its cap.
        let _ = child.stdin.take().unwrap().write_all(payload.as_bytes());
        let out = child.wait_with_output().unwrap();
        assert_eq!(out.status.code(), Some(0), "{state}");
        assert!(out.stdout.is_empty(), "hook stdout must never carry a decision or context");
        assert!(out.stderr.is_empty(), "hook stderr must never carry a decision or payload");
    }
    // Missing arguments, invalid state/key and a recording failure are equally observational.
    let blocked = home.join("not-a-folder");
    std::fs::write(&blocked, "stand-in").unwrap();
    for (root, args) in [
        (home.as_path(), vec!["--terminal-status-relay"]),
        (home.as_path(), vec!["--terminal-status-relay", "../escape", "working"]),
        (home.as_path(), vec!["--terminal-status-relay", "152-1", "allow"]),
        (blocked.as_path(), vec!["--terminal-status-relay", "152-1", "done"]),
    ] {
        let mut child = Command::new(env!("CARGO_BIN_EXE_manut")).args(args).env("HOME", root)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let _ = child.stdin.take().unwrap().write_all(b"{}");
        let out = child.wait_with_output().unwrap();
        assert_eq!(out.status.code(), Some(0));
        assert!(out.stdout.is_empty() && out.stderr.is_empty());
    }
    let _ = std::fs::remove_dir_all(home);
}
