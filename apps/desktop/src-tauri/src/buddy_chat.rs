//! Buddy's chat on this computer: Buddy answers through the coding agent the person already has installed and signed in
//! to, with the person's own account, so Manut AI needs no model key of its own (docs/decisions.md, 25 Nov 2026).
//!
//! Only Claude Code answers as Buddy for now. It runs in its structured chat mode ([`CLAUDE_CHAT_ARGS`]), so every
//! permission it asks comes to the page as a card, through the same Claude adapter the coding sessions use
//! (`crate::agent_chat`), and with the person's normal configuration: their own MCP servers, skills, plugins and
//! settings, read from their own home as a terminal session of Claude Code reads them. What Buddy adds is fixed here:
//!
//! - `--permission-mode default`, the most careful mode the lanes' dial offers: everything that acts (a file changed, a
//!   command run, an MCP tool) asks first. It is named on the command line so a `defaultMode` in the person's own
//!   settings can never start Buddy in a mode that skips the asks. The person's own allow rules still hold, as they do
//!   in a terminal session of theirs. The one other start (item 356) is Bypass, which the main window's approval menu
//!   asks for after its card ([`bypass_at_start`]): `--permission-mode bypassPermissions`, the flag that lets Claude Code
//!   take it, a deny list for Manut's computer use ([`BYPASS_DENIED`]), and no computer use handed over.
//! - `--no-session-persistence`: Buddy's chats are not kept in Claude Code's own list of conversations.
//! - `--append-system-prompt-file <file>`: who Buddy is (`buddyPrompt` in packages/agent-prompts), added to Claude
//!   Code's own instructions and never in their place, so its tools and skills work as they always do. The text is the
//!   page's, written to a file under `~/.manut/buddy/prompts` and passed by its path, so no free text from the page ever
//!   becomes a program argument; the file goes when the chat ends.
//!
//! Each chat runs in `~/.manut/buddy/chat`, an empty folder of Buddy's own and never a project. Buddy's chats are kept
//! apart from the coding sessions' (their own [`ChatSessions`] in the shell), so a coding session's reset never stops
//! one, and the page can send them only what a conversation needs ([`check`]): a message, Stop, an answer, and the
//! chat box's three choices, each checked here against a list the page cannot add to. The approval level is one of
//! [`BUDDY_MODES`], the effort one of Claude Code's own levels, and the model one Claude Code itself listed in that very
//! process.
//!
//! A file the person attaches is saved by the shell under `~/.manut/buddy/files` ([`save_file`]), outside Buddy's folder,
//! and named in the message by its path; a folder is named by its path and never copied. Claude Code reads neither
//! without asking first, since both are outside the folder it runs in.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime};

use crate::agent_chat::{ChatOut, ChatSessions, Input, CLAUDE_EFFORTS};
use crate::session_files;
use crate::sessions::{cmd_path_arg, CLAUDE_CHAT_ARGS};

/// The agents that may answer as Buddy. Codex, OmO and the others are not offered yet: Buddy's asks and its fixed start
/// were checked against Claude Code only.
pub const BUDDY_AGENTS: [&str; 1] = ["claude"];

/// Buddy's own arguments, after Claude Code's chat-mode ones and before its instructions file.
pub const BUDDY_CLAUDE_ARGS: [&str; 3] = ["--permission-mode", "default", "--no-session-persistence"];

/// The approval levels the page may choose for Buddy's chat, as Claude Code's own permission modes: `default`, where
/// everything that acts asks first (Buddy starts in it, [`BUDDY_CLAUDE_ARGS`]); `plan`, where Claude Code says what it
/// would do and changes nothing until the person says yes to the plan, which takes it back to `default`; `auto`, where
/// Claude Code runs the tool calls it judges safe and asks for the rest; and `bypassPermissions`, where nothing asks (item
/// 356, on item 355's rules). Bypass is never a start's mode unless the main window's own approval menu asked for it
/// ([`bypass_at_start`]), and never switched on a running process ([`allowed`]): it is a start of its own
/// ([`claude_argv`]), without Manut's computer use. Never `acceptEdits`, which the owner did not ask for and which changes
/// files unasked in a folder the person names, and never `dontAsk`.
pub const BUDDY_MODES: [&str; 4] = ["default", "plan", "auto", "bypassPermissions"];

/// Buddy's Bypass (item 356): the only one of [`BUDDY_MODES`] that skips every ask.
pub const BUDDY_BYPASS: &str = "bypassPermissions";

/// Manut's own tools that ask only through the agent's own permission prompt, denied to Buddy's agent while Bypass is on
/// (item 356, call 4), by Claude Code's own deny list (`--disallowedTools`). Its Agent SDK permissions page says a deny rule
/// is checked before the mode and a matching call "is denied this way even in `bypassPermissions` mode", and names a server's
/// tools as `mcp__<server>__*` (the bare `mcp__<server>` too, for a deny rule); both are given. Computer use
/// (`computer/tap.rs`) is the one such tool: its cards ride on Claude Code's `can_use_tool`, which Bypass never sends (its
/// room would refuse every action with no yes, `room::NO_YES`, but a tool that can only fail must not be offered). Its server
/// is not handed to a Bypass start at all (`ChatSessions::start_buddy_mine_in`); the deny rule holds besides, so a server
/// of that name from anywhere else is refused as well. Item 103's `manut-threads` is not here: each of its calls asks
/// through `packages/approval-core` inside the app (`reachAsks.ts`), whatever the agent's mode.
pub const BYPASS_DENIED: [&str; 2] = ["mcp__manut-computer", "mcp__manut-computer__*"];

/// Why a Bypass start is refused: it is turned on only from the chat's own approval menu in the main window.
pub const BYPASS_REFUSED: &str = "Bypass is turned on only from this chat's own approval menu in the main window";

/// The longest instructions the page may hand over (`BUDDY_PROMPT_CHARS` in packages/agent-prompts).
pub const PROMPT_CHARS: usize = 16_000;

/// How old a left-over instructions file must be before a new start clears it away (one whose chat ended without the
/// shell seeing it, as after a crash).
const STALE_PROMPT: Duration = Duration::from_secs(24 * 60 * 60);

/// `~/.manut/buddy`.
pub fn buddy_dir(home: &Path) -> PathBuf {
    home.join(".manut").join("buddy")
}

/// The folder Buddy's chats run in: `~/.manut/buddy/chat`, made when missing. Nothing is ever written there by manut.
pub fn chat_dir(home: &Path) -> Result<PathBuf, String> {
    let dir = buddy_dir(home).join("chat");
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not make Manut's folder: {e}"))?;
    Ok(dir)
}

/// Buddy's instructions as the page sent them, refused when empty, too long or holding a NUL.
pub fn check_prompt(prompt: &str) -> Result<(), String> {
    if prompt.trim().is_empty() {
        return Err("Manut's instructions are empty".into());
    }
    if prompt.chars().count() > PROMPT_CHARS {
        return Err(format!("Manut's instructions are longer than {PROMPT_CHARS} characters"));
    }
    if prompt.contains('\0') {
        return Err("Manut's instructions hold a character that cannot be written".into());
    }
    Ok(())
}

/// Whether `agent` may answer as Buddy.
pub fn may_answer(agent: &str) -> bool {
    BUDDY_AGENTS.contains(&agent)
}

/// What the page may send Buddy's chat: a message (text only: an attached file goes by its path in the text), Stop, the
/// answer to an ask or a question, and the chat box's choices: an approval level of [`BUDDY_MODES`], an effort of
/// Claude Code's own levels ([`CLAUDE_EFFORTS`]), and a model, which [`check`] holds to the ones Claude Code listed.
/// Never a rewind, a steer or a picture as the agent's image input. Never Bypass either: Claude Code takes it only on a
/// process started with `--allow-dangerously-skip-permissions`, so it is a start of its own ([`bypass_at_start`]); leaving it
/// is an ordinary level sent to that process.
pub fn allowed(input: &Input) -> bool {
    match input {
        Input::Send { images, .. } => images.is_empty(),
        Input::Interrupt | Input::Approve { .. } | Input::Clarify { .. } | Input::Model { .. } => true,
        Input::Mode { mode } => BUDDY_MODES.contains(&mode.as_str()) && mode != BUDDY_BYPASS,
        Input::Effort { effort } => CLAUDE_EFFORTS.contains(&effort.as_str()),
        _ => false,
    }
}

/// `input` as the page sent it, checked whole: [`allowed`], and a model only when it is one of `offered`, the values
/// Claude Code itself listed at the start of this chat's process (kept by its adapter in the shell,
/// `ChatSessions::models`). The page never names a model of its own, so before Claude Code has listed any, none is taken.
pub fn check(input: &Input, offered: &[String]) -> Result<(), String> {
    if matches!(input, Input::Mode { mode } if mode == BUDDY_BYPASS) {
        return Err("Bypass starts Manut's chat again; it is not switched on a running chat".into());
    }
    if !allowed(input) {
        return Err("Manut's chat takes a message, Stop, an answer, or a model, effort or approval level it offers".into());
    }
    if let Input::Model { model } = input {
        if !offered.iter().any(|m| m == model) {
            return Err(format!("{model} is not a model Claude Code offered in this chat"));
        }
    }
    Ok(())
}

/// `~/.manut/buddy/files`: the copies of the files the person attached in Buddy's chats. Outside `chat`, the folder
/// Buddy's agent runs in, so the agent asks before it reads one.
pub fn files_dir(home: &Path) -> PathBuf {
    buddy_dir(home).join("files")
}

/// Saves one file the person attached in Buddy's chat as `~/.manut/buddy/files/<n>-<name>` and returns that path. The
/// name is made safe as a session's attachment's is (`session_files::safe_name`), a copy is never written over, a file
/// over 100 MB and a folder on the way that is a link are refused, and copies older than a day are cleared first, as
/// the instructions files are: each belongs to a conversation that has moved on.
pub fn save_file(home: &Path, name: &str, data: &[u8]) -> Result<PathBuf, String> {
    if data.len() > session_files::MAX_BYTES {
        return Err("over 100 MB".into());
    }
    let dir = files_dir(home);
    for d in [home.join(".manut"), buddy_dir(home), dir.clone()] {
        if d.is_symlink() {
            return Err(format!("{} is a link", d.display()));
        }
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not make Manut's folder: {e}"))?;
    if let Ok(list) = std::fs::read_dir(&dir) {
        for f in list.flatten() {
            let old = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age > STALE_PROMPT);
            if old && f.file_type().is_ok_and(|t| t.is_file()) {
                let _ = std::fs::remove_file(f.path());
            }
        }
    }
    let name = session_files::safe_name(name);
    for n in 1..10_000u32 {
        let path = dir.join(format!("{n}-{name}"));
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                use std::io::Write;
                f.write_all(data).map_err(|e| e.to_string())?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("too many files in Manut's folder".into())
}

static PROMPT_SEQ: AtomicU32 = AtomicU32::new(0);

/// Writes `prompt` to a new file under `~/.manut/buddy/prompts` and returns its path. Files there older than a day are
/// cleared first: each belongs to a chat that ended without the shell removing it.
pub fn write_prompt(home: &Path, prompt: &str) -> Result<PathBuf, String> {
    check_prompt(prompt)?;
    let dir = buddy_dir(home).join("prompts");
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not make Manut's folder: {e}"))?;
    if let Ok(list) = std::fs::read_dir(&dir) {
        for f in list.flatten() {
            let old = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age > STALE_PROMPT);
            if old && f.path().extension().is_some_and(|x| x == "md") {
                let _ = std::fs::remove_file(f.path());
            }
        }
    }
    let nanos = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let path = dir.join(format!("{nanos}-{}-{}.md", std::process::id(), PROMPT_SEQ.fetch_add(1, Ordering::SeqCst)));
    std::fs::write(&path, prompt).map_err(|e| format!("could not write Manut's instructions: {e}"))?;
    Ok(path)
}

/// Whether Buddy's chat starts in Bypass (item 356), from the mode the page named for the start: none or `default` starts
/// in Ask, as every chat does; Bypass only when the call came from the main window (`from_main`, the calling webview's label
/// read in the handler, `buddy_start` in lib.rs), whose approval menu confirmed it on its card; anything else is refused.
/// Plan and Auto are not a start's mode: the page sets them on the running process, as it always has.
pub fn bypass_at_start(from_main: bool, mode: Option<&str>) -> Result<bool, String> {
    match mode {
        None | Some("default") => Ok(false),
        Some(BUDDY_BYPASS) if from_main => Ok(true),
        Some(BUDDY_BYPASS) => Err(BYPASS_REFUSED.into()),
        Some(other) => Err(format!("Manut's chat starts in Ask or Bypass, not {other}")),
    }
}

/// Claude Code's whole command line as Buddy: the program as it is launched (`launch`, from the allow-list), its chat
/// mode, Buddy's fixed arguments and the instructions file. On Windows a `.cmd` shim runs through `cmd.exe /c`, which
/// reads the line itself, so the file's path goes through [`cmd_path_arg`] there, and a path it refuses refuses the start.
/// `bypass` (item 356, [`bypass_at_start`]): `--permission-mode bypassPermissions` in place of `default`, the flag that lets
/// the process take it (`agent_chat::CLAUDE_BYPASS_ALLOW`), and Claude Code's deny list naming [`BYPASS_DENIED`]. No other
/// start carries either.
/// Maximum number of MCP server names allowed in a single Buddy start deny list.
pub const MAX_DISALLOWED_MCP_SERVERS: usize = 64;

/// Returns whether `server` is a safe MCP server identifier (`[a-zA-Z0-9_-]`, 1..=64 chars).
pub fn valid_mcp_server_name(server: &str) -> bool {
    !server.is_empty()
        && server.len() <= 64
        && server
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[cfg(test)]
pub fn claude_argv(launch: Vec<OsString>, prompt_file: &Path, bypass: bool) -> Result<Vec<OsString>, String> {
    claude_argv_with_denied(launch, prompt_file, bypass, &[])
}

/// Same as [`claude_argv`], plus optional validated MCP server names denied for this chat via
/// `--disallowedTools mcp__<server> mcp__<server>__*`. Any invalid server name is refused.
pub fn claude_argv_with_denied(
    launch: Vec<OsString>,
    prompt_file: &Path,
    bypass: bool,
    disallowed_mcp_servers: &[String],
) -> Result<Vec<OsString>, String> {
    if disallowed_mcp_servers.len() > MAX_DISALLOWED_MCP_SERVERS {
        return Err("too many disallowed MCP servers".into());
    }
    let mut denied: Vec<String> = Vec::new();
    if bypass {
        denied.extend(BYPASS_DENIED.iter().map(|s| (*s).to_string()));
    }
    for server in disallowed_mcp_servers {
        if !valid_mcp_server_name(server) {
            return Err(format!("invalid MCP server name: {server}"));
        }
        let exact = format!("mcp__{server}");
        let wild = format!("mcp__{server}__*");
        if !denied.contains(&exact) {
            denied.push(exact);
        }
        if !denied.contains(&wild) {
            denied.push(wild);
        }
    }
    let mut argv = launch;
    let through_cmd = argv.first().is_some_and(|p| p == "cmd.exe");
    argv.extend(CLAUDE_CHAT_ARGS.iter().map(OsString::from));
    if bypass {
        argv.extend(["--permission-mode", BUDDY_BYPASS, crate::agent_chat::CLAUDE_BYPASS_ALLOW].map(OsString::from));
        argv.extend(BUDDY_CLAUDE_ARGS.iter().skip(2).map(OsString::from));
    } else {
        argv.extend(BUDDY_CLAUDE_ARGS.iter().map(OsString::from));
    }
    if !denied.is_empty() {
        argv.push("--disallowedTools".into());
        argv.extend(denied.into_iter().map(OsString::from));
    }
    argv.push("--append-system-prompt-file".into());
    if through_cmd {
        argv.push(cmd_path_arg(&prompt_file.to_string_lossy())?.into());
    } else {
        argv.push(prompt_file.as_os_str().to_owned());
    }
    Ok(argv)
}

/// Starts Buddy's chat through `agent` with `prompt`, as the account `account_env` names (the one picked for new
/// sessions, else the CLI's own). The instructions file is removed when the chat ends. `bypass`: started in Bypass
/// ([`bypass_at_start`], item 356).
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub fn start<F>(chats: &ChatSessions, home: &Path, agent: &str, prompt: &str, account_env: &[(String, String)], bypass: bool, sink: F) -> Result<u32, String>
where
    F: FnMut(ChatOut) + Send + 'static,
{
    start_with_denied(chats, home, agent, prompt, account_env, bypass, &[], sink)
}

/// Same as [`start`], plus validated MCP server names denied for this chat via `--disallowedTools`.
/// Every server name is validated fail-closed before creating any directory or prompt file on disk.
#[allow(clippy::too_many_arguments)]
pub fn start_with_denied<F>(
    chats: &ChatSessions,
    home: &Path,
    agent: &str,
    prompt: &str,
    account_env: &[(String, String)],
    bypass: bool,
    disallowed_mcp: &[String],
    mut sink: F,
) -> Result<u32, String>
where
    F: FnMut(ChatOut) + Send + 'static,
{
    if !may_answer(agent) {
        return Err(format!("{agent} cannot answer as Manut"));
    }
    if disallowed_mcp.len() > MAX_DISALLOWED_MCP_SERVERS {
        return Err("too many disallowed MCP servers".into());
    }
    for server in disallowed_mcp {
        if !valid_mcp_server_name(server) {
            return Err(format!("invalid MCP server name: {server}"));
        }
    }
    let cwd = chat_dir(home)?;
    let file = write_prompt(home, prompt)?;
    let gone = file.clone();
    let started = chats.start_buddy_with_denied(&cwd, &file, account_env, bypass, disallowed_mcp, move |out| {
        if matches!(out, ChatOut::Exit(..)) {
            let _ = std::fs::remove_file(&gone);
        }
        sink(out);
    });
    if started.is_err() {
        let _ = std::fs::remove_file(&file);
    }
    started
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn home(name: &str) -> PathBuf {
        let h = std::env::temp_dir().join(format!("manut-buddy-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(&h).unwrap();
        h
    }

    #[test]
    fn claude_code_alone_answers_as_buddy() {
        assert!(may_answer("claude"));
        for other in ["codex", "omo", "pi", "omp", "opencode", "dsh", "grok", "omh", "", "claude "] {
            assert!(!may_answer(other), "{other}");
        }
        let c = ChatSessions::default();
        let h = home("refused");
        assert!(start(&c, &h, "codex", "You are Manut.", &[], false, |_| {}).unwrap_err().contains("cannot answer as Manut"));
        // refused before anything is written
        assert!(!buddy_dir(&h).exists());
        let _ = std::fs::remove_dir_all(h);
    }

    #[test]
    fn the_command_line_is_the_chat_mode_then_the_careful_mode_then_the_instructions_file() {
        let argv = claude_argv(vec!["/opt/bin/claude".into()], Path::new("/Users/me/.manut/buddy/prompts/1.md"), false).unwrap();
        let mut want: Vec<&str> = vec!["/opt/bin/claude"];
        want.extend(CLAUDE_CHAT_ARGS);
        want.extend(["--permission-mode", "default", "--no-session-persistence", "--append-system-prompt-file", "/Users/me/.manut/buddy/prompts/1.md"]);
        assert_eq!(argv, want.iter().map(OsString::from).collect::<Vec<_>>());
        // every ask comes to the page, and nothing skips them or replaces Claude Code's own instructions
        assert!(argv.windows(2).any(|w| w[0] == "--permission-prompt-tool" && w[1] == "stdio"));
        for never in ["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "bypassPermissions", "acceptEdits", "auto", "dontAsk", "--system-prompt", "--system-prompt-file", "--tools", "--strict-mcp-config", "--safe-mode", "--bare", "--disable-slash-commands"] {
            assert!(!argv.iter().any(|a| a == never), "{never}");
        }
    }

    #[test]
    fn through_cmd_the_file_is_escaped_or_refused() {
        let launch = vec![OsString::from("cmd.exe"), "/c".into(), r"C:\npm\claude.cmd".into()];
        let argv = claude_argv(launch.clone(), Path::new(r"C:\Users\a&b\.manut\buddy\prompts\1.md"), false).unwrap();
        assert_eq!(argv.last().unwrap(), r"C:\Users\a^&b\.manut\buddy\prompts\1.md");
        assert!(claude_argv(launch, Path::new(r"C:\Users\100%\.manut\buddy\prompts\1.md"), false).is_err());
    }

    #[test]
    fn instructions_are_checked_and_written_under_buddys_own_folder() {
        assert!(check_prompt("  ").is_err());
        assert!(check_prompt(&"x".repeat(PROMPT_CHARS + 1)).is_err());
        assert!(check_prompt("a\0b").is_err());
        assert!(check_prompt(&"ก".repeat(PROMPT_CHARS)).is_ok(), "counted in characters, not bytes");
        let h = home("write");
        let a = write_prompt(&h, "You are Manut.").unwrap();
        let b = write_prompt(&h, "You are Manut, again.").unwrap();
        assert_ne!(a, b, "each chat has its own file");
        assert!(a.starts_with(buddy_dir(&h).join("prompts")));
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "You are Manut.");
        assert!(write_prompt(&h, "").is_err());
        let dir = chat_dir(&h).unwrap();
        assert_eq!(dir, h.join(".manut").join("buddy").join("chat"));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "Manut's folder is empty");
        let _ = std::fs::remove_dir_all(h);
    }

    fn input(v: serde_json::Value) -> Input {
        serde_json::from_value::<Input>(v).unwrap()
    }

    /// What Claude Code listed at the start of a chat (`initialize`'s `models[].value`), as its adapter keeps it.
    fn offered() -> Vec<String> {
        ["default", "opus", "sonnet[1m]", "haiku"].map(String::from).to_vec()
    }

    #[test]
    fn the_page_sends_buddy_a_conversation_and_the_boxs_three_choices() {
        let ok = |v: serde_json::Value| check(&input(v), &offered()).is_ok();
        assert!(ok(json!({"kind": "send", "text": "hi"})));
        assert!(ok(json!({"kind": "interrupt"})));
        assert!(ok(json!({"kind": "approve", "request_id": "r1", "choice": "once"})));
        assert!(ok(json!({"kind": "clarify", "request_id": "r1", "answer": "yes"})));
        // the approval levels (item 356 adds Auto and Bypass); every one but Bypass is set on the running process
        assert_eq!(BUDDY_MODES, ["default", "plan", "auto", "bypassPermissions"]);
        assert!(ok(json!({"kind": "mode", "mode": "default"})));
        assert!(ok(json!({"kind": "mode", "mode": "plan"})));
        assert!(ok(json!({"kind": "mode", "mode": "auto"})));
        // Claude Code's own effort levels, the same list its adapter sends
        for e in CLAUDE_EFFORTS {
            assert!(ok(json!({"kind": "effort", "effort": e})), "{e}");
        }
        // a model Claude Code itself listed in this chat
        assert!(ok(json!({"kind": "model", "model": "opus"})));
        assert!(ok(json!({"kind": "model", "model": "sonnet[1m]"})));
    }

    #[test]
    fn a_level_that_skips_the_asks_and_anything_else_the_page_names_is_refused() {
        let refused = |v: serde_json::Value| check(&input(v), &offered()).is_err();
        // every mode Buddy does not offer (Accept edits, dontAsk, Codex's full access), Bypass on a running process, and
        // anything spelled like one
        for mode in ["acceptEdits", "bypassPermissions", "dontAsk", "full-access", "manual", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "Default", "plan ", "Auto", "auto ", "", "default\0"] {
            assert!(refused(json!({"kind": "mode", "mode": mode})), "{mode:?}");
        }
        let e = check(&input(json!({"kind": "mode", "mode": "bypassPermissions"})), &offered()).unwrap_err();
        assert!(e.contains("starts Manut's chat again"), "{e}");
        for effort in ["", "minimal", "ultra", "HIGH", "--max", "max "] {
            assert!(refused(json!({"kind": "effort", "effort": effort})), "{effort:?}");
        }
        // a model the agent did not list, a flag in a model's place, and a near miss of a listed one
        for model in ["opus-5", "--dangerously-skip-permissions", "--model", "", "Opus", "opus ", "sonnet[1m] --bare", "../../bin/sh"] {
            assert!(refused(json!({"kind": "model", "model": model})), "{model:?}");
        }
        // before Claude Code has listed its models, no model is taken at all
        assert!(check(&input(json!({"kind": "model", "model": "opus"})), &[]).is_err());
        // still no picture as the agent's image input, no rewind and no steer
        assert!(refused(json!({"kind": "send", "text": "hi", "images": ["/x.png"]})));
        assert!(refused(json!({"kind": "rewind"})));
        assert!(refused(json!({"kind": "rewind_to", "id": "m1"})));
        assert!(refused(json!({"kind": "steer", "id": "m1", "text": "x"})));
        // and an ordinary start carries no mode of the page's: the fixed arguments stay as they were
        assert_eq!(BUDDY_CLAUDE_ARGS, ["--permission-mode", "default", "--no-session-persistence"]);
    }

    /// Item 356, calls 2 and 6: a start is in Ask unless the main window asked for Bypass; any other mode, or Bypass from
    /// anywhere else, is refused with the reason before anything is written or run.
    #[test]
    fn a_start_is_in_ask_unless_the_main_window_asked_for_bypass() {
        assert_eq!(bypass_at_start(true, None), Ok(false));
        assert_eq!(bypass_at_start(false, None), Ok(false));
        assert_eq!(bypass_at_start(true, Some("default")), Ok(false));
        assert_eq!(bypass_at_start(true, Some("bypassPermissions")), Ok(true));
        assert_eq!(bypass_at_start(false, Some("bypassPermissions")), Err(BYPASS_REFUSED.to_string()));
        for other in ["plan", "auto", "acceptEdits", "dontAsk", "full-access", "Bypasspermissions", "bypassPermissions ", ""] {
            assert!(bypass_at_start(true, Some(other)).is_err(), "{other:?}");
        }
    }

    /// Item 356, calls 4 and 7: a Bypass start names Bypass, the flag that lets Claude Code take it and the deny list for
    /// Manut's computer use, each once; an ordinary start has none of the three.
    #[test]
    fn a_bypass_start_carries_the_allow_flag_and_denies_computer_use() {
        let file = Path::new("/Users/me/.manut/buddy/prompts/1.md");
        let argv = claude_argv(vec!["/opt/bin/claude".into()], file, true).unwrap();
        let mut want: Vec<&str> = vec!["/opt/bin/claude"];
        want.extend(CLAUDE_CHAT_ARGS);
        want.extend(["--permission-mode", "bypassPermissions", "--allow-dangerously-skip-permissions", "--no-session-persistence", "--disallowedTools", "mcp__manut-computer", "mcp__manut-computer__*", "--append-system-prompt-file", "/Users/me/.manut/buddy/prompts/1.md"]);
        assert_eq!(argv, want.iter().map(OsString::from).collect::<Vec<_>>());
        assert!(!argv.iter().any(|a| a == "--dangerously-skip-permissions" || a == "default"), "{argv:?}");
        // every ask the agent still raises (its own deny rules aside) comes to the page as before
        assert!(argv.windows(2).any(|w| w[0] == "--permission-prompt-tool" && w[1] == "stdio"));
        let plain = claude_argv(vec!["/opt/bin/claude".into()], file, false).unwrap();
        for never in ["bypassPermissions", "--allow-dangerously-skip-permissions", "--disallowedTools"] {
            assert!(!plain.iter().any(|a| a == never), "{never}");
        }
        // the denied names are computer use's own server, as Claude Code names its tools
        assert!(BYPASS_DENIED.iter().all(|d| d.starts_with(&format!("mcp__{}", crate::computer::SERVER))));
    }

    #[test]
    fn a_model_pick_is_checked_against_what_the_running_claude_code_listed() {
        // Claude Code 2.1.323's initialize answer, as the coding sessions' recordings hold it, read by the same adapter
        let mut c = crate::agent_chat::Claude::new("/home/you/.manut/buddy/chat");
        assert!(crate::agent_chat::Adapter::models(&c).is_empty(), "nothing listed before the start");
        let init = json!({"type": "control_response", "response": {"subtype": "success", "request_id": "manut-init-1", "response": {
            "commands": [], "models": [
                {"value": "default", "displayName": "Default (recommended)", "description": "Fable 5.2 · Most capable"},
                {"value": "haiku", "displayName": "Haiku", "description": "Haiku 5.5 · Fastest"}
            ]}}});
        crate::agent_chat::Adapter::on_line(&mut c, &init.to_string());
        let listed = crate::agent_chat::Adapter::models(&c);
        assert_eq!(listed, ["default", "haiku"]);
        assert!(check(&input(json!({"kind": "model", "model": "haiku"})), &listed).is_ok());
        assert!(check(&input(json!({"kind": "model", "model": "opus"})), &listed).is_err());
        // a chat that is gone lists nothing, so no model reaches it
        assert!(ChatSessions::default().models(7).is_empty());
    }

    #[test]
    fn an_attached_file_is_a_copy_under_buddys_own_files_folder_outside_the_folder_it_runs_in() {
        let h = home("files");
        let a = save_file(&h, "../../etc/passwd", b"one").unwrap();
        let b = save_file(&h, "passwd", b"two").unwrap();
        assert_eq!(a, files_dir(&h).join("1-passwd"));
        assert_eq!(b, files_dir(&h).join("2-passwd"), "never written over");
        assert_eq!(std::fs::read(&a).unwrap(), b"one");
        assert_eq!(save_file(&h, "메뉴 사진.png", b"x").unwrap(), files_dir(&h).join("1-메뉴 사진.png"));
        // not in the folder Buddy's agent runs in, which stays empty, so the agent asks before it reads a copy
        let chat = chat_dir(&h).unwrap();
        assert!(!a.starts_with(&chat));
        assert_eq!(std::fs::read_dir(&chat).unwrap().count(), 0);
        assert!(save_file(&h, "big", &vec![0u8; session_files::MAX_BYTES + 1]).is_err());
        #[cfg(unix)]
        {
            let h2 = home("files-link");
            std::fs::create_dir_all(buddy_dir(&h2)).unwrap();
            std::os::unix::fs::symlink(&h2, files_dir(&h2)).unwrap();
            assert!(save_file(&h2, "a.txt", b"x").unwrap_err().contains("is a link"));
            let _ = std::fs::remove_dir_all(h2);
        }
        let _ = std::fs::remove_dir_all(h);
    }

    #[test]
    fn mcp_deny_list_is_validated_and_merged() {
        let file = Path::new("/Users/me/.manut/buddy/prompts/1.md");
        let denied = vec!["slack-tools".to_string(), "docs_ro".to_string()];
        let argv = claude_argv_with_denied(vec!["/opt/bin/claude".into()], file, false, &denied).unwrap();
        let pos = argv.iter().position(|a| a == "--disallowedTools").unwrap();
        assert_eq!(
            &argv[pos..pos + 5],
            [
                OsString::from("--disallowedTools"),
                OsString::from("mcp__slack-tools"),
                OsString::from("mcp__slack-tools__*"),
                OsString::from("mcp__docs_ro"),
                OsString::from("mcp__docs_ro__*"),
            ]
        );

        let merged = claude_argv_with_denied(vec!["/opt/bin/claude".into()], file, true, &["crm".into()]).unwrap();
        assert!(merged.iter().any(|a| a == "mcp__manut-computer"));
        assert!(merged.iter().any(|a| a == "mcp__crm"));
        assert!(merged.iter().any(|a| a == "mcp__crm__*"));

        for bad in ["", "bad name", "foo*", "foo;rm", "foo/bar", "a.b"] {
            assert!(
                claude_argv_with_denied(vec!["/opt/bin/claude".into()], file, false, &[bad.into()]).is_err(),
                "{bad}"
            );
        }

        let c = ChatSessions::default();
        let h = home("bad-mcp");
        let err = start_with_denied(&c, &h, "claude", "You are Manut.", &[], false, &["bad name".into()], |_| {}).unwrap_err();
        assert!(err.contains("invalid MCP server name"), "{err}");
        assert!(!buddy_dir(&h).exists(), "refused before creating buddy dir or prompt file");

        let too_many: Vec<String> = (0..=MAX_DISALLOWED_MCP_SERVERS).map(|i| format!("srv-{i}")).collect();
        assert!(claude_argv_with_denied(vec!["/opt/bin/claude".into()], file, false, &too_many)
            .unwrap_err()
            .contains("too many disallowed MCP servers"));
        assert!(start_with_denied(&c, &h, "claude", "You are Manut.", &[], false, &too_many, |_| {})
            .unwrap_err()
            .contains("too many disallowed MCP servers"));
        assert!(!buddy_dir(&h).exists(), "refused over-limit deny list before creating buddy dir");
        let _ = std::fs::remove_dir_all(h);
    }
}
