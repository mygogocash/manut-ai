//! An existing project opened from GitHub (item 258 & 258b): lists the person's repositories through read-only `gh repo list`
//! when `gh` is installed and signed in, and clones a repository into a folder they choose inside their home folder using the
//! app's own git with a fixed argument list and streamed `--progress` percentages.
//!
//! Nothing is built from typed text: every address (whether typed or picked from the list) is read into an owner and a
//! repository name that GitHub itself allows, and git is given only the `https://github.com/<owner>/<repo>.git` this code
//! makes from them, so no shell string, no other host, no `ext::` or `file:` address and no option can come through.
//!
//! The folder's rules are New project's (`new_project::check`): inside the home folder on real paths, not a link, and not
//! there or empty, so a clone never lands over someone's files. A clone that fails removes the folder it made (never one that
//! was there already), so a failed try leaves nothing to find. The clone reads the repository and writes only that folder; it
//! pushes nothing. Hooks cannot run (`core.hooksPath` names a folder that is never made) and no template is copied.
use std::collections::{HashSet, VecDeque};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::gh_me::SCRUB;
use crate::lane::lanes_dir;
use crate::new_project::{self, Made};
use crate::tasks::{self, Source};

/// How long a clone may take before it is stopped: a large repository over a slow line, and no more.
const CLONE_LIMIT: Duration = Duration::from_secs(30 * 60);
/// Maximum repositories requested and returned from `gh repo list` (bounded so huge org accounts stay fast).
pub const REPO_LIST_LIMIT: usize = 100;
/// Maximum time `gh repo list` may run before being killed.
const REPO_LIST_TIMEOUT: Duration = Duration::from_secs(15);
/// Maximum time the fallback `gh auth status` check may run when `gh repo list` fails.
const AUTH_CHECK_TIMEOUT: Duration = Duration::from_secs(5);
/// Maximum bytes read from `gh repo list` stdout so a malformed response cannot exhaust memory.
const REPO_LIST_MAX_BYTES: u64 = 512 * 1024;
/// Maximum characters kept in a repository's one-line masked description.
const REPO_DESC_MAX_CHARS: usize = 200;
/// Maximum bytes buffered for one carriage-return or newline segment of git stderr progress output.
const MAX_PROGRESS_LINE_BYTES: usize = 4096;
/// Maximum non-progress stderr lines retained so git's trailing `fatal:` line survives long progress output.
const MAX_ERR_LINES: usize = 64;
/// Maximum bytes kept per retained non-progress stderr line.
const MAX_ERR_LINE_BYTES: usize = 512;

/// Environment variables stripped from git children so inherited redirects can never steer the clone (mirrors `lane.rs`).
const GIT_REDIRECTS: [&str; 8] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_NAMESPACE",
    "GIT_CEILING_DIRECTORIES",
];

/// Which stage of `git clone --progress` is currently running.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CloneStage {
    Enumerating,
    Counting,
    Compressing,
    Receiving,
    Resolving,
    Updating,
}

/// One percentage update parsed from git's `--progress` stderr output (`0..=100`).
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct CloneProgress {
    pub stage: CloneStage,
    pub percent: u8,
}

/// One GitHub repository returned by `gh repo list` after strict owner/repo validation and description masking.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct GithubRepo {
    pub full_name: String,
    pub owner: String,
    pub name: String,
    pub description: String,
    pub private: bool,
    pub updated_at: String,
}

/// Outcome state of reading the person's repositories through `gh`.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RepoListState {
    Ready,
    NotInstalled,
    NotSignedIn,
    Failed,
}

/// The response of `project_github_repos`: either the validated repository list or why `gh` could not provide one.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct GithubRepoList {
    pub state: RepoListState,
    pub repos: Vec<GithubRepo>,
    /// Masked one-line reason when `state == Failed`, empty otherwise.
    pub error: String,
}

/// `(owner, repo)` of a GitHub repository named as `https://github.com/owner/repo`, with `.git` or a slash after it allowed, or as
/// `owner/repo`. Err `not_github` for any other shape, host, port, user or query.
pub fn parse(text: &str) -> Result<(String, String), String> {
    let t = text.trim();
    let rest = t.strip_prefix("https://github.com/").or_else(|| t.strip_prefix("https://www.github.com/")).unwrap_or(t);
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let mut parts = rest.split('/');
    let (Some(owner), Some(repo), None) = (parts.next(), parts.next(), parts.next()) else { return Err("not_github".into()) };
    // An owner is letters, digits and single hyphens, never leading or trailing one, at most 39; a repository is letters, digits, `.`,
    // `_` and `-`, and not `.` or `..` (GitHub's own rules).
    let owner_ok = !owner.is_empty()
        && owner.len() <= 39
        && !owner.starts_with('-')
        && !owner.ends_with('-')
        && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let repo_ok = !repo.is_empty() && repo.len() <= 100 && repo != "." && repo != ".." && repo.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !owner_ok || !repo_ok {
        return Err("not_github".into());
    }
    Ok((owner.to_string(), repo.to_string()))
}

/// The one address git is given for `(owner, repo)`.
pub fn address(owner: &str, repo: &str) -> String {
    format!("https://github.com/{owner}/{repo}.git")
}

/// Fixed read-only argv for listing the signed-in person's GitHub repositories through `gh`.
pub fn repo_list_argv() -> Vec<String> {
    vec![
        "repo".into(),
        "list".into(),
        "--limit".into(),
        REPO_LIST_LIMIT.to_string(),
        "--json".into(),
        "nameWithOwner,description,isPrivate,updatedAt".into(),
    ]
}

#[derive(Deserialize)]
struct RawGithubRepo {
    #[serde(default, rename = "nameWithOwner")]
    name_with_owner: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default, rename = "isPrivate")]
    is_private: bool,
    #[serde(default, rename = "updatedAt")]
    updated_at: String,
}

/// Parses and validates `gh repo list --json ...` stdout: only rows whose `nameWithOwner` passes `parse()` are kept,
/// duplicates are dropped, count is capped at `REPO_LIST_LIMIT`, and descriptions are masked and flattened.
pub fn parse_repo_list(raw: &str) -> Result<Vec<GithubRepo>, String> {
    let rows: Vec<RawGithubRepo> = serde_json::from_str(raw.trim()).map_err(|_| "bad_repo_list".to_string())?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for row in rows {
        if out.len() >= REPO_LIST_LIMIT {
            break;
        }
        let Ok((owner, name)) = parse(&row.name_with_owner) else {
            continue;
        };
        let full_name = format!("{owner}/{name}");
        if !seen.insert(full_name.to_ascii_lowercase()) {
            continue;
        }
        let description = row
            .description
            .as_deref()
            .map(|d| tasks::one_line(tasks::mask_secrets(d), REPO_DESC_MAX_CHARS))
            .unwrap_or_default();
        let updated_at = if row.updated_at.len() <= 32 && row.updated_at.bytes().all(|b| b.is_ascii_graphic()) {
            row.updated_at
        } else {
            String::new()
        };
        out.push(GithubRepo {
            full_name,
            owner,
            name,
            description,
            private: row.is_private,
            updated_at,
        });
    }
    Ok(out)
}

/// Reads the signed-in person's GitHub repositories through `gh` when installed and signed in. Never logs or returns tokens.
pub fn list_repos() -> GithubRepoList {
    let Some(exe) = tasks::find(Source::Github.program()) else {
        return GithubRepoList { state: RepoListState::NotInstalled, repos: vec![], error: String::new() };
    };
    list_repos_with(&exe)
}

/// Arguments for confirming whether `gh` is signed in specifically to `github.com`, so an expired enterprise host token
/// never misclassifies `github.com` as signed out.
fn auth_status_github_argv() -> Vec<String> {
    ["auth", "status", "--hostname", "github.com"].into_iter().map(str::to_string).collect()
}

/// `list_repos` against a specific `gh` executable so tests can exercise installed, signed-out, failing, and live flows
/// without touching the machine's real `gh` installation. Always pins `GH_HOST=github.com` to match `address()`.
pub(crate) fn list_repos_with(exe: &Path) -> GithubRepoList {
    let host_env = [("GH_HOST", "github.com")];
    match tasks::run_env_capped(exe, &repo_list_argv(), &host_env, &SCRUB, REPO_LIST_TIMEOUT, REPO_LIST_MAX_BYTES) {
        Ok(ran) if ran.code == Some(0) => match parse_repo_list(&ran.out) {
            Ok(repos) => GithubRepoList { state: RepoListState::Ready, repos, error: String::new() },
            Err(why) => GithubRepoList { state: RepoListState::Failed, repos: vec![], error: why },
        },
        Ok(ran) => {
            // Confirm `github.com` sign-in state using `gh auth status --hostname github.com`'s exit code rather than
            // matching localized stderr phrases. Only an explicit non-zero exit means signed out; a timeout or spawn
            // error on `auth status` stays `Failed`.
            let not_signed_in = matches!(
                tasks::run_env_capped(exe, &auth_status_github_argv(), &host_env, &SCRUB, AUTH_CHECK_TIMEOUT, 64 * 1024),
                Ok(tasks::Ran { code: Some(c), .. }) if c != 0
            );
            if not_signed_in {
                GithubRepoList { state: RepoListState::NotSignedIn, repos: vec![], error: String::new() }
            } else {
                GithubRepoList { state: RepoListState::Failed, repos: vec![], error: tasks::error_line(&ran.err) }
            }
        }
        Err(why) => GithubRepoList { state: RepoListState::Failed, repos: vec![], error: tasks::error_line(&why) },
    }
}

/// Parses one CR/LF-delimited segment of `git clone --progress` stderr into a stage and percentage (`0..=100`).
pub fn parse_progress_line(line: &str) -> Option<CloneProgress> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let body = trimmed.strip_prefix("remote:").map(str::trim_start).unwrap_or(trimmed);
    let (label, rest) = body.split_once(':')?;
    let stage = match label.trim() {
        "Enumerating objects" => CloneStage::Enumerating,
        "Counting objects" => CloneStage::Counting,
        "Compressing objects" => CloneStage::Compressing,
        "Receiving objects" => CloneStage::Receiving,
        "Resolving deltas" => CloneStage::Resolving,
        "Updating files" => CloneStage::Updating,
        _ => return None,
    };
    let rest = rest.trim_start();
    let digit_end = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_end == 0 || digit_end > 3 || rest.as_bytes().get(digit_end) != Some(&b'%') {
        return None;
    }
    let percent: u8 = rest[..digit_end].parse().ok()?;
    if percent > 100 {
        return None;
    }
    Some(CloneProgress { stage, percent })
}

/// Clones GitHub repository `text` into `path`, forwarding deduplicated percentage updates from `git clone --progress`.
pub fn clone_with_progress<F>(home: &Path, text: &str, path: &str, on_progress: F) -> Result<Made, String>
where
    F: Fn(CloneProgress) + Send + 'static,
{
    let (owner, repo) = parse(text)?;
    clone_from_with_progress(home, &address(&owner, &repo), path, on_progress)
}

/// The destinations being cloned into right now in this app. A destination is in the set from before its folder is made until the clone
/// ends, whatever way it ends (`Drop`), so no other request can accept or remove it meanwhile.
static HELD: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

struct Held(PathBuf);

impl Held {
    /// None when another clone holds `p`.
    fn take(p: &Path) -> Option<Held> {
        let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
        if held.iter().any(|h| h == p) {
            return None;
        }
        held.push(p.to_path_buf());
        Some(Held(p.to_path_buf()))
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
        held.retain(|h| h != &self.0);
    }
}

/// The clone itself, from an address the caller already made safe. Separate so a test can clone from a bare repository on this disk
/// (the address check above is tested on its own).
#[cfg(test)]
pub(crate) fn clone_from(home: &Path, source: &str, path: &str) -> Result<Made, String> {
    clone_from_with_progress(home, source, path, |_| {})
}

/// Runs `git clone --progress` into `path`, streaming parsed percentage updates through `on_progress`.
pub(crate) fn clone_from_with_progress<F>(home: &Path, source: &str, path: &str, on_progress: F) -> Result<Made, String>
where
    F: Fn(CloneProgress) + Send + 'static,
{
    let (p, existed) = new_project::check(home, path)?;
    let exe = tasks::find("git").ok_or_else(|| "git_missing".to_string())?;
    // The destination is held from here to the end of the clone, so a second request for it cannot take a half-made folder for an empty
    // one, finish first, and then lose its clone to this call's failure cleanup (CodeRabbit on #526). It reads as a folder in use.
    let _held = Held::take(&p).ok_or_else(|| "not_empty".to_string())?;
    // Only a folder this call makes is this call's to remove. `create_dir` fails when the folder is there, so a folder another clone
    // made after the check above is never taken for ours and never removed by a failure here (CodeRabbit on #526).
    let mut owned = false;
    if !existed {
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("make_failed:{}", tasks::one_line(e.to_string(), 200)))?;
        }
        match std::fs::create_dir(&p) {
            Ok(()) => owned = true,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err("not_empty".into()),
            Err(e) => return Err(format!("make_failed:{}", tasks::one_line(e.to_string(), 200))),
        }
    }
    let target = p.to_string_lossy().into_owned();
    let hooks = format!("core.hooksPath={}", lanes_dir(home).join(".no-hooks").display());
    // `--` ends the options, so an address can never be read as one; `--template=` copies no hook; submodules are left alone;
    // `--progress` prints percentage stages to stderr even when stderr is a pipe.
    let argv: Vec<String> = vec![
        "-C".into(),
        home.to_string_lossy().into_owned(),
        "-c".into(),
        hooks,
        "-c".into(),
        "core.fsmonitor=false".into(),
        "-c".into(),
        "protocol.ext.allow=never".into(),
        "-c".into(),
        "submodule.recurse=false".into(),
        "-c".into(),
        "maintenance.auto=false".into(),
        "-c".into(),
        "gc.auto=0".into(),
        "clone".into(),
        "--progress".into(),
        "--template=".into(),
        "--no-recurse-submodules".into(),
        "--".into(),
        source.into(),
        target,
    ];
    let ran = run_clone_streaming(&exe, &argv, CLONE_LIMIT, on_progress);
    settle(ran, owned, &p)?;
    let real = p.canonicalize().map_err(|_| "outside_home".to_string())?;
    let name = real.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Made { folder: real.to_string_lossy().into_owned(), name, existed })
}

/// Feeds one completed CR/LF stderr segment into the progress callback or the bounded non-progress error tail.
fn handle_stderr_segment(
    bytes: &[u8],
    last_emitted: &mut Option<CloneProgress>,
    err_lines: &mut VecDeque<String>,
    on_progress: &impl Fn(CloneProgress),
) {
    if bytes.is_empty() {
        return;
    }
    let text = String::from_utf8_lossy(bytes);
    if let Some(progress) = parse_progress_line(&text) {
        if last_emitted.as_ref() != Some(&progress) {
            *last_emitted = Some(progress.clone());
            on_progress(progress);
        }
        return;
    }
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return;
    }
    if err_lines.len() >= MAX_ERR_LINES {
        err_lines.pop_front();
    }
    let kept = if trimmed.len() > MAX_ERR_LINE_BYTES {
        let mut end = MAX_ERR_LINE_BYTES;
        while end > 0 && !trimmed.is_char_boundary(end) {
            end -= 1;
        }
        trimmed[..end].to_string()
    } else {
        trimmed.to_string()
    };
    err_lines.push_back(kept);
}

/// Spawns git with no shell, prompt disabled, redirect variables stripped, and stderr streamed into `on_progress`.
fn run_clone_streaming<F>(exe: &Path, argv: &[String], limit: Duration, on_progress: F) -> Result<tasks::Ran, String>
where
    F: Fn(CloneProgress) + Send + 'static,
{
    let mut cmd = Command::new(exe);
    cmd.args(argv)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1");
    for key in GIT_REDIRECTS {
        cmd.env_remove(key);
    }
    crate::platform::no_console_window(&mut cmd);
    crate::appimage::host_env(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("could not start {}: {e}", exe.display()))?;
    let se = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut err_lines: VecDeque<String> = VecDeque::new();
        let Some(mut se) = se else {
            return String::new();
        };
        let mut chunk = [0u8; 4096];
        let mut line = Vec::new();
        let mut last_emitted: Option<CloneProgress> = None;
        loop {
            match se.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    for &b in &chunk[..n] {
                        if b == b'\r' || b == b'\n' {
                            handle_stderr_segment(&line, &mut last_emitted, &mut err_lines, &on_progress);
                            line.clear();
                        } else if line.len() < MAX_PROGRESS_LINE_BYTES {
                            line.push(b);
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        handle_stderr_segment(&line, &mut last_emitted, &mut err_lines, &on_progress);
        err_lines.into_iter().collect::<Vec<_>>().join("\n")
    });
    let start = Instant::now();
    let code = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st.code(),
            Ok(None) if start.elapsed() >= limit => {
                let _ = child.kill();
                let _ = child.wait();
                // Do not join `reader` here: a surviving credential or SSH helper child may still hold stderr open,
                // which would block this thread indefinitely and prevent `settle` from cleaning up the target folder.
                return Err(format!("git did not answer within {} seconds", limit.as_secs()));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                // Do not join `reader` on a wait error for the same reason: stderr may remain open in a grandchild.
                return Err(e.to_string());
            }
        }
    };
    let err = reader.join().unwrap_or_default();
    Ok(tasks::Ran { code, out: String::new(), err })
}

/// What a clone's end means: Ok for a clean exit. A failed exit and a run that could not finish (the time limit killed it) both take away
/// the folder this call made, so a timed-out clone leaves no half-filled folder to block the next try; a folder that was there is kept.
fn settle(ran: Result<tasks::Ran, String>, owned: bool, p: &Path) -> Result<(), String> {
    match ran {
        Ok(r) if r.code == Some(0) => Ok(()),
        other => {
            if owned {
                let _ = std::fs::remove_dir_all(p);
            }
            let why = match other {
                Ok(r) => r.err,
                Err(e) => e,
            };
            Err(format!("clone_failed:{}", tasks::error_line(&why)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;
    use std::sync::Arc;

    fn home(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("manut-clone-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// A bare repository with one commit on this disk, made by plain git in a folder of its own.
    fn bare(h: &Path) -> std::path::PathBuf {
        let work = h.join("seed");
        let bare = h.join("origin.git");
        let git = |dir: &Path, args: &[&str]| {
            let ok = Command::new("git").current_dir(dir).args(args).env("GIT_CONFIG_GLOBAL", "/dev/null").status().unwrap().success();
            assert!(ok, "git {args:?}");
        };
        fs::create_dir_all(&work).unwrap();
        git(&work, &["init", "--quiet", "-b", "main"]);
        fs::write(work.join("README.md"), "hello\n").unwrap();
        git(&work, &["add", "."]);
        git(&work, &["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "first"]);
        git(h, &["clone", "--quiet", "--bare", work.to_str().unwrap(), bare.to_str().unwrap()]);
        bare
    }

    #[test]
    fn only_a_github_repository_address_is_read() {
        for (text, want) in [
            ("https://github.com/mygogocash/manut-ai", ("mygogocash", "manut-ai")),
            ("https://github.com/mygogocash/manut-ai.git", ("mygogocash", "manut-ai")),
            ("  https://github.com/a/b/  ", ("a", "b")),
            ("owner/repo.name_x", ("owner", "repo.name_x")),
        ] {
            assert_eq!(parse(text), Ok((want.0.to_string(), want.1.to_string())), "{text}");
        }
        for bad in [
            "",
            "repo",
            "http://github.com/a/b",
            "https://gitlab.com/a/b",
            "https://github.com.evil.example/a/b",
            "https://user@github.com/a/b",
            "https://github.com/a/b/tree/main",
            "https://github.com/a/b?x=1",
            "git@github.com:a/b.git",
            "ext::sh -c touch /tmp/x",
            "file:///etc/passwd",
            "/tmp/repo",
            "-oProxyCommand=x/y",
            "a/..",
            "a/b c",
            "-a/b",
            "a-/b",
        ] {
            assert_eq!(parse(bad), Err("not_github".into()), "{bad}");
        }
        assert_eq!(address("a", "b"), "https://github.com/a/b.git");
    }

    #[test]
    fn progress_parser_reads_every_git_clone_stage_and_rejects_junk() {
        for (line, want) in [
            ("remote: Counting objects:  45% (12/27)", Some(CloneProgress { stage: CloneStage::Counting, percent: 45 })),
            ("remote: Compressing objects: 100% (18/18), done.", Some(CloneProgress { stage: CloneStage::Compressing, percent: 100 })),
            ("Receiving objects:   0% (0/180)", Some(CloneProgress { stage: CloneStage::Receiving, percent: 0 })),
            ("Receiving objects:  67% (120/180), 4.20 MiB | 2.10 MiB/s", Some(CloneProgress { stage: CloneStage::Receiving, percent: 67 })),
            ("Resolving deltas:  82% (41/50)", Some(CloneProgress { stage: CloneStage::Resolving, percent: 82 })),
            ("Updating files: 100% (30/30), done.", Some(CloneProgress { stage: CloneStage::Updating, percent: 100 })),
            ("remote: Enumerating objects: 100% (5/5), done.", Some(CloneProgress { stage: CloneStage::Enumerating, percent: 100 })),
            ("remote: Enumerating objects: 120, done.", None),
            ("Cloning into '/tmp/repo'...", None),
            ("Receiving objects: 101% (181/180)", None),
            ("Receiving objects: 9999% (1/1)", None),
            ("fatal: repository not found", None),
            ("", None),
        ] {
            assert_eq!(parse_progress_line(line), want, "{line:?}");
        }
    }

    #[test]
    fn repo_list_parser_validates_names_masks_descriptions_and_enforces_limit() {
        let mut rows = Vec::new();
        for i in 0..(REPO_LIST_LIMIT + 5) {
            rows.push(serde_json::json!({
                "nameWithOwner": format!("owner/repo-{i}"),
                "description": if i == 0 { format!("line1\nwith ghp_{}", "a".repeat(36)) } else { format!("Repo {i}") },
                "isPrivate": i % 2 == 0,
                "updatedAt": "2026-12-07T00:00:00Z"
            }));
        }
        // Invalid names and duplicates must be dropped silently before hitting the cap.
        rows.insert(0, serde_json::json!({ "nameWithOwner": "evil/..", "description": "bad" }));
        rows.insert(1, serde_json::json!({ "nameWithOwner": "https://gitlab.com/a/b", "description": "bad" }));
        rows.insert(2, serde_json::json!({ "nameWithOwner": "Owner/Repo-0", "description": "dup" }));
        let raw = serde_json::Value::Array(rows).to_string();
        let parsed = parse_repo_list(&raw).unwrap();
        assert_eq!(parsed.len(), REPO_LIST_LIMIT);
        assert_eq!(parsed[0].full_name, "Owner/Repo-0");
        assert_eq!(parsed[0].description, "dup");
        // Verify secret masking on the masked description row (owner/repo-0 was deduped case-insensitively after Owner/Repo-0, so test directly).
        let masked_raw = serde_json::json!([
            {
                "nameWithOwner": "fon/shop-site",
                "description": format!("Secret ghp_{} here\nnext line", "x".repeat(36)),
                "isPrivate": true,
                "updatedAt": "2026-12-07T01:02:03Z",
                "extraSecretField": "should-be-ignored"
            }
        ])
        .to_string();
        let masked = parse_repo_list(&masked_raw).unwrap();
        assert_eq!(masked.len(), 1);
        assert_eq!(masked[0].full_name, "fon/shop-site");
        assert!(masked[0].private);
        assert!(!masked[0].description.contains("ghp_"));
        assert!(!masked[0].description.contains('\n'));
        assert!(parse_repo_list("not json").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn list_repos_handles_signed_in_signed_out_and_api_errors_without_leaking_tokens() {
        let h = home("gh-list");
        let write = |name: &str, body: &str| {
            let p = h.join(name);
            crate::test_programs::write_program(&p, format!("#!/bin/sh\n{body}\n"), 0o755);
            p
        };

        // Signed in: returns validated repos, pins GH_HOST=github.com, and sees scrubbed token env.
        let ok_gh = write(
            "gh-ok",
            r#"if [ -n "$GH_TOKEN" ] || [ -n "$GITHUB_TOKEN" ]; then echo "token-not-scrubbed" >&2; exit 2; fi
if [ "$GH_HOST" != "github.com" ]; then echo "bad-host:$GH_HOST" >&2; exit 3; fi
echo '[{"nameWithOwner":"fon/shop-site","description":"Storefront","isPrivate":true,"updatedAt":"2026-12-07T00:00:00Z"},{"nameWithOwner":"../bad","description":"skip"}]'"#,
        );
        let ok = list_repos_with(&ok_gh);
        assert_eq!(ok.state, RepoListState::Ready);
        assert_eq!(ok.repos.len(), 1);
        assert_eq!(ok.repos[0].full_name, "fon/shop-site");
        assert!(ok.error.is_empty());

        // Signed out: `gh repo list` fails and `gh auth status --hostname github.com` exits non-zero -> NotSignedIn.
        let signed_out_gh = write(
            "gh-out",
            r#"if [ "$1" = "auth" ]; then
  if [ "$*" != "auth status --hostname github.com" ]; then echo "unexpected-auth-args:$*" >&2; exit 0; fi
  exit 1
fi
echo "To get started with GitHub CLI, please run: gh auth login" >&2
exit 4"#,
        );
        let out = list_repos_with(&signed_out_gh);
        assert_eq!(out.state, RepoListState::NotSignedIn);
        assert!(out.repos.is_empty());

        // Signed in to github.com (even if another host is expired): `gh auth status --hostname github.com` exits 0 -> Failed.
        let fail_gh = write(
            "gh-fail",
            r#"if [ "$1" = "auth" ]; then
  if [ "$*" = "auth status --hostname github.com" ]; then exit 0; fi
  exit 1
fi
echo "HTTP 502 with ghp_abcdefghijklmnopqrstuvwxyz0123456789" >&2
exit 1"#,
        );
        let failed = list_repos_with(&fail_gh);
        assert_eq!(failed.state, RepoListState::Failed);
        assert!(failed.error.contains("HTTP 502"));
        assert!(!failed.error.contains("ghp_abcdefghijklmnopqrstuvwxyz0123456789"));

        // Killed by signal on `auth status` (code == None) -> treated as Failed, never misclassified as NotSignedIn.
        let sig_gh = write(
            "gh-sig",
            r#"if [ "$1" = "auth" ]; then kill -9 $$; fi
echo "transient gateway error" >&2
exit 1"#,
        );
        let sig = list_repos_with(&sig_gh);
        assert_eq!(sig.state, RepoListState::Failed);
        assert!(sig.error.contains("transient gateway error"));

        let _ = fs::remove_dir_all(h);
    }

    #[cfg(unix)]
    #[test]
    fn streaming_clone_emits_deduplicated_percentages_and_keeps_trailing_fatal_line() {
        let h = home("stream");
        let fake_git = h.join("fake-git");
        crate::test_programs::write_program(
            &fake_git,
            "#!/bin/sh\n\
printf 'Cloning into target...\\n' >&2\n\
printf 'remote: Counting objects:  50%% (1/2)\\rremote: Counting objects:  50%% (1/2)\\rremote: Counting objects: 100%% (2/2), done.\\n' >&2\n\
printf 'Receiving objects:  40%% (4/10)\\rReceiving objects: 100%% (10/10), done.\\n' >&2\n\
printf 'Resolving deltas: 100%% (3/3), done.\\n' >&2\n\
exit 0\n",
            0o755,
        );
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen_tx = Arc::clone(&seen);
        let ran = run_clone_streaming(&fake_git, &[], Duration::from_secs(5), move |p| {
            seen_tx.lock().unwrap().push(p);
        })
        .unwrap();
        assert_eq!(ran.code, Some(0));
        assert_eq!(
            *seen.lock().unwrap(),
            vec![
                CloneProgress { stage: CloneStage::Counting, percent: 50 },
                CloneProgress { stage: CloneStage::Counting, percent: 100 },
                CloneProgress { stage: CloneStage::Receiving, percent: 40 },
                CloneProgress { stage: CloneStage::Receiving, percent: 100 },
                CloneProgress { stage: CloneStage::Resolving, percent: 100 },
            ]
        );

        // Even after many progress updates, a trailing fatal line is kept for error reporting.
        let failing_git = h.join("fail-git");
        crate::test_programs::write_program(
            &failing_git,
            "#!/bin/sh\n\
i=0\n\
while [ $i -lt 100 ]; do\n\
  printf 'Receiving objects: %3d%% (1/100)\\r' \"$i\" >&2\n\
  i=$((i + 1))\n\
done\n\
printf '\\nfatal: early EOF\\n' >&2\n\
exit 128\n",
            0o755,
        );
        let failed = run_clone_streaming(&failing_git, &[], Duration::from_secs(5), |_| {}).unwrap();
        assert_eq!(failed.code, Some(128));
        assert_eq!(tasks::error_line(&failed.err), "fatal: early EOF");
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_repository_is_cloned_into_the_chosen_folder_with_no_hook() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("ok");
        let origin = bare(&h);
        let dest = h.join("code/manut-ai");
        let events = Arc::new(Mutex::new(Vec::new()));
        let events_tx = Arc::clone(&events);
        let made = clone_from_with_progress(&h, origin.to_str().unwrap(), dest.to_str().unwrap(), move |p| {
            events_tx.lock().unwrap().push(p);
        })
        .unwrap();
        assert_eq!(made, Made { folder: dest.to_string_lossy().into_owned(), name: "manut-ai".into(), existed: false });
        assert_eq!(fs::read_to_string(dest.join("README.md")).unwrap(), "hello\n");
        assert!(dest.join(".git/HEAD").is_file());
        // No template was copied: no sample hook.
        assert!(!dest.join(".git/hooks").exists());
        // Real git clone --progress reports percentages within 0..=100.
        assert!(events.lock().unwrap().iter().all(|p| p.percent <= 100));
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn an_empty_folder_is_cloned_into_and_one_with_files_or_outside_home_is_refused() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("rules");
        let origin = bare(&h);
        fs::create_dir_all(h.join("empty")).unwrap();
        let made = clone_from(&h, origin.to_str().unwrap(), h.join("empty").to_str().unwrap()).unwrap();
        assert!(made.existed && h.join("empty/README.md").is_file());
        fs::create_dir_all(h.join("full")).unwrap();
        fs::write(h.join("full/mine.txt"), "mine").unwrap();
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), h.join("full").to_str().unwrap()), Err("not_empty".into()));
        assert_eq!(fs::read_to_string(h.join("full/mine.txt")).unwrap(), "mine");
        let other = home("rules-out");
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), other.join("x").to_str().unwrap()), Err("outside_home".into()));
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), "relative/x"), Err("bad_path".into()));
        let _ = fs::remove_dir_all(h);
        let _ = fs::remove_dir_all(other);
    }

    #[test]
    fn a_clone_that_could_not_finish_removes_only_a_folder_this_call_made() {
        let h = home("settle");
        let made = h.join("code/half");
        fs::create_dir_all(&made).unwrap();
        fs::write(made.join("partial"), "x").unwrap();
        // The time limit killed it: the run is an Err, and the half-filled folder this call made goes.
        let err = settle(Err("timed out".into()), true, &made).unwrap_err();
        assert!(err.starts_with("clone_failed:"), "{err}");
        assert!(!made.exists());
        // A folder that was not this call's stays, failed exit or not.
        let theirs = h.join("code/theirs");
        fs::create_dir_all(&theirs).unwrap();
        assert!(settle(Ok(tasks::Ran { code: Some(128), out: String::new(), err: "fatal".into() }), false, &theirs).is_err());
        assert!(theirs.is_dir());
        assert!(settle(Ok(tasks::Ran { code: Some(0), out: String::new(), err: String::new() }), true, &theirs).is_ok());
        assert!(theirs.is_dir());
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_destination_being_cloned_into_is_refused_to_a_second_request_and_free_again_after() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("held");
        let origin = bare(&h);
        let dest = h.join("code/busy");
        fs::create_dir_all(&dest).unwrap();
        let (p, _) = new_project::check(&h, dest.to_str().unwrap()).unwrap();
        let held = Held::take(&p).unwrap();
        // A request for the same folder while the first runs is refused and touches nothing.
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), dest.to_str().unwrap()), Err("not_empty".into()));
        assert!(dest.is_dir() && fs::read_dir(&dest).unwrap().next().is_none());
        assert!(Held::take(&p).is_none());
        drop(held);
        assert!(clone_from(&h, origin.to_str().unwrap(), dest.to_str().unwrap()).is_ok());
        assert!(dest.join("README.md").is_file());
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_failed_clone_says_why_and_leaves_no_folder_it_made() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("fail");
        let dest = h.join("code/gone");
        let err = clone_from(&h, h.join("no-such.git").to_str().unwrap(), dest.to_str().unwrap()).unwrap_err();
        assert!(err.starts_with("clone_failed:") && err.len() > "clone_failed:".len(), "{err}");
        assert!(!dest.exists());
        // An empty folder that was there before stays.
        fs::create_dir_all(h.join("kept")).unwrap();
        assert!(clone_from(&h, h.join("no-such.git").to_str().unwrap(), h.join("kept").to_str().unwrap()).is_err());
        assert!(h.join("kept").is_dir());
        let _ = fs::remove_dir_all(h);
    }

    #[cfg(unix)]
    #[test]
    fn run_clone_streaming_times_out_promptly_even_when_a_child_holds_stderr_open() {
        let h = home("timeout-stderr");
        let helper = h.join("slow-git");
        // Spawn a background grandchild that inherits and keeps stderr open past the parent kill, simulating a hung
        // credential or SSH helper so timeout cleanup proves it never blocks on reader.join().
        crate::test_programs::write_program(&helper, "#!/bin/sh\n(sleep 4) &\nsleep 4\n", 0o755);
        let started = Instant::now();
        let err = match run_clone_streaming(&helper, &[], Duration::from_millis(200), |_| {}) {
            Err(e) => e,
            Ok(_) => panic!("expected clone timeout error"),
        };
        assert!(err.contains("git did not answer"), "{err}");
        assert!(started.elapsed() < Duration::from_secs(2), "timeout waited for grandchild stderr: {:?}", started.elapsed());
        let _ = fs::remove_dir_all(h);
    }
}
