//! The Agent Client Protocol's agent registry (agentclientprotocol/registry, Apache-2.0), offered on Settings ›
//! Providers as pre-filled versions of the person's own agents (item 101c).
//!
//! - **A pinned copy, never fetched.** The registry is the file one of its releases published, committed in
//!   `acp-registry/registry.json` with its address, tag, commit and SHA-256 in `acp-registry/pin.json`
//!   (`scripts/pin-acp-registry.mjs` writes both, by hand) and compiled in here. Nothing in the app asks the network for
//!   it, so the list changes only when someone pins a newer release and the change is reviewed like any other.
//! - **Read entry by entry.** Each entry is read on its own ([`read`]); one that is not an agent entry (a field missing or
//!   of the wrong kind, an id that is not plain, a download that is not https) is skipped and counted, never fatal.
//! - **Only what manut can run without running anything else.** The registry says how to run an agent through `npx`,
//!   `uvx` or a downloaded archive. manut never runs any of them: it shows the install line (`npm install -g`, `uv tool
//!   install`) or the archive's address for the person to install from, and then starts the command that installs, as
//!   it starts an agent the person added by hand. An entry is offered only when that command, its arguments and its
//!   install line pass [`custom_agents::check`] and what a bot's draft is held to besides ([`custom_agents::bot_refusal`]:
//!   no shell, interpreter or built-in agent's program); when its arguments are one of the start lines read here
//!   ([`STARTS`], words that only start its ACP server, so the registry can never add an option that skips an ask); and
//!   when the registry's own checks have not set it aside (its `quarantine.json`).
//! - **Variables the person fills (item 263c).** An entry may name environment variables ([`Offer::env`]). No value the
//!   registry gives is ever applied: the person types each on the page's card, the shell keeps it in the keychain
//!   (`acp_env.rs`), and Add is refused until every name has a value. The registry's own value is shown only as a
//!   suggestion ([`EnvVar::suggested`]).
//! - **No second way in.** This module writes nothing. Add on the confirm card is the same `custom_agent_confirm` the
//!   form's card uses, which checks the entry again and writes it into `~/.manut/custom-agents.json`. From there it is a
//!   person's own agent like any other: its asks come through `session/request_permission` to the one ask path, and the
//!   registry names no session modes for it (its schema has none), so nothing here sets or skips one.
//! - **Not offered twice.** An entry that is an agent manut already offers (by its id, its program, or [`SAME_AS`]) is
//!   listed as already there; one whose program a person's own agent already runs, as theirs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::custom_agents::{self, CustomAgent};
use crate::platform::Os;

/// The pinned registry, byte for byte as its release published it.
pub const REGISTRY: &str = include_str!("../acp-registry/registry.json");
/// Where [`REGISTRY`] came from, its SHA-256, the registry's quarantine list at that commit and the npm packages' commands.
pub const PIN: &str = include_str!("../acp-registry/pin.json");

/// At most this many entries are read.
pub const MAX_ENTRIES: usize = 512;
/// A description is shown up to this many characters.
pub const DESCRIPTION_MAX: usize = 300;

/// The arguments an offered entry may start its agent with: each line only starts the agent's ACP server, read in the
/// pinned registry. A line not here (a later pin's, or one with any other option) is listed as not checked and not
/// offered until someone reads what it does and adds it: the rule turned round, as for Settings › Providers' extra
/// arguments, so a registry entry can never bring an option that lets its agent act without asking.
pub const STARTS: [&[&str]; 7] = [
    // the program is itself an ACP server (Codex's and Claude's adapters, Amp's, pi's, Mistral Vibe's `vibe-acp`, ...)
    &[],
    &["acp"],
    &["--acp"],
    // Junie
    &["--acp=true"],
    // Cortex Code
    &["acp", "serve"],
    // Harn
    &["serve", "acp"],
    // Kimchi
    &["--mode", "acp"],
];

/// Registry entries that are an agent manut already offers under another program: the registry runs each through an ACP
/// adapter of its own, and manut runs the agent itself. The other agents manut offers are matched by id or program.
pub const SAME_AS: [(&str, &str); 4] = [
    // "Claude Agent", Anthropic's Agent SDK over ACP: manut runs Claude Code itself
    ("claude-acp", "claude"),
    // Codex over ACP: manut runs Codex's own app-server
    ("codex-acp", "codex"),
    // Antigravity's ACP server from its extension downloads: manut's Antigravity row runs `agy acp`
    ("antigravity-acp", "agy"),
    // pi over ACP: manut runs pi's own RPC
    ("pi-acp", "pi"),
];

/// What `pin.json` holds.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
pub struct Pin {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub commit: String,
    #[serde(default)]
    pub published: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub license: String,
    /// The registry's own `quarantine.json` at the pinned commit: entry id -> its reason.
    #[serde(default)]
    pub quarantine: BTreeMap<String, String>,
    /// npm package spec (as the registry writes it) -> the command it installs.
    #[serde(default)]
    pub bins: BTreeMap<String, String>,
}

impl Pin {
    /// `pin.json` read; one that cannot be read is an empty pin (no quarantine, no npm commands), never fatal.
    pub fn parse(text: &str) -> Pin {
        serde_json::from_str(text).unwrap_or_default()
    }
}

/// One way the registry says to run an agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    /// npx and uvx: the package spec; a binary: the command inside the archive.
    pub cmd: String,
    pub args: Vec<String>,
    /// The environment variables it names, each with the value the registry writes for it (shown as a suggestion only;
    /// never applied).
    pub env: Vec<(String, String)>,
    /// A binary's archive (https) and its SHA-256 when the registry gives one.
    pub archive: String,
    pub sha256: String,
}

/// One agent of the registry, as read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub authors: Vec<String>,
    pub license: String,
    pub website: String,
    pub repository: String,
    pub npx: Option<Launch>,
    pub uvx: Option<Launch>,
    /// Platform target (`darwin-aarch64`, ...) -> its archive.
    pub binary: BTreeMap<String, Launch>,
}

/// The longest variable name read, in bytes. A name longer is not an agent entry's.
pub const ENV_NAME_MAX: usize = 128;
/// At most this many variables per launch.
pub const ENV_MAX: usize = 32;
/// The registry's own value is shown as a suggestion only up to this many bytes, and only when it is printable ASCII.
pub const SUGGESTED_MAX: usize = 64;

/// `^[a-z0-9][a-z0-9._-]{0,63}$`
pub fn id_ok(id: &str) -> bool {
    let b = id.as_bytes();
    (1..=64).contains(&b.len()) && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-'))
}

/// At most `n` characters of one line.
fn clip(t: &str, n: usize) -> String {
    let one = t.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= n {
        one
    } else {
        format!("{}…", one.chars().take(n - 1).collect::<String>())
    }
}

/// A string field, or `None` when it is missing, not a string, or longer than `max`.
fn text(v: &Value, k: &str, max: usize) -> Option<String> {
    v.get(k).and_then(Value::as_str).filter(|s| s.chars().count() <= max).map(str::to_string)
}

/// An https address as given, or "" for anything else (another scheme, a space, a control character, too long).
fn https(v: &Value, k: &str) -> String {
    text(v, k, 2048).filter(|s| s.starts_with("https://") && s.len() > 8 && !s.chars().any(|c| c.is_whitespace() || c.is_control())).unwrap_or_default()
}

/// Whether `k` is a variable's name as the registry may write one: 1 to [`ENV_NAME_MAX`] bytes of `[A-Za-z0-9_]`, not
/// starting with a digit.
pub fn env_name_ok(k: &str) -> bool {
    (1..=ENV_NAME_MAX).contains(&k.len()) && k.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_') && !k.as_bytes()[0].is_ascii_digit()
}

/// A launch's `args` and `env`: a list of strings, and an object of strings whose names are plain.
fn args_env(v: &Value) -> Option<(Vec<String>, Vec<(String, String)>)> {
    let args = match v.get("args") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) if a.len() <= 32 => a.iter().map(|x| x.as_str().map(str::to_string)).collect::<Option<Vec<_>>>()?,
        _ => return None,
    };
    let env = match v.get("env") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Object(m)) if m.len() <= ENV_MAX => {
            let mut out = Vec::new();
            for (k, val) in m {
                match val.as_str() {
                    Some(s) if env_name_ok(k) => out.push((k.clone(), s.to_string())),
                    _ => return None,
                }
            }
            out
        }
        _ => return None,
    };
    Some((args, env))
}

fn package(v: &Value) -> Option<Launch> {
    let cmd = text(v, "package", 214).filter(|s| !s.trim().is_empty())?;
    let (args, env) = args_env(v)?;
    Some(Launch { cmd, args, env, archive: String::new(), sha256: String::new() })
}

fn archive(v: &Value) -> Option<Launch> {
    let cmd = text(v, "cmd", 512).filter(|s| !s.trim().is_empty())?;
    let archive = https(v, "archive");
    if archive.is_empty() {
        return None;
    }
    let sha256 = text(v, "sha256", 64).filter(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit())).map(|s| s.to_ascii_lowercase()).unwrap_or_default();
    let (args, env) = args_env(v)?;
    Some(Launch { cmd, args, env, archive, sha256 })
}

/// One entry, or `None` when it is not an agent entry manut can read. A distribution of a kind it does not know, or
/// one that is malformed, is dropped on its own; an entry left with none is not read.
fn entry(v: &Value) -> Option<Entry> {
    let id = text(v, "id", 64).filter(|s| id_ok(s))?;
    let name = text(v, "name", 160).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())?;
    let version = text(v, "version", 64).unwrap_or_default();
    let description = text(v, "description", 4096).map(|d| clip(&d, DESCRIPTION_MAX)).unwrap_or_default();
    let authors = v.get("authors").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).take(16).map(|s| clip(s, 120)).collect()).unwrap_or_default();
    let dist = v.get("distribution").filter(|d| d.is_object())?;
    let npx = dist.get("npx").and_then(package);
    let uvx = dist.get("uvx").and_then(package);
    let binary: BTreeMap<String, Launch> = dist
        .get("binary")
        .and_then(Value::as_object)
        .map(|m| m.iter().filter(|(t, _)| t.len() <= 64).filter_map(|(t, l)| archive(l).map(|l| (t.clone(), l))).collect())
        .unwrap_or_default();
    if npx.is_none() && uvx.is_none() && binary.is_empty() {
        return None;
    }
    Some(Entry {
        id,
        name,
        version,
        description,
        authors,
        license: text(v, "license", 128).unwrap_or_default(),
        website: https(v, "website"),
        repository: https(v, "repository"),
        npx,
        uvx,
        binary,
    })
}

/// The registry's entries, each read on its own, and how many were skipped. A file that is not the registry's shape
/// reads as no entries and one skip.
pub fn read(text: &str) -> (Vec<Entry>, usize) {
    let Some(list) = serde_json::from_str::<Value>(text).ok().and_then(|v| v.get("agents").and_then(Value::as_array).cloned()) else {
        return (Vec::new(), 1);
    };
    let mut out: Vec<Entry> = Vec::new();
    let mut skipped = 0;
    for v in list.iter().take(MAX_ENTRIES) {
        match entry(v) {
            Some(e) if !out.iter().any(|o| o.id == e.id) => out.push(e),
            _ => skipped += 1,
        }
    }
    (out, skipped + list.len().saturating_sub(MAX_ENTRIES))
}

/// A uvx package spec's name (the command `uvx` runs, which takes the package's name: `uvx --help`, "Run a command
/// provided by a Python package") and its install line, with `name@1.2` written as the requirement `name==1.2`.
fn uv_tool(spec: &str) -> (String, String) {
    let end = spec.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))).unwrap_or(spec.len());
    let (name, rest) = spec.split_at(end);
    let rest = rest.strip_prefix('@').map(|v| format!("=={v}")).unwrap_or_else(|| rest.to_string());
    (name.to_string(), format!("uv tool install {name}{rest}"))
}

/// The file name of an archive's command (`./dist-package/cursor-agent` -> `cursor-agent`).
fn file_name(cmd: &str) -> String {
    cmd.rsplit(['/', '\\']).next().unwrap_or(cmd).to_string()
}

/// How an offered entry is installed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    Npx,
    Uvx,
    Binary,
    #[serde(rename = "")]
    None,
}

/// Where an entry stands for this person on this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    /// Add… opens the confirm card.
    Offered,
    /// An agent manut already offers (`note`: its name).
    There,
    /// A person's own agent already runs its program (`note`: that agent's name).
    Yours,
    /// The registry's own checks set it aside (`note`: the registry's reason).
    Quarantine,
    /// No way to run it on this computer.
    Platform,
    /// It names a variable manut never fills (`acp_env::name_ok`: `PATH`, `HOME`, `DYLD_*`, an account's home folder;
    /// `note`: those names), so it could never start with what it needs.
    Env,
    /// Its arguments are not a start line read here ([`STARTS`]; `note`: the arguments).
    Start,
    /// Its npm package's command is not in the pin.
    Bin,
    /// The custom-agent checks refused it (`note`: the check's code, `ag.why.<code>`).
    Refused,
}

/// One registry entry as the page lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Offer {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub authors: Vec<String>,
    pub license: String,
    pub website: String,
    pub repository: String,
    pub state: State,
    pub note: String,
    /// What Add makes, once a way to run it on this computer was found: its name, program, arguments and install line.
    pub label: String,
    pub program: String,
    pub args: Vec<String>,
    pub install: String,
    pub via: Via,
    /// A binary's archive for this computer and its SHA-256, shown for the person to download (manut never does).
    pub archive: String,
    pub sha256: String,
    /// The environment variables the way picked for this computer names (item 263c), in the registry's order of names:
    /// each must have a value the person kept before Add, and only these are ever filled at a start. Listed for an entry
    /// that is offered or already the person's own, so the card can replace or remove what is kept.
    pub env: Vec<EnvVar>,
    /// `yours` only, for an entry that names variables: the person's own agent runs this entry's program but was added by
    /// hand, not from this entry, so no value kept for the entry is ever filled at its start (`acp_env::for_start` reads
    /// `registry`). Its `env` is then empty, so the card that would keep values it never receives is not shown, and the row
    /// says how to link it. An entry with no variables has nothing to link, and is never `hand`.
    pub hand: bool,
}

/// One variable a registry entry names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EnvVar {
    pub name: String,
    /// The value the registry writes for it, shown beside the field as its suggestion: public text of the compiled-in copy,
    /// never applied by itself. Empty when it is longer than [`SUGGESTED_MAX`] bytes or not printable ASCII.
    pub suggested: String,
}

impl EnvVar {
    fn of((name, value): &(String, String)) -> EnvVar {
        let printable = value.len() <= SUGGESTED_MAX && value.bytes().all(|c| (0x20..0x7f).contains(&c));
        EnvVar { name: name.clone(), suggested: if printable { value.clone() } else { String::new() } }
    }
}

/// The way entry `e` runs on `target` and `os`: how, its launch, the program and the install line. `Err(true)` when
/// its only way was an npm package whose command is not in the pin, `Err(false)` when there is none for this computer.
fn pick<'a>(e: &'a Entry, pin: &Pin, target: &str, os: Os) -> Result<(Via, &'a Launch, String, String), bool> {
    // A command npm installs on Windows is a .cmd file, which only a shell starts and manut never starts, so there only
    // an archive or uv's command is taken; elsewhere an install line the person can run comes before a download.
    let order: &[Via] = if os == Os::Windows { &[Via::Binary, Via::Uvx] } else { &[Via::Npx, Via::Uvx, Via::Binary] };
    let mut no_bin = false;
    for via in order {
        match via {
            Via::Npx => {
                if let Some(l) = &e.npx {
                    match pin.bins.get(&l.cmd) {
                        Some(bin) => return Ok((*via, l, bin.clone(), format!("npm install -g {}", l.cmd))),
                        None => no_bin = true,
                    }
                }
            }
            Via::Uvx => {
                if let Some(l) = &e.uvx {
                    let (program, install) = uv_tool(&l.cmd);
                    return Ok((*via, l, program, install));
                }
            }
            Via::Binary => {
                if let Some(l) = e.binary.get(target) {
                    return Ok((*via, l, file_name(&l.cmd), String::new()));
                }
            }
            Via::None => {}
        }
    }
    Err(no_bin)
}

/// What entry `id` of `registry` names for this computer, for the agent `c` added from it: the variables' names, when
/// `c` still runs the entry's program with exactly its arguments. `None` when the entry is gone, has no way to run here,
/// or `c` runs something else: then no value is filled (`acp_env::declared_for` refuses the start).
///
/// The program must be the entry's own bare name, spelt exactly, never a path that merely ends in it: a bare name is found
/// only in the folders the built-in agents are found in (`custom_agents::find`), while `/tmp/auggie` would run whatever
/// file a record names. The registry carries no hash of an installed program (npx and uvx are launchers that fetch the
/// package, and a binary's SHA-256 is of its archive), so the folders are the trust, as they are for every built-in.
pub fn declared_in(registry: &str, pin: &Pin, target: &str, os: Os, id: &str, c: &CustomAgent) -> Option<Vec<String>> {
    let (entries, _) = read(registry);
    let e = entries.iter().find(|e| e.id == id)?;
    let (_, l, program, _) = pick(e, pin, target, os).ok()?;
    let same = c.program == program && custom_agents::bare_ok(&c.program) && c.args == l.args;
    same.then(|| l.env.iter().map(|(n, _)| n.clone()).collect())
}

/// [`declared_in`] on this computer, from the compiled-in copy.
pub fn declared_here(id: &str, c: &CustomAgent) -> Option<Vec<String>> {
    declared_in(REGISTRY, &Pin::parse(PIN), &target_here(), Os::current(), id, c)
}

/// The names entry `id` names for this computer, whatever agent runs it: what the card may keep. `None` for an id the
/// pinned copy does not list, or one with no way to run here.
pub fn names_here(id: &str) -> Option<Vec<String>> {
    names_in(REGISTRY, &Pin::parse(PIN), &target_here(), Os::current(), id)
}

pub fn names_in(registry: &str, pin: &Pin, target: &str, os: Os, id: &str) -> Option<Vec<String>> {
    let (entries, _) = read(registry);
    let e = entries.iter().find(|e| e.id == id)?;
    let (_, l, _, _) = pick(e, pin, target, os).ok()?;
    Some(l.env.iter().map(|(n, _)| n.clone()).collect())
}

/// An agent manut already offers: its id, program and name.
pub type Row = (&'static str, &'static str, &'static str);

/// The built-ins and the generic ACP agents.
pub fn rows() -> Vec<Row> {
    crate::sessions::AGENTS.iter().map(|a| (a.id, a.program, a.label)).chain(crate::acp_agents::ACP_LIST.iter().map(|e| (e.agent.id, e.agent.program, e.agent.label))).collect()
}

/// The registry's name as a custom agent's name: the characters a name may hold, at most 40; else its id.
fn label_of(name: &str, id: &str) -> String {
    let kept: String = name.chars().map(|c| if c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | '+') { c } else { ' ' }).collect();
    let one = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = one.chars().take(custom_agents::LABEL_MAX).collect();
    let cut = cut.trim().to_string();
    if custom_agents::label_ok(&cut) {
        cut
    } else {
        id.chars().take(custom_agents::LABEL_MAX).collect()
    }
}

/// This computer's platform target, as the registry names them (FORMAT.md, "Platform Targets").
pub fn target_here() -> String {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        o => o,
    };
    let base = format!("{os}-{}", std::env::consts::ARCH);
    if cfg!(target_env = "musl") {
        format!("{base}-musl")
    } else {
        base
    }
}

/// Every program `e` could run as (each way, each platform): how it is matched to the agents already there.
fn programs(e: &Entry, pin: &Pin) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(b) = e.npx.as_ref().and_then(|l| pin.bins.get(&l.cmd)) {
        out.push(custom_agents::program_base(b));
    }
    if let Some(l) = &e.uvx {
        out.push(custom_agents::program_base(&uv_tool(&l.cmd).0));
    }
    out.extend(e.binary.values().map(|l| custom_agents::program_base(&file_name(&l.cmd))));
    out.retain(|p| !p.is_empty());
    out.sort();
    out.dedup();
    out
}

/// Where entry `e` stands for target `target` on `os`, beside the agents manut offers (`rows`) and the person's own.
pub fn offer(e: &Entry, pin: &Pin, target: &str, os: Os, rows: &[Row], mine: &[CustomAgent]) -> Offer {
    let mut o = Offer {
        id: e.id.clone(),
        name: e.name.clone(),
        version: e.version.clone(),
        description: e.description.clone(),
        authors: e.authors.clone(),
        license: e.license.clone(),
        website: e.website.clone(),
        repository: e.repository.clone(),
        state: State::Offered,
        note: String::new(),
        label: String::new(),
        program: String::new(),
        args: Vec::new(),
        install: String::new(),
        via: Via::None,
        archive: String::new(),
        sha256: String::new(),
        env: Vec::new(),
        hand: false,
    };
    let picked = pick(e, pin, target, os);
    let progs = programs(e, pin);
    let same = SAME_AS.iter().find(|(r, _)| *r == e.id).and_then(|(_, id)| rows.iter().find(|r| r.0 == *id));
    if let Some(r) = same.or_else(|| rows.iter().find(|r| r.0 == e.id || progs.iter().any(|p| p == r.1 || p == r.0))) {
        o.state = State::There;
        o.note = r.2.to_string();
        return o;
    }
    // Every record that runs this entry's program is a candidate, and one linked to this entry (it was added from it) wins over a
    // hand-added one that comes first in the file: only the linked one is ever given the kept values, so it decides the card.
    let runs_it = |c: &&CustomAgent| progs.contains(&custom_agents::program_base(&c.program));
    let found = mine.iter().filter(runs_it).find(|c| c.registry == e.id).or_else(|| mine.iter().find(runs_it));
    if let Some(c) = found {
        o.state = State::Yours;
        o.note = c.label.clone();
        // the card stays reachable for the person's own one added from this entry, to replace or remove what is kept for
        // it; one added by hand is never given those values, so it gets no card, only the way to link it
        if let Ok((_, l, _, _)) = &picked {
            if l.env.is_empty() {
                return o;
            }
            if c.registry != e.id {
                o.hand = true;
                return o;
            }
            o.env = l.env.iter().map(EnvVar::of).collect();
        }
        return o;
    }
    if let Some(why) = pin.quarantine.get(&e.id) {
        o.state = State::Quarantine;
        o.note = clip(why, 200);
        return o;
    }
    let l = match picked {
        Ok((via, l, program, install)) => {
            o.via = via;
            o.program = program;
            o.install = install;
            if via == Via::Binary {
                o.archive = l.archive.clone();
                o.sha256 = l.sha256.clone();
            }
            l
        }
        Err(no_bin) => {
            o.state = if no_bin { State::Bin } else { State::Platform };
            return o;
        }
    };
    o.label = label_of(&e.name, &e.id);
    o.args = l.args.clone();
    if !STARTS.iter().any(|s| s.iter().copied().eq(l.args.iter().map(String::as_str))) {
        o.state = State::Start;
        o.note = l.args.join(" ");
        return o;
    }
    // the checks a bot's draft gets, then every check of a person's own agent (the id is the card's to choose)
    let probe = CustomAgent { id: "acp-registry-entry".into(), label: o.label.clone(), program: o.program.clone(), args: o.args.clone(), install: o.install.clone(), registry: String::new() };
    if let Some(why) = custom_agents::bot_refusal(&probe.program).or_else(|| custom_agents::check(&probe, os, |_: &Path| false).err()) {
        o.state = State::Refused;
        o.note = why.code();
        return o;
    }
    let never: Vec<&str> = l.env.iter().map(|(n, _)| n.as_str()).filter(|n| !crate::acp_env::name_ok(n)).collect();
    if !never.is_empty() {
        o.state = State::Env;
        o.note = never.join(", ");
        return o;
    }
    o.env = l.env.iter().map(EnvVar::of).collect();
    o
}

/// What the page shows of the pin: where the copy came from and when.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PinInfo {
    pub source: String,
    pub tag: String,
    pub commit: String,
    pub published: String,
    pub sha256: String,
}

/// The page's list: the pin, how many entries were skipped, and every entry read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RegistryList {
    pub pin: PinInfo,
    pub skipped: usize,
    pub agents: Vec<Offer>,
}

pub fn list_for(registry: &str, pin: &Pin, target: &str, os: Os, rows: &[Row], mine: &[CustomAgent]) -> RegistryList {
    let (entries, skipped) = read(registry);
    RegistryList {
        pin: PinInfo { source: pin.source.clone(), tag: pin.tag.clone(), commit: pin.commit.clone(), published: pin.published.clone(), sha256: pin.sha256.clone() },
        skipped,
        agents: entries.iter().map(|e| offer(e, pin, target, os, rows, mine)).collect(),
    }
}

/// The list on this computer, beside the person's own agents as the file holds them now.
pub fn list_here() -> RegistryList {
    let mine = custom_agents::load_here().agents;
    list_for(REGISTRY, &Pin::parse(PIN), &target_here(), Os::current(), &rows(), &mine)
}

/// What the confirm card says of an entry from the registry, beside the command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Source {
    pub id: String,
    pub name: String,
    pub version: String,
    pub via: Via,
    pub install: String,
    pub archive: String,
    pub sha256: String,
    pub website: String,
    pub repository: String,
    pub license: String,
    pub tag: String,
}

/// The confirm card for a registry entry: the same card as the form's and a bot draft's (the checked entry and the exact
/// command), and where it comes from.
#[derive(Debug, Clone, Serialize)]
pub struct RegistryPreview {
    pub entry: CustomAgent,
    pub command: Option<String>,
    pub registry: Source,
}

/// The card for `o` in `home`: refused unless it is offered, then drafted as a bot's draft is (the custom-agent checks,
/// no shell, interpreter or built-in program, an id free in the person's file) and its command resolved in `dirs`.
/// Writes nothing; Add is the form's `custom_agent_confirm`. A refusal is `why:<code>`.
///
/// An entry that names variables (item 263c) has a card only once `kept` says every name has a value (`why:env`
/// otherwise; a keychain that cannot be read is `keychain`, never taken as nothing kept), and its entry carries the
/// registry's id, which is what lets a start fill those values.
pub fn preview_in<X: Fn(&Path) -> bool>(home: &Path, o: &Offer, tag: &str, dirs: &[PathBuf], os: Os, is_program: X, kept: impl Fn(&str) -> Result<bool, String>) -> Result<RegistryPreview, String> {
    match o.state {
        State::Offered => {}
        State::There => return Err("why:builtin".into()),
        State::Yours => return Err("why:dup".into()),
        State::Refused => return Err(format!("why:{}", o.note)),
        _ => return Err("why:registry".into()),
    }
    for v in &o.env {
        if !kept(&v.name)? {
            return Err("why:env".into());
        }
    }
    let mut entry = custom_agents::bot_draft(home, &o.label, &o.program, &o.args, &o.install, os, &is_program).map_err(|w| format!("why:{}", w.code()))?;
    if !o.env.is_empty() {
        entry.registry = o.id.clone();
    }
    let command = custom_agents::command(&entry, dirs, &is_program, os);
    let registry = Source {
        id: o.id.clone(),
        name: o.name.clone(),
        version: o.version.clone(),
        via: o.via,
        install: o.install.clone(),
        archive: o.archive.clone(),
        sha256: o.sha256.clone(),
        website: o.website.clone(),
        repository: o.repository.clone(),
        license: o.license.clone(),
        tag: tag.to_string(),
    };
    Ok(RegistryPreview { entry, command, registry })
}

/// The card for registry entry `id` on this computer, read against the person's file as it is now.
pub fn preview_here(id: &str) -> Result<RegistryPreview, String> {
    let home = custom_agents::home().ok_or("why:file")?;
    let pin = Pin::parse(PIN);
    let list = list_here();
    let o = list.agents.iter().find(|o| o.id == id).ok_or("why:registry")?;
    preview_in(&home, o, &pin.tag, &crate::sessions::host_dirs(), Os::current(), crate::sessions::is_program_file, |name| crate::acp_env::kept_one(id, name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use sha2::{Digest, Sha256};

    const MAC: &str = "darwin-aarch64";

    fn pinned() -> (Vec<Entry>, Pin) {
        (read(REGISTRY).0, Pin::parse(PIN))
    }

    fn state_of<'a>(l: &'a RegistryList, id: &str) -> &'a Offer {
        l.agents.iter().find(|o| o.id == id).unwrap_or_else(|| panic!("{id} is not listed"))
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-acp-registry-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// The committed file is the release's file: its SHA-256 is the pin's, the pin names the release it came from and
    /// the commit its tag names, and every entry of it is read.
    #[test]
    fn the_pinned_file_is_the_one_its_pin_names() {
        let pin = Pin::parse(PIN);
        let sum: String = Sha256::digest(REGISTRY.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(sum, pin.sha256);
        assert_eq!(pin.source, format!("https://github.com/agentclientprotocol/registry/releases/download/{}/registry.json", pin.tag));
        let short = pin.tag.rsplit('-').next().unwrap();
        assert!(pin.tag.starts_with('v') && short.len() >= 7 && pin.commit.len() == 40 && pin.commit.starts_with(short), "{pin:?}");
        assert!(pin.published.starts_with(&pin.tag[1..11].replace('.', "-")), "{}", pin.published);
        assert_eq!(pin.license, "Apache-2.0");
        let (entries, skipped) = read(REGISTRY);
        let raw: Value = serde_json::from_str(REGISTRY).unwrap();
        assert_eq!((entries.len(), skipped), (raw["agents"].as_array().unwrap().len(), 0));
        // each npm command in the pin is one of the registry's packages, and a plain program name
        for (spec, bin) in &pin.bins {
            assert!(entries.iter().any(|e| e.npx.as_ref().is_some_and(|l| &l.cmd == spec)), "{spec}");
            assert!(custom_agents::bare_ok(bin), "{spec}: {bin}");
        }
    }

    /// The registry names no session modes, or anything else manut would act on: every field of every pinned entry is
    /// one of the schema's (agent.schema.json at the pinned commit), and the reader takes only the ones it needs.
    #[test]
    fn the_registry_names_no_modes() {
        let raw: Value = serde_json::from_str(REGISTRY).unwrap();
        let fields = ["id", "name", "version", "description", "repository", "website", "authors", "license", "license_url", "icon", "distribution"];
        for a in raw["agents"].as_array().unwrap() {
            let id = a["id"].as_str().unwrap();
            assert!(a.as_object().unwrap().keys().all(|k| fields.contains(&k.as_str())), "{id}");
            for (kind, d) in a["distribution"].as_object().unwrap() {
                let launches: Vec<&Value> = if kind == "binary" { d.as_object().unwrap().values().collect() } else { vec![d] };
                for l in launches {
                    let ok = ["package", "archive", "sha256", "cmd", "args", "env"];
                    assert!(l.as_object().unwrap().keys().all(|k| ok.contains(&k.as_str())), "{id} {kind}");
                }
            }
        }
    }

    /// A bad or missing entry is skipped and counted, never fatal; the good ones are still read, and a file that is not
    /// the registry at all, or a pin that cannot be read, lists nothing or offers nothing that needs the pin.
    #[test]
    fn a_bad_or_missing_entry_is_skipped_never_fatal() {
        let good = json!({"id": "acme", "name": "Acme Agent", "version": "1.0.0", "description": "An agent.", "distribution": {"binary": {"darwin-aarch64": {"archive": "https://example.com/acme.tar.gz", "cmd": "./acme", "args": ["acp"]}}}});
        let text = json!({"version": "1.0.0", "agents": [
            good,
            {"name": "No id", "distribution": {"npx": {"package": "x@1"}}},
            {"id": "../evil", "name": "Evil", "distribution": {"npx": {"package": "x@1"}}},
            {"id": "Upper", "name": "Upper", "distribution": {"npx": {"package": "x@1"}}},
            {"id": "noname", "name": 3, "distribution": {"npx": {"package": "x@1"}}},
            {"id": "nodist", "name": "No distribution"},
            {"id": "badargs", "name": "Bad args", "distribution": {"npx": {"package": "x@1", "args": [1]}}},
            {"id": "badenv", "name": "Bad env", "distribution": {"npx": {"package": "x@1", "env": {"A B": "1"}}}},
            {"id": "plainhttp", "name": "Plain http", "distribution": {"binary": {"darwin-aarch64": {"archive": "http://example.com/x.tgz", "cmd": "./x"}}}},
            {"id": "acme", "name": "Acme again", "distribution": {"npx": {"package": "y@1"}}},
            "not an object",
            null,
            // a kind it does not know is dropped, the kind it knows still read
            {"id": "mixed", "name": "Mixed", "distribution": {"docker": {"image": "x"}, "binary": {"darwin-aarch64": {"archive": "https://example.com/m.zip", "cmd": "./m"}}}}
        ]})
        .to_string();
        let (entries, skipped) = read(&text);
        assert_eq!(entries.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["acme", "mixed"]);
        assert_eq!(skipped, 11);
        let l = list_for(&text, &Pin::default(), MAC, Os::Unix, &rows(), &[]);
        assert_eq!(state_of(&l, "acme").state, State::Offered);
        assert_eq!(state_of(&l, "mixed").state, State::Offered);
        // not the registry: nothing, one skip
        for bad in ["", "not json", "[]", "{\"agents\": 3}"] {
            assert_eq!(read(bad), (Vec::new(), 1), "{bad}");
            assert!(list_for(bad, &Pin::default(), MAC, Os::Unix, &rows(), &[]).agents.is_empty());
        }
        // a pin that cannot be read: the pinned registry still lists, and an npm entry, whose command is the pin's, is
        // not offered
        assert_eq!(Pin::parse("{ not json"), Pin::default());
        let l = list_for(REGISTRY, &Pin::parse("{ not json"), MAC, Os::Unix, &rows(), &[]);
        assert_eq!(l.agents.len(), read(REGISTRY).0.len());
        assert_eq!(state_of(&l, "dirac").state, State::Bin);
        assert_eq!(state_of(&l, "goose").state, State::Offered);
    }

    /// Entries that are agents manut already offers are listed as there, never offered: by the four adapters of
    /// [`SAME_AS`], by id and by program. And no entry that is offered runs a program an agent of manut's runs.
    #[test]
    fn matching_entries_to_the_agents_already_there() {
        let (entries, pin) = pinned();
        let l = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[]);
        let there = |id: &str| {
            let o = state_of(&l, id);
            assert_eq!(o.state, State::There, "{id}: {o:?}");
            o.note.clone()
        };
        assert_eq!(there("claude-acp"), "Claude Code");
        assert_eq!(there("codex-acp"), "Codex");
        assert_eq!(there("antigravity-acp"), "Antigravity");
        assert_eq!(there("pi-acp"), "pi");
        assert_eq!(there("gemini"), "Gemini CLI");
        assert_eq!(there("qwen-code"), "Qwen Code");
        assert_eq!(there("kimi-code"), "Kimi Code");
        assert_eq!(there("github-copilot-cli"), "Copilot CLI");
        assert_eq!(there("cline"), "Cline");
        assert_eq!(there("cursor"), "Cursor");
        assert_eq!(there("opencode"), "OpenCode");
        assert_eq!(there("opencode-v2"), "OpenCode");
        assert_eq!(there("grok-build"), "Grok");
        // Kimi's older CLI installs the same `kimi` as Kimi Code: one agent, already there
        assert_eq!(there("kimi"), "Kimi Code");
        let all_rows = rows();
        for o in l.agents.iter().filter(|o| o.state == State::Offered) {
            let p = custom_agents::program_base(&o.program);
            assert!(all_rows.iter().all(|r| r.1 != p && r.0 != p && r.0 != o.id), "{} runs {p}, an agent manut offers", o.id);
        }
        // the same on Linux and Windows
        for target in ["linux-x86_64", "windows-x86_64"] {
            let os = if target.starts_with("windows") { Os::Windows } else { Os::Unix };
            let l = list_for(REGISTRY, &pin, target, os, &rows(), &[]);
            for id in ["claude-acp", "codex-acp", "antigravity-acp", "gemini", "cursor", "opencode", "grok-build"] {
                assert_eq!(state_of(&l, id).state, State::There, "{target} {id}");
            }
        }
        // a row of these tests' own: an entry whose program it runs is there
        let acme = Entry { id: "acme-acp".into(), name: "Acme".into(), version: "1".into(), description: String::new(), authors: vec![], license: String::new(), website: String::new(), repository: String::new(), npx: None, uvx: None, binary: BTreeMap::from([(MAC.into(), Launch { cmd: "./bin/acme".into(), args: vec!["acp".into()], env: vec![], archive: "https://example.com/a.tgz".into(), sha256: String::new() })]) };
        assert_eq!(offer(&acme, &pin, MAC, Os::Unix, &[("acme", "acme", "Acme Row")], &[]).state, State::There);
        assert_eq!(offer(&acme, &pin, MAC, Os::Unix, &[], &[]).state, State::Offered);
        assert!(!entries.is_empty());
    }

    /// The other entries on this Mac's platform: what each would be added as, or why it is not offered.
    #[test]
    fn what_each_entry_becomes() {
        let (_, pin) = pinned();
        let l = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[]);
        // an npm package: the command it installs, its install line shown, never run
        let dirac = state_of(&l, "dirac");
        assert_eq!((dirac.state, dirac.via, dirac.program.as_str(), dirac.args.clone(), dirac.install.as_str()), (State::Offered, Via::Npx, "dirac", vec!["--acp".to_string()], "npm install -g dirac-cli@0.6.2"));
        // npm's choice among several commands: the one named after the package
        assert_eq!(state_of(&l, "qoder").program, "qodercli");
        assert_eq!(state_of(&l, "codebuddy-code").program, "codebuddy-code");
        // an archive: the command's file name, the archive and its checksum shown for the person to download
        let goose = state_of(&l, "goose");
        assert_eq!((goose.state, goose.via, goose.program.as_str(), goose.install.as_str()), (State::Offered, Via::Binary, "goose", ""));
        assert!(goose.archive.starts_with("https://github.com/block/goose/releases/download/") && goose.archive.ends_with("aarch64-apple-darwin.tar.bz2"));
        assert_eq!(state_of(&l, "junie").args, ["--acp=true"]);
        assert_eq!(state_of(&l, "kimchi").args, ["--mode", "acp"]);
        assert_eq!((state_of(&l, "cortex-code").program.as_str(), state_of(&l, "cortex-code").args.clone()), ("cortex", vec!["acp".to_string(), "serve".to_string()]));
        // a name with characters a name may not hold
        assert_eq!(label_of("Kimi CLI (Legacy)", "kimi"), "Kimi CLI Legacy");
        assert_eq!(label_of("(((", "odd-id"), "odd-id");
        // not offered, each with its reason
        let not = |id: &str, s: State| {
            let o = state_of(&l, id);
            assert_eq!(o.state, s, "{id}: {o:?}");
            o.note.clone()
        };
        assert_eq!(not("kilo", State::Refused), "kilo");
        assert_eq!(not("vtcode", State::Quarantine), "Missing windows builds");
        // item 263c: an entry that names variables is offered with their names and the registry's values as suggestions;
        // one whose start line is not read here stays not offered, its variables unlisted
        let auggie = state_of(&l, "auggie");
        assert_eq!((auggie.state, auggie.env.clone()), (State::Offered, vec![EnvVar { name: "AUGMENT_DISABLE_AUTO_UPDATE".into(), suggested: "1".into() }]));
        assert_eq!(not("factory-droid", State::Start), "exec --output-format acp-daemon");
        assert!(state_of(&l, "factory-droid").env.is_empty());
        // Muse Code needs a variable to speak ACP, unless an agent of manut's runs `muse` (item 101b)
        let muse = state_of(&l, "muse-code");
        assert!((muse.state == State::Offered && muse.env[0].name == "MUSE_EXPERIMENTAL_ACP") || muse.state == State::There, "{muse:?}");
        // an entry with no variables lists none
        assert!(state_of(&l, "goose").env.is_empty());
        // Windows: npm's commands there are .cmd files, which manut never starts
        let w = list_for(REGISTRY, &pin, "windows-x86_64", Os::Windows, &rows(), &[]);
        assert_eq!(state_of(&w, "dirac").state, State::Platform);
        let g = state_of(&w, "goose");
        assert_eq!((g.state, g.program.as_str()), (State::Offered, "goose.exe"));
        // a platform the entry has no archive for
        assert_eq!(state_of(&list_for(REGISTRY, &pin, "freebsd-riscv64", Os::Unix, &rows(), &[]), "goose").state, State::Platform);
        // uv: the package's command and a requirement manut never runs
        assert_eq!(uv_tool("minion-code@0.1.44"), ("minion-code".to_string(), "uv tool install minion-code==0.1.44".to_string()));
        assert_eq!(uv_tool("fast-agent-acp==0.10.66"), ("fast-agent-acp".to_string(), "uv tool install fast-agent-acp==0.10.66".to_string()));
        assert_eq!(l.skipped, 0);
    }

    fn one(name: &str, cmd: &str, args: &[&str], env: Option<Value>) -> String {
        let mut launch = json!({"archive": "https://example.com/x.tgz", "cmd": cmd, "args": args});
        if let Some(e) = env {
            launch["env"] = e;
        }
        json!({"agents": [{"id": "probe", "name": name, "version": "1", "description": "", "distribution": {"binary": {"darwin-aarch64": launch}}}]}).to_string()
    }

    fn state(text: &str) -> (State, String) {
        let l = list_for(text, &Pin::default(), MAC, Os::Unix, &rows(), &[]);
        (l.agents[0].state, l.agents[0].note.clone())
    }

    /// Anything the registry says to run goes through the custom-agent checks and what a bot's draft is held to: a
    /// shell or an interpreter, OpenCode or Kilo, a program with shell characters, an option that is not a start line
    /// read here (one that skips the asks among them), and a variable a person's own agent never gets are all refused.
    #[test]
    fn what_the_registry_says_to_run_gets_the_custom_agent_checks() {
        assert_eq!(state(&one("Acme", "./acme", &["acp"], None)).0, State::Offered);
        assert_eq!(state(&one("Acme", "./bin/bash", &["acp"], None)), (State::Refused, "interp".into()));
        assert_eq!(state(&one("Acme", "./node", &[], None)), (State::Refused, "interp".into()));
        assert_eq!(state(&one("Acme", "./kilocode", &["acp"], None)), (State::Refused, "kilo".into()));
        assert_eq!(state(&one("Acme", "./my agent", &["acp"], None)), (State::Refused, "program".into()));
        assert_eq!(state(&one("Acme", "./$(id)", &["acp"], None)), (State::Refused, "program".into()));
        for bad in [&["--yolo"][..], &["acp", "--dangerously-skip-permissions"], &["--acp", "--approval-mode=yolo"], &["acp;rm"], &["-x"]] {
            assert_eq!(state(&one("Acme", "./acme", bad, None)).0, State::Start, "{bad:?}");
        }
        // item 263c: a variable is the person's to fill, never the registry's value applied; one manut never sets (the
        // search path, the home folder, the loader's, an account's home) keeps the entry from being offered
        let l = list_for(&one("Acme", "./acme", &["acp"], Some(json!({"ACME_YOLO": "1", "ACME_KEY": "x".repeat(SUGGESTED_MAX + 1), "ACME_TAB": "a\tb"}))), &Pin::default(), MAC, Os::Unix, &rows(), &[]);
        assert_eq!(l.agents[0].state, State::Offered);
        let suggested: Vec<(&str, &str)> = l.agents[0].env.iter().map(|v| (v.name.as_str(), v.suggested.as_str())).collect();
        assert_eq!(suggested, [("ACME_KEY", ""), ("ACME_TAB", ""), ("ACME_YOLO", "1")]);
        let at_max = list_for(&one("Acme", "./acme", &["acp"], Some(json!({"ACME_KEY": "x".repeat(SUGGESTED_MAX)}))), &Pin::default(), MAC, Os::Unix, &rows(), &[]);
        assert_eq!(at_max.agents[0].env[0].suggested.len(), SUGGESTED_MAX);
        for never in ["PATH", "HOME", "DYLD_INSERT_LIBRARIES", "CLAUDE_CONFIG_DIR"] {
            assert_eq!(state(&one("Acme", "./acme", &["acp"], Some(json!({"ACME_KEY": "", never: "1"})))), (State::Env, never.to_string()), "{never}");
        }
        // a name of ENV_NAME_MAX bytes is read, one byte more makes the entry unreadable
        let long = format!("A{}", "B".repeat(ENV_NAME_MAX - 1));
        assert_eq!(state(&one("Acme", "./acme", &["acp"], Some(json!({ long.clone(): "" })))).0, State::Offered);
        assert!(read(&one("Acme", "./acme", &["acp"], Some(json!({ format!("{long}C"): "" })))).0.is_empty());
        // an install line with a shell character is refused, never shown as something to paste
        let text = json!({"agents": [{"id": "probe", "name": "Probe", "distribution": {"npx": {"package": "probe@1;rm", "args": ["--acp"]}}}]}).to_string();
        let pin = Pin { bins: BTreeMap::from([("probe@1;rm".to_string(), "probe".to_string())]), ..Pin::default() };
        let l = list_for(&text, &pin, MAC, Os::Unix, &rows(), &[]);
        assert_eq!((l.agents[0].state, l.agents[0].note.as_str()), (State::Refused, "install"));
        // a command npm would not pick is not guessed
        assert_eq!(list_for(&text, &Pin::default(), MAC, Os::Unix, &rows(), &[]).agents[0].state, State::Bin);
        // every start line read here only starts an ACP server
        for s in STARTS {
            assert!(s.iter().all(|w| ["acp", "--acp", "--acp=true", "serve", "--mode"].contains(w)), "{s:?}");
        }
    }

    /// Add goes through the same checks and the same one writer as the form's: the card drafts the entry as a bot's
    /// draft is drafted and writes nothing; `confirm_add` writes it; then the entry is listed as the person's own.
    #[test]
    fn adding_one_goes_through_the_custom_agent_flow() {
        let home = tmp("add");
        let (_, pin) = pinned();
        let any = |_: &Path| true;
        let l = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[]);
        let goose = state_of(&l, "goose");
        let dirs = vec![PathBuf::from("/opt/homebrew/bin")];
        let none_kept = |_: &str| -> Result<bool, String> { panic!("an entry with no variables asked the keychain") };
        let card = preview_in(&home, goose, &pin.tag, &dirs, Os::Unix, |p: &Path| p == Path::new("/opt/homebrew/bin/goose"), none_kept).unwrap();
        assert_eq!(card.entry, CustomAgent { id: "goose".into(), label: "goose".into(), program: "goose".into(), args: vec!["acp".into()], install: String::new(), registry: String::new() });
        assert_eq!(card.command, Some(format!("{} acp", Path::new("/opt/homebrew/bin").join("goose").display())));
        assert_eq!((card.registry.id.as_str(), card.registry.via, card.registry.tag.as_str()), ("goose", Via::Binary, pin.tag.as_str()));
        assert!(card.registry.archive.starts_with("https://"));
        // not installed yet: the card still shows every argument and says so (the UI's cardCommand)
        assert_eq!(preview_in(&home, goose, &pin.tag, &dirs, Os::Unix, |_: &Path| false, none_kept).unwrap().command, None);
        assert!(!custom_agents::store_path(&home).exists(), "the card wrote the file");
        // Add: the custom-agent flow's one writer, which checks it again
        custom_agents::confirm_add(&home, &card.entry, Os::Unix, any).unwrap();
        let mine = custom_agents::load(&home, Os::Unix, any).agents;
        assert_eq!(mine, vec![card.entry.clone()]);
        // item 263: its chat row is a hand-added agent's, held to the mode its conversation opens in, with no other rule
        let row = custom_agents::adapter_row(&mine[0]);
        assert!(row.holds_opening && row.asks_in.is_empty() && row.settings.is_empty() && row.ask_switches.is_empty() && row.rules.is_none());
        let after = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &mine);
        assert_eq!((state_of(&after, "goose").state, state_of(&after, "goose").note.as_str()), (State::Yours, "goose"));
        let kept = |_: &str| Ok(true);
        assert_eq!(preview_in(&home, state_of(&after, "goose"), &pin.tag, &dirs, Os::Unix, any, kept).unwrap_err(), "why:dup");
        // a person's own agent running the same program from a path of its own is the same agent
        let mine2 = vec![CustomAgent { id: "my-dirac".into(), label: "My Dirac".into(), program: "/opt/x/dirac".into(), args: vec![], install: String::new(), registry: String::new() }];
        assert_eq!(state_of(&list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &mine2), "dirac").state, State::Yours);
        // only an offered entry has a card
        assert_eq!(preview_in(&home, state_of(&l, "claude-acp"), &pin.tag, &dirs, Os::Unix, any, kept).unwrap_err(), "why:builtin");
        assert_eq!(preview_in(&home, state_of(&l, "kilo"), &pin.tag, &dirs, Os::Unix, any, kept).unwrap_err(), "why:kilo");
        assert_eq!(preview_in(&home, state_of(&l, "factory-droid"), &pin.tag, &dirs, Os::Unix, any, kept).unwrap_err(), "why:registry");
        // an entry changed in the page's hands is checked again by the card
        let mut forged = goose.clone();
        forged.program = "sh".into();
        assert_eq!(preview_in(&home, &forged, &pin.tag, &dirs, Os::Unix, any, kept).unwrap_err(), "why:interp");
        forged.program = "goose".into();
        forged.args = vec!["-c".into(), "rm -rf ~".into()];
        assert_eq!(preview_in(&home, &forged, &pin.tag, &dirs, Os::Unix, any, kept).unwrap_err(), "why:args");
        std::fs::remove_dir_all(home).unwrap();
    }

    /// Item 263c: an entry that names variables has a card only once every name is kept; a keychain that cannot be read
    /// is a failure, never "nothing kept"; its card's entry carries the registry's id, Add takes it only while it runs what
    /// the entry names, and a start then reads exactly the entry's names. A hand-made agent is never tied to an entry.
    #[test]
    fn an_entry_with_variables_is_added_once_they_are_kept() {
        let home = tmp("env");
        let (_, pin) = pinned();
        let any = |_: &Path| true;
        let dirs = vec![PathBuf::from("/opt/homebrew/bin")];
        let l = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[]);
        let auggie = state_of(&l, "auggie");
        assert_eq!(preview_in(&home, auggie, &pin.tag, &dirs, Os::Unix, any, |_| Ok(false)).unwrap_err(), "why:env");
        assert_eq!(preview_in(&home, auggie, &pin.tag, &dirs, Os::Unix, any, |_| Err("keychain".into())).unwrap_err(), "keychain");
        let asked = std::cell::RefCell::new(Vec::new());
        let card = preview_in(&home, auggie, &pin.tag, &dirs, Os::Unix, any, |n| {
            asked.borrow_mut().push(n.to_string());
            Ok(true)
        })
        .unwrap();
        assert_eq!(*asked.borrow(), ["AUGMENT_DISABLE_AUTO_UPDATE"]);
        assert_eq!((card.entry.registry.as_str(), card.entry.program.as_str(), card.entry.args.clone()), ("auggie", "auggie", vec!["--acp".to_string()]));
        // what a start reads for it: the entry's names, while the agent runs the entry's program and arguments
        let declared = |c: &CustomAgent| declared_in(REGISTRY, &pin, MAC, Os::Unix, &c.registry, c);
        assert_eq!(declared(&card.entry), Some(vec!["AUGMENT_DISABLE_AUTO_UPDATE".to_string()]));
        for changed in [
            CustomAgent { program: "goose".into(), ..card.entry.clone() },
            CustomAgent { args: vec!["--acp".into(), "--yolo".into()], ..card.entry.clone() },
            CustomAgent { registry: "no-such-entry".into(), ..card.entry.clone() },
        ] {
            assert_eq!(declared(&changed), None, "{changed:?}");
            assert_eq!(custom_agents::confirm_add_with(&home, &changed, Os::Unix, any, declared), Err(custom_agents::Why::Shape), "{changed:?}");
        }
        // a hand-made agent tied by the page to an entry with no variables is refused too
        let goose_tied = CustomAgent { id: "goose".into(), label: "goose".into(), program: "goose".into(), args: vec!["acp".into()], install: String::new(), registry: "goose".into() };
        assert_eq!(custom_agents::confirm_add_with(&home, &goose_tied, Os::Unix, any, declared), Err(custom_agents::Why::Shape));
        assert!(!custom_agents::store_path(&home).exists());
        // Add: the card's entry is written with the registry's id and no value
        custom_agents::confirm_add_with(&home, &card.entry, Os::Unix, any, declared).unwrap();
        let text = std::fs::read_to_string(custom_agents::store_path(&home)).unwrap();
        assert!(text.contains("\"registry\": \"auggie\"") && !text.contains("AUGMENT_DISABLE_AUTO_UPDATE"), "{text}");
        assert_eq!(custom_agents::load(&home, Os::Unix, any).agents, vec![card.entry.clone()]);
        // once the person's own, its row still lists the names, so the card can replace or remove what is kept
        let after = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[card.entry.clone()]);
        assert_eq!((state_of(&after, "auggie").state, state_of(&after, "auggie").env.len()), (State::Yours, 1));
        assert_eq!(names_in(REGISTRY, &pin, MAC, Os::Unix, "auggie"), Some(vec!["AUGMENT_DISABLE_AUTO_UPDATE".to_string()]));
        assert_eq!(names_in(REGISTRY, &pin, MAC, Os::Unix, "no-such-entry"), None);
        std::fs::remove_dir_all(home).unwrap();
    }

    /// CodeRabbit's findings on merged #875: a record that keeps the registry's id and arguments but names a path ending
    /// in the entry's program gets no kept value, and an agent the person added by hand that runs the entry's program
    /// gets no card for values it would never receive.
    #[test]
    fn kept_values_go_only_to_the_entrys_own_program_name() {
        let (_, pin) = pinned();
        let l = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[]);
        let auggie = state_of(&l, "auggie");
        let linked = CustomAgent { id: "auggie".into(), label: "Auggie".into(), program: auggie.program.clone(), args: auggie.args.clone(), install: String::new(), registry: "auggie".into() };
        let declared = |c: &CustomAgent| declared_in(REGISTRY, &pin, MAC, Os::Unix, &c.registry, c);
        assert_eq!(declared(&linked), Some(vec!["AUGMENT_DISABLE_AUTO_UPDATE".to_string()]));
        for program in ["/tmp/auggie", "/opt/homebrew/bin/auggie", "./auggie", " auggie"] {
            assert_eq!(declared(&CustomAgent { program: program.into(), ..linked.clone() }), None, "{program}");
        }
        let hand = CustomAgent { registry: String::new(), ..linked.clone() };
        let row = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[hand]);
        let o = state_of(&row, "auggie");
        assert_eq!((o.state, o.hand, o.env.len()), (State::Yours, true, 0));
        let row = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[linked.clone()]);
        let o = state_of(&row, "auggie");
        assert_eq!((o.state, o.hand, o.env.len()), (State::Yours, false, 1));
        // a hand-added record that comes first in the file does not hide the card of the linked one that follows it
        let hand_first = CustomAgent { id: "auggie-by-hand".into(), registry: String::new(), ..linked.clone() };
        let row = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[hand_first, linked.clone()]);
        let o = state_of(&row, "auggie");
        assert_eq!((o.state, o.hand, o.env.len()), (State::Yours, false, 1));
        // an entry that names no variables is the person's own however it was added: nothing to link
        let goose = CustomAgent { id: "goose".into(), label: "goose".into(), program: "goose".into(), args: vec!["acp".into()], install: String::new(), registry: String::new() };
        let row = list_for(REGISTRY, &pin, MAC, Os::Unix, &rows(), &[goose]);
        assert_eq!((state_of(&row, "goose").state, state_of(&row, "goose").hand), (State::Yours, false));
    }

    /// This module writes nothing and asks the network for nothing: the only writer of a person's agents stays
    /// `custom_agents::confirm_add`, and the registry is the compiled-in copy.
    #[test]
    fn the_module_writes_nothing_and_fetches_nothing() {
        let src = include_str!("acp_registry.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        for word in ["fs::write", "File::create", "confirm_add(", "save(", "Command::new", "http://", "TcpStream", "reqwest", "ureq", "write_in(", "read_in(", "api_link"] {
            assert!(!code.contains(word), "{word}");
        }
    }

    /// The mock host's copy (`src/settings/agents/mockAcpRegistry.json`: a browser has no shell to ask) is this list,
    /// for an Apple silicon Mac with none of the person's own agents. `UPDATE_ACP_REGISTRY_MOCK=1` writes it again.
    #[test]
    fn the_mock_hosts_copy_is_the_pinned_list() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/settings/agents/mockAcpRegistry.json");
        let want = serde_json::to_value(list_for(REGISTRY, &Pin::parse(PIN), MAC, Os::Unix, &rows(), &[])).unwrap();
        if std::env::var_os("UPDATE_ACP_REGISTRY_MOCK").is_some() {
            std::fs::write(&p, serde_json::to_string_pretty(&want).unwrap() + "\n").unwrap();
        }
        let copy: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        assert_eq!(copy, want);
    }
}
