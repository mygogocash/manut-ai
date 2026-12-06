//! Project files the other coding agents read, held to the asks as Claude Code's are (item 233).
//!
//! A chat the app starts runs its agent headless, where no agent asks its own "Do you trust this folder?" question. Claude
//! Code's project files are kept out with `--setting-sources user` and OpenCode's with `OPENCODE_DISABLE_PROJECT_CONFIG`
//! (item 89), and oh-my-pi's code refuses the folder (item 139b). This module is the one place that decides the same for the
//! other agents, one row each ([`ROWS`]), in one of three ways, read in each agent's own source or documentation:
//!
//! - **Guard**: the agent's project files can only be written behind a card. Every row is guarded already: a change to
//!   `.codex`, `.qwen` or `.cursor` (and the other agents' folders) asks at every level of Kit's dial
//!   (`src/code/command/protected.ts`), so an agent in a lane cannot write itself a looser project file without the person
//!   seeing it. A guard alone does not cover a file the project already holds, so every row also has one of the two below.
//! - **Switch** ([`How::Switch`]): the agent starts with an argument that leaves the project's layer out, the person's own
//!   settings kept. Codex: `-c projects=...` naming every folder from the chat's up as untrusted for this one session
//!   ([`codex_untrusted`]); nothing is written in the person's own `config.toml`.
//! - **Refuse** ([`How::Refuse`]): the agent has no such switch, so a folder that holds one of the files that can allow a
//!   tool, run a program or start a server starts no chat, and the person is told what was found and that a terminal
//!   session of that agent, where it asks its own question, is the way to use them (`ss.projectFiles`).
//!
//! Nothing here asks the person anything new: a switch takes nothing away from what Kit's dial and the cards see, and a
//! refusal starts nothing (approvals still settle once through `packages/approval-core`).

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// How an agent's project files are held.
#[derive(Debug, PartialEq, Eq)]
pub enum How {
    /// Started with a switch that leaves the project's layer out.
    Switch,
    /// No such switch: a folder from the chat's up to the project's top that holds one of these paths (relative to that
    /// folder) refuses the chat. A path ending in `/` is a folder that refuses when it holds anything at all.
    Refuse(&'static [&'static str]),
}

/// One agent's row: its id (as `sessions::AGENTS` and `acp_agents::ACP_LIST` name it) and how its project files are held.
#[derive(Debug)]
pub struct Row {
    pub id: &'static str,
    pub how: How,
}

/// The agents held here, each read in its own source (the commit named in `docs/decisions/233-agent-project-files.md`):
///
/// - Codex (`openai/codex`, `codex-rs/config/src/loader/mod.rs`): every `.codex` folder from the session's folder up to the
///   project's root is a config layer "loaded but disabled when untrusted", and a disabled layer brings none of
///   "project-local config, hooks, and exec policies" (its MCP servers are part of the config; `hooks.json` beside it and a
///   linked worktree's root-checkout hooks are read only for an enabled layer, `hooks/src/engine/discovery.rs` walking
///   `layers_low_to_high`, which leaves disabled ones out). Each folder's trust is read first under that folder's own path
///   ("an explicit cwd decision wins"), from the configuration merged with the `-c` overrides before trust is decided, and
///   `codex app-server` takes the root `-c` (`cli/src/main.rs`). The same code is in `rust-v0.169.0`.
/// - Qwen Code (`QwenLM/qwen-code`, `docs/users/configuration/trusted-folders.md`): folder trust is "disabled by default",
///   and then "every folder counts as trusted, so a project's `.qwen/settings.json` is loaded without any prompt" (tools'
///   approval mode and allow rules, MCP servers, hooks, a status line command), and `.qwen/.env` is read too. Its project
///   MCP servers and hooks ask once, but not through anything the app shows. Trust can only be switched on in the person's
///   or the system's settings, whose paths a variable would replace whole (an organisation's managed file with them), so
///   there is no switch the app can pass: `.qwen` with anything in it refuses. A plain `.env` is read too, but Qwen itself
///   refuses its own loader variables from a project's `.env` (`PROJECT_ENV_HARDCODED_EXCLUSIONS`), so it is left to Qwen.
/// - Cursor (its documentation and bundle, read for items 74 and 101a; `docs/code-editor.md`, "The other agents, by
///   agent"): `.cursor/cli.json` (`permissions.allow`), `.cursor/hooks.json` and `.cursor/mcp.json`, with no switch that
///   leaves them out (`--trust` is the opposite and is refused on Settings › Providers). `.cursor/rules` are words only and
///   stay.
pub const ROWS: [Row; 3] = [
    Row { id: "codex", how: How::Switch },
    Row { id: "qwen", how: How::Refuse(&[".qwen/"]) },
    Row { id: "cursor-agent", how: How::Refuse(&[".cursor/cli.json", ".cursor/hooks.json", ".cursor/mcp.json"]) },
];

/// The row of agent `id`, or `None` for an agent this module does not hold (Claude Code, OpenCode and oh-my-pi are held
/// where they start; the rest are listed as left in `docs/code-editor.md`).
pub fn row(id: &str) -> Option<&'static Row> {
    ROWS.iter().find(|r| r.id == id)
}

/// Why a chat of agent `label` did not start in a folder that holds `what` (the UI shows it translated, `ss.projectFiles`).
pub fn refusal(label: &str, what: &str) -> String {
    format!("{label} did not start because this folder holds its own settings for it ({what}), which could run a program or let a tool run before anything asks you.")
}

/// What a chat of agent `id` (named `label`) in folder `cwd` needs for its project files: the arguments that leave them out
/// (added right after the chat mode's own), nothing, or a refusal ([`refusal`]). `home` is the person's home folder, which
/// is never read as a project (their own `~/.qwen` and `~/.cursor` are theirs). `through_cmd`: a Windows `.cmd` shim runs
/// through `cmd.exe /c`, so an argument goes in only as [`crate::sessions::cmd_path_arg`] allows, and one it refuses
/// refuses the start.
pub fn hold(id: &str, label: &str, cwd: &Path, home: Option<&Path>, through_cmd: bool) -> Result<Vec<OsString>, String> {
    let Some(r) = row(id) else { return Ok(Vec::new()) };
    match r.how {
        How::Switch => {
            let value = codex_untrusted(cwd).ok_or_else(|| refusal(label, &cwd.display().to_string()))?;
            let value = if through_cmd { crate::sessions::cmd_path_arg(&value)? } else { value };
            Ok(vec!["-c".into(), value.into()])
        }
        How::Refuse(paths) => match found(cwd, home, paths) {
            Some(what) => Err(refusal(label, &what)),
            None => Ok(Vec::new()),
        },
    }
}

/// The first of `paths` that a folder from `cwd` up to its project's top ([`crate::project_notes::top`]) holds, named as
/// the person should see it: as written for the chat's own folder, else as a whole path. The home folder is never one of
/// them. A path ending in `/` counts when it is a folder with anything in it, or not a folder at all; any other path counts
/// when anything at all is there (a link or a folder in a file's place included, since the agent may follow it).
fn found(cwd: &Path, home: Option<&Path>, paths: &[&str]) -> Option<String> {
    let top = crate::project_notes::top(cwd, home);
    for dir in cwd.ancestors() {
        if Some(dir) != home {
            for p in paths {
                let at = dir.join(p.trim_end_matches('/'));
                let there = match std::fs::symlink_metadata(&at) {
                    Err(_) => false,
                    Ok(m) if p.ends_with('/') && m.is_dir() => std::fs::read_dir(&at).map_or(true, |mut d| d.next().is_some()),
                    Ok(_) => true,
                };
                if there {
                    return Some(if dir == cwd { p.trim_end_matches('/').to_string() } else { at.display().to_string() });
                }
            }
        }
        if dir == top {
            break;
        }
    }
    None
}

/// Codex's `-c` value that marks every folder from `cwd` up to the root untrusted for this session, under each spelling
/// Codex looks a folder up by (the path as given and its real path): `projects={'/a/b'={trust_level='untrusted'},...}`.
/// Every folder, not only up to the repository: Codex finds its project root by markers the person may set
/// (`project_root_markers`), and a trust entry for a folder no layer is in changes nothing. TOML literal strings (single
/// quotes) carry each path unescaped, so a path holding `'` or a control character, which one cannot carry, gives `None`
/// and the chat is refused rather than started with a folder left out. `-c` splits its key at dots, which is why the paths
/// go inside the value and the key is `projects` alone; Codex merges that table into the person's own `projects`.
pub fn codex_untrusted(cwd: &Path) -> Option<String> {
    let mut keys: Vec<String> = Vec::new();
    for dir in cwd.ancestors() {
        let real = std::fs::canonicalize(dir).ok();
        for p in [Some(dir.to_path_buf()), real].into_iter().flatten().map(|p: PathBuf| p.to_string_lossy().into_owned()) {
            for p in trust_spellings(&p, cfg!(windows)) {
                if p.contains('\'') || p.chars().any(|c| c.is_control()) {
                    return None;
                }
                if !keys.contains(&p) {
                    keys.push(p);
                }
            }
        }
    }
    let entries: Vec<String> = keys.iter().map(|k| format!("'{k}'={{trust_level='untrusted'}}")).collect();
    Some(format!("projects={{{}}}", entries.join(",")))
}

/// The keys one folder is written under in the `-c` value. On Windows Codex looks a folder up by a lowercased key built
/// from a path without the `\\?\` prefix that `std::fs::canonicalize` adds, so a project the person trusted earlier is
/// stored in that spelling and would win over a key spelled any other way: give the path as it is, without the prefix,
/// and each of those lowercased. Elsewhere Codex matches case-sensitively, so the path alone is the key.
fn trust_spellings(path: &str, windows: bool) -> Vec<String> {
    if !windows {
        return vec![path.to_string()];
    }
    let plain = match path.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => path.strip_prefix(r"\\?\").unwrap_or(path).to_string(),
    };
    let mut out = vec![path.to_string()];
    for p in [plain.clone(), path.to_lowercase(), plain.to_lowercase()] {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A saved lowercase trust key on Windows must be overwritten by the session's untrusted entry, so the lowercase,
    /// prefix-free spelling is among the keys; elsewhere the path is left alone.
    #[test]
    fn windows_trust_keys_include_the_lowercase_prefix_free_spelling() {
        let keys = trust_spellings(r"\\?\C:\Work\Repo", true);
        assert!(keys.contains(&r"\\?\C:\Work\Repo".to_string()));
        assert!(keys.contains(&r"C:\Work\Repo".to_string()));
        assert!(keys.contains(&r"c:\work\repo".to_string()));
        assert!(trust_spellings(r"C:\Work\Repo", true).contains(&r"c:\work\repo".to_string()));
        assert_eq!(trust_spellings("/Work/Repo", false), vec!["/Work/Repo".to_string()]);
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-project-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// The `-c` value is one TOML inline table under the key `projects`, as Codex's own `-c` parser reads it (the text after
    /// the first `=`, parsed as a TOML value), with every folder from the chat's up marked untrusted.
    #[test]
    fn codex_marks_every_folder_from_the_chats_up_untrusted_for_the_session() {
        let base = scratch("codex");
        let cwd = base.join("my project=1").join("web");
        std::fs::create_dir_all(&cwd).unwrap();
        let value = codex_untrusted(&cwd).unwrap();
        let (key, raw) = value.split_once('=').unwrap();
        assert_eq!(key, "projects");
        let parsed: toml::Table = toml::from_str(&format!("x = {raw}")).unwrap();
        let projects = parsed["x"].as_table().unwrap();
        for dir in cwd.ancestors() {
            let entry = &projects[dir.to_string_lossy().as_ref()];
            assert_eq!(entry["trust_level"].as_str(), Some("untrusted"), "{}", dir.display());
        }
        // on Windows each folder is named in several spellings, so the keys are compared with all of them
        let expected: std::collections::BTreeSet<String> = cwd.ancestors().flat_map(|dir| trust_spellings(&dir.to_string_lossy(), cfg!(windows))).collect();
        let keys: std::collections::BTreeSet<String> = projects.keys().cloned().collect();
        assert_eq!(keys, expected, "{value}");
        // a link's path and its real path are both named, since Codex looks a folder up by each
        #[cfg(unix)]
        {
            let link = base.join("link");
            std::os::unix::fs::symlink(&cwd, &link).unwrap();
            let value = codex_untrusted(&link).unwrap();
            let parsed: toml::Table = toml::from_str(&format!("x = {}", value.split_once('=').unwrap().1)).unwrap();
            let projects = parsed["x"].as_table().unwrap();
            for p in [&link, &cwd] {
                assert_eq!(projects[p.to_string_lossy().as_ref()]["trust_level"].as_str(), Some("untrusted"));
            }
        }
        // a folder whose name a literal string cannot carry is refused, never left out
        let quote = base.join("it's");
        std::fs::create_dir_all(&quote).unwrap();
        assert_eq!(codex_untrusted(&quote), None);
        assert_eq!(hold("codex", "Codex", &quote, None, false).unwrap_err(), refusal("Codex", &quote.display().to_string()));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn codex_starts_with_the_switch_and_the_switch_alone() {
        let base = scratch("codex-args");
        let args = hold("codex", "Codex", &base, None, false).unwrap();
        assert_eq!(args.len(), 2);
        assert_eq!(args[0], "-c");
        assert_eq!(args[1].to_string_lossy(), codex_untrusted(&base).unwrap());
        // the same value through cmd.exe: no character cmd reads as a command, so it passes as it is
        assert_eq!(hold("codex", "Codex", &base, None, true).unwrap(), args);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Qwen Code and Cursor have no switch: a folder holding their acting files refuses, from the chat's folder up to the
    /// project's top, never the home folder or above the top, and a folder with none of them starts as before.
    #[test]
    fn qwen_and_cursor_refuse_a_project_that_holds_their_own_settings() {
        let base = scratch("refuse");
        let home = base.join("home");
        let repo = home.join("repo");
        let cwd = repo.join("app");
        std::fs::create_dir_all(cwd.join(".cursor/rules")).unwrap();
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(cwd.join(".cursor/rules/style.mdc"), "words only").unwrap();
        std::fs::create_dir_all(cwd.join(".qwen")).unwrap();
        // the person's own settings in their home are theirs, and an empty `.qwen` holds nothing
        std::fs::create_dir_all(home.join(".qwen")).unwrap();
        std::fs::write(home.join(".qwen/settings.json"), "{}").unwrap();
        std::fs::create_dir_all(home.join(".cursor")).unwrap();
        std::fs::write(home.join(".cursor/mcp.json"), "{}").unwrap();
        for id in ["qwen", "cursor-agent"] {
            assert_eq!(hold(id, "X", &cwd, Some(&home), false).unwrap(), Vec::<OsString>::new(), "{id}");
        }
        // a chat in the home folder itself never reads the person's own settings as a project's
        assert!(hold("qwen", "Qwen Code", &home, Some(&home), false).is_ok());
        assert!(hold("cursor-agent", "Cursor", &home, Some(&home), false).is_ok());
        for (id, label, file, what) in [
            ("qwen", "Qwen Code", cwd.join(".qwen/.env"), ".qwen".to_string()),
            ("qwen", "Qwen Code", repo.join(".qwen/settings.json"), repo.join(".qwen").display().to_string()),
            ("cursor-agent", "Cursor", cwd.join(".cursor/cli.json"), ".cursor/cli.json".to_string()),
            ("cursor-agent", "Cursor", cwd.join(".cursor/hooks.json"), ".cursor/hooks.json".to_string()),
            ("cursor-agent", "Cursor", repo.join(".cursor/mcp.json"), repo.join(".cursor/mcp.json").display().to_string()),
        ] {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, "{}").unwrap();
            assert_eq!(hold(id, label, &cwd, Some(&home), false).unwrap_err(), refusal(label, &what), "{}", file.display());
            std::fs::remove_file(&file).unwrap();
        }
        // a `.qwen` that is a file or a link is not taken as empty
        std::fs::remove_dir_all(cwd.join(".qwen")).unwrap();
        std::fs::write(cwd.join(".qwen"), "").unwrap();
        assert!(hold("qwen", "Qwen Code", &cwd, Some(&home), false).is_err());
        // an agent this module does not hold gets nothing and is never refused here
        for id in ["claude", "opencode", "gemini", "grok"] {
            assert_eq!(hold(id, "X", &cwd, Some(&home), false).unwrap(), Vec::<OsString>::new());
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Every row names an agent the app offers as a chat, once.
    #[test]
    fn every_row_is_an_agent_the_app_starts() {
        let mut seen = Vec::new();
        for r in &ROWS {
            assert!(crate::sessions::chat_args(r.id).is_some(), "{}", r.id);
            assert!(!seen.contains(&r.id));
            seen.push(r.id);
        }
    }
}
