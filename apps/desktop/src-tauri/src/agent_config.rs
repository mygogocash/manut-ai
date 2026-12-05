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

/// The front matter of a `SKILL.md`, or `None` when the file has none (its first line is not `---`) or cannot be read. A
/// `SKILL.md` that is not a regular file is not opened (a named pipe with no writer would make the open wait for ever, and every
/// caller reads through here); a link to a regular file is read, since `metadata` follows links.
fn front_matter(file: &Path) -> Option<Front> {
    use std::io::Read;
    if !std::fs::metadata(file).map(|m| m.is_file()).unwrap_or(false) {
        return None;
    }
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

/// The order Codex 0.173.0 puts two version folders of a plugin in, as found on made-up plugins (`real_codex_agrees_on_plugins`
/// repeats them): two names that both parse as semantic versions go by semantic-version precedence, which is the order of the
/// `semver` crate (`1.10.0` over `1.9.0`; `1.0.0` over `1.0.0-beta`; `1.0.0-rc.10` over `1.0.0-rc.2`; `1.0.0+b` over `1.0.0`;
/// `1.10.0` over `1.9.0+x`), and any other two go by their text (`zzz` over `aaa`; `1.9` over `1.10`; `v1.9.0` over `v1.10.0`;
/// `2.0.0` over `1.5`; `abcdef12` over `1.0.0`). The newest folder by date does not matter.
///
/// That is not one order over a mix of both kinds: `1.9.0` is under `1.10.0` by number, `1.10.0` under `1.5` and `1.5` under
/// `1.9.0` by text. [`newest_version`] is why no sort has to be asked for one.
fn version_order(a: &str, b: &str) -> std::cmp::Ordering {
    match (semver::Version::parse(a), semver::Version::parse(b)) {
        (Ok(x), Ok(y)) => x.cmp(&y),
        _ => a.cmp(b),
    }
}

/// The version folder Codex reads out of the names `names`: `local` when there is one, else the greatest by [`version_order`].
/// The greatest of each kind is found on its own, since each kind is one order (the semantic versions by precedence, the other
/// names by text), and of those two the one the text puts later wins, as Codex's rule for two names of different kinds has it.
/// That is the answer wherever the rule has one. A mix with none (`1.9.0`, `1.10.0` and `1.5`) gets this fixed answer, where
/// Codex's own depended on the order it read the folders in. Nothing is sorted, so no comparator is asked for an order it
/// cannot give.
fn newest_version(names: Vec<String>) -> Option<String> {
    if names.iter().any(|n| n == "local") {
        return Some("local".into());
    }
    let (versions, others): (Vec<String>, Vec<String>) = names.into_iter().partition(|n| semver::Version::parse(n).is_ok());
    let best_version = versions.into_iter().max_by(|a, b| version_order(a, b));
    let best_other = others.into_iter().max();
    match (best_version, best_other) {
        (Some(v), Some(o)) => Some(if version_order(&o, &v).is_gt() { o } else { v }),
        (v, o) => v.or(o),
    }
}

/// One folder name that may be joined onto a path: a single part that is not hidden, with nothing but letters, digits, `-`,
/// `_` and `.` in it.
fn safe_part(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// The folder of the version of plugin `plugin` of marketplace `market` that Codex reads: one of the version folders of
/// `<cache>/<market>/<plugin>/`, by [`newest_version`]. A folder that is a link leading out of the cache is not read, whether
/// the link is the version, the plugin's folder or the marketplace's (a version that is a link is never one of the folders
/// looked at; the other two are caught by where the chosen folder really is).
fn plugin_version_dir(cache: &Path, market: &str, plugin: &str) -> Option<PathBuf> {
    let base = cache.join(market).join(plugin);
    let names: Vec<String> = std::fs::read_dir(&base)
        .ok()?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.'))
        .take(MAX_ITEMS)
        .collect();
    let dir = base.join(newest_version(names)?);
    dir.canonicalize().ok()?.starts_with(cache.canonicalize().ok()?).then_some(dir)
}

/// The manifest Codex reads for a plugin in `root`: `.codex-plugin/plugin.json`, else `.claude-plugin/plugin.json`, else
/// `.cursor-plugin/plugin.json`, the first of them that is a file (the ones after it are never looked at). `None` when there is
/// none or it is not a JSON object: Codex loads no server and no skill of a plugin without one. A manifest that is a link to a
/// file outside the plugin is not read either, as a path it names that leaves the plugin is not (see [`inside`]): its servers
/// would otherwise come from a file the plugin's own folder does not hold.
fn plugin_manifest(root: &Path) -> Option<Value> {
    let file = [".codex-plugin", ".claude-plugin", ".cursor-plugin"].iter().map(|d| root.join(d).join("plugin.json")).find(|f| f.is_file())?;
    file.canonicalize().ok()?.starts_with(root.canonicalize().ok()?).then_some(())?;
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
        // Codex layers the `.codex/config.toml` of every folder from the project root down to the session's folder, so a name
        // the root defines is taken for a session started in a subfolder too. A deeper file's entry of the same name replaces the
        // shallower one in this list, as it overlays it in Codex. Both are compared by real path (`/var` is `/private/var` on a
        // Mac); a root that is not above `p` leaves `p` itself.
        let real = |d: &Path| d.canonicalize().unwrap_or_else(|_| d.to_path_buf());
        let (real_p, real_root) = (real(p), real(&root));
        let mut chain: Vec<PathBuf> = if real_p.starts_with(&real_root) {
            real_p.ancestors().take_while(|a| a.starts_with(&real_root)).map(Path::to_path_buf).collect()
        } else {
            vec![p.to_path_buf()]
        };
        chain.reverse();
        for folder in chain {
            for s in codex_servers(&folder.join(".codex").join("config.toml"), "project", on) {
                servers.retain(|e| !(e.from == "project" && e.name == s.name));
                servers.push(s);
            }
        }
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

/// A JSON file's text with `//` and `/* */` comments left out, as Gemini CLI reads its settings files (it strips comments
/// before it parses). A comment marker inside a string is part of the string, as in an address.
fn without_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            match c {
                '\\' => out.extend(chars.next()),
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match (c, chars.peek()) {
            ('"', _) => {
                in_string = true;
                out.push(c);
            }
            ('/', Some('/')) => {
                for n in chars.by_ref() {
                    if n == '\n' {
                        out.push('\n');
                        break;
                    }
                }
            }
            ('/', Some('*')) => {
                chars.next();
                let mut last = ' ';
                for n in chars.by_ref() {
                    if last == '*' && n == '/' {
                        break;
                    }
                    if n == '\n' {
                        out.push('\n');
                    }
                    last = n;
                }
            }
            _ => out.push(c),
        }
    }
    out
}

/// A JSON file that may hold comments, as an object; `None` when it is missing, not a regular file, too big or not JSON.
fn read_jsonc(file: &Path) -> Option<Value> {
    std::fs::metadata(file).ok().filter(|m| m.is_file() && m.len() <= MAX_FILE)?;
    serde_json::from_str(&without_comments(&std::fs::read_to_string(file).ok()?)).ok().filter(Value::is_object)
}

/// A TOML file as a table; `None` when it is missing, not a regular file, too big or not TOML.
fn read_toml(file: &Path) -> Option<toml::Table> {
    std::fs::metadata(file).ok().filter(|m| m.is_file() && m.len() <= MAX_FILE)?;
    std::fs::read_to_string(file).ok()?.parse().ok()
}

/// A path as two folders are compared for trust: links resolved, and without regard to case on macOS and Windows, where Gemini
/// CLI compares folders that way.
fn trust_key(p: &Path) -> PathBuf {
    let real = p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    if cfg!(any(target_os = "macos", windows)) {
        PathBuf::from(real.to_string_lossy().to_lowercase())
    } else {
        real
    }
}

/// Gemini CLI's own folder: `.gemini` inside `GEMINI_CLI_HOME` when that is set (its documentation says so), else inside the
/// person's home.
fn gemini_dir(home: &Path, env: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    env("GEMINI_CLI_HOME").filter(|v| !v.is_empty()).map(|root| PathBuf::from(root).join(".gemini")).unwrap_or_else(|| home.join(".gemini"))
}

/// The file Gemini CLI 0.65.0 keeps the folders the person trusts in: the one `GEMINI_CLI_TRUSTED_FOLDERS_PATH` names when that
/// is set (its code takes it before anything else; read in the shipped code, not run), else `trustedFolders.json` in its own
/// folder. A value that is not an absolute path is left out, since Gemini would read it from a working folder this page does
/// not know.
fn gemini_trust_file(dir: &Path, env: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    env("GEMINI_CLI_TRUSTED_FOLDERS_PATH").map(PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(|| dir.join("trustedFolders.json"))
}

/// Whether Gemini CLI 0.65.0 trusts the folder `project`, by the rule in its own code, which real runs on made-up folders
/// agreed with. A user setting `security.folderTrust.enabled = false` trusts every folder. Otherwise the rules in the trust file
/// (see [`gemini_trust_file`]) decide: each is a path with `TRUST_FOLDER` (that folder and below), `TRUST_PARENT` (its parent and
/// below) or `DO_NOT_TRUST`, the rule with the longest path that covers the folder wins, and no rule means not trusted.
fn gemini_trusts(file: &Path, user: &Value, project: &Path) -> bool {
    if user.pointer("/security/folderTrust/enabled").and_then(Value::as_bool) == Some(false) {
        return true;
    }
    let Some(Value::Object(rules)) = read_jsonc(file) else { return false };
    let here = trust_key(project);
    let mut best: Option<(usize, bool)> = None;
    for (rule, level) in rules.iter().take(MAX_ITEMS) {
        let level = level.as_str().unwrap_or("");
        let path = Path::new(rule);
        let covers = if level == "TRUST_PARENT" { path.parent().unwrap_or(path) } else { path };
        if here.starts_with(trust_key(covers)) && best.is_none_or(|(len, _)| rule.len() > len) {
            best = Some((rule.len(), matches!(level, "TRUST_FOLDER" | "TRUST_PARENT")));
        }
    }
    best.is_some_and(|(_, trusted)| trusted)
}

/// The skills Gemini CLI lists from one folder: each folder just inside it (or a link to one) that does not start with a dot
/// and whose `SKILL.md` has both a `name:` and a `description:`, named by its `name:`. Found by running Gemini 0.65.0 on made-up
/// skills: one a folder deeper, one in a dot folder, one with no description and one with no name were not listed, one reached
/// through a link was.
fn gemini_skills_in(root: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(root) else { return Vec::new() };
    let mut entries: Vec<_> = rd.flatten().take(MAX_ITEMS * 2).collect();
    entries.sort_by_key(|e| e.file_name());
    entries
        .iter()
        .filter_map(|e| {
            if e.file_name().to_string_lossy().starts_with('.') || !e.path().is_dir() {
                return None;
            }
            let front = front_matter(&e.path().join("SKILL.md"))?;
            front.described.then_some(front.name?)
        })
        .take(MAX_ITEMS)
        .collect()
}

/// The servers whose names are in an array of a Gemini settings file (`mcp.allowed`, `mcp.excluded`), as Gemini compares them:
/// without regard to case or the spaces around them. `None` when the file has no such array.
fn gemini_names(v: Option<&Value>) -> Option<Vec<String>> {
    Some(v?.as_array()?.iter().filter_map(Value::as_str).map(|s| s.trim().to_lowercase()).take(MAX_ITEMS).collect())
}

/// What `mcp-server-enablement.json` says, by lower-case server name, as the object it is; `None` when every server is off.
/// Gemini reads this file as plain JSON and fails closed: a file that is not there is an empty one (no server is off by it),
/// and one that is there and cannot be read, is not a JSON object, is not a regular file or is bigger than this page reads
/// (`MAX_FILE`, counted as the file is read, so one that grows meanwhile is not read whole) turns every server off. Gemini
/// itself would read a bigger file, so for one of those this page shows `off`, the side that never says a server is running
/// when it may not be.
fn gemini_enablement(file: &Path) -> Option<serde_json::Map<String, Value>> {
    use std::io::Read;
    match std::fs::metadata(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(Default::default()),
        Ok(m) if m.is_file() => {}
        _ => return None,
    }
    let mut text = String::new();
    std::fs::File::open(file).ok()?.take(MAX_FILE + 1).read_to_string(&mut text).ok()?;
    if text.len() as u64 > MAX_FILE {
        return None;
    }
    serde_json::from_str::<Value>(&text).ok()?.as_object().cloned()
}

/// What Gemini CLI has (item 261), by its own documentation and code and by running Gemini 0.65.0 on made-up folders with the
/// network denied (`real_gemini_agrees`): the servers and skills in `~/.gemini` and in the folder's own `.gemini` and
/// `.agents`, never its extensions (whether one is on depends on rules per folder in a file whose format the documentation does
/// not give), never the built-in skills.
/// - Servers: `mcpServers` of the user's `settings.json`, with the folder's added by name (the folder's replaces a user server
///   of the same name). Off when `mcp.allowed` is set and does not name it, `mcp.excluded` names it, or
///   `mcp-server-enablement.json` says `enabled: false` (and all are off when that file cannot be read, as Gemini treats it).
///   The user's lists and a trusted folder's are both used, as Gemini's own `getConsolidated...McpServers` do (read in the
///   shipped code, and agreed by `real_gemini_agrees`): a server must be named by every `mcp.allowed` there is (their
///   intersection, so a folder's list narrows the user's and never widens it), and is out when any `mcp.excluded` names it
///   (their union). An untrusted folder's lists are not used, and nor are an administrator's system-wide settings, which this
///   page does not read.
/// - A folder Gemini does not trust connects no server at all, the person's own included, and its own skills are not listed:
///   with a project chosen and not trusted, every server is `ask` and the project's skills are too.
/// - Skills: see [`gemini_skills_in`]. The folder's win over the user's of the same name, and `.agents/skills` over
///   `.gemini/skills` in each. Off when `skills.enabled` is false or `skills.disabled` names it.
fn gemini(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> AgentConfig {
    let dir = gemini_dir(home, env);
    let user = read_jsonc(&dir.join("settings.json")).unwrap_or(Value::Null);
    let waits = project.is_some_and(|p| !gemini_trusts(&gemini_trust_file(&dir, env), &user, p));
    // Gemini reads no folder settings in the home folder itself.
    let own = project.filter(|p| trust_key(p) != trust_key(home)).map(|p| (p, read_jsonc(&p.join(".gemini").join("settings.json")).unwrap_or(Value::Null)));
    // what a trusted folder's own settings add to the user's; an untrusted folder's are not used
    let local = own.as_ref().filter(|_| !waits).map(|(_, v)| v);
    let mut servers: std::collections::BTreeMap<String, &'static str> = keys(user.get("mcpServers")).into_iter().map(|n| (n, "home")).collect();
    if let Some((_, v)) = &own {
        servers.extend(keys(v.get("mcpServers")).into_iter().map(|n| (n, "project")));
    }
    // a setting that is one value (`skills.enabled`) is the folder's when it has one, else the user's
    let pick = |pointer: &str| local.and_then(|v| v.pointer(pointer)).or_else(|| user.pointer(pointer));
    // a list that is not there is not a list that is empty: an empty `mcp.allowed` allows nothing, a missing one allows all
    let allow = |v: Option<&Value>| gemini_names(v.and_then(|v| v.pointer("/mcp/allowed")));
    let allowed = match (allow(Some(&user)), allow(local)) {
        (Some(a), Some(b)) => Some(a.into_iter().filter(|n| b.contains(n)).collect::<Vec<_>>()),
        (a, b) => a.or(b),
    };
    let excluded: Vec<String> = [Some(&user), local].into_iter().flat_map(|v| gemini_names(v.and_then(|v| v.pointer("/mcp/excluded")))).flatten().collect();
    let enablement = gemini_enablement(&dir.join("mcp-server-enablement.json"));
    let servers = servers
        .into_iter()
        .filter_map(|(name, from)| {
            let id = name.trim().to_lowercase();
            let off = allowed.as_ref().is_some_and(|a| !a.contains(&id))
                || excluded.contains(&id)
                || enablement.as_ref().is_none_or(|m| m.get(&id).and_then(|s| s.get("enabled")).and_then(Value::as_bool) == Some(false));
            // a server that is turned off stays off whether or not the folder is trusted
            item(&name, from, None, if off { "off" } else if waits { "ask" } else { "on" })
        })
        .collect();
    let disabled: Vec<String> = [user.pointer("/skills/disabled"), local.and_then(|v| v.pointer("/skills/disabled"))].into_iter().flatten().filter_map(Value::as_array).flatten().filter_map(Value::as_str).map(String::from).collect();
    let skills_on = pick("/skills/enabled").and_then(Value::as_bool) != Some(false);
    let mut roots = vec![(dir.join("skills"), "home"), (home.join(".agents").join("skills"), "home")];
    if let Some((p, _)) = &own {
        let theirs = [(p.join(".gemini").join("skills"), "project"), (p.join(".agents").join("skills"), "project")];
        // a folder Gemini does not trust has none of its skills used, so the person's own win over its same-named ones
        if waits {
            roots.splice(0..0, theirs);
        } else {
            roots.extend(theirs);
        }
    }
    let mut named: std::collections::BTreeMap<String, &'static str> = std::collections::BTreeMap::new();
    for (root, from) in roots {
        named.extend(gemini_skills_in(&root).into_iter().map(|n| (n, from)));
    }
    let skills = named
        .into_iter()
        .filter_map(|(name, from)| {
            let off = !skills_on || disabled.contains(&name);
            // as for a server: one the person turned off stays off, whether or not the folder is trusted
            item(&name, from, None, if off { "off" } else if from == "project" && waits { "ask" } else { "on" })
        })
        .collect();
    AgentConfig { agent: "gemini", found: dir.is_dir(), servers, skills }
}

/// Whether Grok trusts the project whose repository starts at `root`, by `~/.grok/trusted_folders.toml`
/// (`[folders."<path>"] trusted = true`). Real Grok 1.0.102 on made-up folders: only the entry for the repository's own root
/// counted (one for its parent, for a folder inside it, or after a `trusted = false` for the root, did not), and it counted for
/// every folder inside the repository and for the root reached through a link.
fn grok_trusts(file: &Path, root: &Path) -> bool {
    let Some(doc) = read_toml(file) else { return false };
    let Some(folders) = doc.get("folders").and_then(toml::Value::as_table) else { return false };
    [root.to_path_buf(), root.canonicalize().unwrap_or_else(|_| root.to_path_buf())]
        .iter()
        .any(|r| folders.get(&*r.to_string_lossy()).and_then(|f| f.get("trusted")).and_then(toml::Value::as_bool) == Some(true))
}

/// How many folders deep Grok looks for skills under a skill folder: it lists nested ones, and nothing here needs more.
const GROK_SKILL_DEPTH: usize = 8;

/// The skills Grok lists from one folder: every folder under it, down to [`GROK_SKILL_DEPTH`] levels and dot folders included,
/// that holds a `SKILL.md`, named by its `name:` else by its folder (a skill with no description is listed too). Found by running
/// Grok 1.0.102 (`grok inspect`) on made-up skills.
fn grok_skills_in(root: &Path) -> Vec<String> {
    fn walk(dir: &Path, depth: usize, looked: &mut usize, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = rd.flatten().take(MAX_ITEMS * 2).collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            if out.len() >= MAX_ITEMS || *looked >= SKILL_DIRS {
                return;
            }
            let path = e.path();
            let Ok(kind) = e.file_type() else { continue };
            if !(kind.is_dir() || (kind.is_symlink() && path.is_dir())) {
                continue;
            }
            *looked += 1;
            if let Some(front) = front_matter(&path.join("SKILL.md")) {
                out.extend(front.name.or_else(|| clean(&e.file_name().to_string_lossy())));
            } else if path.join("SKILL.md").is_file() {
                out.extend(clean(&e.file_name().to_string_lossy()));
            }
            // a link is listed but not entered, so a link cannot lead the walk round in a circle
            if kind.is_dir() && depth < GROK_SKILL_DEPTH {
                walk(&path, depth + 1, looked, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 1, &mut 0, &mut out);
    out
}

/// What Grok has (item 261), by its own user guide (`~/.grok/docs/user-guide`) and by running Grok 1.0.102 on made-up folders
/// with the network denied (`real_grok_agrees`): the servers of `[mcp_servers.<name>]` in `~/.grok/config.toml` and in each
/// `.grok/config.toml` from the project's repository root down to the project (a deeper file replaces a shallower one of the same
/// name, and the project's replaces the user's), and the skills in `skills/` under `~/.grok`, `~/.agents` and the same folders of
/// the project. Not Grok's plugins, nor what it also reads from Claude Code's and Cursor's files (those are on their own agent's
/// list), nor `[skills] paths`.
/// - A server is off when its table says `enabled = false` or the user's `disabled_mcp_servers` names it.
/// - A project Grok does not trust (see [`grok_trusts`]) has its servers and skills wait: both are `ask`.
/// - A skill is off when the user's `[skills] disabled` names it.
fn grok(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> AgentConfig {
    let dir = crate::past_chats::cli_home(home, "grok", &[], env).unwrap_or_else(|| home.join(".grok"));
    let user = read_toml(&dir.join("config.toml")).unwrap_or_default();
    let table = |doc: &toml::Table| -> Vec<(String, bool)> {
        doc.get("mcp_servers")
            .and_then(toml::Value::as_table)
            .map(|t| t.iter().take(MAX_ITEMS).map(|(n, v)| (n.clone(), v.get("enabled").and_then(toml::Value::as_bool) != Some(false))).collect())
            .unwrap_or_default()
    };
    let names = |v: Option<&toml::Value>| -> Vec<String> { v.and_then(toml::Value::as_array).into_iter().flatten().filter_map(toml::Value::as_str).map(String::from).take(MAX_ITEMS).collect() };
    let mut servers: std::collections::BTreeMap<String, (&'static str, bool)> = table(&user).into_iter().map(|(n, on)| (n, ("home", on))).collect();
    let mut roots = vec![(dir.join("skills"), "home"), (home.join(".agents").join("skills"), "home")];
    let mut waits = false;
    if let Some(p) = project {
        let root = acp_mcp::repository_root(home, p);
        waits = !grok_trusts(&dir.join("trusted_folders.toml"), &root);
        // from the repository's root down to the project, so that a deeper folder's files come last and win
        let mut chain: Vec<PathBuf> = p.ancestors().take_while(|a| a.starts_with(&root)).map(Path::to_path_buf).collect();
        if chain.is_empty() {
            chain.push(p.to_path_buf());
        }
        chain.reverse();
        let mut theirs = Vec::new();
        for d in chain {
            if let Some(doc) = read_toml(&d.join(".grok").join("config.toml")) {
                servers.extend(table(&doc).into_iter().map(|(n, on)| (n, ("project", on))));
            }
            theirs.extend([(d.join(".grok").join("skills"), "project"), (d.join(".agents").join("skills"), "project")]);
        }
        // a project Grok does not trust has none of its skills used, so the person's own win over its same-named ones
        if waits {
            roots.splice(0..0, theirs);
        } else {
            roots.extend(theirs);
        }
    }
    let disabled = names(user.get("disabled_mcp_servers"));
    let servers = servers
        .into_iter()
        .filter_map(|(name, (from, enabled))| {
            let state = if !enabled || disabled.contains(&name) {
                "off"
            } else if from == "project" && waits {
                "ask"
            } else {
                "on"
            };
            item(&name, from, None, state)
        })
        .collect();
    let off = names(user.get("skills").and_then(|s| s.get("disabled")));
    let mut named: std::collections::BTreeMap<String, &'static str> = std::collections::BTreeMap::new();
    for (root, from) in roots {
        named.extend(grok_skills_in(&root).into_iter().map(|n| (n, from)));
    }
    let skills = named
        .into_iter()
        .filter_map(|(name, from)| {
            let state = if off.contains(&name) {
                "off"
            } else if from == "project" && waits {
                "ask"
            } else {
                "on"
            };
            item(&name, from, None, state)
        })
        .collect();
    AgentConfig { agent: "grok", found: dir.is_dir(), servers, skills }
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

/// What each agent this page lists has, for the person's own home (`home`) and, when one is given, the project `project`: Claude
/// Code, Codex, and (item 261) Gemini CLI and Grok. The rest are left out until their format is confirmed on this computer.
pub fn read(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> Vec<AgentConfig> {
    let project = project.filter(|p| p.is_absolute() && p.is_dir());
    vec![claude(home, project, env), codex(home, project, env), gemini(home, project, env), grok(home, project, env)]
}

/// [`read`] for one agent (`claude`, `codex`, `gemini` or `grok`), for a session about to start in `project`: what it already
/// has, which the app's own servers are not handed beside under a name of the same (`mcp_servers::taken_for`). `None` for an
/// agent whose lists are not read here.
pub fn read_one(agent: &str, home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> Option<AgentConfig> {
    let project = project.filter(|p| p.is_absolute() && p.is_dir());
    match agent {
        "claude" => Some(claude(home, project, env)),
        "codex" => Some(codex(home, project, env)),
        "gemini" => Some(gemini(home, project, env)),
        "grok" => Some(grok(home, project, env)),
        _ => None,
    }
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
        // versions that are not plain numbers, each pair with the one Codex read (the label names it): a pre-release's numbers go by
        // number, a build suffix is part of a version, and two numbers, a prefix or a mix go by the text
        for (p, v, label) in [
            ("prerelease", "1.0.0-rc.2", "prerelease-two"),
            ("prerelease", "1.0.0-rc.10", "prerelease-ten"),
            ("buildmeta", "1.0.0", "buildmeta-plain"),
            ("buildmeta", "1.0.0+b", "buildmeta-build"),
            ("buildlower", "1.9.0+x", "buildlower-old"),
            ("buildlower", "1.10.0", "buildlower-new"),
            ("mixednum", "2.0.0", "mixednum-semver"),
            ("mixednum", "1.5", "mixednum-two"),
            ("twopart", "1.10", "twopart-ten"),
            ("twopart", "1.9", "twopart-nine"),
            ("vprefix", "v1.10.0", "vprefix-ten"),
            ("vprefix", "v1.9.0", "vprefix-nine"),
            ("mixedtext", "1.5", "mixedtext-two"),
            ("mixedtext", "1.10.0", "mixedtext-ten"),
            ("mixedtext2", "1.5", "mixedtext2-two"),
            ("mixedtext2", "1.9.0", "mixedtext2-nine"),
        ] {
            let r = plugin(&cache, p, v, Manifest::Bare);
            serve(&r, ".mcp.json", &[&format!("{label}-db")], true);
            skill(&r, "skills/s", &format!("{label}-skill"));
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
        for id in [
            "alpha", "gamma", "delta", "epsilon", "zeta", "iota", "theta", "psi", "omega", "kappa2", "nomanifest", "nu", "sigma", "tau", "prerelease", "buildmeta", "buildlower", "mixednum", "twopart", "vprefix", "mixedtext", "mixedtext2", "pn1", "pn2", "omicron", "eta", "xi", "rho", "chi",
            "kappa",
        ] {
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
                ("buildlower", &["buildlower-new-db"]),
                ("buildmeta", &["buildmeta-build-db"]),
                ("delta", &["delta-flat-db"]),
                ("epsilon", &["epsilon-custom-db"]),
                ("gamma", &["gamma-local-db"]),
                ("iota", &["iota-inline-db"]),
                ("lambda", &["lambda-db"]),
                ("mixednum", &["mixednum-semver-db"]),
                ("mixedtext", &["mixedtext-two-db"]),
                ("mixedtext2", &["mixedtext2-nine-db"]),
                ("nu", &["nu-v110-db"]),
                ("omega", &["omega-inline-db"]),
                ("pn2", &["pn2-default-db"]),
                ("prerelease", &["prerelease-ten-db"]),
                ("psi", &["psi-inline-db"]),
                ("sigma", &["sigma-release-db"]),
                ("tau", &["tau-hash-db"]),
                ("theta", &["theta-db"]),
                ("twopart", &["twopart-nine-db"]),
                ("vprefix", &["vprefix-nine-db"]),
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
                ("buildlower", &["buildlower-new-skill"]),
                ("buildmeta", &["buildmeta-build-skill"]),
                ("chi", &chi),
                ("eta", &["eta-custom-skill"]),
                ("gamma", &["gamma-local-skill"]),
                ("iota", &["front-matter-name"]),
                ("lambda", &["lambda-skill"]),
                ("mixednum", &["mixednum-semver-skill"]),
                ("mixedtext", &["mixedtext-two-skill"]),
                ("mixedtext2", &["mixedtext2-nine-skill"]),
                ("nu", &["nu-1100-skill"]),
                ("prerelease", &["prerelease-ten-skill"]),
                ("rho", &depths),
                ("sigma", &["sigma-100-skill"]),
                ("tau", &["tau-abcdef12-skill"]),
                ("theta", &["theta-skill"]),
                ("twopart", &["twopart-nine-skill"]),
                ("vprefix", &["vprefix-nine-skill"]),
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

    /// Codex takes `local` when a plugin has it, else the highest version, which semantic-version precedence decides when both
    /// names are versions and the text when they are not. Each pair below (but the equal one) was put to Codex 0.173.0 as two
    /// folders of one made-up plugin and the one it read is the greater here; the pairs that decide something of their own are
    /// plugins of [`codex_plugin_home`], which `real_codex_agrees_on_plugins` runs again.
    #[test]
    fn the_version_of_a_plugin_codex_reads_is_local_else_the_highest() {
        use std::cmp::Ordering::{Equal, Greater, Less};
        for (a, b, order) in [
            ("1.10.0", "1.9.0", Greater),
            ("10.0.0", "9.9.9", Greater),
            ("1.0.0", "1.0.0-beta", Greater),
            ("1.0.0-alpha", "1.0.0-beta", Less),
            // a pre-release's numeric parts go by number, a numeric one is under a text one, and a longer one is over a shorter
            ("1.0.0-rc.10", "1.0.0-rc.2", Greater),
            ("1.0.0-10", "1.0.0-2", Greater),
            ("1.0.0-alpha.1", "1.0.0-alpha.beta", Less),
            ("1.0.0-beta.1", "1.0.0-beta", Greater),
            // a build suffix is part of a version, over none and compared by the same parts
            ("1.0.0+b", "1.0.0", Greater),
            ("1.0.0+10", "1.0.0+2", Greater),
            ("1.0.0+a.10", "1.0.0+a.2", Greater),
            ("1.10.0", "1.9.0+x", Greater),
            // anything that is not three numbers (a prefix, two or four of them, a word) goes by its text, whatever the other is
            ("zzz", "aaa", Greater),
            ("abcdef12", "1.0.0", Greater),
            ("1.0", "1.0.1", Less),
            ("1.10", "1.9", Less),
            ("1.0.0.10", "1.0.0.9", Less),
            ("v1.10.0", "v1.9.0", Less),
            ("10", "9", Less),
            ("latest", "1.0.0", Greater),
            ("2.0.0", "1.5", Greater),
            ("1.5", "1.10.0", Greater),
            ("1.5", "1.9.0", Less),
            ("2.0.0", "2.0.0", Equal),
        ] {
            assert_eq!(version_order(a, b), order, "{a} against {b}");
            assert_eq!(version_order(b, a), order.reverse(), "{b} against {a}");
        }
        // the pairs above are not one order over a mix (`1.9.0` < `1.10.0` < `1.5` < `1.9.0`), so the greatest is taken without
        // sorting, is the one Codex's rule gives wherever it gives one, and is the same whatever order the names come in
        let newest = |names: &[&str]| newest_version(names.iter().map(|s| s.to_string()).collect());
        assert_eq!(newest(&[]), None);
        assert_eq!(newest(&["1.9.0", "1.10.0", "zzz", "local"]), Some("local".into()));
        assert_eq!(newest(&["1.9.0", "1.10.0"]), Some("1.10.0".into()));
        assert_eq!(newest(&["abcdef12", "1.0.0"]), Some("abcdef12".into()));
        assert_eq!(newest(&["2.0.0", "1.5", "0.9.9"]), Some("2.0.0".into()));
        assert_eq!(newest(&["1.0.0-rc.2", "1.0.0-rc.10", "1.0.0-beta"]), Some("1.0.0-rc.10".into()));
        assert_eq!(newest(&["1.5", "1.4"]), Some("1.5".into()));
        let cycle = ["1.9.0", "1.10.0", "1.5"];
        for order in [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] {
            let names: Vec<&str> = order.iter().map(|&i| cycle[i]).collect();
            assert_eq!(newest(&names), Some("1.5".into()), "{names:?}");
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

    /// A plugin id that is not one folder of the cache, a manifest path that leaves its plugin, a plugin, a marketplace or a
    /// version that is a link out of the cache, and a manifest that is a link out of its plugin, reach no file outside the
    /// plugins' own folders.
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
            // a plugin's folder and a marketplace's folder that are links to a folder outside the cache, whose version is a real
            // folder with servers (the review of #314: the version then looks like any other and was read)
            let farm = plugin(&home.join("farm"), "p", "1.0.0", Manifest::Bare);
            serve(&farm, ".mcp.json", &["farm-db"], true);
            std::os::unix::fs::symlink(home.join("farm/p"), cache.join("linkedplugin")).unwrap();
            std::os::unix::fs::symlink(home.join("farm"), dir.join("plugins/cache/linkedmarket")).unwrap();
            // a manifest that is a link to a file outside its plugin, with the servers in it
            let elsewhere = home.join("elsewhere.json");
            fs::write(&elsewhere, json!({"name": "x", "mcpServers": {"manifest-linked-db": {"command": SECRET}}}).to_string()).unwrap();
            let r = plugin(&cache, "linkedmanifest", "1.0.0", Manifest::None);
            fs::create_dir_all(r.join(".codex-plugin")).unwrap();
            std::os::unix::fs::symlink(&elsewhere, r.join(".codex-plugin/plugin.json")).unwrap();
        }
        put(
            &dir,
            "config.toml",
            "[plugins.\"leaky@exp\"]\nenabled = true\n[plugins.\"linked@exp\"]\nenabled = true\n[plugins.\"viaversion@exp\"]\nenabled = true\n[plugins.\"../outside@exp\"]\nenabled = true\n[plugins.\"outside@../exp\"]\nenabled = true\n[plugins.\"a/b@exp\"]\nenabled = true\n[plugins.\"noat\"]\nenabled = true\n[plugins.\"linkedplugin@exp\"]\nenabled = true\n[plugins.\"p@linkedmarket\"]\nenabled = true\n[plugins.\"linkedmanifest@exp\"]\nenabled = true\n",
        );
        let x = &read(&home, None, &no_env)[1];
        let page = serde_json::to_string(x).unwrap();
        for never in ["outside-db", "outside-skill", "leaky-default-db", "farm-db", "manifest-linked-db"] {
            assert!(!page.contains(never), "{never} in {page}");
        }
        // what is left is only the plugins that stay inside the cache
        assert!(x.servers.iter().all(|s| s.from != "plugin"), "{:?}", x.servers);
        let _ = fs::remove_dir_all(home);
    }

    /// The checks that keep a plugin inside the cache turn away nothing that is inside it: a cache that is itself a link (a
    /// dotfiles folder holding `~/.codex/plugins`) and a manifest that is a link to a file in its own plugin are still read.
    #[cfg(unix)]
    #[test]
    fn a_cache_that_is_a_link_and_a_manifest_linked_inside_its_plugin_are_still_read() {
        let home = temp_home("codex-linked-cache");
        let store = home.join("dotfiles/plugins");
        let r = plugin(&store.join("cache/exp"), "good", "1.0.0", Manifest::None);
        put(&r, "manifests/real.json", &json!({"name": "good", "mcpServers": {"good-db": {"command": SECRET}}}).to_string());
        fs::create_dir_all(r.join(".codex-plugin")).unwrap();
        std::os::unix::fs::symlink(r.join("manifests/real.json"), r.join(".codex-plugin/plugin.json")).unwrap();
        fs::create_dir_all(home.join(".codex")).unwrap();
        std::os::unix::fs::symlink(&store, home.join(".codex/plugins")).unwrap();
        put(&home, ".codex/config.toml", "[plugins.\"good@exp\"]\nenabled = true\n");
        let x = &read(&home, None, &no_env)[1];
        assert_eq!(by_plugin(&x.servers), expect(&[("good", &["good-db"])]));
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
        let all_plugins = [
            "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "iota", "theta", "psi", "omega", "kappa", "kappa2", "nomanifest", "lambda", "mu", "nu", "sigma", "tau", "prerelease", "buildmeta", "buildlower", "mixednum", "twopart", "vprefix", "mixedtext", "mixedtext2", "pn1", "pn2", "omicron",
            "eta", "xi", "rho", "chi",
        ];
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

    // Gemini CLI and Grok (item 261). Every server in these fixtures is a program that is not there, or an address on a closed
    // local port, so the real programs can be run on them (`real_gemini_agrees`, `real_grok_agrees`) and nothing can start.

    /// A skill folder `folder` in `root`, whose `SKILL.md` has a `name:` and a `description:` when they are given.
    fn front(root: &Path, folder: &str, name: Option<&str>, description: Option<&str>) {
        let mut text = String::from("---\n");
        text.extend(name.map(|n| format!("name: {n}\n")));
        text.extend(description.map(|d| format!("description: {d}\n")));
        text.push_str("---\nbody\n");
        put(root, &format!("{folder}/SKILL.md"), &text);
    }

    /// `(name, from, state)` of each item, in the order given.
    fn triples(items: &[Item]) -> Vec<(&str, &'static str, &'static str)> {
        items.iter().map(|i| (i.name.as_str(), i.from, i.state)).collect()
    }

    fn temp_home(name: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("manut-agentcfg-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        home
    }

    /// A made-up Gemini home with two project folders that hold the same files: `proj-trusted`, which `trustedFolders.json`
    /// trusts, and `proj-untrusted`, which it does not. The settings have comments, one with `//` inside a string, and the
    /// exclusion names a server in other letters and with a space, as Gemini compares names.
    fn gemini_home(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let home = temp_home(name);
        let (trusted, untrusted) = (home.join("proj-trusted"), home.join("proj-untrusted"));
        put(
            &home,
            ".gemini/settings.json",
            &r#"{
  // a comment, with "quotes" and an address http://example.invalid/x in it
  "mcpServers": {
    "u-alpha": {"command": "/nonexistent/u-alpha", "env": {"KEY": "@SECRET@"}},
    "u-beta": {"command": "/nonexistent/u-beta"},
    "u-gamma": {"command": "/nonexistent/u-gamma"},
    "u-both": {"command": "/nonexistent/u-both-user"},
    "U-Upper": {"command": "/nonexistent/u-upper"},
    "u-http": {"url": "http://127.0.0.1:9/mcp", "headers": {"Authorization": "@SECRET@"}}
  },
  /* the block comment
     runs over two lines */
  "mcp": {"excluded": ["U-BETA "]},
  "skills": {"disabled": ["off-skill"]}
}
"#
            .replace("@SECRET@", SECRET),
        );
        // `u-upper` turns off `U-Upper` (the program looks a name up in lower case) and `U-ALPHA` turns off nothing, because
        // the file's own keys are compared as they are written
        put(&home, ".gemini/mcp-server-enablement.json", r#"{"u-gamma": {"enabled": false}, "u-upper": {"enabled": false}, "U-ALPHA": {"enabled": false}}"#);
        put(&home, ".gemini/trustedFolders.json", &json!({ trusted.to_string_lossy(): "TRUST_FOLDER" }).to_string());
        let skills = home.join(".gemini/skills");
        front(&skills, "alpha-skill", Some("alpha-skill"), Some("Alpha"));
        front(&skills, "folder-a", Some("named-a"), Some("Named differently from its folder"));
        front(&skills, "nodesc", Some("nodesc"), None);
        front(&skills, "noname", None, Some("No name"));
        front(&skills, "off-skill", Some("off-skill"), Some("Turned off in settings"));
        front(&skills, "nested/inner", Some("inner-skill"), Some("A folder too deep"));
        front(&skills, ".hidden", Some("hidden-skill"), Some("In a dot folder"));
        front(&skills, "dup", Some("dup"), Some("From the user folder"));
        front(&home.join(".agents/skills"), "agents-skill", Some("agents-skill"), Some("From the agents folder"));
        #[cfg(unix)]
        {
            front(&home.join("outside"), "linked", Some("linked-skill"), Some("Reached through a link"));
            std::os::unix::fs::symlink(home.join("outside/linked"), skills.join("linked")).unwrap();
        }
        for p in [&trusted, &untrusted] {
            put(p, ".gemini/settings.json", r#"{"mcpServers": {"p-one": {"command": "/nonexistent/p-one"}, "u-both": {"command": "/nonexistent/u-both-project"}}}"#);
            front(&p.join(".gemini/skills"), "p-skill", Some("p-skill"), Some("From the project"));
            front(&p.join(".agents/skills"), "pa-skill", Some("pa-skill"), Some("From the project's agents folder"));
            front(&p.join(".gemini/skills"), "dup", Some("dup"), Some("From the project folder"));
        }
        (home, trusted, untrusted)
    }

    /// A made-up Gemini home for the rule that the user's `mcp` lists and a trusted folder's are used together: five servers, the
    /// user allowing `a b d e` and excluding `a` and `e`, and a folder (`proj-trusted`, which the trust file names, and its twin
    /// `proj-untrusted`, which it does not) allowing `b c d e` and excluding `d`. A server is out of what the program starts
    /// unless every allow-list names it and no exclusion list does.
    fn gemini_lists_home(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let home = temp_home(name);
        let (trusted, untrusted) = (home.join("proj-trusted"), home.join("proj-untrusted"));
        put(
            &home,
            ".gemini/settings.json",
            r#"{"mcpServers": {"a": {"command": "/nonexistent/a"}, "b": {"command": "/nonexistent/b"}, "c": {"command": "/nonexistent/c"}, "d": {"command": "/nonexistent/d"}, "e": {"command": "/nonexistent/e"}}, "mcp": {"allowed": ["a", "B", "d", "e"], "excluded": ["a", "E "]}}"#,
        );
        put(&home, ".gemini/trustedFolders.json", &json!({ trusted.to_string_lossy(): "TRUST_FOLDER" }).to_string());
        for p in [&trusted, &untrusted] {
            put(p, ".gemini/settings.json", r#"{"mcp": {"allowed": ["b", "C", "D", "e"], "excluded": ["d"]}}"#);
        }
        (home, trusted, untrusted)
    }

    /// `name=state` of each server, in the order given.
    fn states(a: &AgentConfig) -> Vec<String> {
        a.servers.iter().map(|s| format!("{}={}", s.name, s.state)).collect()
    }

    /// Item 261, the review of #314: Gemini's allow-lists meet (a server must be on every one there is) and its exclusion lists
    /// add up, the user's and a trusted folder's together, as `getConsolidatedAllowedMcpServers` and
    /// `getConsolidatedExcludedMcpServers` do (the same fixture is run against the real program in `real_gemini_agrees`).
    #[test]
    fn gemini_allows_what_every_allow_list_names_and_excludes_what_any_exclusion_names() {
        let (home, trusted, untrusted) = gemini_lists_home("gemini-merge");
        // allowed by the user: a b d e; by the folder: b c d e; so `b d e` get through. `a` is out by the user's exclusion, `c`
        // is not on the user's list, `d` is the folder's exclusion and `e` the user's (in other letters, with a space)
        assert_eq!(states(&gemini(&home, Some(&trusted), &no_env)), ["a=off", "b=on", "c=off", "d=off", "e=off"]);
        // an untrusted folder's lists are not used (the program reads none of its settings): `d` is only held back, not out
        assert_eq!(states(&gemini(&home, Some(&untrusted), &no_env)), ["a=off", "b=ask", "c=off", "d=ask", "e=off"]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn gemini_lists_what_it_has_as_the_program_does_in_a_folder_it_trusts() {
        let (home, trusted, _) = gemini_home("gemini-trusted");
        let a = gemini(&home, Some(&trusted), &no_env);
        assert_eq!(a.agent, "gemini");
        assert!(a.found);
        // the folder's `u-both` replaces the user's, `u-beta` is excluded (in other letters), `u-gamma` and `U-Upper` are turned
        // off in the file
        assert_eq!(
            triples(&a.servers),
            [
                ("U-Upper", "home", "off"),
                ("p-one", "project", "on"),
                ("u-alpha", "home", "on"),
                ("u-beta", "home", "off"),
                ("u-both", "project", "on"),
                ("u-gamma", "home", "off"),
                ("u-http", "home", "on"),
            ]
        );
        // a skill needs a name and a description, sits right inside its folder and not in a dot folder; the folder's `dup` wins
        let mut want = vec![
            ("agents-skill", "home", "on"),
            ("alpha-skill", "home", "on"),
            ("dup", "project", "on"),
            ("named-a", "home", "on"),
            ("off-skill", "home", "off"),
            ("p-skill", "project", "on"),
            ("pa-skill", "project", "on"),
        ];
        if cfg!(unix) {
            want.insert(3, ("linked-skill", "home", "on"));
        }
        assert_eq!(triples(&a.skills), want);
        // a skill's folder is what sharing a skill by a link names, and only Claude Code's and Codex's can be shared
        assert!(a.skills.iter().all(|s| s.folder.is_none()));
        let wire = serde_json::to_string(&a).unwrap();
        assert!(!wire.contains(SECRET) && !wire.contains("/nonexistent") && !wire.contains("127.0.0.1"));
        // without a project chosen: the person's own, and no folder's
        let none = gemini(&home, None, &no_env);
        assert!(none.servers.iter().all(|s| s.from == "home") && none.skills.iter().all(|s| s.from == "home"));
        assert_eq!(triples(&none.servers).iter().filter(|s| s.2 == "on").count(), 3);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn gemini_connects_no_server_in_a_folder_it_does_not_trust_so_each_one_waits() {
        let (home, _, untrusted) = gemini_home("gemini-untrusted");
        let a = gemini(&home, Some(&untrusted), &no_env);
        // the person's own are held back too, and a server turned off stays off
        assert_eq!(
            triples(&a.servers),
            [
                ("U-Upper", "home", "off"),
                ("p-one", "project", "ask"),
                ("u-alpha", "home", "ask"),
                ("u-beta", "home", "off"),
                ("u-both", "project", "ask"),
                ("u-gamma", "home", "off"),
                ("u-http", "home", "ask"),
            ]
        );
        // its own skills are not used, and the person's `dup` is the one that is
        let dup = a.skills.iter().find(|s| s.name == "dup").unwrap();
        assert_eq!((dup.from, dup.state), ("home", "on"));
        for s in a.skills.iter().filter(|s| s.from == "project") {
            assert_eq!((s.name.as_str(), s.state), (s.name.as_str(), "ask"));
        }
        assert_eq!(a.skills.iter().filter(|s| s.from == "project").count(), 2);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn gemini_trusts_a_folder_by_the_longest_rule_that_covers_it() {
        let home = temp_home("gemini-trust");
        let dir = home.join(".gemini");
        let proj = home.join("code/shop");
        fs::create_dir_all(&proj).unwrap();
        let file = dir.join("trustedFolders.json");
        let rules = |text: &str| put(&dir, "trustedFolders.json", text);
        let no_settings = Value::Null;
        let key = |p: &Path| p.to_string_lossy().into_owned();
        // no file, no rule, a rule for another folder: not trusted
        assert!(!gemini_trusts(&file, &no_settings, &proj));
        rules(&json!({ key(&home.join("code/blog")): "TRUST_FOLDER" }).to_string());
        assert!(!gemini_trusts(&file, &no_settings, &proj));
        // a folder is trusted with everything inside it; a parent rule trusts the folder's parent and everything below that
        rules(&json!({ key(&home.join("code")): "TRUST_FOLDER" }).to_string());
        assert!(gemini_trusts(&file, &no_settings, &proj));
        rules(&json!({ key(&home.join("code/blog")): "TRUST_PARENT" }).to_string());
        assert!(gemini_trusts(&file, &no_settings, &proj));
        // the longest path wins, whichever way it says
        rules(&json!({ key(&home.join("code")): "TRUST_FOLDER", key(&proj): "DO_NOT_TRUST" }).to_string());
        assert!(!gemini_trusts(&file, &no_settings, &proj));
        rules(&json!({ key(&home.join("code")): "DO_NOT_TRUST", key(&proj): "TRUST_FOLDER" }).to_string());
        assert!(gemini_trusts(&file, &no_settings, &proj));
        // a level that is not one of the three trusts nothing, and a file that is not JSON trusts nothing
        rules(&json!({ key(&proj): "TRUST_EVERYTHING" }).to_string());
        assert!(!gemini_trusts(&file, &no_settings, &proj));
        rules("not json");
        assert!(!gemini_trusts(&file, &no_settings, &proj));
        // the program strips comments from this file before it reads it
        // (the rule is written as JSON, so a path with backslashes is escaped as it must be, and the comment goes in after)
        rules(&json!({ key(&proj): "TRUST_FOLDER" }).to_string().replacen('{', "{\n  // trusted on purpose\n  ", 1));
        assert!(gemini_trusts(&file, &no_settings, &proj));
        // turning folder trust off in the user's settings trusts every folder
        assert!(gemini_trusts(&file, &json!({"security": {"folderTrust": {"enabled": false}}}), &proj));
        assert!(!gemini_trusts(&dir.join("none.json"), &json!({"security": {"folderTrust": {"enabled": true}}}), &proj));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn gemini_keeps_its_trusted_folders_where_its_own_variable_says_else_in_its_own_folder() {
        let home = temp_home("gemini-trust-file");
        let dir = home.join(".gemini");
        let elsewhere = home.join("elsewhere/trust.json");
        let said = |v: String| move |k: &str| (k == "GEMINI_CLI_TRUSTED_FOLDERS_PATH").then(|| v.clone());
        assert_eq!(gemini_trust_file(&dir, &no_env), dir.join("trustedFolders.json"));
        assert_eq!(gemini_trust_file(&dir, &said(elsewhere.to_string_lossy().into_owned())), elsewhere);
        // a value that is empty or not a full path would be read from a folder this page does not know, so it is left out
        assert_eq!(gemini_trust_file(&dir, &said(String::new())), dir.join("trustedFolders.json"));
        assert_eq!(gemini_trust_file(&dir, &said("trust.json".into())), dir.join("trustedFolders.json"));
        // and the page follows it: the folder is trusted by the moved file and not by the one in the program's own folder
        let proj = home.join("proj");
        fs::create_dir_all(&proj).unwrap();
        put(&home, ".gemini/settings.json", r#"{"mcpServers": {"a": {"command": "x"}}}"#);
        put(&home, ".gemini/trustedFolders.json", &json!({ proj.to_string_lossy(): "DO_NOT_TRUST" }).to_string());
        put(&home, "elsewhere/trust.json", &json!({ proj.to_string_lossy(): "TRUST_FOLDER" }).to_string());
        let moved = said(elsewhere.to_string_lossy().into_owned());
        assert_eq!(triples(&gemini(&home, Some(&proj), &moved).servers), [("a", "home", "on")]);
        assert_eq!(triples(&gemini(&home, Some(&proj), &no_env).servers), [("a", "home", "ask")]);
        let _ = fs::remove_dir_all(home);
    }

    /// CodeRabbit's finding on #398: Codex layers the config of every folder from the project root down to the session's, so a
    /// name the root defines is listed (and so taken) for a session started in a subfolder, and a deeper entry replaces it.
    #[test]
    fn codex_lists_the_servers_of_every_folder_from_the_project_root_down_to_the_session_folder() {
        let home = temp_home("codex-ancestors");
        let repo = home.join("shop");
        let sub = repo.join("web/admin");
        fs::create_dir_all(&sub).unwrap();
        let git = std::process::Command::new("git").args(["init", "-q"]).current_dir(&repo).status().expect("git runs");
        assert!(git.success());
        put(&repo, ".codex/config.toml", "[mcp_servers.inventory]\ncommand = \"a\"\n\n[mcp_servers.both]\ncommand = \"a\"\n");
        let names = |at: &Path| rows(&codex(&home, Some(at), &no_env).servers).into_iter().map(|r| (r.0, r.1)).collect::<Vec<_>>();
        let expect = |v: &[(&str, &'static str)]| v.iter().map(|(n, f)| (n.to_string(), *f)).collect::<Vec<_>>();
        // a nested start with no file of its own still names the root's servers
        assert_eq!(names(&sub), expect(&[("both", "project"), ("inventory", "project")]));
        // a nested file adds its own, and a name in both is listed once
        put(&sub, ".codex/config.toml", "[mcp_servers.both]\ncommand = \"b\"\n\n[mcp_servers.local]\ncommand = \"b\"\n");
        assert_eq!(names(&sub), expect(&[("inventory", "project"), ("both", "project"), ("local", "project")]));
        // a start at the root does not read the folder below it
        assert_eq!(names(&repo), expect(&[("both", "project"), ("inventory", "project")]));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn gemini_lists_by_the_allow_and_exclude_lists_of_the_user_and_the_folder_together_and_by_its_enablement_file() {
        let home = temp_home("gemini-lists");
        let proj = home.join("proj");
        put(&home, ".gemini/settings.json", r#"{"mcpServers": {"a": {"command": "x"}, "b": {"command": "x"}, "c": {"command": "x"}}, "mcp": {"allowed": ["a", "B"], "excluded": ["a"]}}"#);
        put(&home, ".gemini/trustedFolders.json", &json!({ proj.to_string_lossy(): "TRUST_FOLDER" }).to_string());
        fs::create_dir_all(&proj).unwrap();
        // allowed: only the names it lists; excluded: not the ones it lists (`a` is in both, so it is out)
        assert_eq!(states(&gemini(&home, None, &no_env)), ["a=off", "b=on", "c=off"]);
        // the folder's allow-list is used with the user's, and a server must be in both: a name only the folder allows (`c`) is
        // not allowed, and two lists with no name in common allow nothing (Gemini's own `getConsolidatedAllowedMcpServers`)
        put(&proj, ".gemini/settings.json", r#"{"mcp": {"allowed": ["c"]}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off", "c=off"]);
        put(&proj, ".gemini/settings.json", r#"{"mcp": {"allowed": ["b", "C"]}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=on", "c=off"]);
        // an empty allow-list allows nothing, which is not what a missing one does
        put(&proj, ".gemini/settings.json", r#"{"mcp": {"allowed": []}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off", "c=off"]);
        put(&proj, ".gemini/settings.json", r#"{"mcp": {"excluded": []}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=on", "c=off"]);
        // the exclusions of both are used, the user's kept when the folder has its own (their union): `a` by the user, `b` by the
        // folder (in other letters, with a space), and a list that is the only one there is (the folder's allow-list) is the list
        put(&home, ".gemini/settings.json", r#"{"mcpServers": {"a": {"command": "x"}, "b": {"command": "x"}, "c": {"command": "x"}}, "mcp": {"excluded": ["a"]}}"#);
        put(&proj, ".gemini/settings.json", r#"{"mcp": {"excluded": ["B "]}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off", "c=on"]);
        put(&proj, ".gemini/settings.json", r#"{"mcp": {"allowed": ["b", "c"]}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=on", "c=on"]);
        // a folder Gemini does not trust has none of its lists used: only the user's say what is off, and the rest wait
        let other = home.join("proj-untrusted");
        put(&other, ".gemini/settings.json", r#"{"mcp": {"allowed": ["c"], "excluded": ["b"]}}"#);
        assert_eq!(states(&gemini(&home, Some(&other), &no_env)), ["a=off", "b=ask", "c=ask"]);
        put(&proj, ".gemini/settings.json", "{}");
        // an enablement file that cannot be read turns every server off, and one that is not there turns none
        fs::remove_file(proj.join(".gemini/settings.json")).unwrap();
        put(&home, ".gemini/settings.json", r#"{"mcpServers": {"a": {"command": "x"}, "b": {"command": "x"}}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=on", "b=on"]);
        // the program looks a server up by its lower-case name and never changes the file's own keys, so `b` turns `b` off and
        // `A` turns nothing off
        put(&home, ".gemini/mcp-server-enablement.json", r#"{"A": {"enabled": false}, "b": {"enabled": false}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=on", "b=off"]);
        put(&home, ".gemini/mcp-server-enablement.json", r#"{"a": {"enabled": true}}"#);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=on", "b=on"]);
        put(&home, ".gemini/mcp-server-enablement.json", "[1, 2]");
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off"]);
        put(&home, ".gemini/mcp-server-enablement.json", "{ // Gemini reads this file as plain JSON");
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off"]);
        // a file one byte over what the page reads is not read, and one that is a folder is not a file: both turn every server off
        // (Gemini would read the first), while one of exactly the most is read
        let file = home.join(".gemini/mcp-server-enablement.json");
        let mut full = String::from(r#"{"b": {"enabled": false}}"#);
        full.push_str(&" ".repeat(MAX_FILE as usize - full.len()));
        put(&home, ".gemini/mcp-server-enablement.json", &full);
        assert_eq!(fs::metadata(&file).unwrap().len(), MAX_FILE);
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=on", "b=off"]);
        put(&home, ".gemini/mcp-server-enablement.json", &format!("{full} "));
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off"]);
        fs::remove_file(&file).unwrap();
        fs::create_dir(&file).unwrap();
        assert_eq!(states(&gemini(&home, Some(&proj), &no_env)), ["a=off", "b=off"]);
        fs::remove_dir(&file).unwrap();
        // every skill is off when skills are, and a folder's settings are not read in the home folder itself
        put(&home, ".gemini/settings.json", r#"{"skills": {"enabled": false}}"#);
        front(&home.join(".gemini/skills"), "s", Some("s"), Some("d"));
        assert_eq!(triples(&gemini(&home, None, &no_env).skills), [("s", "home", "off")]);
        put(&home, ".gemini/settings.json", "{}");
        put(&home, ".gemini/mcp-server-enablement.json", "{}");
        put(&home, ".gemini/trustedFolders.json", &json!({ home.to_string_lossy(): "TRUST_FOLDER" }).to_string());
        put(&home, ".gemini/settings.json", r#"{"mcpServers": {"only-here": {"command": "x"}}}"#);
        assert_eq!(triples(&gemini(&home, Some(&home), &no_env).servers), [("only-here", "home", "on")]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn gemini_follows_its_own_home_variable_and_is_not_found_without_a_folder() {
        let home = temp_home("gemini-home-var");
        put(&home, "elsewhere/.gemini/settings.json", r#"{"mcpServers": {"moved": {"command": "x"}}}"#);
        put(&home, ".gemini/settings.json", r#"{"mcpServers": {"usual": {"command": "x"}}}"#);
        let root = home.join("elsewhere").to_string_lossy().into_owned();
        let moved = gemini(&home, None, &|k| (k == "GEMINI_CLI_HOME").then(|| root.clone()));
        assert_eq!(triples(&moved.servers), [("moved", "home", "on")]);
        assert_eq!(triples(&gemini(&home, None, &|k| (k == "GEMINI_CLI_HOME").then(String::new)).servers), [("usual", "home", "on")]);
        let empty = home.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert!(!gemini(&empty, None, &no_env).found);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn comments_are_left_out_of_a_settings_file_but_not_out_of_a_string() {
        assert_eq!(without_comments("{\"a\": 1} // tail"), "{\"a\": 1} ");
        assert_eq!(without_comments("{/* x */\"a\": 1}"), "{\"a\": 1}");
        assert_eq!(without_comments(r#"{"u": "http://x/*y*/z", "q": "say \"//\" now"}"#), r#"{"u": "http://x/*y*/z", "q": "say \"//\" now"}"#);
        assert_eq!(without_comments("1/*a\nb*/2"), "1\n2");
        // a comment that never ends takes the rest, and a lone slash stays
        assert_eq!(without_comments("1 /* never ends"), "1 ");
        assert_eq!(without_comments("a / b"), "a / b");
    }

    /// A `SKILL.md` that is a named pipe with no writer is passed over at once, by every list that reads a skill file: opening
    /// one waits for ever. (Review of #314.) A link to a regular file is still read, and the read runs on its own thread so that
    /// a regression fails the test, not hangs it.
    #[cfg(unix)]
    #[test]
    fn a_skill_file_that_is_not_a_regular_file_is_never_opened() {
        let (root, real) = (temp_home("fifo-skill"), temp_home("fifo-skill-real"));
        fs::create_dir_all(root.join("piped")).unwrap();
        fs::create_dir_all(root.join("linked")).unwrap();
        front(&real, "target", Some("linked-skill"), Some("d"));
        std::os::unix::fs::symlink(real.join("target/SKILL.md"), root.join("linked/SKILL.md")).unwrap();
        let made = std::process::Command::new("mkfifo").arg(root.join("piped/SKILL.md")).status().expect("run mkfifo");
        assert!(made.success());
        let (tx, rx) = std::sync::mpsc::channel();
        let dir = root.clone();
        std::thread::spawn(move || {
            let _ = tx.send((
                front_matter(&dir.join("piped/SKILL.md")).is_none(),
                gemini_skills_in(&dir),
                grok_skills_in(&dir),
                codex_skills_in(&dir, "p").into_iter().map(|i| i.name).collect::<Vec<_>>(),
                skills_in(&dir, "home", None).into_iter().map(|i| i.name).collect::<Vec<_>>(),
            ));
        });
        let (piped, by_gemini, by_grok, by_codex, by_claude) = rx.recv_timeout(std::time::Duration::from_secs(20)).expect("a skill list waited on a named pipe");
        assert!(piped);
        // the pipe is passed over by every reader, and the skill reached through a link is listed by each
        assert_eq!(by_gemini, ["linked-skill"]);
        assert_eq!(by_grok, ["linked-skill"]);
        assert_eq!(by_codex, ["linked-skill"]);
        assert_eq!(by_claude, ["linked-skill"]);
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(real);
    }

    /// A `~/.grok/trusted_folders.toml` entry for the folder `p`. The path is the table's key, written as a JSON string is, whose
    /// escapes are TOML's own, so a path with backslashes (a Windows one, where `lane::tests::repo` makes the repository with
    /// git) still parses; the same text is a plain quoted path anywhere else.
    fn grok_entry(p: &Path, trusted: bool) -> String {
        format!("[folders.{}]\ntrusted = {trusted}\ndecided_at = 1\n", Value::String(p.to_string_lossy().into_owned()))
    }

    /// A made-up Grok home, a repository and a folder inside it `sub`, with servers and skills in each, and the folder not yet
    /// trusted (the test that wants trust writes `trusted_folders.toml`). `.claude/skills` holds a skill Grok also reads but
    /// this page leaves to Claude Code's own list.
    fn grok_home(name: &str) -> Option<(PathBuf, PathBuf, PathBuf)> {
        let (home, repo) = crate::lane::tests::repo(name)?;
        put(
            &home,
            ".grok/config.toml",
            &r#"disabled_mcp_servers = ["g-listed-off"]

[mcp_servers.g-alpha]
command = "/nonexistent/g-alpha"
env = { KEY = "@SECRET@" }

[mcp_servers.g-off]
command = "/nonexistent/g-off"
enabled = false

[mcp_servers.g-listed-off]
command = "/nonexistent/g-listed-off"

[mcp_servers.g-both]
command = "/nonexistent/g-both-user"

[mcp_servers.g-http]
url = "http://127.0.0.1:9/mcp"
headers = { Authorization = "@SECRET@" }

[skills]
disabled = ["off-skill"]
"#
            .replace("@SECRET@", SECRET),
        );
        put(&repo, ".grok/config.toml", "[mcp_servers.p-one]\ncommand = \"/nonexistent/p-one\"\n\n[mcp_servers.g-both]\ncommand = \"/nonexistent/g-both-project\"\n");
        let sub = repo.join("sub");
        put(&sub, ".grok/config.toml", "[mcp_servers.sub-one]\ncommand = \"/nonexistent/sub-one\"\n");
        let skills = home.join(".grok/skills");
        front(&skills, "alpha-skill", Some("alpha-skill"), Some("Alpha"));
        front(&skills, "folder-a", Some("named-a"), Some("Named differently from its folder"));
        front(&skills, "nodesc", Some("nodesc"), None);
        front(&skills, "noname", None, Some("No name"));
        front(&skills, "off-skill", Some("off-skill"), Some("Turned off in the config"));
        front(&skills, "nested/inner", Some("inner-skill"), Some("A folder down"));
        front(&skills, ".hidden", Some("hidden-skill"), Some("In a dot folder"));
        front(&skills, "dup", Some("dup"), Some("From the user folder"));
        front(&home.join(".agents/skills"), "agents-skill", Some("agents-skill"), Some("From the agents folder"));
        front(&home.join(".claude/skills"), "claude-skill", Some("claude-skill"), Some("Grok also reads this folder"));
        #[cfg(unix)]
        {
            front(&home.join("outside"), "linked", Some("linked-skill"), Some("Reached through a link"));
            std::os::unix::fs::symlink(home.join("outside/linked"), skills.join("linked")).unwrap();
        }
        front(&repo.join(".grok/skills"), "p-skill", Some("p-skill"), Some("From the project"));
        front(&repo.join(".agents/skills"), "pa-skill", Some("pa-skill"), Some("From the project's agents folder"));
        front(&repo.join(".grok/skills"), "dup", Some("dup"), Some("From the project folder"));
        Some((home, repo, sub))
    }

    #[test]
    fn grok_lists_what_it_has_as_the_program_does_in_a_project_it_trusts() {
        let Some((home, repo, sub)) = grok_home("grok-trusted") else { return };
        put(&home, ".grok/trusted_folders.toml", &grok_entry(&repo, true));
        let a = grok(&home, Some(&sub), &no_env);
        assert_eq!(a.agent, "grok");
        assert!(a.found);
        // the repository's `g-both` replaces the user's, the folder's file adds `sub-one` to the repository's, and a server is
        // off when its table says so or the user's list names it
        assert_eq!(
            triples(&a.servers),
            [
                ("g-alpha", "home", "on"),
                ("g-both", "project", "on"),
                ("g-http", "home", "on"),
                ("g-listed-off", "home", "off"),
                ("g-off", "home", "off"),
                ("p-one", "project", "on"),
                ("sub-one", "project", "on"),
            ]
        );
        // every folder down, dot folders and skills with no description or name included, and not `.claude/skills`
        let mut want = vec![
            ("agents-skill", "home", "on"),
            ("alpha-skill", "home", "on"),
            ("dup", "project", "on"),
            ("hidden-skill", "home", "on"),
            ("inner-skill", "home", "on"),
            ("named-a", "home", "on"),
            ("nodesc", "home", "on"),
            ("noname", "home", "on"),
            ("off-skill", "home", "off"),
            ("p-skill", "project", "on"),
            ("pa-skill", "project", "on"),
        ];
        if cfg!(unix) {
            want.insert(5, ("linked-skill", "home", "on"));
        }
        assert_eq!(triples(&a.skills), want);
        assert!(a.skills.iter().all(|s| s.folder.is_none()));
        let wire = serde_json::to_string(&a).unwrap();
        assert!(!wire.contains(SECRET) && !wire.contains("/nonexistent") && !wire.contains("127.0.0.1"));
        // at the repository's root the folder's own file is not read
        let at_root = grok(&home, Some(&repo), &no_env);
        assert!(!at_root.servers.iter().any(|s| s.name == "sub-one"));
        // with no project chosen, the person's own only
        let none = grok(&home, None, &no_env);
        assert!(none.servers.iter().all(|s| s.from == "home") && none.skills.iter().all(|s| s.from == "home"));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn grok_holds_a_projects_servers_and_skills_until_the_repository_is_trusted() {
        let Some((home, repo, sub)) = grok_home("grok-untrusted") else { return };
        let a = grok(&home, Some(&sub), &no_env);
        for s in a.servers.iter().filter(|s| s.from == "project") {
            assert_eq!(s.state, "ask", "{}", s.name);
        }
        // the person's own are not held, and a server turned off stays off
        assert!(a.servers.iter().any(|s| (s.name.as_str(), s.from, s.state) == ("g-alpha", "home", "on")));
        assert!(a.servers.iter().any(|s| (s.name.as_str(), s.from, s.state) == ("g-off", "home", "off")));
        // the project's skills wait, and the person's `dup` is the one in use
        assert!(a.skills.iter().any(|s| (s.name.as_str(), s.from, s.state) == ("dup", "home", "on")));
        assert!(a.skills.iter().any(|s| (s.name.as_str(), s.from, s.state) == ("p-skill", "project", "ask")));
        // only an entry for the repository's own root counts, and one that says no does not
        let file = home.join(".grok/trusted_folders.toml");
        let entry = grok_entry;
        fs::write(&file, entry(repo.parent().unwrap(), true)).unwrap();
        assert!(!grok_trusts(&file, &repo));
        fs::write(&file, entry(&sub, true)).unwrap();
        assert!(!grok_trusts(&file, &repo));
        fs::write(&file, entry(&repo, false)).unwrap();
        assert!(!grok_trusts(&file, &repo));
        fs::write(&file, format!("{}{}", entry(&repo, true), entry(&sub, false))).unwrap();
        assert!(grok_trusts(&file, &repo));
        fs::write(&file, "not toml [").unwrap();
        assert!(!grok_trusts(&file, &repo));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn grok_trusts_a_linked_worktree_through_the_first_checkouts_entry_and_not_its_own() {
        let Some((home, repo, _)) = grok_home("grok-worktree") else { return };
        let lane = home.join("code").join("web-app-lane");
        crate::lane::tests::sh(&repo, &["worktree", "add", "-q", "-b", "lane-one", &lane.to_string_lossy()]);
        put(&lane, ".grok/config.toml", "[mcp_servers.lane-one]\ncommand = \"/nonexistent/lane-one\"\n");
        let file = home.join(".grok/trusted_folders.toml");
        let entry = |p: &Path| grok_entry(p, true);
        let state = ||triples(&grok(&home, Some(&lane), &no_env).servers).into_iter().find(|s| s.0 == "lane-one").map(|s| s.2);
        // a session in a lane is held back until the repository it belongs to is trusted, however the lane's own folder is marked
        fs::write(&file, entry(&lane)).unwrap();
        assert_eq!(state(), Some("ask"));
        fs::write(&file, entry(&repo)).unwrap();
        assert_eq!(state(), Some("on"));
        let _ = fs::remove_dir_all(home);
    }

    /// The trust entries the Grok tests write parse for a path with backslashes or a quote in it, which is what a Windows path is
    /// (a plain `format!` of it made a key TOML refuses), and the reader finds the entry by that same path.
    #[test]
    fn a_grok_trust_entry_is_valid_toml_for_a_path_with_backslashes() {
        let p = Path::new(r"C:\Users\me\code\web-app");
        let doc: toml::Table = grok_entry(p, true).parse().expect("the entry is TOML");
        assert_eq!(doc["folders"][r"C:\Users\me\code\web-app"]["trusted"].as_bool(), Some(true));
        let quoted: toml::Table = grok_entry(Path::new("/tmp/odd \"name\""), false).parse().expect("a quote is escaped");
        assert_eq!(quoted["folders"]["/tmp/odd \"name\""]["trusted"].as_bool(), Some(false));
        let home = temp_home("grok-backslash");
        let file = home.join("trusted_folders.toml");
        put(&home, "trusted_folders.toml", &grok_entry(p, true));
        assert!(grok_trusts(&file, p));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn grok_follows_its_home_variable_and_is_not_found_without_a_folder() {
        let Some((home, _, _)) = grok_home("grok-home-var") else { return };
        put(&home, "elsewhere/config.toml", "[mcp_servers.moved]\ncommand = \"x\"\n");
        let root = home.join("elsewhere").to_string_lossy().into_owned();
        let moved = grok(&home, None, &|k| (k == "GROK_HOME").then(|| root.clone()));
        assert_eq!(triples(&moved.servers), [("moved", "home", "on")]);
        let empty = home.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert!(!grok(&empty, None, &no_env).found);
        let _ = fs::remove_dir_all(home);
    }

    /// The real program `bin` run with `args` in `cwd`, on a throwaway `home`, with a cleared environment and the network
    /// denied by macOS's `sandbox-exec`, so that nothing it starts can reach out. Its output and its errors, together.
    fn run_real(bin: &str, args: &[&str], cwd: &Path, home: &Path) -> String {
        let out = std::process::Command::new("sandbox-exec")
            .args(["-p", "(version 1)(allow default)(deny network*)", "/usr/bin/env", "-i", "PATH=/usr/bin:/bin:/opt/homebrew/bin"])
            .arg(format!("HOME={}", home.display()))
            .args(["TERM=dumb", "NO_COLOR=1", "CI=true", bin])
            .args(args)
            .current_dir(cwd)
            .output()
            .expect("run sandbox-exec (macOS only)");
        format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr))
    }

    /// Real check on this computer (item 261), for the day Gemini CLI changes: the installed Gemini, run on the made-up home
    /// with the network denied, lists the servers and skills this page lists, for a folder it trusts and one it does not.
    /// `MANUT_GEMINI_BIN` names the program; `cargo test -- --ignored real_gemini_agrees`.
    #[test]
    #[ignore]
    fn real_gemini_agrees() {
        let bin = std::env::var("MANUT_GEMINI_BIN").unwrap_or_else(|_| "gemini".into());
        let (home, trusted, untrusted) = gemini_home("real-gemini");
        let line = regex::Regex::new(r"(?m)^\S+ (\S+): .* - (Connected|Disconnected|Blocked|Disabled)\s*$").unwrap();
        let skill_line = regex::Regex::new(r"(?m)^(\S+) \[(Enabled|Disabled)\]\s*$").unwrap();
        for (project, is_trusted) in [(&trusted, true), (&untrusted, false)] {
            let ours = gemini(&home, Some(project), &no_env);
            let out = run_real(&bin, &["mcp", "list"], project, &home);
            assert_eq!(out.contains("untrusted"), !is_trusted, "{out}");
            let mut theirs: Vec<(String, &str)> = line.captures_iter(&out).map(|c| (c[1].to_string(), if matches!(&c[2], "Connected" | "Disconnected") { "on" } else if &c[2] == "Blocked" { "off" } else { "held" })).collect();
            theirs.sort();
            // a server held back by an untrusted folder is `ask` here, and one the program calls disabled for another reason is off
            let mut mine: Vec<(String, &str)> = ours.servers.iter().map(|s| (s.name.clone(), if s.state == "ask" { "held" } else { s.state })).collect();
            mine.sort();
            for (m, t) in mine.iter().zip(&theirs) {
                assert_eq!(m.0, t.0, "servers {out}");
                assert!(m.1 == t.1 || (m.1 == "off" && t.1 == "held"), "{}: ours {} theirs {}\n{out}", m.0, m.1, t.1);
            }
            assert_eq!(mine.len(), theirs.len(), "servers {out}");
            // skills: only the ones in use are listed by the program, which skips an untrusted folder's own
            let listing = run_real(&bin, &["skills", "list"], project, &home);
            let section = listing.split("Discovered Agent Skills:").nth(1).unwrap_or("");
            let mut theirs: Vec<(String, bool)> = skill_line.captures_iter(section).map(|c| (c[1].to_string(), &c[2] == "Disabled")).collect();
            theirs.sort();
            let mut mine: Vec<(String, bool)> = ours.skills.iter().filter(|s| s.state != "ask").map(|s| (s.name.clone(), s.state == "off")).collect();
            mine.sort();
            assert_eq!(mine, theirs, "skills {listing}");
        }
        let _ = fs::remove_dir_all(home);
        // the user's lists and a trusted folder's used together: the allow-lists meet and the exclusions add up. Here a server
        // the program blocks is `off` and one it holds back for an untrusted folder is `ask`, with nothing else to turn one off.
        let (home, trusted, untrusted) = gemini_lists_home("real-gemini-lists");
        for project in [&trusted, &untrusted] {
            let out = run_real(&bin, &["mcp", "list"], project, &home);
            let mut theirs: Vec<String> = line
                .captures_iter(&out)
                .map(|c| format!("{}={}", &c[1], match &c[2] { "Connected" | "Disconnected" => "on", "Blocked" => "off", _ => "ask" }))
                .collect();
            theirs.sort();
            let mut mine = states(&gemini(&home, Some(project), &no_env));
            mine.sort();
            assert_eq!(mine, theirs, "lists in {}\n{out}", project.display());
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Real check on this computer: the installed Grok (`grok inspect --json` and `grok mcp list --json`), run on the made-up
    /// home and repository with the network denied, discovers the servers and skills this page lists, trusted or not.
    /// `MANUT_GROK_BIN` names the program; `cargo test -- --ignored real_grok_agrees`.
    #[test]
    #[ignore]
    fn real_grok_agrees() {
        let bin = std::env::var("MANUT_GROK_BIN").unwrap_or_else(|_| "grok".into());
        let Some((home, repo, sub)) = grok_home("real-grok") else { return };
        let file = home.join(".grok/trusted_folders.toml");
        for trusted in [false, true] {
            let _ = fs::remove_file(&file);
            if trusted {
                fs::write(&file, grok_entry(&repo, true)).unwrap();
            }
            let ours = grok(&home, Some(&sub), &no_env);
            let seen: Value = serde_json::from_str(&run_real(&bin, &["inspect", "--json"], &sub, &home)).expect("grok inspect --json");
            assert_eq!(seen["projectTrusted"].as_bool(), Some(trusted), "trust");
            // `inspect` leaves out a server whose table says `enabled = false` and lists one the user's list turns off
            let mut theirs: Vec<String> = seen["mcpServers"].as_array().unwrap().iter().filter_map(|s| s["name"].as_str().map(String::from)).collect();
            theirs.sort();
            let mut mine: Vec<String> = ours.servers.iter().filter(|s| s.name != "g-off").map(|s| s.name.clone()).collect();
            mine.sort();
            assert_eq!(mine, theirs, "servers, trusted {trusted}");
            // the skills under the folders this page reads: the ones in use, each off when the program says so
            let ours_dirs = [home.join(".grok/skills"), home.join(".agents/skills"), repo.join(".grok/skills"), repo.join(".agents/skills")];
            let mut theirs: Vec<(String, bool)> = seen["skills"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|s| {
                    let path = s["source"]["path"].as_str().unwrap_or("");
                    ours_dirs.iter().any(|d| Path::new(path).starts_with(d) || Path::new(path).canonicalize().is_ok_and(|p| p.starts_with(d.canonicalize().unwrap_or_else(|_| d.clone()))))
                })
                .map(|s| (s["name"].as_str().unwrap().to_string(), s["disabled"].as_bool() == Some(true)))
                .collect();
            theirs.sort();
            let mut mine: Vec<(String, bool)> = ours.skills.iter().filter(|s| s.state != "ask").map(|s| (s.name.clone(), s.state == "off")).collect();
            mine.sort();
            assert_eq!(mine, theirs, "skills, trusted {trusted}");
        }
        // a linked worktree (a lane) is trusted through the first checkout's entry, not through an entry for its own folder
        let lane = home.join("code").join("web-app-lane");
        crate::lane::tests::sh(&repo, &["worktree", "add", "-q", "-b", "lane-real", &lane.to_string_lossy()]);
        put(&lane, ".grok/config.toml", "[mcp_servers.lane-one]\ncommand = \"/nonexistent/lane-one\"\n");
        for (marked, trusted) in [(&lane, false), (&repo, true)] {
            fs::write(&file, grok_entry(marked, true)).unwrap();
            let seen: Value = serde_json::from_str(&run_real(&bin, &["inspect", "--json"], &lane, &home)).expect("grok inspect --json in a worktree");
            assert_eq!(seen["projectTrusted"].as_bool(), Some(trusted), "worktree, entry for {}", marked.display());
            let ours = grok(&home, Some(&lane), &no_env);
            assert_eq!(ours.servers.iter().find(|s| s.name == "lane-one").map(|s| s.state), Some(if trusted { "on" } else { "ask" }));
        }
        // `mcp list` at the repository's root: the same servers, and the same ones off or from the project
        let listed: Value = serde_json::from_str(&run_real(&bin, &["mcp", "list", "--json"], &repo, &home)).expect("grok mcp list --json");
        let at_root = grok(&home, Some(&repo), &no_env);
        let mut theirs: Vec<(String, bool, bool)> = listed.as_array().unwrap().iter().map(|s| (s["name"].as_str().unwrap().to_string(), s["enabled"].as_bool() == Some(false), s["scope"] == "project")).collect();
        theirs.sort();
        let mut mine: Vec<(String, bool, bool)> = at_root.servers.iter().map(|s| (s.name.clone(), s.state == "off", s.from == "project")).collect();
        mine.sort();
        assert_eq!(mine, theirs, "mcp list");
        let _ = fs::remove_dir_all(home);
    }
}
