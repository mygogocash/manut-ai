//! A Seatbelt profile around a lane's agent (item 224): a study and a spike behind a switch that stays off.
//!
//! What it does when switched on: a chat whose folder is a lane (`lane.rs`) starts as
//! `/usr/bin/sandbox-exec -p <profile> -D<KEY>=<path>... -- <the agent's own argv>`, so the agent and everything it starts
//! may read the whole disk and use the network, but may write only in its lane, in the git folder the lane's commits land
//! in (less its hooks and config), in the agents' own folders, and in the temporary and cache folders tools expect. The
//! study, with what was measured, is `docs/seatbelt-spike.md`.
//!
//! The switch: `~/.manut/seatbelt-spike.json` holding `{"on": true}`. Nothing in the app writes it and no page can, so a
//! person never meets this unless the owner writes the file by hand to try it. Anything else (no file, a link, a file too
//! big, unreadable JSON, `"on"` missing or not `true`) is off, and off returns the agent's argv exactly as it came. The
//! Mac App Store edition is always off: its own App Sandbox is inherited by every child, and a sandboxed process cannot
//! apply a second profile. Other systems are always off; Seatbelt is macOS's.
//!
//! When on and the profile cannot be built (a writable folder reached through a link, say), the chat does not start:
//! an agent the owner asked to be fenced never runs unfenced by accident.
//!
//! Lifted from OpenAI Codex (`codex-rs/sandboxing/src/seatbelt.rs` and its `.sbpl` profiles at `1396b2e0`,
//! Apache-2.0, Copyright 2025 OpenAI; the licence and `NOTICE` are carried in `apps/desktop/THIRD_PARTY_NOTICES.md`).
//! Changed for Manut AI: the three `.sbpl` files beside this one are Codex's own with a header added; the code below is
//! a cut-down rewrite of `build_seatbelt_access_policy`, `normalize_writable_root_for_sandbox`,
//! `nested_symlink_component` and the end of `create_seatbelt_command_args_with_profile` (the path parameters, the
//! anchor denies, the excluded subpaths, the fcntl deny and the full-network section), without Codex's policy types,
//! proxy, read restrictions or globs, none of which a lane needs.
use std::ffi::OsString;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

/// Only `/usr/bin/sandbox-exec`, never one found on `PATH` (Codex's reasoning: replacing that file already needs root).
pub const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";

const BASE_POLICY: &str = include_str!("base_policy.sbpl");
const NETWORK_POLICY: &str = include_str!("network_policy.sbpl");
const PREFERENCES_POLICY: &str = include_str!("preferences_policy.sbpl");
// System libcurl needs this service for TLS (Codex keeps it apart from its Unix-socket-only profiles).
const TLS_TRUST_POLICY: &str = "(allow mach-lookup (global-name \"com.apple.TrustEvaluationAgent\"))\n";

/// The refusal a chat start gets when the switch is on and no profile could be built. The page shows a start error as it
/// comes, so this stays a short code rather than a sentence, as `lane.rs`'s refusals are.
pub const REFUSED: &str = "why:seatbelt";

/// The folders a lane's agent may write in, worked out before the profile is written. Every path is absolute.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LaneFence {
    /// The lane's working folder.
    pub lane: PathBuf,
    /// Where the lane's commits land: the repository's own git folder, for a lane that is a worktree.
    pub git_common: Option<PathBuf>,
    /// The worktree's own folder inside the repository's (`<common>/worktrees/<name>`), where `config.worktree` of a
    /// linked worktree lives.
    pub git_admin: Option<PathBuf>,
    /// The agents' own folders (`~/.claude`, `~/.codex`, an added account's home, ...), whole.
    pub homes: Vec<PathBuf>,
    /// Single files an agent rewrites beside its folder, matched with anything after the name so its write-then-rename
    /// copies are included (`~/.claude.json` and `~/.claude.json.tmp.<n>`).
    pub home_files: Vec<PathBuf>,
    /// Temporary and cache folders tools expect to write in.
    pub scratch: Vec<PathBuf>,
}

/// One root a profile allows writing beneath, with the subpaths under it that stay read-only.
struct WriteRoot {
    path: PathBuf,
    excluded: Vec<PathBuf>,
}

/// macOS's top-level aliases (`/tmp`, `/var`, `/etc` are links into `/private`). Seatbelt matches the path a file
/// really has, so a root named through one of these would never match. Codex normalises the same three.
fn without_top_alias(path: &Path) -> PathBuf {
    for alias in ["/tmp", "/var", "/etc"] {
        if let Ok(rest) = path.strip_prefix(alias) {
            return Path::new("/private").join(alias.trim_start_matches('/')).join(rest);
        }
    }
    path.to_path_buf()
}

/// The first link below the top level on the way to `path`, if any (Codex's `nested_symlink_component`). A writable root
/// reached through a link would let whoever can change the link point the next profile anywhere, so it is refused, not
/// followed. Top-level links (`/tmp` and the like) are allowed and normalised by [`without_top_alias`].
fn nested_link(path: &Path) -> Option<PathBuf> {
    path.ancestors()
        .find(|a| {
            std::fs::symlink_metadata(a).is_ok_and(|m| m.file_type().is_symlink()) && a.parent().and_then(Path::parent).is_some()
        })
        .map(Path::to_path_buf)
}

fn plain_absolute(path: &Path) -> bool {
    path.is_absolute() && path.components().all(|c| matches!(c, Component::RootDir | Component::Normal(_)))
}

/// A writable root as the profile will name it: absolute, no `..`, no link below the top level, top-level aliases
/// resolved. A file (not a folder) is matched by its own name only, as Codex does.
fn checked_root(path: &Path) -> Result<(PathBuf, bool), String> {
    if !plain_absolute(path) {
        return Err(format!("not a plain absolute path: {}", path.display()));
    }
    // The link check runs on the path as written, before the alias is swapped in: the aliased path exists only on macOS, so
    // checking it elsewhere would find nothing to inspect and let a linked root through. On macOS both give the same answer,
    // since a top-level alias is never counted as a nested link.
    if let Some(link) = nested_link(path) {
        return Err(format!("{} is reached through the link {}", path.display(), link.display()));
    }
    let path = without_top_alias(path);
    let is_file = std::fs::symlink_metadata(&path).is_ok_and(|m| !m.is_dir());
    Ok((path, is_file))
}

/// The write part of the profile and its parameters (Codex's `build_seatbelt_access_policy` for writes). Each root is a
/// `-D` parameter rather than text in the profile, so no path needs quoting. Each folder root also gets Codex's anchor
/// deny: the agent may not remove or rename the folder itself, which would let it swap in a link before the next profile
/// is built from the same path.
fn write_policy(roots: Vec<WriteRoot>, files: &[PathBuf]) -> Result<(String, Vec<(String, PathBuf)>), String> {
    let mut parts = Vec::new();
    let mut anchors = Vec::new();
    let mut params = Vec::new();
    for (i, root) in roots.into_iter().enumerate() {
        let (path, is_file) = checked_root(&root.path)?;
        let key = format!("WRITABLE_ROOT_{i}");
        let mut anchored: Vec<PathBuf> = Vec::new();
        params.push((key.clone(), path.clone()));
        let filter = if is_file { format!("(literal (param \"{key}\"))") } else { format!("(subpath (param \"{key}\"))") };
        if !is_file {
            anchors.push(format!("(deny file-write-unlink (require-all (literal (param \"{key}\")) (vnode-type DIRECTORY)))"));
        }
        if root.excluded.is_empty() {
            parts.push(filter);
            continue;
        }
        let mut all = vec![filter];
        for (j, ex) in root.excluded.iter().enumerate() {
            if !plain_absolute(ex) {
                return Err(format!("not a plain absolute path: {}", ex.display()));
            }
            let ex_key = format!("{key}_EXCLUDED_{j}");
            let ex_path = without_top_alias(ex);
            // Every folder between the root and an excluded path is anchored too. The exclusion follows the pathname,
            // so an agent could otherwise rename `<root>/worktrees` aside, edit the file under the new name, and rename
            // it back. Only the folders themselves are fenced: their contents (objects, refs, the index) stay writable.
            let mut ancestor = ex_path.parent();
            while let Some(dir) = ancestor.filter(|d| d.starts_with(&path) && *d != path.as_path()) {
                if !anchored.iter().any(|a| a == dir) {
                    let a_key = format!("{key}_ANCHOR_{}", anchored.len());
                    anchors.push(format!("(deny file-write-unlink (require-all (literal (param \"{a_key}\")) (vnode-type DIRECTORY)))"));
                    params.push((a_key, dir.to_path_buf()));
                    anchored.push(dir.to_path_buf());
                }
                ancestor = dir.parent();
            }
            params.push((ex_key.clone(), ex_path));
            // Both the exact path and everything under it: `subpath` alone would still let the agent create the
            // excluded folder itself when it does not exist yet (Codex's note on `mkdir .codex`).
            all.push(format!("(require-not (literal (param \"{ex_key}\")))"));
            all.push(format!("(require-not (subpath (param \"{ex_key}\")))"));
        }
        parts.push(format!("(require-all {})", all.join(" ")));
    }
    for file in files {
        if !plain_absolute(file) {
            return Err(format!("not a plain absolute path: {}", file.display()));
        }
        let file = without_top_alias(file);
        if let Some(link) = file.parent().and_then(nested_link) {
            return Err(format!("{} is reached through the link {}", file.display(), link.display()));
        }
        // A regex cannot take a parameter, so the file's own path goes into the profile, escaped.
        parts.push(format!("(regex #\"^{}\")", regex_escape(&file.to_string_lossy())));
    }
    if parts.is_empty() {
        return Ok((String::new(), params));
    }
    let mut policy = vec![format!("(allow file-write*\n{}\n)", parts.join(" "))];
    policy.extend(anchors);
    Ok((policy.join("\n"), params))
}

/// Escapes a path for a Seatbelt regex literal: every character that means something in a regex or ends the literal.
fn regex_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if "\\.+*?()|[]{}^$\"".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Folders of `~/.config` that hold files something runs outside the profile: git's global config, and shells' startup
/// files. They stay read-only inside the otherwise writable `~/.config`.
const CONFIG_EXECUTABLE: [&str; 7] = ["git", "fish", "nushell", "zsh", "bash", "elvish", "xonsh"];

/// The whole profile and its parameters for `fence`. The order is Codex's: its base (deny by default, processes, the
/// sysctls and the pseudo-terminal), reads, writes, the network, preferences (only because reads are unrestricted),
/// then the denies that must come last so nothing broader reopens them.
pub fn profile(fence: &LaneFence) -> Result<(String, Vec<(String, PathBuf)>), String> {
    let mut roots = vec![WriteRoot { path: fence.lane.clone(), excluded: vec![] }];
    if let Some(common) = &fence.git_common {
        // The repository's hooks and config stay read-only: a hook written there would run the next time the developer
        // commits in their own folder, outside any profile, and `core.hooksPath` or `core.fsmonitor` in the config would
        // do the same. Objects, refs, logs and the worktree's own note stay writable, so `git commit` in the lane works.
        // `config.worktree` is read when `extensions.worktreeConfig` is on, so it can set `core.hooksPath` just the same,
        // both in the repository's folder and in the worktree's own.
        let mut excluded = vec![common.join("hooks"), common.join("config"), common.join("config.worktree")];
        if let Some(admin) = &fence.git_admin {
            excluded.push(admin.join("config.worktree"));
        }
        roots.push(WriteRoot { path: common.clone(), excluded });
    }
    for home in fence.homes.iter().chain(&fence.scratch) {
        // Git reads `~/.config/git/config` for every repository and a shell reads its startup files from here, so what is
        // written there runs the next time the developer uses git or a shell, outside any profile.
        let excluded = if home.file_name().is_some_and(|n| n == ".config") {
            CONFIG_EXECUTABLE.iter().map(|d| home.join(d)).collect()
        } else {
            vec![]
        };
        roots.push(WriteRoot { path: home.clone(), excluded });
    }
    // Seatbelt allows a write when any allow filter matches, so a protected path must be excluded from every root that
    // contains it, not only from the one that names it. An agent can forge a lane's git layout so that the repository's
    // folder is `~/.config` or an ancestor of it, which would otherwise reopen `~/.config/git/config` through that root.
    let protected: Vec<PathBuf> = fence
        .homes
        .iter()
        .chain(&fence.scratch)
        .filter(|h| h.file_name().is_some_and(|n| n == ".config"))
        .flat_map(|h| CONFIG_EXECUTABLE.iter().map(|d| h.join(d)))
        .collect();
    for root in &mut roots {
        for p in &protected {
            if p.starts_with(&root.path) && !root.excluded.contains(p) {
                root.excluded.push(p.clone());
            }
        }
    }
    let (writes, params) = write_policy(roots, &fence.home_files)?;
    let network = format!("(allow network-outbound)\n(allow network-inbound)\n{NETWORK_POLICY}{TLS_TRUST_POLICY}");
    let sections = [
        BASE_POLICY.to_string(),
        "; allow read-only file operations\n(allow file-read*)".to_string(),
        writes,
        network,
        PREFERENCES_POLICY.to_string(),
        // These fcntls change a file through a descriptor opened only for reading, past file-write*. Codex denies them
        // whenever writes are fenced (F_MAKECOMPRESSED = 80, F_TRANSFEREXTENTS = 110).
        "(deny system-fcntl (fcntl-command 80 110))".to_string(),
    ];
    Ok((sections.join("\n"), params))
}

/// `sandbox-exec`'s argv around `argv`: the profile, one `-D` per parameter, `--`, then the agent's own argv unchanged.
pub fn wrap(argv: Vec<OsString>, fence: &LaneFence) -> Result<Vec<OsString>, String> {
    let (policy, params) = profile(fence)?;
    let mut out: Vec<OsString> = vec![SANDBOX_EXEC.into(), "-p".into(), policy.into()];
    for (key, value) in params {
        let mut d = OsString::from(format!("-D{key}="));
        d.push(value.as_os_str());
        out.push(d);
    }
    out.push("--".into());
    out.extend(argv);
    Ok(out)
}

/// `..` and `.` folded by hand rather than with canonicalize, so a link on the way is kept as written and refused later.
fn fold(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

/// Where a worktree's commits land: `<lane>/.git` is a file `gitdir: <repo>/.git/worktrees/<name>`, and that folder's
/// `commondir` names the repository's git folder relative to it. Read without running git. Returns the worktree's own
/// folder and the repository's. A lane whose `.git` is a folder (a plain clone) keeps its commits inside the lane
/// already, so it needs nothing more: None.
///
/// The lane is writable by the agent, so both files are its to forge. Only the layout git itself creates is accepted
/// (`gitdir` is `<common>/worktrees/<name>`), so a forged pair cannot name the home folder as a writable root.
pub fn git_dirs(lane: &Path) -> Option<(PathBuf, PathBuf)> {
    let dot_git = lane.join(".git");
    let meta = std::fs::symlink_metadata(&dot_git).ok()?;
    if !meta.is_file() || meta.len() > 4096 {
        return None;
    }
    let text = std::fs::read_to_string(&dot_git).ok()?;
    let gitdir = text.lines().next()?.strip_prefix("gitdir:")?.trim();
    let gitdir = fold(&if Path::new(gitdir).is_absolute() { PathBuf::from(gitdir) } else { lane.join(gitdir) });
    let common = std::fs::read_to_string(gitdir.join("commondir")).ok()?;
    let common = common.lines().next()?.trim();
    let common = fold(&if Path::new(common).is_absolute() { PathBuf::from(common) } else { gitdir.join(common) });
    let admin = gitdir.parent()?;
    if admin.file_name()? != "worktrees" || admin.parent()? != common.as_path() {
        return None;
    }
    Some((gitdir, common))
}

/// The repository's git folder for a worktree lane (see `git_dirs`).
#[cfg(test)]
pub fn git_common_dir(lane: &Path) -> Option<PathBuf> {
    git_dirs(lane).map(|(_, common)| common)
}

/// The per-user temporary and cache folders macOS gives this user (`/var/folders/../T` and `../C`), from `confstr`.
#[cfg(target_os = "macos")]
fn darwin_user_dirs() -> Vec<PathBuf> {
    fn read(name: libc::c_int) -> Option<PathBuf> {
        let mut buf = vec![0u8; 1024];
        // SAFETY: `confstr` writes at most `buf.len()` bytes, NUL-terminated, into the buffer it is given.
        let n = unsafe { libc::confstr(name, buf.as_mut_ptr().cast(), buf.len()) };
        if n == 0 || n > buf.len() {
            return None;
        }
        let s = std::ffi::CStr::from_bytes_until_nul(&buf).ok()?.to_str().ok()?;
        let p = PathBuf::from(s.trim_end_matches('/'));
        p.is_absolute().then_some(p)
    }
    [libc::_CS_DARWIN_USER_TEMP_DIR, libc::_CS_DARWIN_USER_CACHE_DIR].into_iter().filter_map(read).collect()
}

/// The fence for a lane at `lane`, for the person whose home is `home`, with the chat's account variables
/// (`account_env`, which may point an agent's home elsewhere). The folder list is what Claude Code and Codex were read
/// to write (`docs/seatbelt-spike.md`, "What the agents write"); the other agents' homes are listed so their lanes start
/// too, unmeasured.
pub fn fence_for(home: &Path, lane: &Path, account_env: &[(String, String)], darwin_dirs: &[PathBuf]) -> LaneFence {
    let mut homes: Vec<PathBuf> = [".claude", ".codex", ".gemini", ".grok", ".pi", ".config", ".cache", ".npm", ".local/share", ".local/state", "Library/Caches"]
        .iter()
        .map(|d| home.join(d))
        .collect();
    for (key, value) in account_env {
        if crate::accounts::ACCOUNT_CLIS.iter().any(|cli| crate::accounts::home_var(cli) == Some(key.as_str())) && Path::new(value).is_absolute() {
            homes.push(PathBuf::from(value));
        }
    }
    homes.sort();
    homes.dedup();
    let mut scratch = vec![PathBuf::from("/private/tmp"), home.join(".manut").join("tmp")];
    scratch.extend(darwin_dirs.iter().cloned());
    let git = git_dirs(lane);
    LaneFence {
        lane: lane.to_path_buf(),
        git_admin: git.as_ref().map(|(admin, _)| admin.clone()),
        git_common: git.map(|(_, common)| common),
        homes,
        home_files: vec![home.join(".claude.json")],
        scratch,
    }
}

/// Whether the switch file says on. Bounded and refusing a link, as `term_daemon/settings.rs` reads its own: a planted or
/// half-written file can only ever mean off.
pub fn enabled(home: &Path) -> bool {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC);
    }
    let Ok(file) = options.open(home.join(".manut/seatbelt-spike.json")) else { return false };
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return false;
    }
    let mut bytes = Vec::new();
    if file.take(4097).read_to_end(&mut bytes).is_err() || bytes.len() > 4096 {
        return false;
    }
    serde_json::from_slice::<serde_json::Value>(&bytes).ok().and_then(|v| v.get("on").and_then(|v| v.as_bool())).unwrap_or(false)
}

/// What a chat start runs, given the switch, the edition and the folder. `on` and `is_lane` are passed in so the rule is
/// tested on every system; [`around_chat`] reads them for real. Off, or not a lane: `argv` exactly as it came.
pub fn decide(on: bool, app_store: bool, macos: bool, is_lane: bool, argv: Vec<OsString>, fence: impl FnOnce() -> LaneFence) -> Result<Vec<OsString>, String> {
    if !on || app_store || !macos || !is_lane {
        return Ok(argv);
    }
    wrap(argv, &fence()).map_err(|_| REFUSED.to_string())
}

/// The one call `ChatSessions::spawn` makes. The switch is read first, so while it is off nothing else here runs: no
/// lane records are read and `argv` comes back untouched.
pub fn around_chat(argv: Vec<OsString>, cwd: &Path, account_env: &[(String, String)]) -> Result<Vec<OsString>, String> {
    if !cfg!(target_os = "macos") || crate::app_store::APP_STORE {
        return Ok(argv);
    }
    let Some(home) = crate::custom_agents::home() else { return Ok(argv) };
    if !enabled(&home) {
        return Ok(argv);
    }
    let is_lane = crate::lane::in_a_lane(&home, cwd);
    #[cfg(target_os = "macos")]
    let dirs = darwin_user_dirs();
    #[cfg(not(target_os = "macos"))]
    let dirs: Vec<PathBuf> = Vec::new();
    decide(true, false, true, is_lane, argv, || fence_for(&home, cwd, account_env, &dirs))
}

#[cfg(test)]
mod tests;
