//! One-press sign-in for Claude Code and Codex when a session says it needs one (item 260b).
//!
//! A session that ends because its agent is not signed in used to say only which command to run in a terminal. This
//! starts that same command for the person, so the agent's own sign-in opens the browser as it does in a terminal.
//!
//! What keeps it safe, and what the tests below hold:
//! * The program is the agent's own CLI, resolved exactly as Settings › Accounts resolves it
//!   ([`crate::accounts::command_for`]), and its arguments come only from [`crate::accounts::fixed_args`]'s `Login` row:
//!   `claude auth login` and `codex login`. Nothing the page sends reaches a command line: the page names an agent (only
//!   `claude` or `codex` are accepted) and an account, which picks the account's home folder through the same rule every
//!   session uses ([`crate::accounts::account_env`]), and an account other than `default` must be one of Manut AI's own
//!   folders that already exists.
//! * The CLI's output is never read: stdin, stdout and stderr are all closed, so no line it prints (a link with a code,
//!   a prompt for a key) can reach the app, its logs or the page. The browser hands the sign-in back to the CLI itself,
//!   and the CLI keeps what it gets in its own files or the keychain, as it always does.
//! * What comes back is one yes or no: after the CLI ends, its own status command is asked
//!   ([`crate::accounts::status`]) and only `logged_in` is returned, never an email, a plan or any text.
//! * It ends: a sign-in left unfinished in the browser is stopped after [`SIGNIN_LIMIT`], and one agent's sign-in runs at
//!   most once at a time, so pressing again while it waits starts nothing new.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::accounts::{self, Step};

/// How long the person has to finish signing in in the browser before the CLI is stopped. Five minutes is longer than a
/// browser sign-in with a second factor takes, and short enough that a forgotten tab does not keep a program running.
pub const SIGNIN_LIMIT: Duration = Duration::from_secs(5 * 60);

/// The agents whose own sign-in this starts. Each agent id is its Accounts CLI's id.
pub fn cli_of(agent: &str) -> Option<&'static str> {
    match agent {
        "claude" => Some("claude"),
        "codex" => Some("codex"),
        _ => None,
    }
}

type Prepared = (PathBuf, &'static [&'static str], Vec<(String, OsString)>);

/// The program, its fixed arguments and its environment for `agent`'s sign-in as `account`, or why not.
pub fn prepared(home: &Path, agent: &str, account: &str) -> Result<Prepared, String> {
    let cli = cli_of(agent).ok_or("not an agent whose sign-in Manut AI starts")?;
    if account != "default" {
        // the same rule as Settings › Accounts: only a folder Manut AI made, never a link to somewhere else
        let dir = accounts::account_dir(home, cli, account)?;
        if dir.is_symlink() || !dir.is_dir() {
            return Err("no such account folder".into());
        }
    }
    accounts::command_for(home, cli, account, Step::Login)
}

/// The command with every stream closed: nothing it prints is read.
fn quiet(program: &Path, args: &[&str], env: &[(String, OsString)]) -> Command {
    let mut cmd = accounts::command(program, args, env);
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    cmd
}

/// Run the sign-in to its end, or stop it at `limit`. Only whether it ended by itself comes back.
pub fn run_quiet(program: &Path, args: &[&str], env: &[(String, OsString)], limit: Duration) -> Result<bool, String> {
    let mut child = quiet(program, args, env).spawn().map_err(|e| format!("could not start the sign-in: {e}"))?;
    let until = Instant::now() + limit;
    loop {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Ok(true);
        }
        if Instant::now() >= until {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(false);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// The agents whose sign-in is running now, so a second press waits for the first instead of starting another.
static RUNNING: Mutex<Vec<String>> = Mutex::new(Vec::new());

struct Running(String);

impl Running {
    fn take(key: String) -> Result<Running, String> {
        let mut r = RUNNING.lock().map_err(|_| "busy")?;
        if r.contains(&key) {
            return Err("this sign-in is already open in your browser".into());
        }
        r.push(key.clone());
        Ok(Running(key))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Ok(mut r) = RUNNING.lock() {
            r.retain(|k| k != &self.0);
        }
    }
}

/// The account a session of `agent` ran as, by the rule a restarted session follows ([`accounts::session_env_for`]): the
/// one it names when that is `default` or an existing folder of Manut AI's, else the account new sessions use.
pub fn account_for(home: &Path, agent: &str, account: Option<&str>) -> Option<String> {
    let cli = cli_of(agent)?;
    Some(match account {
        Some("default") => "default".into(),
        Some(id) if accounts::account_dir(home, cli, id).is_ok_and(|d| d.is_dir() && !d.is_symlink()) => id.into(),
        _ => accounts::active_account(home, cli),
    })
}

/// Start `agent`'s own sign-in as the account its session ran as ([`account_for`]), wait for it, then ask its status:
/// signed in or not, nothing else.
pub fn sign_in(home: &Path, agent: &str, account: Option<&str>, limit: Duration) -> Result<bool, String> {
    let account = account_for(home, agent, account).ok_or("not an agent whose sign-in Manut AI starts")?;
    let account = account.as_str();
    let (program, args, env) = prepared(home, agent, account)?;
    let _held = Running::take(format!("{agent}:{account}"))?;
    run_quiet(&program, args, &env, limit)?;
    let cli = cli_of(agent).ok_or("not an agent whose sign-in Manut AI starts")?;
    // a status that cannot be read is "not signed in": the page then still offers the terminal and Restart
    Ok(accounts::status(home, cli, account).ok().flatten().is_some_and(|s| s.logged_in))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-agent-signin-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn only_claude_code_and_codex_with_their_fixed_login_arguments() {
        assert_eq!(cli_of("claude"), Some("claude"));
        assert_eq!(cli_of("codex"), Some("codex"));
        for other in ["grok", "cursor-agent", "agy", "opencode", "omp", "dsh", "gemini", "my-own", "claude auth login", ""] {
            assert_eq!(cli_of(other), None, "{other}");
            assert!(prepared(&tmp("other"), other, "default").is_err(), "{other}");
        }
        // the arguments are the Accounts allow-list's 'static rows, so no text from the page can become one
        assert_eq!(accounts::fixed_args("claude", Step::Login), Some(&["auth", "login"][..]));
        assert_eq!(accounts::fixed_args("codex", Step::Login), Some(&["login"][..]));
    }

    #[test]
    fn an_account_must_be_an_existing_manut_folder_and_never_a_path() {
        let home = tmp("accounts");
        for bad in ["../x", "/etc", "a/b", "Work", "missing", "default/..", ".."] {
            assert!(prepared(&home, "claude", bad).is_err(), "{bad}");
        }
        // a link named like an account is refused, as Settings › Accounts refuses it
        let root = home.join(".manut").join("accounts").join("claude");
        std::fs::create_dir_all(&root).unwrap();
        let elsewhere = tmp("elsewhere");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&elsewhere, root.join("linked")).unwrap();
            assert_eq!(prepared(&home, "claude", "linked").unwrap_err(), "no such account folder");
        }
    }

    #[cfg(unix)]
    fn script(dir: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join("fake-cli");
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    /// `run_quiet` on a script this test has just written. On Linux, a thread of another test that forks while this
    /// one still holds the script open for writing makes the exec fail with "Text file busy" (ETXTBSY), which says
    /// nothing about the code under test. That error is retried until it clears: it is the kernel's event, so no sleep
    /// guesses how long it lasts, and any other error or result comes back at once.
    #[cfg(unix)]
    fn run_script(program: &Path, args: &[&str], limit: Duration) -> Result<bool, String> {
        loop {
            match run_quiet(program, args, &[], limit) {
                Err(e) if e.contains("Text file busy") => std::thread::yield_now(),
                other => return other,
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn nothing_the_cli_prints_is_read_and_only_whether_it_ended_comes_back() {
        let dir = tmp("quiet");
        // a CLI that prints a code and a key-like line, and records its arguments in a file the test reads
        let args_file = dir.join("args");
        let p = script(&dir, &format!("echo \"$@\" > '{}'\necho 'Paste code here: sk-SECRET-never-shown'\necho 'token=abc' >&2\nexit 0", args_file.display()));
        let ended: bool = run_script(&p, &["auth", "login"], Duration::from_secs(10)).unwrap();
        assert!(ended);
        assert_eq!(std::fs::read_to_string(&args_file).unwrap().trim(), "auth login");
        // its streams are closed: a CLI that reads stdin sees its end at once rather than a question from the app
        let reads = script(&dir, "read line; [ -z \"$line\" ] && exit 0 || exit 3");
        assert!(run_script(&reads, &[], Duration::from_secs(10)).unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn a_sign_in_left_open_is_stopped_at_the_limit() {
        let dir = tmp("limit");
        // `exec` makes the sleeper the child itself, so `run_quiet`'s final wait blocks for the whole minute unless the
        // stop really killed it. The bound sits halfway between the limit and the minute, so load cannot reach either.
        let p = script(&dir, "exec sleep 60");
        let t = Instant::now();
        assert!(!run_script(&p, &[], Duration::from_millis(300)).unwrap());
        assert!(t.elapsed() < Duration::from_secs(30), "the sign-in was not stopped at its limit");
    }

    #[test]
    fn the_account_is_the_one_the_session_ran_as_or_the_one_new_sessions_use() {
        let home = tmp("account-for");
        assert_eq!(account_for(&home, "claude", Some("default")).as_deref(), Some("default"));
        // no account named, or one that is gone or not a name: the account new sessions use, `default` here
        for gone in [None, Some("gone"), Some("../x")] {
            assert_eq!(account_for(&home, "codex", gone).as_deref(), Some("default"), "{gone:?}");
        }
        std::fs::create_dir_all(home.join(".manut").join("accounts").join("claude").join("work")).unwrap();
        assert_eq!(account_for(&home, "claude", Some("work")).as_deref(), Some("work"));
        assert_eq!(account_for(&home, "grok", Some("default")), None);
    }

    #[test]
    fn a_second_press_while_one_runs_starts_nothing() {
        let first = Running::take("claude:test-held".into()).unwrap();
        assert!(Running::take("claude:test-held".into()).is_err());
        // another account of the same agent is its own sign-in
        let other = Running::take("claude:test-other".into()).unwrap();
        drop(first);
        assert!(Running::take("claude:test-held".into()).is_ok());
        drop(other);
    }
}
