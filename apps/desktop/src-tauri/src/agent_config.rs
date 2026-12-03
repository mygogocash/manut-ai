//! Settings › MCP and Skills (item 72): which MCP servers and skills Claude Code and Codex have on this computer, read from
//! each agent's own files, only read. Names only: a server's command, arguments, environment, headers and address never
//! leave this module, and nothing here runs a program (Claude Code's own `claude mcp list` would start every server to check
//! it, and prints their commands).
//!
//! Where each comes from, by the agents' own documentation and what Codex itself lists as its skill roots:
//! - Claude Code: its state file `.claude.json` (user servers, and a folder's own "local" servers under its repository's
//!   root), the project's `.mcp.json` (with whether Claude Code connects each there, `acp_mcp::project`), the plugins its
//!   user settings turn on (each plugin's `.mcp.json` or `plugin.json`, and its `skills/`), its `skills/` folder and the
//!   project's `.claude/skills/`.
//! - Codex: its `config.toml` (`[mcp_servers.<name>]`, `enabled = false` when turned off) and the project's
//!   `.codex/config.toml` (read by Codex only in a trusted project), its own `skills/` and `~/.agents/skills/`, and the
//!   project's `.agents/skills/`; and (item 261) the plugins its `config.toml` has on, whose servers and skills Codex itself
//!   lists beside its own (see [`codex_plugins`] for the rules, each found by running Codex 0.173.0 on made-up plugins).
//!
//! Whether a server is connected is not known here: the page shows what a running Claude Code chat last reported.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::acp_mcp;

/// The most servers or skills listed from one place.
const MAX_ITEMS: usize = 300;
/// The largest settings or plugin file read.
const MAX_FILE: u64 = 1 << 20;
/// The most of a `SKILL.md` read for its name.
const SKILL_HEAD: u64 = 8 * 1024;

/// One server or skill. `from`: `home` (the person's own, in every project), `local` (theirs, in this project only),
/// `project` (the project's own file), `plugin` (from plugin `plugin`). `state`: `on`, `off` (turned off) or `ask` (the agent
/// waits for the person's yes before it uses it).
#[derive(Debug, Serialize, PartialEq, Eq, Clone)]
pub struct Item {
    pub name: String,
    pub from: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    pub state: &'static str,
    /// A skill's folder name (not its path), which sharing it by a link names (skill_links.rs); none for a server.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

/// What one agent has. `found`: its home folder is on this computer.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct AgentConfig {
    pub agent: &'static str,
    pub found: bool,
    pub servers: Vec<Item>,
    pub skills: Vec<Item>,
}

/// A name as the page may show it: one line, no control characters, at most 80 characters; `None` when nothing is left.
fn clean(name: &str) -> Option<String> {
    let n: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    let n = n.trim().to_string();
    (!n.is_empty()).then_some(n)
}

fn item(name: &str, from: &'static str, plugin: Option<&str>, state: &'static str) -> Option<Item> {
    Some(Item { name: clean(name)?, from, plugin: plugin.and_then(clean), state, folder: None })
}

/// The skills in `root`: each folder with a `SKILL.md`, named by its front matter's `name:` (else the folder's name).
/// Folders whose names start with a dot are the agent's own (Codex's `.system`) and are left out.
fn skills_in(root: &Path, from: &'static str, plugin: Option<&str>) -> Vec<Item> {
    let Ok(rd) = std::fs::read_dir(root) else { return Vec::new() };
    let mut out: Vec<Item> = rd
        .flatten()
        .take(MAX_ITEMS * 2)
        .filter_map(|e| {
            let folder = e.file_name().to_string_lossy().into_owned();
            if folder.starts_with('.') {
                return None;
            }
            let file = e.path().join("SKILL.md");
            if !std::fs::metadata(&file).map(|m| m.is_file()).unwrap_or(false) {
                return None;
            }
            let name = front_name(&file).unwrap_or_else(|| folder.clone());
            item(&name, from, plugin, "on").map(|i| Item { folder: clean(&folder).filter(|f| *f == folder), ..i })
        })
        .take(MAX_ITEMS)
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// What a `SKILL.md`'s front matter (between its first two `---` lines) says that this page reads: the skill's `name:`, and
/// whether it has a `description:` that is not blank (text on the line, or an indented line right after it).
struct Front {
    name: Option<String>,
    described: bool,
}

/// The front matter of a `SKILL.md`, or `None` when the file has none (its first line is not `---`) or cannot be read.
fn front_matter(file: &Path) -> Option<Front> {
    use std::io::Read;
    let mut text = String::new();
    std::fs::File::open(file).ok()?.take(SKILL_HEAD).read_to_string(&mut text).ok()?;
    let mut lines = text.lines().peekable();
    if lines.next()?.trim() != "---" {
        return None;
    }
    let mut front = Front { name: None, described: false };
    while let Some(l) = lines.next() {
        if l.trim() == "---" {
            break;
        }
        if let Some(v) = l.strip_prefix("name:") {
            front.name = front.name.take().or_else(|| clean(v.trim().trim_matches(['"', '\''])));
        } else if let Some(v) = l.strip_prefix("description:") {
            let text = !v.trim().trim_matches(['"', '\'']).is_empty();
            front.described = text || lines.peek().is_some_and(|n| n.starts_with([' ', '\t']) && !n.trim().is_empty());
        }
    }
    Some(front)
}

/// The `name:` in a `SKILL.md`'s front matter.
fn front_name(file: &Path) -> Option<String> {
    front_matter(file)?.name
}

/// An object's keys in name order (whatever order the file had them in).
fn keys(v: Option<&Value>) -> Vec<String> {
    let mut out: Vec<String> = v.and_then(Value::as_object).map(|o| o.keys().take(MAX_ITEMS).cloned().collect()).unwrap_or_default();
    out.sort();
    out
}

/// The server names in an MCP servers file: its `mcpServers` object, or the servers at its top.
fn file_servers(v: &Value) -> Vec<String> {
    match v.get("mcpServers") {
        Some(m) => keys(Some(m)),
        None => v.as_object().into_iter().flatten().filter(|(_, x)| x.get("command").is_some() || x.get("url").is_some()).map(|(k, _)| k.clone()).collect(),
    }
}

/// A plugin's MCP servers: its `.mcp.json` (an `mcpServers` object, or the servers at its top) and the `mcpServers` object
/// in its `.claude-plugin/plugin.json`.
fn plugin_servers(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(v) = acp_mcp::read_json_file(&root.join(".mcp.json"), MAX_FILE) {
        out.extend(file_servers(&v));
    }
    if let Some(v) = acp_mcp::read_json_file(&root.join(".claude-plugin").join("plugin.json"), MAX_FILE) {
        out.extend(keys(v.get("mcpServers")));
    }
    out
}

/// The folder each enabled plugin is installed in, from Claude Code's own list of installed plugins, kept only when it is
/// inside its plugins folder.
fn plugin_roots(claude: &Path, enabled: &[String]) -> Vec<(String, PathBuf)> {
    let plugins = claude.join("plugins");
    let base = plugins.canonicalize().unwrap_or(plugins.clone());
    let list = acp_mcp::read_json_file(&plugins.join("installed_plugins.json"), 4 * MAX_FILE).unwrap_or(Value::Null);
    enabled
        .iter()
        .filter_map(|id| {
            let entry = list.get("plugins")?.get(id)?;
            let entry = entry.as_array().and_then(|a| a.first()).unwrap_or(entry);
            let path = PathBuf::from(entry.get("installPath")?.as_str()?);
            let real = path.canonicalize().ok()?;
            real.starts_with(&base).then(|| (id.split('@').next().unwrap_or(id).to_string(), real))
        })
        .collect()
}

fn claude(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> AgentConfig {
    let dir = crate::past_chats::cli_home(home, "claude", &[], env).unwrap_or_else(|| home.join(".claude"));
    let state = acp_mcp::claude_state(home, env);
    let mut servers: Vec<Item> = keys(state.get("mcpServers")).iter().filter_map(|n| item(n, "home", None, "on")).collect();
    let mut skills = skills_in(&dir.join("skills"), "home", None);
    if let Some(p) = project {
        let mcp = acp_mcp::project(home, p, env);
        let entry = acp_mcp::local_entry(&state, home, p);
        servers.extend(keys(entry.and_then(|e| e.get("mcpServers"))).iter().filter_map(|n| item(n, "local", None, "on")));
        let mut names: Vec<&String> = mcp.servers.keys().take(MAX_ITEMS).collect();
        names.sort();
        servers.extend(names.into_iter().filter_map(|n| item(n, "project", None, mcp.state(n))));
        skills.extend(skills_in(&p.join(".claude").join("skills"), "project", None));
    }
    let settings = acp_mcp::read_json_file(&dir.join("settings.json"), MAX_FILE).unwrap_or(Value::Null);
    let enabled: Vec<String> = settings.get("enabledPlugins").and_then(Value::as_object).into_iter().flatten().filter(|(_, on)| on.as_bool() == Some(true)).map(|(k, _)| k.clone()).take(MAX_ITEMS).collect();
    for (name, root) in plugin_roots(&dir, &enabled) {
        servers.extend(plugin_servers(&root).iter().filter_map(|n| item(n, "plugin", Some(&name), "on")));
        skills.extend(skills_in(&root.join("skills"), "plugin", Some(&name)));
    }
    let found = dir.is_dir() || state.is_object();
    AgentConfig { agent: "claude", found, servers, skills }
}

/// The `[mcp_servers]` table of a Codex `config.toml` as names, each `off` when it says `enabled = false`.
fn codex_servers(file: &Path, from: &'static str, on: &'static str) -> Vec<Item> {
    let Some(text) = std::fs::metadata(file).ok().filter(|m| m.is_file() && m.len() <= MAX_FILE).and_then(|_| std::fs::read_to_string(file).ok()) else {
        return Vec::new();
    };
    let Ok(doc) = text.parse::<toml::Table>() else { return Vec::new() };
    let Some(table) = doc.get("mcp_servers").and_then(toml::Value::as_table) else { return Vec::new() };
    let mut out: Vec<Item> = table
        .iter()
        .take(MAX_ITEMS)
        .filter_map(|(name, v)| {
            let off = v.get("enabled").and_then(toml::Value::as_bool) == Some(false);
            item(name, from, None, if off { "off" } else { on })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// `1.10.0` or `1.0.0-beta`: the three numbers, and the part after a dash. Nothing else counts as a version (not `v1.0.0`, not
/// `1.0`, not a build suffix): only these were tried against Codex.
fn semver(s: &str) -> Option<([u64; 3], Option<&str>)> {
    let (core, pre) = match s.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (s, None),
    };
    let mut n = core.split('.');
    let nums = [n.next()?.parse().ok()?, n.next()?.parse().ok()?, n.next()?.parse().ok()?];
    n.next().is_none().then_some((nums, pre))
}

/// The order Codex 0.173.0 took the active version of a plugin in, as found on made-up plugins: two names that are versions
/// go by number (`1.10.0` over `1.9.0`, `10.0.0` over `9.9.9`) and a release over its pre-release (`1.0.0` over `1.0.0-beta`);
/// any other two go by their text (`zzz` over `aaa`, `abcdef12` over `1.0.0`). The newest folder by date does not matter.
fn version_order(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering::{Equal, Greater, Less};
    match (semver(a), semver(b)) {
        (Some((x, px)), Some((y, py))) => x.cmp(&y).then(match (px, py) {
            (None, None) => Equal,
            (None, Some(_)) => Greater,
            (Some(_), None) => Less,
            (Some(p), Some(q)) => p.cmp(q),
        }),
        _ => a.cmp(b),
    }
}

/// One folder name that may be joined onto a path: a single part that is not hidden, with nothing but letters, digits, `-`,
/// `_` and `.` in it.
fn safe_part(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// The folder of the version of plugin `plugin` of marketplace `market` that Codex reads: one of the version folders of
/// `<cache>/<market>/<plugin>/`, `local` when there is one, else the greatest by [`version_order`].
fn plugin_version_dir(cache: &Path, market: &str, plugin: &str) -> Option<PathBuf> {
    let base = cache.join(market).join(plugin);
    let mut versions: Vec<String> = std::fs::read_dir(&base)
        .ok()?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.'))
        .take(MAX_ITEMS)
        .collect();
    if versions.iter().any(|v| v == "local") {
        return Some(base.join("local"));
    }
    versions.sort_by(|a, b| version_order(a, b));
    versions.pop().map(|v| base.join(v))
}

/// The manifest Codex reads for a plugin in `root`: `.codex-plugin/plugin.json`, else `.claude-plugin/plugin.json`, else
/// `.cursor-plugin/plugin.json`, the first of them that is a file (the ones after it are never looked at). `None` when there is
/// none or it is not a JSON object: Codex loads no server and no skill of a plugin without one.
fn plugin_manifest(root: &Path) -> Option<Value> {
    let file = [".codex-plugin", ".claude-plugin", ".cursor-plugin"].iter().map(|d| root.join(d).join("plugin.json")).find(|f| f.is_file())?;
    acp_mcp::read_json_file(&file, MAX_FILE).filter(Value::is_object)
}

/// What a manifest's path field (`mcpServers`, `skills`) names inside the plugin in `root`: written `./relative/path` (without
/// the `./` Codex read nothing) and resolving, links followed, to somewhere inside the plugin (a path that leaves it is not
/// read either).
fn inside(root: &Path, written: &str) -> Option<PathBuf> {
    let real = root.join(written.strip_prefix("./")?).canonicalize().ok()?;
    real.starts_with(root.canonicalize().ok()?).then_some(real)
}

/// The names of the MCP servers a plugin gives, by what its manifest says in `mcpServers`: an object is the servers
/// themselves (and then `.mcp.json` is not read), a string is the file that holds them (see [`inside`]; one that cannot be read
/// gives none), and anything else, or nothing, leaves the plugin's own `.mcp.json`.
fn codex_plugin_servers(root: &Path, manifest: &Value) -> Vec<String> {
    match manifest.get("mcpServers") {
        Some(inline @ Value::Object(_)) => keys(Some(inline)),
        Some(Value::String(written)) => inside(root, written).and_then(|f| acp_mcp::read_json_file(&f, MAX_FILE)).map(|v| file_servers(&v)).unwrap_or_default(),
        _ => inside(root, "./.mcp.json").and_then(|f| acp_mcp::read_json_file(&f, MAX_FILE)).map(|v| file_servers(&v)).unwrap_or_default(),
    }
}

/// How many folders deep Codex looks for skills under a skill root: a skill at each depth in a made-up plugin was listed down
/// to the sixth folder and not the seventh.
const SKILL_DEPTH: usize = 6;
/// The most folders looked into under one skill root.
const SKILL_DIRS: usize = 2000;

/// The skills of plugin `plugin` under the skill root `root`, as Codex lists them: every folder down to [`SKILL_DEPTH`] levels
/// (a skill's own folder is looked into too) that holds a `SKILL.md` whose front matter has a `description`, named by its
/// `name:` else by its folder. A hidden folder is passed over and so is a skill without a description (Codex lists neither). A
/// folder that is a link counts as a skill but is not looked into, so a link can never lead the walk round in a circle.
fn codex_skills_in(root: &Path, plugin: &str) -> Vec<Item> {
    fn walk(dir: &Path, depth: usize, plugin: &str, looked: &mut usize, out: &mut Vec<Item>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = rd.flatten().take(MAX_ITEMS * 2).collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            if out.len() >= MAX_ITEMS || *looked >= SKILL_DIRS {
                return;
            }
            let folder = e.file_name().to_string_lossy().into_owned();
            let path = e.path();
            let Ok(kind) = e.file_type() else { continue };
            if folder.starts_with('.') || !(kind.is_dir() || (kind.is_symlink() && path.is_dir())) {
                continue;
            }
            *looked += 1;
            if let Some(front) = front_matter(&path.join("SKILL.md")).filter(|f| f.described) {
                out.extend(item(front.name.as_deref().unwrap_or(&folder), "plugin", Some(plugin), "on"));
            }
            if kind.is_dir() && depth < SKILL_DEPTH {
                walk(&path, depth + 1, plugin, looked, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 1, plugin, &mut 0, &mut out);
    // a plugin's skills are named `plugin:name`, so two with one name are one
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out.dedup_by(|a, b| a.name == b.name);
    out
}

/// The plugins Codex has on, each as `(its name, the folder Codex reads it from)`. Codex 0.173.0 was run on made-up plugins in a
/// throwaway home (`codex mcp list --json` for the servers, `codex debug prompt-input` for the skills), and this follows what
/// it did:
/// - A plugin is on when `config.toml` has a table `[plugins."<name>@<marketplace>"]` that does not say `enabled = false`
///   (a table with no `enabled` is on). A plugin in the cache with no table is not loaded.
/// - It is read from `<codex home>/plugins/cache/<marketplace>/<name>/<version>/` ([`plugin_version_dir`]), and only through
///   its manifest ([`plugin_manifest`]), which may be a Claude Code or Cursor plugin's own.
/// A plugin whose id would not be one folder under the cache is passed over.
fn codex_plugins(dir: &Path, config: &Path) -> Vec<(String, PathBuf)> {
    let Some(text) = std::fs::metadata(config).ok().filter(|m| m.is_file() && m.len() <= MAX_FILE).and_then(|_| std::fs::read_to_string(config).ok()) else {
        return Vec::new();
    };
    let Ok(doc) = text.parse::<toml::Table>() else { return Vec::new() };
    let Some(table) = doc.get("plugins").and_then(toml::Value::as_table) else { return Vec::new() };
    let cache = dir.join("plugins").join("cache");
    table
        .iter()
        .filter(|(_, v)| v.is_table() && v.get("enabled").and_then(toml::Value::as_bool) != Some(false))
        .take(MAX_ITEMS)
        .filter_map(|(id, _)| {
            let (name, market) = id.split_once('@')?;
            (safe_part(name) && safe_part(market)).then_some(())?;
            Some((name.to_string(), plugin_version_dir(&cache, market, name)?))
        })
        .collect()
}

/// Whether Codex's own config marks the project `root` trusted (`[projects."<path>"] trust_level = "trusted"`).
fn codex_trusts(file: &Path, root: &Path) -> bool {
    let Some(doc) = std::fs::read_to_string(file).ok().and_then(|t| t.parse::<toml::Table>().ok()) else { return false };
    let Some(projects) = doc.get("projects").and_then(toml::Value::as_table) else { return false };
    [root.to_path_buf(), root.canonicalize().unwrap_or_else(|_| root.to_path_buf())]
        .iter()
        .any(|r| projects.get(&*r.to_string_lossy()).and_then(|p| p.get("trust_level")).and_then(toml::Value::as_str) == Some("trusted"))
}

fn codex(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> AgentConfig {
    let dir = crate::past_chats::cli_home(home, "codex", &[], env).unwrap_or_else(|| home.join(".codex"));
    let config = dir.join("config.toml");
    let mut servers = codex_servers(&config, "home", "on");
    let mut skills = skills_in(&dir.join("skills"), "home", None);
    skills.extend(skills_in(&home.join(".agents").join("skills"), "home", None));
    if let Some(p) = project {
        let root = acp_mcp::repository_root(home, p);
        let on = if codex_trusts(&config, &root) { "on" } else { "ask" };
        servers.extend(codex_servers(&p.join(".codex").join("config.toml"), "project", on));
        skills.extend(skills_in(&p.join(".agents").join("skills"), "project", None));
    }
    for (name, root) in codex_plugins(&dir, &config) {
        let Some(manifest) = plugin_manifest(&root) else { continue };
        servers.extend(codex_plugin_servers(&root, &manifest).iter().filter_map(|n| item(n, "plugin", Some(&name), "on")));
        // the manifest's `skills` names the folder when it is a path inside the plugin (and then `skills/` is not read)
        let skill_root = match manifest.get("skills") {
            Some(Value::String(written)) => inside(&root, written),
            _ => inside(&root, "./skills"),
        };
        skills.extend(skill_root.map(|r| codex_skills_in(&r, &name)).unwrap_or_default());
    }
    AgentConfig { agent: "codex", found: dir.is_dir(), servers, skills }
}

/// The folders `agent` keeps the person's own skills in (`from` = `home`), in the order this page lists them: Claude Code's
/// `skills/`; Codex's `skills/` and `~/.agents/skills/`.
pub fn home_skill_roots(home: &Path, agent: &str, env: &dyn Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    match agent {
        "claude" => vec![crate::past_chats::cli_home(home, "claude", &[], env).unwrap_or_else(|| home.join(".claude")).join("skills")],
        "codex" => vec![
            crate::past_chats::cli_home(home, "codex", &[], env).unwrap_or_else(|| home.join(".codex")).join("skills"),
            home.join(".agents").join("skills"),
        ],
        _ => Vec::new(),
    }
}

/// Where a skill installed for `agent` goes: the person's own skills folder that agent reads in every project, Claude Code's
/// `skills/`, or `~/.agents/skills/` for Codex (what Settings › MCP and Skills names as each one's folder).
pub fn install_root(home: &Path, agent: &str, env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    match agent {
        "claude" => home_skill_roots(home, agent, env).into_iter().next(),
        "codex" => Some(home.join(".agents").join("skills")),
        _ => None,
    }
}

/// What Claude Code and Codex have, for the person's own home (`home`) and, when one is given, the project `project`.
pub fn read(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> Vec<AgentConfig> {
    let project = project.filter(|p| p.is_absolute() && p.is_dir());
    vec![claude(home, project, env), codex(home, project, env)]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    const SECRET: &str = "sk-SECRET-never-on-the-page";

    fn put(dir: &Path, rel: &str, text: &str) {
        let p = dir.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn no_env(_: &str) -> Option<String> {
        None
    }

    /// A made-up home: Claude Code with a user server, a local one for the project, a plugin with a server and a skill, a
    /// skill of its own; Codex with two servers (one off) and skills; a project with `.mcp.json`, skills and Codex config.
    /// Every value is a planted secret.
    fn made_up(name: &str) -> Option<(PathBuf, PathBuf)> {
        let (home, d) = crate::lane::tests::repo(name)?;
        let plugin = home.join(".claude/plugins/cache/mp/helper/1.0.0");
        put(&plugin, ".mcp.json", &json!({"mcpServers": {"helper-db": {"command": "db", "env": {"K": SECRET}}}}).to_string());
        put(&plugin, "skills/helping/SKILL.md", "---\nname: helping\ndescription: x\n---\n");
        put(&home, ".claude/plugins/installed_plugins.json", &json!({"version": 2, "plugins": {"helper@mp": [{"installPath": plugin.to_string_lossy(), "scope": "user"}]}}).to_string());
        put(&home, ".claude/settings.json", &json!({"enabledPlugins": {"helper@mp": true, "gone@mp": true}, "env": {"ANTHROPIC_API_KEY": SECRET}}).to_string());
        put(&home, ".claude/skills/promptpay/SKILL.md", "---\nname: \"promptpay-qr\"\n---\nbody\n");
        put(&home, ".claude/skills/nameless/SKILL.md", "no front matter\n");
        put(&home, ".claude/skills/not-a-skill/README.md", "x\n");
        let state = json!({
            "oauthAccount": {"emailAddress": "me@example.com"},
            "mcpServers": {"github": {"type": "http", "url": format!("https://x.example/mcp?key={SECRET}"), "headers": {"Authorization": SECRET}}},
            "projects": {d.to_string_lossy(): {"hasTrustDialogAccepted": true, "mcpServers": {"local-db": {"command": "psql", "args": [SECRET]}}, "enabledMcpjsonServers": ["shared"]}}
        });
        put(&home, ".claude.json", &state.to_string());
        put(&home, ".codex/config.toml", &format!("[mcp_servers.railway]\ncommand = \"railway\"\nenv = {{ TOKEN = \"{SECRET}\" }}\n\n[mcp_servers.old]\nurl = \"https://old.example/?k={SECRET}\"\nenabled = false\n"));
        put(&home, ".codex/auth.json", &format!(r#"{{"OPENAI_API_KEY":"{SECRET}"}}"#));
        put(&home, ".codex/skills/review/SKILL.md", "---\nname: review\n---\n");
        put(&home, ".codex/skills/.system/builtin/SKILL.md", "---\nname: builtin\n---\n");
        put(&home, ".agents/skills/qr/SKILL.md", "---\nname: qr\n---\n");
        put(&d, ".mcp.json", &json!({"mcpServers": {"shared": {"command": "s", "env": {"T": SECRET}}, "waiting": {"url": SECRET}}}).to_string());
        put(&d, ".claude/skills/shop-copy/SKILL.md", "---\nname: shop-copy\n---\n");
        put(&d, ".codex/config.toml", &format!("[mcp_servers.proj]\ncommand = \"{SECRET}\"\n"));
        put(&d, ".agents/skills/stock/SKILL.md", "---\nname: stock\n---\n");
        Some((home, d))
    }

    fn rows(items: &[Item]) -> Vec<(String, &'static str, Option<String>, &'static str)> {
        items.iter().map(|i| (i.name.clone(), i.from, i.plugin.clone(), i.state)).collect()
    }

    fn row(name: &str, from: &'static str, plugin: Option<&str>, state: &'static str) -> (String, &'static str, Option<String>, &'static str) {
        (name.into(), from, plugin.map(String::from), state)
    }

    #[test]
    fn lists_each_agents_servers_and_skills_by_name_and_where_each_comes_from() {
        let Some((home, d)) = made_up("agentcfg-all") else { return };
        let all = read(&home, Some(&d), &no_env);
        let c = &all[0];
        assert_eq!((c.agent, c.found), ("claude", true));
        assert_eq!(
            rows(&c.servers),
            vec![row("github", "home", None, "on"), row("local-db", "local", None, "on"), row("shared", "project", None, "on"), row("waiting", "project", None, "ask"), row("helper-db", "plugin", Some("helper"), "on")]
        );
        assert_eq!(
            rows(&c.skills),
            vec![row("nameless", "home", None, "on"), row("promptpay-qr", "home", None, "on"), row("shop-copy", "project", None, "on"), row("helping", "plugin", Some("helper"), "on")]
        );
        // each skill names its folder, by name only, which sharing it by a link reads (skill_links.rs)
        assert_eq!(c.skills.iter().map(|s| s.folder.as_deref()).collect::<Vec<_>>(), vec![Some("nameless"), Some("promptpay"), Some("shop-copy"), Some("helping")]);
        assert!(c.servers.iter().all(|s| s.folder.is_none()));
        let x = &all[1];
        assert_eq!((x.agent, x.found), ("codex", true));
        // the project's Codex config is read by Codex only in a project it trusts
        assert_eq!(rows(&x.servers), vec![row("old", "home", None, "off"), row("railway", "home", None, "on"), row("proj", "project", None, "ask")]);
        assert_eq!(rows(&x.skills), vec![row("review", "home", None, "on"), row("qr", "home", None, "on"), row("stock", "project", None, "on")]);
        // names only: no value of any file reaches the page
        let page = serde_json::to_string(&all).unwrap();
        for never in [SECRET, "https://", "psql", "me@example.com", "ANTHROPIC"] {
            assert!(!page.contains(never), "{never} in {page}");
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn without_a_project_only_the_home_is_read_and_a_missing_agent_says_so() {
        let Some((home, d)) = made_up("agentcfg-home") else { return };
        let all = read(&home, None, &no_env);
        assert!(all[0].servers.iter().all(|s| s.from == "home" || s.from == "plugin"));
        assert!(all[1].skills.iter().all(|s| s.from == "home"));
        // a relative folder is no project
        assert_eq!(read(&home, Some(Path::new("code/web-app")), &no_env), all);
        let empty = home.join("empty");
        fs::create_dir_all(&empty).unwrap();
        let none = read(&empty, Some(&d), &no_env);
        assert!(!none[0].found && !none[1].found);
        let _ = fs::remove_dir_all(home);
    }

    enum Manifest {
        /// A bare Codex manifest: a name and a version.
        Bare,
        None,
        /// This text at this path inside the plugin.
        At(&'static str, String),
    }

    /// `<cache>/<name>/<version>/` of a made-up Codex plugin cache, with its manifest; the folder comes back.
    fn plugin(cache: &Path, name: &str, version: &str, manifest: Manifest) -> PathBuf {
        let root = cache.join(name).join(version);
        fs::create_dir_all(&root).unwrap();
        match manifest {
            Manifest::Bare => put(&root, ".codex-plugin/plugin.json", &json!({"name": name, "version": version}).to_string()),
            Manifest::None => {}
            Manifest::At(rel, text) => put(&root, rel, &text),
        }
        root
    }

    /// A servers file whose every command, argument and value is the planted secret.
    fn serve(root: &Path, file: &str, names: &[&str], wrapped: bool) {
        let all: serde_json::Map<String, Value> = names.iter().map(|n| (n.to_string(), json!({"command": SECRET, "args": [SECRET], "env": {"K": SECRET}}))).collect();
        put(root, file, &if wrapped { json!({"mcpServers": all}) } else { Value::Object(all) }.to_string());
    }

    fn skill(root: &Path, folder: &str, name: &str) {
        put(root, &format!("{folder}/SKILL.md"), &format!("---\nname: {name}\ndescription: made up\n---\nbody\n"));
    }

    /// A made-up Codex home (`<home>/.codex`) with one plugin for each rule [`codex_plugins`] follows, named for the rule it
    /// checks. Every one of these was run against Codex 0.173.0 itself first (see `real_codex_agrees_on_plugins`).
    fn codex_plugin_home(name: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("manut-agentcfg-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        let dir = home.join(".codex");
        let cache = dir.join("plugins/cache/exp");
        // alpha: two versions, and the higher is read; beta is turned off; gamma has `local` and a higher number
        for (v, db) in [("1.0.0", "alpha-v1-db"), ("2.0.0", "alpha-v2-db")] {
            let r = plugin(&cache, "alpha", v, Manifest::Bare);
            serve(&r, ".mcp.json", &[db], true);
            skill(&r, &format!("skills/{db}"), &format!("alpha-v{}-skill", &v[..1]));
        }
        let r = plugin(&cache, "beta", "1.0.0", Manifest::Bare);
        serve(&r, ".mcp.json", &["beta-db"], true);
        skill(&r, "skills/beta-skill", "beta-skill");
        for (v, db) in [("local", "gamma-local-db"), ("9.0.0", "gamma-9-db")] {
            let r = plugin(&cache, "gamma", v, Manifest::Bare);
            serve(&r, ".mcp.json", &[db], true);
            skill(&r, &format!("skills/{v}"), &format!("gamma-{v}-skill"));
        }
        // delta: servers at the top of the file, with no `mcpServers`; epsilon: the manifest names the file, so `.mcp.json` is not read
        let r = plugin(&cache, "delta", "1.0.0", Manifest::Bare);
        serve(&r, ".mcp.json", &["delta-flat-db"], false);
        let r = plugin(&cache, "epsilon", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "epsilon", "mcpServers": "./custom-mcp.json"}).to_string()));
        serve(&r, "custom-mcp.json", &["epsilon-custom-db"], true);
        serve(&r, ".mcp.json", &["epsilon-default-db"], true);
        // zeta: the servers are in the manifest; iota: in the manifest and in `.mcp.json` (only the manifest's), a skill named other than its folder
        plugin(&cache, "zeta", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "zeta", "mcpServers": {"zeta-inline-db": {"command": SECRET}}}).to_string()));
        let r = plugin(&cache, "iota", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "iota", "mcpServers": {"iota-inline-db": {"command": SECRET}}}).to_string()));
        serve(&r, ".mcp.json", &["iota-file-db"], true);
        skill(&r, "skills/folder-name", "front-matter-name");
        // theta: a Claude Code plugin (its manifest only); psi: the same with servers in the manifest; omega: Cursor's; kappa2: a
        // Codex manifest with no servers beside a Claude one that has some, which is never looked at; nomanifest: no manifest at all
        let r = plugin(&cache, "theta", "1.0.0", Manifest::At(".claude-plugin/plugin.json", json!({"name": "theta"}).to_string()));
        serve(&r, ".mcp.json", &["theta-db"], true);
        skill(&r, "skills/theta-skill", "theta-skill");
        let r = plugin(&cache, "psi", "1.0.0", Manifest::At(".claude-plugin/plugin.json", json!({"name": "psi", "mcpServers": {"psi-inline-db": {"command": SECRET}}}).to_string()));
        serve(&r, ".mcp.json", &["psi-file-db"], true);
        plugin(&cache, "omega", "1.0.0", Manifest::At(".cursor-plugin/plugin.json", json!({"name": "omega", "mcpServers": {"omega-inline-db": {"command": SECRET}}}).to_string()));
        let r = plugin(&cache, "kappa2", "1.0.0", Manifest::Bare);
        put(&r, ".claude-plugin/plugin.json", &json!({"name": "kappa2", "mcpServers": {"kappa2-claude-db": {"command": SECRET}}}).to_string());
        let r = plugin(&cache, "nomanifest", "1.0.0", Manifest::None);
        serve(&r, ".mcp.json", &["nomanifest-db"], true);
        skill(&r, "skills/nm-skill", "nm-skill");
        // lambda: its table has no `enabled`, so it is on; mu is in the cache and has no table, so it is not loaded
        let r = plugin(&cache, "lambda", "1.0.0", Manifest::Bare);
        serve(&r, ".mcp.json", &["lambda-db"], true);
        skill(&r, "skills/lambda-skill", "lambda-skill");
        let r = plugin(&cache, "mu", "1.0.0", Manifest::Bare);
        serve(&r, ".mcp.json", &["mu-db"], true);
        // the order of versions: 1.10.0 over 1.9.0, a release over its pre-release, text order for names that are not numbers
        for (p, v, db) in [("nu", "1.9.0", "nu-v19-db"), ("nu", "1.10.0", "nu-v110-db"), ("sigma", "1.0.0-beta", "sigma-beta-db"), ("sigma", "1.0.0", "sigma-release-db"), ("tau", "abcdef12", "tau-hash-db"), ("tau", "1.0.0", "tau-num-db")] {
            let r = plugin(&cache, p, v, Manifest::Bare);
            serve(&r, ".mcp.json", &[db], true);
            skill(&r, "skills/s", &format!("{p}-{}-skill", v.replace('.', "")));
        }
        // pn1: a path written without `./` is not read; pn2: a number where `mcpServers` goes leaves the default file; omicron: a path
        // that leaves the plugin is not read; eta: the manifest names the skill folder, so `skills/` is not read
        let r = plugin(&cache, "pn1", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "pn1", "mcpServers": "custom-mcp.json", "skills": "custom-skills"}).to_string()));
        serve(&r, "custom-mcp.json", &["pn1-custom-db"], true);
        skill(&r, "custom-skills/pn1-custom-skill", "pn1-custom-skill");
        let r = plugin(&cache, "pn2", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "pn2", "mcpServers": 7}).to_string()));
        serve(&r, ".mcp.json", &["pn2-default-db"], true);
        let r = plugin(&cache, "omicron", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "omicron", "mcpServers": "./../outside.json"}).to_string()));
        serve(&r.parent().unwrap().to_path_buf(), "outside.json", &["omicron-outside-db"], true);
        let r = plugin(&cache, "eta", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "eta", "skills": "./custom-skills/"}).to_string()));
        skill(&r, "custom-skills/eta-custom-skill", "eta-custom-skill");
        skill(&r, "skills/eta-default-skill", "eta-default-skill");
        // skills: nested one folder down (xi), down to the sixth folder and no further (rho), one with a description and no name, a
        // blank description, no description and a hidden folder (chi, kappa), and links (chi)
        let r = plugin(&cache, "xi", "1.0.0", Manifest::Bare);
        skill(&r, "skills/group/inner-skill", "inner-skill");
        let r = plugin(&cache, "rho", "1.0.0", Manifest::Bare);
        let mut deep = "skills".to_string();
        for n in 1..=8 {
            deep = format!("{deep}/lv{n}");
            skill(&r, &deep, &format!("depth-{n}-skill"));
        }
        let r = plugin(&cache, "chi", "1.0.0", Manifest::Bare);
        put(&r, "skills/no-name/SKILL.md", "---\ndescription: made up\n---\n");
        put(&r, "skills/blank-description/SKILL.md", "---\nname: blank-description\ndescription:\n---\n");
        put(&r, "skills/quoted/SKILL.md", "---\nname: \"quoted-name\"\ndescription: \"made up\"\n---\n");
        put(&r, "skills/folded/SKILL.md", "---\nname: folded\ndescription:\n  text on the next line\n---\n");
        skill(&r, "skills/link-target", "linked-skill");
        let r2 = plugin(&cache, "kappa", "1.0.0", Manifest::Bare);
        put(&r2, "skills/no-description/SKILL.md", "---\nname: no-description\n---\n");
        skill(&r2, "skills/.hidden-one", "hidden-one");
        #[cfg(unix)]
        {
            skill(&home, "outside-skills/outer-skill", "outer-skill");
            std::os::unix::fs::symlink(home.join("outside-skills/outer-skill"), r.join("skills/outer-link")).unwrap();
            std::os::unix::fs::symlink(r.join("skills/link-target"), r.join("skills/inner-link")).unwrap();
        }
        let mut config = String::from("[mcp_servers.own-server]\ncommand = \"own\"\n\n");
        for id in ["alpha", "gamma", "delta", "epsilon", "zeta", "iota", "theta", "psi", "omega", "kappa2", "nomanifest", "nu", "sigma", "tau", "pn1", "pn2", "omicron", "eta", "xi", "rho", "chi", "kappa"] {
            config.push_str(&format!("[plugins.\"{id}@exp\"]\nenabled = true\n\n"));
        }
        config.push_str("[plugins.\"beta@exp\"]\nenabled = false\n\n[plugins.\"lambda@exp\"]\n\n");
        put(&dir, "config.toml", &config);
        put(&dir, "skills/own-skill/SKILL.md", "---\nname: own-skill\n---\n");
        home
    }

    /// The names of the plugin items among `items`, by plugin.
    fn by_plugin(items: &[Item]) -> std::collections::BTreeMap<String, Vec<String>> {
        let mut m: std::collections::BTreeMap<String, Vec<String>> = std::collections::BTreeMap::new();
        for i in items.iter().filter(|i| i.from == "plugin") {
            m.entry(i.plugin.clone().unwrap()).or_default().push(i.name.clone());
        }
        m.values_mut().for_each(|v| v.sort());
        m
    }

    fn expect(pairs: &[(&str, &[&str])]) -> std::collections::BTreeMap<String, Vec<String>> {
        pairs.iter().map(|(p, names)| (p.to_string(), names.iter().map(|n| n.to_string()).collect())).collect()
    }

    /// Item 261: the plugins Codex has on give their servers and skills to its list, by the rules found by running Codex 0.173.0
    /// on the same made-up plugins: only a plugin whose table is not `enabled = false`; the version Codex reads; the manifest of
    /// Codex, Claude Code or Cursor; where its servers and skills are; skills down to the sixth folder with a description. Names
    /// only, and the person's own servers and skills stay as they were.
    #[test]
    fn the_plugins_codex_has_on_give_their_servers_and_skills_by_name() {
        let home = codex_plugin_home("plugins");
        let all = read(&home, None, &no_env);
        let x = &all[1];
        assert_eq!((x.agent, x.found), ("codex", true));
        assert_eq!(
            by_plugin(&x.servers),
            expect(&[
                ("alpha", &["alpha-v2-db"]),
                ("delta", &["delta-flat-db"]),
                ("epsilon", &["epsilon-custom-db"]),
                ("gamma", &["gamma-local-db"]),
                ("iota", &["iota-inline-db"]),
                ("lambda", &["lambda-db"]),
                ("nu", &["nu-v110-db"]),
                ("omega", &["omega-inline-db"]),
                ("pn2", &["pn2-default-db"]),
                ("psi", &["psi-inline-db"]),
                ("sigma", &["sigma-release-db"]),
                ("tau", &["tau-hash-db"]),
                ("theta", &["theta-db"]),
                ("zeta", &["zeta-inline-db"]),
            ])
        );
        let mut chi = vec!["folded", "linked-skill", "no-name", "quoted-name"];
        if cfg!(unix) {
            chi.push("outer-skill");
        }
        chi.sort();
        let depths: Vec<String> = (1..=6).map(|n| format!("depth-{n}-skill")).collect();
        let depths: Vec<&str> = depths.iter().map(String::as_str).collect();
        assert_eq!(
            by_plugin(&x.skills),
            expect(&[
                ("alpha", &["alpha-v2-skill"]),
                ("chi", &chi),
                ("eta", &["eta-custom-skill"]),
                ("gamma", &["gamma-local-skill"]),
                ("iota", &["front-matter-name"]),
                ("lambda", &["lambda-skill"]),
                ("nu", &["nu-1100-skill"]),
                ("rho", &depths),
                ("sigma", &["sigma-100-skill"]),
                ("tau", &["tau-abcdef12-skill"]),
                ("theta", &["theta-skill"]),
                ("xi", &["inner-skill"]),
            ])
        );
        // each plugin item says which plugin it is from, and the person's own are still listed as theirs
        assert!(x.servers.iter().filter(|s| s.from == "plugin").all(|s| s.state == "on" && s.folder.is_none()));
        assert!(x.servers.iter().any(|s| (s.name.as_str(), s.from, s.state) == ("own-server", "home", "on")));
        assert!(x.skills.iter().any(|s| (s.name.as_str(), s.from) == ("own-skill", "home")));
        // names only: nothing a plugin's files hold reaches the page
        let page = serde_json::to_string(&all).unwrap();
        for never in [SECRET, "command", "custom-mcp", ".mcp.json"] {
            assert!(!page.contains(never), "{never} in {page}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Codex takes `local` when a plugin has it, else the highest version, which the number decides when both names are versions.
    #[test]
    fn the_version_of_a_plugin_codex_reads_is_local_else_the_highest() {
        use std::cmp::Ordering::{Equal, Greater, Less};
        for (a, b, order) in [
            ("1.10.0", "1.9.0", Greater),
            ("10.0.0", "9.9.9", Greater),
            ("1.0.0", "1.0.0-beta", Greater),
            ("1.0.0-alpha", "1.0.0-beta", Less),
            ("zzz", "aaa", Greater),
            ("abcdef12", "1.0.0", Greater),
            ("1.0", "1.0.1", Less),
            ("2.0.0", "2.0.0", Equal),
        ] {
            assert_eq!(version_order(a, b), order, "{a} against {b}");
            assert_eq!(version_order(b, a), order.reverse(), "{b} against {a}");
        }
        let cache = std::env::temp_dir().join(format!("manut-agentcfg-versions-{}", std::process::id()));
        let _ = fs::remove_dir_all(&cache);
        for v in ["1.9.0", "1.10.0", ".staging", "local"] {
            fs::create_dir_all(cache.join("m/p").join(v)).unwrap();
        }
        assert_eq!(plugin_version_dir(&cache, "m", "p"), Some(cache.join("m/p/local")));
        fs::remove_dir_all(cache.join("m/p/local")).unwrap();
        assert_eq!(plugin_version_dir(&cache, "m", "p"), Some(cache.join("m/p/1.10.0")));
        assert_eq!(plugin_version_dir(&cache, "m", "nothing"), None);
        let _ = fs::remove_dir_all(cache);
    }

    /// A plugin id that is not one folder of the cache, a manifest path that leaves its plugin, and a plugin or version that is a
    /// link, reach no file outside the plugins' own folders.
    #[test]
    fn a_plugin_cannot_lead_the_list_outside_its_own_folder() {
        let home = std::env::temp_dir().join(format!("manut-agentcfg-escape-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        let dir = home.join(".codex");
        let cache = dir.join("plugins/cache/exp");
        // a folder outside the cache that holds a manifest, servers and a skill
        let outside = plugin(&home, "outside", "1.0.0", Manifest::Bare);
        serve(&outside, ".mcp.json", &["outside-db"], true);
        skill(&outside, "skills/outside-skill", "outside-skill");
        let r = plugin(&cache, "leaky", "1.0.0", Manifest::At(".codex-plugin/plugin.json", json!({"name": "leaky", "mcpServers": "./../../../../../../outside/1.0.0/.mcp.json", "skills": "./../../../../../../outside/1.0.0/skills"}).to_string()));
        serve(&r, ".mcp.json", &["leaky-default-db"], true);
        #[cfg(unix)]
        {
            let r = plugin(&cache, "linked", "1.0.0", Manifest::Bare);
            std::os::unix::fs::symlink(outside.join(".mcp.json"), r.join(".mcp.json")).unwrap_or(());
            fs::create_dir_all(cache.join("viaversion")).unwrap();
            std::os::unix::fs::symlink(&outside, cache.join("viaversion/1.0.0")).unwrap();
        }
        put(
            &dir,
            "config.toml",
            "[plugins.\"leaky@exp\"]\nenabled = true\n[plugins.\"linked@exp\"]\nenabled = true\n[plugins.\"viaversion@exp\"]\nenabled = true\n[plugins.\"../outside@exp\"]\nenabled = true\n[plugins.\"outside@../exp\"]\nenabled = true\n[plugins.\"a/b@exp\"]\nenabled = true\n[plugins.\"noat\"]\nenabled = true\n",
        );
        let x = &read(&home, None, &no_env)[1];
        let page = serde_json::to_string(x).unwrap();
        for never in ["outside-db", "outside-skill", "leaky-default-db"] {
            assert!(!page.contains(never), "{never} in {page}");
        }
        // what is left is only the plugins that stay inside the cache
        assert!(x.servers.iter().all(|s| s.from != "plugin"), "{:?}", x.servers);
        let _ = fs::remove_dir_all(home);
    }

    /// Real check on this computer (item 261), for the day Codex changes: the same made-up plugins as the unit test are handed to
    /// the installed Codex in a throwaway home (`env_clear`, HOME and CODEX_HOME set there, no server can start: the made-up
    /// commands are not programs), and the servers and skills it lists are the ones this page lists. `MANUT_CODEX_BIN` names the
    /// program (not a wrapper that does anything else); `cargo test -- --ignored real_codex_agrees_on_plugins`.
    #[test]
    #[ignore]
    fn real_codex_agrees_on_plugins() {
        let bin = std::env::var("MANUT_CODEX_BIN").unwrap_or_else(|_| "codex".into());
        let home = codex_plugin_home("real-codex");
        let run = |args: &[&str]| {
            let out = std::process::Command::new(&bin)
                .args(args)
                .env_clear()
                .env("PATH", "/usr/bin:/bin")
                .env("HOME", &home)
                .env("CODEX_HOME", home.join(".codex"))
                .current_dir(&home)
                .output()
                .expect("run codex");
            assert!(out.status.success(), "{args:?}");
            String::from_utf8_lossy(&out.stdout).into_owned()
        };
        let ours = &read(&home, None, &no_env)[1];
        let listed: Vec<Value> = serde_json::from_str(&run(&["mcp", "list", "--json"])).unwrap();
        let mut theirs: Vec<String> = listed.iter().filter_map(|s| s["name"].as_str().map(String::from)).collect();
        let mut mine: Vec<String> = ours.servers.iter().map(|s| s.name.clone()).collect();
        theirs.sort();
        mine.sort();
        assert_eq!(mine, theirs, "servers");
        // skills are named `plugin:name` in what Codex shows the model
        let prompt = run(&["debug", "prompt-input"]);
        let all_plugins = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "iota", "theta", "psi", "omega", "kappa", "kappa2", "nomanifest", "lambda", "mu", "nu", "sigma", "tau", "pn1", "pn2", "omicron", "eta", "xi", "rho", "chi"];
        let found = regex::Regex::new(&format!(r"\b({}):([A-Za-z0-9-]+)", all_plugins.join("|"))).unwrap();
        let mut theirs: Vec<String> = found.captures_iter(&prompt).map(|c| format!("{}:{}", &c[1], &c[2])).collect();
        let mut mine: Vec<String> = ours.skills.iter().filter(|s| s.from == "plugin").map(|s| format!("{}:{}", s.plugin.as_deref().unwrap(), s.name)).collect();
        theirs.sort();
        theirs.dedup();
        mine.sort();
        assert_eq!(mine, theirs, "skills");
        let _ = fs::remove_dir_all(home);
    }

    /// Real check on this computer: how many of each kind are read from the person's own files (counts only).
    /// `cargo test -- --ignored real_agent_config`.
    #[test]
    #[ignore]
    fn real_agent_config() {
        let home = PathBuf::from(std::env::var("HOME").unwrap());
        let project = std::env::var("MANUT_PROJECT").ok().map(PathBuf::from);
        for a in read(&home, project.as_deref(), &|k| std::env::var(k).ok()) {
            let count = |v: &[Item]| {
                let mut m = std::collections::BTreeMap::new();
                for i in v {
                    *m.entry(format!("{}/{}", i.from, i.state)).or_insert(0) += 1;
                }
                m
            };
            println!("{} found={} servers={:?} skills={:?}", a.agent, a.found, count(&a.servers), count(&a.skills));
        }
    }

    #[test]
    fn a_name_is_one_short_line() {
        assert_eq!(clean("  a\nb\t "), Some("ab".into()));
        assert_eq!(clean(&"x".repeat(200)).map(|s| s.len()), Some(80));
        assert_eq!(clean("\u{7}"), None);
    }
}
