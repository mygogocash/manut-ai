//! Project files the other coding agents read, held to the asks as Claude Code's are (items 233 and 233b).
//!
//! A chat the app starts runs its agent headless, where no agent asks its own "Do you trust this folder?" question. Claude
//! Code's project files are kept out with `--setting-sources user` and OpenCode's with `OPENCODE_DISABLE_PROJECT_CONFIG`
//! (item 89), and oh-my-pi's code refuses the folder (item 139b). This module is the one place that decides the same for the
//! other agents, one row each ([`ROWS`]), in one of three ways, read in each agent's own source or documentation:
//!
//! - **Guard**: the agent's project files can only be written behind a card. Every row is guarded already: a change to
//!   `.codex`, `.qwen`, `.cursor`, `.kimi`, `.kimi-code`, `.copilot`, `.github`, `.cline`, `.clinerules`, `.agents`,
//!   `.agent`, `_agents`, `_agent`, `.gemini`, `.grok`, `.dsh`, `cordis.yml` or `cordis.patch.yml` asks at every level of
//!   Kit's dial (`src/code/command/protected.ts`), so an agent in a lane cannot write itself a looser project file without
//!   the person seeing it. A guard alone does not cover a file the project already holds, so every row also has one of the
//!   two below.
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

/// The sentinel row id in [`ROWS`] for a person's own agent (added on Settings › Agents or from the ACP registry,
/// `custom_agents.rs`): `*` cannot be a built-in or custom agent id (`custom_agents::id_ok` refuses it).
pub const CUSTOM_AGENT_ID: &str = "*";

/// How an agent's project files are held.
#[derive(Debug, PartialEq, Eq)]
pub enum How {
    /// Started with a switch that leaves the project's layer out.
    Switch,
    /// No such switch: a folder from the chat's up to the project's top that holds one of these paths (relative to that
    /// folder) refuses the chat. A path ending in `/` is a folder that refuses when it holds anything at all.
    Refuse(&'static [&'static str]),
}

/// One agent's row: its id (as `sessions::AGENTS` and `acp_agents::ACP_LIST` name it, or [`CUSTOM_AGENT_ID`] for a
/// person's own agent) and how its project files are held.
#[derive(Debug)]
pub struct Row {
    pub id: &'static str,
    pub how: How,
}

/// The cross-agent project files refused for a person's own agent ([`CUSTOM_AGENT_ID`]), whose own project-file format has
/// not been audited here and which may inherit another tool's settings, hooks, plugins or MCP servers. Plain instruction
/// and skill files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/skills/`, `.cursor/rules/`) are left alone.
const CUSTOM_PROJECT_FILES: &[&str] = &[
    ".mcp.json",
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".codex/config.toml",
    ".codex/hooks.json",
    ".cursor/cli.json",
    ".cursor/hooks.json",
    ".cursor/mcp.json",
    ".gemini/settings.json",
    ".gemini/hooks.json",
    ".gemini/mcp_config.json",
    ".gemini/plugins/",
    ".gemini/plugins.json",
    ".qwen/",
    ".opencode/",
    "opencode.json",
    "opencode.jsonc",
    ".agents/hooks.json",
    ".agents/mcp_config.json",
    ".agents/plugins/",
    ".agents/plugins.json",
    ".agents/sidecar.json",
    ".agents/sidecars.json",
    ".agents/sidecars/",
    ".agent/hooks.json",
    ".agent/mcp_config.json",
    ".agent/plugins/",
    ".agent/plugins.json",
    ".agent/sidecar.json",
    ".agent/sidecars.json",
    ".agent/sidecars/",
    "_agents/hooks.json",
    "_agents/mcp_config.json",
    "_agents/plugins/",
    "_agents/plugins.json",
    "_agents/sidecar.json",
    "_agents/sidecars.json",
    "_agents/sidecars/",
    "_agent/hooks.json",
    "_agent/mcp_config.json",
    "_agent/plugins/",
    "_agent/plugins.json",
    "_agent/sidecar.json",
    "_agent/sidecars.json",
    "_agent/sidecars/",
    ".grok/config.toml",
    ".grok/hooks/",
    ".grok/plugins/",
    ".grok/lsp.json",
    ".grok/settings.json",
    ".github/copilot/settings.json",
    ".github/copilot/settings.local.json",
    ".github/hooks/",
    ".github/mcp.json",
    ".copilot/",
    ".cline/hooks/",
    ".cline/plugins/",
    ".cline/mcp.json",
    ".cline/settings.json",
    ".clinerules/hooks/",
    ".kimi-code/local.toml",
    ".kimi-code/mcp.json",
    ".kimi-code/config.toml",
    ".kimi-code/hooks/",
    ".kimi-code/plugins/",
    ".kimi/mcp.json",
    ".kimi/config.toml",
    ".kimi/hooks/",
    ".dsh/cordis.yml",
    ".dsh/cordis.patch.yml",
    ".dsh/config.yml",
    ".dsh/config.yaml",
    ".dsh/plugins/",
    ".dsh/hooks/",
    ".dsh/mcp.json",
    "cordis.yml",
    "cordis.patch.yml",
    ".omp/",
    ".pi/",
    ".antigravity-plugin/",
    ".gemini-plugin/",
    ".claude-plugin/",
];

/// The agents held here, each read in its own source (the commits named in `docs/decisions/233-agent-project-files.md` and
/// `docs/decisions/233b-agent-project-files-rest.md`):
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
/// - Kimi Code (`MoonshotAI/kimi-code`, `projectLocalConfigService.ts` and `mcpConfig/configLoader.ts`, plus legacy
///   `MoonshotAI/kimi-cli`): `.kimi-code/local.toml` (`[permission]` rules and `[workspace] additional_dir`),
///   `.kimi-code/mcp.json` (stdio servers run on start) and `.mcp.json` at the repository root, plus legacy `.kimi/`
///   configs/hooks and `.kimi-code/` configs/hooks/plugins. Skills (`.kimi-code/skills/`, `.kimi/skills/`) and `AGENTS.md`
///   are words only and stay.
/// - Copilot CLI (GitHub Copilot CLI docs): `.github/copilot/settings.json`, `.github/copilot/settings.local.json`,
///   `.github/hooks/` (`*.json` shell hooks), `.github/mcp.json`, `.mcp.json`, Claude-compatible `.claude/settings.json`
///   and `.claude/settings.local.json`, and project-local `.copilot/`. `.github/workflows/` and
///   `.github/copilot-instructions.md` stay.
/// - Cline (`cline/cline`, `docs/sdk/plugin-install.mdx`, `@cline/core`): auto-discovered project plugins in
///   `.cline/plugins/`, project hooks in `.cline/hooks/` and `.clinerules/hooks/`, and project MCP/settings files. Plain
///   `.clinerules` markdown rules and `.cline/rules/` stay.
/// - Antigravity (`agy` 1.6.3 and its customization docs): walks `.agents/`, `.agent/`, `_agents/`, `_agent/` from `cwd`
///   up to the repository root for `hooks.json`, `mcp_config.json`, `plugins/`, `plugins.json` and sidecar manifests, plus
///   `.gemini/` settings/hooks/plugins (`--gemini-dir` defaults to `.gemini`), plugin manifests and `.mcp.json`. Plain
///   skills (`.agents/skills/`), rules (`GEMINI.md`, `AGENTS.md`, `.agents/rules/`) and workflows stay.
/// - Grok (`grok` 1.0.104 embedded docs): project allow rules, MCP servers, hooks, plugins and LSP servers in
///   `.grok/config.toml`, `.grok/hooks/`, `.grok/plugins/`, `.grok/lsp.json`, `.grok/settings.json`, Claude-compatible
///   `.claude/settings.json` and `.claude/settings.local.json`, Cursor-compatible `.cursor/hooks.json` and
///   `.cursor/mcp.json`, and `.mcp.json`. Skills and rules stay.
/// - DeepSeek Harness (`deepseek-ai/deepseek-harness`, `profile-boot.ts`, `packages/bundle/headless/cordis.patch.yml`):
///   Cordis composition/patch files (`cordis.yml`, `cordis.patch.yml`, `.dsh/cordis.yml`, `.dsh/cordis.patch.yml`),
///   `.dsh/` config/plugins/hooks/MCP files and `.mcp.json`. Instruction files (`AGENTS.md`, `CLAUDE.md`), `.dsh/skills/`
///   and plain `.env` stay.
/// - Custom agents ([`CUSTOM_AGENT_ID`]): fail-closed across [`CUSTOM_PROJECT_FILES`] plus the custom agent's own
///   dot-folder (`hold_custom`), because a hand-added or registry agent's project-file loader has not been audited here.
pub const ROWS: [Row; 10] = [
    Row { id: "codex", how: How::Switch },
    Row { id: "qwen", how: How::Refuse(&[".qwen/"]) },
    Row { id: "cursor-agent", how: How::Refuse(&[".cursor/cli.json", ".cursor/hooks.json", ".cursor/mcp.json"]) },
    Row {
        id: "kimi",
        how: How::Refuse(&[
            ".kimi-code/local.toml",
            ".kimi-code/mcp.json",
            ".kimi-code/config.toml",
            ".kimi-code/hooks/",
            ".kimi-code/plugins/",
            ".kimi/mcp.json",
            ".kimi/config.toml",
            ".kimi/hooks/",
            ".mcp.json",
        ]),
    },
    Row {
        id: "copilot",
        how: How::Refuse(&[
            ".github/copilot/settings.json",
            ".github/copilot/settings.local.json",
            ".github/hooks/",
            ".github/mcp.json",
            ".mcp.json",
            ".claude/settings.json",
            ".claude/settings.local.json",
            ".copilot/",
        ]),
    },
    Row { id: "cline", how: How::Refuse(&[".cline/hooks/", ".cline/plugins/", ".cline/mcp.json", ".cline/settings.json", ".clinerules/hooks/", ".mcp.json"]) },
    Row {
        id: "agy",
        how: How::Refuse(&[
            ".agents/hooks.json",
            ".agents/mcp_config.json",
            ".agents/plugins/",
            ".agents/plugins.json",
            ".agents/sidecar.json",
            ".agents/sidecars.json",
            ".agents/sidecars/",
            ".agent/hooks.json",
            ".agent/mcp_config.json",
            ".agent/plugins/",
            ".agent/plugins.json",
            ".agent/sidecar.json",
            ".agent/sidecars.json",
            ".agent/sidecars/",
            "_agents/hooks.json",
            "_agents/mcp_config.json",
            "_agents/plugins/",
            "_agents/plugins.json",
            "_agents/sidecar.json",
            "_agents/sidecars.json",
            "_agents/sidecars/",
            "_agent/hooks.json",
            "_agent/mcp_config.json",
            "_agent/plugins/",
            "_agent/plugins.json",
            "_agent/sidecar.json",
            "_agent/sidecars.json",
            "_agent/sidecars/",
            ".gemini/settings.json",
            ".gemini/hooks.json",
            ".gemini/mcp_config.json",
            ".gemini/plugins/",
            ".gemini/plugins.json",
            ".antigravity-plugin/",
            ".gemini-plugin/",
            ".claude-plugin/",
            ".mcp.json",
        ]),
    },
    Row {
        id: "grok",
        how: How::Refuse(&[
            ".grok/config.toml",
            ".grok/hooks/",
            ".grok/plugins/",
            ".grok/lsp.json",
            ".grok/settings.json",
            ".claude/settings.json",
            ".claude/settings.local.json",
            ".cursor/hooks.json",
            ".cursor/mcp.json",
            ".mcp.json",
        ]),
    },
    Row {
        id: "dsh",
        how: How::Refuse(&[
            ".dsh/cordis.yml",
            ".dsh/cordis.patch.yml",
            ".dsh/config.yml",
            ".dsh/config.yaml",
            ".dsh/plugins/",
            ".dsh/hooks/",
            ".dsh/mcp.json",
            "cordis.yml",
            "cordis.patch.yml",
            ".mcp.json",
        ]),
    },
    Row { id: CUSTOM_AGENT_ID, how: How::Refuse(CUSTOM_PROJECT_FILES) },
];

/// The row of agent `id`, or `None` for an agent this module does not hold (Claude Code, OpenCode and oh-my-pi are held
/// where they start; Gemini CLI stays listed as open in `docs/code-editor.md`).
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

/// Project-file check for a person's own agent (added on Settings › Agents or from the ACP registry, `custom_agents.rs`):
/// refuses any cross-agent project file in [`CUSTOM_AGENT_ID`]'s row, and also refuses a non-empty project dot-folder
/// named after the agent's own id or program base name (including without a trailing `-acp` suffix, such as `vibe-acp` ->
/// `.vibe/`). `home` is never read as a project.
pub fn hold_custom(id: &str, program: &str, label: &str, cwd: &Path, home: Option<&Path>) -> Result<(), String> {
    hold(CUSTOM_AGENT_ID, label, cwd, home, false)?;
    let own = custom_dot_folders(id, program);
    let refs: Vec<&str> = own.iter().map(String::as_str).collect();
    if let Some(what) = found(cwd, home, &refs) {
        return Err(refusal(label, &what));
    }
    Ok(())
}

/// Generic runners, VCS directories and IDE/build folders that must never be mistaken for a custom agent's own
/// dot-folder when the user names an interpreter or common tool as `id` or `program`.
const NON_AGENT_DOT_NAMES: &[&str] = &[
    "git",
    "hg",
    "svn",
    "jj",
    "github",
    "gitlab",
    "vscode",
    "idea",
    "devcontainer",
    "husky",
    "changeset",
    "yarn",
    "pnpm",
    "npm",
    "cargo",
    "npx",
    "pnpx",
    "uv",
    "uvx",
    "bunx",
    "pipx",
];

/// Safe project dot-folder candidates (`".<name>/"`) derived from a custom agent's `id` and `program` base name,
/// skipping interpreters (`custom_agents::INTERPRETERS`) and common non-agent VCS/IDE/package folders.
fn custom_dot_folders(id: &str, program: &str) -> Vec<String> {
    let base = crate::custom_agents::program_base(program);
    let stem = base.strip_suffix("-acp").unwrap_or("");
    let mut out = Vec::new();
    for raw in [id, base.as_str(), stem] {
        let name = raw.trim().to_ascii_lowercase();
        let ok = (1..=64).contains(&name.len())
            && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.'))
            && name.bytes().any(|b| b.is_ascii_alphanumeric())
            && !name.starts_with('.')
            && !crate::custom_agents::INTERPRETERS.contains(&name.as_str())
            && !NON_AGENT_DOT_NAMES.contains(&name.as_str());
        if ok {
            let entry = format!(".{name}/");
            if !out.contains(&entry) {
                out.push(entry);
            }
        }
    }
    out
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
        for id in ["claude", "opencode", "gemini"] {
            assert_eq!(hold(id, "X", &cwd, Some(&home), false).unwrap(), Vec::<OsString>::new());
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Item 233b: Kimi Code, Copilot CLI, Cline, Antigravity, Grok and DeepSeek Harness refuse a project holding their
    /// executable, hook, plugin, MCP or permission-rule files (in `cwd` or up to the repository root, never in `home`),
    /// while plain instruction, skill and workflow files stay allowed.
    #[test]
    fn remaining_builtin_and_acp_agents_refuse_project_files_fail_closed() {
        let base = scratch("refuse-233b");
        let home = base.join("home");
        let repo = home.join("repo");
        let cwd = repo.join("sub");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(&cwd).unwrap();

        // Plain instruction, skill and workflow files stay allowed for every agent.
        for benign in [
            "AGENTS.md",
            "CLAUDE.md",
            "GEMINI.md",
            ".agents/skills/demo/SKILL.md",
            ".agents/rules/style.md",
            ".agent/workflows/release.md",
            ".kimi-code/skills/demo/SKILL.md",
            ".kimi/skills/demo/SKILL.md",
            ".github/workflows/ci.yml",
            ".github/copilot-instructions.md",
            ".cline/rules/style.md",
            ".cline/skills/demo/SKILL.md",
            ".clinerules/style.md",
            ".grok/skills/demo/SKILL.md",
            ".cursor/rules/style.mdc",
            ".dsh/skills/demo/SKILL.md",
            ".env",
        ] {
            let p = repo.join(benign);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "words only").unwrap();
        }
        // User home configs are never mistaken for project configs.
        for home_file in [
            ".kimi-code/local.toml",
            ".kimi-code/mcp.json",
            ".copilot/config.json",
            ".cline/plugins/user.ts",
            ".agents/hooks.json",
            ".grok/config.toml",
            ".dsh/cordis.yml",
            ".mcp.json",
        ] {
            let p = home.join(home_file);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "{}").unwrap();
        }
        for (id, label) in [
            ("kimi", "Kimi Code"),
            ("copilot", "Copilot CLI"),
            ("cline", "Cline"),
            ("agy", "Antigravity"),
            ("grok", "Grok"),
            ("dsh", "DSH"),
        ] {
            assert_eq!(hold(id, label, &cwd, Some(&home), false).unwrap(), Vec::<OsString>::new(), "{id} refused benign repo");
            assert_eq!(hold(id, label, &home, Some(&home), false).unwrap(), Vec::<OsString>::new(), "{id} refused home");
        }

        // Every agent's executable, hook, plugin, MCP and allow-rule files refuse fail-closed in cwd and at repo root.
        let cases: &[(&str, &str, PathBuf, String)] = &[
            ("kimi", "Kimi Code", cwd.join(".kimi-code/local.toml"), ".kimi-code/local.toml".into()),
            ("kimi", "Kimi Code", repo.join(".kimi-code/mcp.json"), repo.join(".kimi-code/mcp.json").display().to_string()),
            ("kimi", "Kimi Code", cwd.join(".kimi/hooks/pre.sh"), ".kimi/hooks".into()),
            ("kimi", "Kimi Code", repo.join(".mcp.json"), repo.join(".mcp.json").display().to_string()),
            ("copilot", "Copilot CLI", cwd.join(".github/copilot/settings.json"), ".github/copilot/settings.json".into()),
            ("copilot", "Copilot CLI", cwd.join(".github/copilot/settings.local.json"), ".github/copilot/settings.local.json".into()),
            ("copilot", "Copilot CLI", repo.join(".github/hooks/check.json"), repo.join(".github/hooks").display().to_string()),
            ("copilot", "Copilot CLI", repo.join(".github/mcp.json"), repo.join(".github/mcp.json").display().to_string()),
            ("copilot", "Copilot CLI", cwd.join(".claude/settings.json"), ".claude/settings.json".into()),
            ("copilot", "Copilot CLI", cwd.join(".copilot/config.json"), ".copilot".into()),
            ("cline", "Cline", cwd.join(".cline/hooks/pre.sh"), ".cline/hooks".into()),
            ("cline", "Cline", repo.join(".cline/plugins/ext.ts"), repo.join(".cline/plugins").display().to_string()),
            ("cline", "Cline", cwd.join(".clinerules/hooks/pre.sh"), ".clinerules/hooks".into()),
            ("cline", "Cline", cwd.join(".cline/mcp.json"), ".cline/mcp.json".into()),
            ("agy", "Antigravity", cwd.join(".agents/hooks.json"), ".agents/hooks.json".into()),
            ("agy", "Antigravity", cwd.join(".agents/mcp_config.json"), ".agents/mcp_config.json".into()),
            ("agy", "Antigravity", repo.join(".agents/plugins/p/plugin.json"), repo.join(".agents/plugins").display().to_string()),
            ("agy", "Antigravity", cwd.join("_agents/hooks.json"), "_agents/hooks.json".into()),
            ("agy", "Antigravity", cwd.join("_agent/plugins.json"), "_agent/plugins.json".into()),
            ("agy", "Antigravity", cwd.join(".agent/sidecar.json"), ".agent/sidecar.json".into()),
            ("agy", "Antigravity", repo.join(".gemini/settings.json"), repo.join(".gemini/settings.json").display().to_string()),
            ("agy", "Antigravity", cwd.join(".antigravity-plugin/plugin.json"), ".antigravity-plugin".into()),
            ("grok", "Grok", cwd.join(".grok/config.toml"), ".grok/config.toml".into()),
            ("grok", "Grok", cwd.join(".grok/hooks/pre.json"), ".grok/hooks".into()),
            ("grok", "Grok", repo.join(".grok/plugins/p/plugin.json"), repo.join(".grok/plugins").display().to_string()),
            ("grok", "Grok", cwd.join(".grok/lsp.json"), ".grok/lsp.json".into()),
            ("grok", "Grok", repo.join(".claude/settings.json"), repo.join(".claude/settings.json").display().to_string()),
            ("grok", "Grok", cwd.join(".claude/settings.local.json"), ".claude/settings.local.json".into()),
            ("grok", "Grok", cwd.join(".cursor/hooks.json"), ".cursor/hooks.json".into()),
            ("grok", "Grok", cwd.join(".cursor/mcp.json"), ".cursor/mcp.json".into()),
            ("grok", "Grok", cwd.join(".mcp.json"), ".mcp.json".into()),
            ("dsh", "DSH", cwd.join("cordis.yml"), "cordis.yml".into()),
            ("dsh", "DSH", repo.join("cordis.patch.yml"), repo.join("cordis.patch.yml").display().to_string()),
            ("dsh", "DSH", cwd.join(".dsh/cordis.yml"), ".dsh/cordis.yml".into()),
            ("dsh", "DSH", cwd.join(".dsh/plugins/p.mjs"), ".dsh/plugins".into()),
            ("dsh", "DSH", cwd.join(".mcp.json"), ".mcp.json".into()),
        ];
        for (id, label, file, what) in cases {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "{}").unwrap();
            assert_eq!(hold(id, label, &cwd, Some(&home), false).unwrap_err(), refusal(label, what), "{id} on {}", file.display());
            std::fs::remove_file(file).unwrap();
            // Clean up any empty subdirectories created for this case (e.g. `.agents/plugins/p`) so later cases start clean.
            let mut cur = file.parent();
            while let Some(d) = cur {
                if d == cwd || d == repo || std::fs::remove_dir(d).is_err() {
                    break;
                }
                cur = d.parent();
            }
        }

        // Plain `.clinerules` file (not a directory) never triggers `.clinerules/hooks/`.
        std::fs::remove_dir_all(repo.join(".clinerules")).unwrap();
        std::fs::write(repo.join(".clinerules"), "Use TypeScript.").unwrap();
        assert_eq!(hold("cline", "Cline", &cwd, Some(&home), false).unwrap(), Vec::<OsString>::new());

        let _ = std::fs::remove_dir_all(&base);
    }

    /// Item 233b: a custom (or ACP registry) agent refuses cross-agent executable project files and its own dot-folder,
    /// while leaving plain instruction/skill files and the user's home folder alone.
    #[test]
    fn custom_agents_refuse_cross_agent_and_own_project_files() {
        let base = scratch("custom-233b");
        let home = base.join("home");
        let repo = home.join("repo");
        let cwd = repo.join("pkg");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(repo.join(".agents/skills/demo")).unwrap();
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::write(repo.join(".agents/skills/demo/SKILL.md"), "words only").unwrap();
        std::fs::write(repo.join("AGENTS.md"), "words only").unwrap();
        // Home-level config is never refused.
        std::fs::create_dir_all(home.join(".vibe")).unwrap();
        std::fs::write(home.join(".vibe/config.toml"), "").unwrap();
        std::fs::write(home.join(".mcp.json"), "{}").unwrap();

        assert!(hold_custom("my-vibe", "/usr/local/bin/vibe-acp", "Mistral Vibe", &cwd, Some(&home)).is_ok());
        assert!(hold_custom("my-vibe", "/usr/local/bin/vibe-acp", "Mistral Vibe", &home, Some(&home)).is_ok());
        // Interpreters and common VCS/IDE names (e.g. `node`, `git`) never cause false refusals on `.git/`.
        assert!(hold_custom("git", "node", "Node Agent", &cwd, Some(&home)).is_ok());

        // Empty agent dot-folder stays allowed; any entry inside it refuses.
        std::fs::create_dir_all(cwd.join(".vibe")).unwrap();
        assert!(hold_custom("my-vibe", "vibe-acp", "Mistral Vibe", &cwd, Some(&home)).is_ok());

        for (file, what) in [
            (cwd.join(".vibe/config.toml"), ".vibe".to_string()),
            (repo.join(".vibe-acp/settings.json"), repo.join(".vibe-acp").display().to_string()),
            (cwd.join(".my-vibe/hooks.json"), ".my-vibe".to_string()),
            (cwd.join(".mcp.json"), ".mcp.json".to_string()),
            (repo.join(".claude/settings.json"), repo.join(".claude/settings.json").display().to_string()),
            (cwd.join(".agents/hooks.json"), ".agents/hooks.json".to_string()),
            (cwd.join("cordis.yml"), "cordis.yml".to_string()),
        ] {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, "{}").unwrap();
            assert_eq!(
                hold_custom("my-vibe", "vibe-acp", "Mistral Vibe", &cwd, Some(&home)).unwrap_err(),
                refusal("Mistral Vibe", &what),
                "{}",
                file.display()
            );
            std::fs::remove_file(&file).unwrap();
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Every row names a chat agent the app starts (or the custom-agent sentinel), once.
    #[test]
    fn every_row_is_an_agent_the_app_starts() {
        let mut seen = Vec::new();
        for r in &ROWS {
            if r.id != CUSTOM_AGENT_ID {
                assert!(
                    crate::sessions::agent(r.id).is_some_and(|a| a.mode == crate::sessions::Mode::Chat),
                    "{}",
                    r.id
                );
            } else {
                assert!(!crate::custom_agents::id_ok(r.id), "sentinel must not be a valid custom agent id");
            }
            assert!(!seen.contains(&r.id));
            seen.push(r.id);
        }
        assert_eq!(ROWS.len(), 10);
    }
}
