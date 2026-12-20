//! Manut AI's own MCP servers (`docs/mcp-servers.md`, decisions in `docs/decisions/2026-12-03-mcp-servers.md`): the one list of
//! servers the person adds on Settings › MCP and Skills, kept in `~/.manut/mcp/servers.json` (0600, in a 0700 folder), with every
//! secret value in the macOS keychain (service `xyz.manut.desktop.mcp`, account `<server>/<secret>`) and never in the file, the
//! page, a log, an error or a test's output.
//!
//! Slice a keeps and shows the list: a value goes in from the page once, and the page only ever learns that one is kept, through
//! a keychain lookup that never fetches the value ([`Vault::kept`]). Slice b hands the servers that are on to the agents the app
//! starts ([`hand_over`]): only then, and in a save for the kept values of the server it saves, is a value read back out of the
//! keychain ([`Vault::value`]), into a buffer that is wiped when dropped. Each entry is checked again first, since a program with
//! file tools could have edited the file, and each value is sealed in its own keychain item to the server it was saved for
//! ([`SEAL`]), so an edit of the file can stop a value from being handed on but never send it anywhere else. Where each agent's
//! values go (a 0600 file for Claude Code, Codex's environment, an ACP agent's pipe) is said where each is handed: `mcp_file.rs`,
//! `agent_chat/codex.rs` and `acp_mcp.rs`. A program the list names is never started here. Every entry, with secrets or
//! without, also carries the app's mark ([`Entry::mark`], a keyed digest whose key only the app holds), which only a save or a
//! switch in Settings makes, so an entry written or changed in the file by anything else is handed to no agent.
//!
//! The four commands the page has (`lib.rs`: `mcp_servers_list`, `_save`, `_switch`, `_remove`) answer the whole list again, so
//! the page draws from one truth. A refusal is a [`Refusal`]: the part of the form it is about, a short code the page has words
//! for in every language, and what it names (an agent, or the number of a secret's row), never text the person typed, since a
//! person can type a key into the wrong field and an error must not carry it back.
//!
//! The checks are the shell's, not the page's: the page may show them early, but only these decide.
//!
//! - **The name**: letters, digits, `-` and `_`, starting with a letter or digit, at most 40 characters. New to the list and
//!   to every agent's own list on this Mac (`agent_config.rs`, item 72's readers), where two names count as one when they
//!   differ only by case, `-`, `_` or any other character (`my-db`, `My_DB` and `my.db` are one name), since an agent names a
//!   server's tools after it and a derived name (an environment variable, a tool name) could not tell them apart. The name of
//!   item 103's own server (`manut-threads`) is kept too.
//! - **A program**: an absolute path to a program that can be run, or a bare name found on `PATH` and the install folders a
//!   Dock-started app does not see (`accounts::search_dirs`), never a relative path: a lane's own files must not stand in for a
//!   program (`docs/mcp-servers.md`, "How each agent gets them").
//! - **Arguments**: a list of lines, none empty and none with a control character.
//! - **An address**: `https://`, or `http://` only to this Mac itself (`api_link::checked_url`'s host rules).
//! - **Secrets**: for a program, environment variables; for an address, headers or one bearer token. Their names are valid
//!   names of that kind, their values hold no line break or other control character, and a bearer token is the shape of an
//!   `Authorization: Bearer` token (`api_link::checked_bearer`).
//!
//! A file that is a link, too big, not this version's format or holding an entry that fails the syntax checks is unreadable,
//! and unreadable means nothing writes it: an older app must not lose what a newer one wrote, and an entry a person or a
//! program put there by hand must not be dropped by the next save, nor handed on unchecked.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use zeroize::{Zeroize, Zeroizing};

use crate::lock::LockOrRecover;

/// The keychain service of every secret this list keeps.
#[cfg(any(target_os = "macos", test))]
pub const SERVICE: &str = "xyz.manut.desktop.mcp";
/// The one secret of an address that signs in with a bearer token.
pub const BEARER: &str = "bearer";

const VERSION: u64 = 1;
const FILE_MAX: u64 = 1 << 20;
pub const MAX_SERVERS: usize = 50;
pub const MAX_NAME: usize = 40;
const MAX_PROGRAM: usize = 1024;
const MAX_ARGS: usize = 64;
const MAX_ARG: usize = 4096;
const MAX_ADDRESS: usize = 2048;
const MAX_SECRETS: usize = 16;
const MAX_SECRET_NAME: usize = 64;
const MAX_VALUE: usize = 8 * 1024;

/// Names the list does not take, whatever an agent has: the app's own server (`threads_mcp`, item 103) is the one a person
/// copies to Claude Code, and computer use's (`computer/hub.rs`) is handed to Claude Code's chats beside this list, so a
/// second server of either name would leave an agent to pick between two.
const RESERVED: [&str; 2] = [crate::threads_mcp::SERVER, crate::computer::SERVER];

/// One writer at a time: a save reads the file, changes the keychain and writes the file again, and two of them must not
/// interleave. A lock that outlives a panic (`lock.rs`): the file is whole after any single write.
static WRITE: Mutex<()> = Mutex::new(());

// ---- the list as it is kept -------------------------------------------------------------------------------------------

/// What a server is: a program on this Mac, or an address.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Program,
    Address,
}

/// One server as `servers.json` holds it. Names of secrets only, never a value. An entry with a field this version does not
/// know makes the file unreadable (see the module's note), so a value put there by hand is never quietly rewritten or lost.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub name: String,
    pub kind: Kind,
    /// A program's program, by an absolute path or a bare name.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub program: String,
    /// A program's arguments, one each.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    /// An address's address.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub address: String,
    /// An address that signs in with one bearer token (its one secret is named [`BEARER`]) and not with headers.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bearer: bool,
    /// The names of its secrets: environment variables for a program, headers for an address.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub secrets: Vec<String>,
    /// Where its values went when it was last saved here ([`recipient`]): what the page compares the entry with to say that it
    /// was changed outside the app. Anyone who can write the file can write this too, so it decides nothing that is handed on;
    /// the seal in each value's own keychain item does ([`seal_of`]). Empty for an entry saved by slice a, which had no seals.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub sealed: String,
    /// The save this entry and its values come from: a random number each save makes ([`new_generation`]), which is part of
    /// every value's seal and of [`Entry::sealed`]. A value is handed on only with the entry of the very save that sealed it, so a
    /// session never gets one value from one save and another from the next, nor any value of a save that did not finish.
    /// Empty for an entry saved by slice a.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub generation: String,
    /// On for every agent, or off.
    pub on: bool,
    /// When it was added and last changed, in seconds since 1970.
    pub added: u64,
    pub changed: u64,
    /// The app's mark on the whole entry, every other field and `on` included ([`mark_of`]): a keyed digest made with a key only
    /// the app holds, in the keychain ([`KEY_ACCOUNT`]), by a save or a switch in Settings. Only an entry whose mark is right is
    /// handed on, with secrets or without, so a server written into the file by anything else, or a saved one whose program,
    /// arguments or `on` was changed there, goes to no agent. Empty for an entry saved before marks.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub mark: String,
}

/// The whole of `servers.json`.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    version: u64,
    servers: Vec<Entry>,
}

// ---- what the page sends and what it gets -----------------------------------------------------------------------------

/// One secret as the page sends it: its name and its value, which goes straight to the keychain. An empty value keeps the one
/// that is kept. The value is wiped when this is dropped and never printed.
#[derive(Deserialize)]
pub struct SecretIn {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub value: String,
}

impl Drop for SecretIn {
    fn drop(&mut self) {
        self.value.zeroize();
    }
}

impl std::fmt::Debug for SecretIn {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SecretIn").field("name", &self.name).field("value", &"<hidden>").finish()
    }
}

/// A server to add or change, as the form wrote it. `adding` says which, so a name typed into Add that is already on the list
/// is refused and an Edit of that name is not. An Edit sends back the `digest` of the server as the page was shown it
/// ([`Shown::digest`]), so a save made from a form that another copy of the app has overtaken is refused (`form.list_changed`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub adding: bool,
    #[serde(default)]
    pub digest: String,
    pub name: String,
    pub kind: Kind,
    #[serde(default)]
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub bearer: bool,
    #[serde(default)]
    pub secrets: Vec<SecretIn>,
}

/// A secret as the page is told of it: its name, and whether the keychain holds a value. Never the value.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct ShownSecret {
    pub name: String,
    pub kept: bool,
}

/// One server as the page is told of it. The program, its arguments and the address are the person's own words, for their Edit
/// form: the page does not draw them in a row, and the form says to keep keys out of them.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub name: String,
    pub kind: Kind,
    pub program: String,
    pub args: Vec<String>,
    pub address: String,
    pub bearer: bool,
    pub secrets: Vec<ShownSecret>,
    pub on: bool,
    pub added: u64,
    pub changed: u64,
    /// Why no agent gets this server until it is saved again, when that can be told without reading a value: `reference` (its
    /// program or an argument holds `${`, as slice a allowed), `changed` (its program, arguments or address are not the ones
    /// it was last saved with here), `earlier` (saved by slice a, before values were sealed) or `agent_folder` (its program, a
    /// file an argument names, or the folder programs run in, is inside a folder an agent works in: [`agent_folders`]), or
    /// `unmarked` (it does not carry the app's mark as it is now, [`Entry::mark`]: it was added or changed outside the app, its
    /// `on` included, or saved before marks; a save in Settings mends it, its values kept). A value
    /// whose own seal does not match is not handed on either, but only a hand-over reads values, so the page does not know of
    /// that one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub withheld: Option<&'static str>,
    /// With `agent_folder`: the first folder of [`FOLDERS`] (a folder a session has started in) that alone holds the server back,
    /// by its real path, so the page can name it and offer [`forget_folder`]. None when only the app's own folders of lanes hold it,
    /// which a person cannot forget.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub held_in: Option<String>,
    /// With `agent_folder` and no `held_in`: the first folder of the app's own lanes ([`lane_folders`]: a lane's folder, the project it
    /// was made from, or the folder of lanes) that alone holds the server back, by its real path. The page names it so a person knows
    /// where the program must not live, with no button: such a folder is not in [`FOLDERS`], so there is nothing to forget, and it
    /// holds the server back for as long as the lane (or the project's lane) exists (item 298d).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub held_by: Option<String>,
    /// The entry as the page was shown it ([`recipient`], which a save changes every time): an Edit sends it back in its draft.
    pub digest: String,
}

/// The whole list as the page sees it.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    /// This build keeps the list: the Mac app, whose keychain it uses. Elsewhere the page says so and offers nothing.
    pub available: bool,
    /// The file could be read. When it could not, no command changes it.
    pub readable: bool,
    /// The keychain answered every time it was asked, so a secret shown as not kept is one that is not.
    pub keychain: bool,
    pub servers: Vec<Shown>,
}

/// Why a command did nothing: `field` is the part of the form it is about (`name`, `kind`, `program`, `args`, `address`,
/// `secrets`, or `form` for the whole), `why` a short code the page has words for, and `with` what the code names: the agent
/// that already has a name, or the 1-based number of the row the code is about. Never text the person typed.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Refusal {
    pub field: &'static str,
    pub why: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub with: Option<String>,
}

impl Refusal {
    fn new(field: &'static str, why: &'static str) -> Refusal {
        Refusal { field, why, with: None }
    }

    fn with(self, with: impl Into<String>) -> Refusal {
        Refusal { with: Some(with.into()), ..self }
    }

    /// The command could not run at all (no home folder, or the thread it ran on failed): nothing was changed.
    pub fn failed() -> Refusal {
        Refusal::new("form", "failed")
    }
}

type Checked<T = ()> = Result<T, Refusal>;

/// The draft as the page sent it. One that does not read is refused with no word of what was in it: serde's own message names
/// the value that did not fit, and a person can type a key into the wrong box.
pub fn read_draft(raw: serde_json::Value) -> Checked<Draft> {
    serde_json::from_value(raw).map_err(|_| Refusal::new("form", "bad_request"))
}

/// Settings' MCP server commands answer the main window alone, checked inside the handler beside `app_invoke` (`lib.rs`).
pub fn check_caller(label: &str) -> Checked {
    if label == crate::MAIN {
        Ok(())
    } else {
        Err(Refusal::failed())
    }
}

// ---- the keychain, and everything else this module asks of the computer -------------------------------------------------

/// The keychain, as far as this list needs it: whether an item is there, put a value in (replacing one), take an item out, and
/// read a value to hand it to an agent. An answer is `keychain` (it did not answer) or `unavailable` (this system has none).
pub trait Vault {
    /// Whether an item is there, from a lookup that never fetches its value (`api_link::mac::kept_in`), so listing the page
    /// reads no secret.
    fn kept(&self, account: &str) -> Result<bool, &'static str>;
    fn put(&self, account: &str, value: &str) -> Result<(), &'static str>;
    /// Removing an item that is not there is not an error.
    fn clear(&self, account: &str) -> Result<(), &'static str>;
    /// An item's value as it is kept (sealed, [`SEAL`]), in a buffer wiped when dropped; `None` when there is no item. Asked by
    /// [`hand_over`] when a session starts, and by a save for the kept values of the one server it saves, to check their seals;
    /// never by a listing. The shell holds a value for no longer than that takes.
    fn value(&self, account: &str) -> Result<Option<Zeroizing<String>>, &'static str>;
}

/// The login keychain, opened afresh for each call as the other commands do (`api_link.rs`).
pub struct SystemVault;

#[cfg(target_os = "macos")]
pub(crate) mod mac {
    use super::SERVICE;
    use security_framework::os::macos::keychain::SecKeychain;

    pub fn kept(keychain: &SecKeychain, account: &str) -> Result<bool, &'static str> {
        crate::api_link::mac::kept_in(keychain, SERVICE, account)
    }

    pub fn value(keychain: &SecKeychain, account: &str) -> Result<Option<zeroize::Zeroizing<String>>, &'static str> {
        crate::api_link::mac::read_in(keychain, SERVICE, account)
    }

    pub fn put(keychain: &SecKeychain, account: &str, value: &str) -> Result<(), &'static str> {
        crate::api_link::mac::write_in(keychain, SERVICE, account, value)
    }

    pub fn clear(keychain: &SecKeychain, account: &str) -> Result<(), &'static str> {
        crate::api_link::mac::clear_in(keychain, SERVICE, account)
    }
}

impl Vault for SystemVault {
    fn kept(&self, account: &str) -> Result<bool, &'static str> {
        #[cfg(target_os = "macos")]
        return mac::kept(&crate::api_link::mac::default_keychain().map_err(|_| "keychain")?, account);
        #[cfg(not(target_os = "macos"))]
        return {
            let _ = account;
            Err("unavailable")
        };
    }

    fn put(&self, account: &str, value: &str) -> Result<(), &'static str> {
        #[cfg(target_os = "macos")]
        return mac::put(&crate::api_link::mac::default_keychain().map_err(|_| "keychain")?, account, value);
        #[cfg(not(target_os = "macos"))]
        return {
            let _ = (account, value);
            Err("unavailable")
        };
    }

    fn clear(&self, account: &str) -> Result<(), &'static str> {
        #[cfg(target_os = "macos")]
        return mac::clear(&crate::api_link::mac::default_keychain().map_err(|_| "keychain")?, account);
        #[cfg(not(target_os = "macos"))]
        return {
            let _ = account;
            Err("unavailable")
        };
    }

    fn value(&self, account: &str) -> Result<Option<Zeroizing<String>>, &'static str> {
        #[cfg(target_os = "macos")]
        return mac::value(&crate::api_link::mac::default_keychain().map_err(|_| "keychain")?, account);
        #[cfg(not(target_os = "macos"))]
        return {
            let _ = account;
            Err("unavailable")
        };
    }
}

/// What each command needs of this computer, given in so the tests need none of it: the person's home, the keychain, the names
/// the agents' own lists hold, whether a program can be run, whether a folder or file is the account's own, the clock, and
/// whether this build keeps the list at all.
pub struct Context {
    pub home: PathBuf,
    /// The project folder Settings › MCP and Skills has chosen, if any: a new name must be new to that project's own servers too.
    pub project: Option<PathBuf>,
    pub vault: Box<dyn Vault + Send + Sync>,
    /// Every server name an agent's own list has on this Mac, with the agent (`claude`, `codex`): item 72's readers. Given a
    /// project folder, the servers that project has of its own as well.
    pub agents: Box<dyn Fn(Option<&Path>) -> Vec<(String, String)> + Send + Sync>,
    /// Where a program (an absolute path or a bare name) is run from here, when it can be: what a save checks, and the one path
    /// a hand-over names, so no agent's own search path (which a lane's could make relative) chooses another file.
    pub runnable: Box<dyn Fn(&str) -> Option<PathBuf> + Send + Sync>,
    /// Whether the account the app runs as owns a folder or file. A test cannot make a folder that another account owns, so it
    /// says so here.
    pub mine: Box<dyn Fn(&std::fs::Metadata) -> bool + Send + Sync>,
    pub now: Box<dyn Fn() -> u64 + Send + Sync>,
    pub available: bool,
}

impl Context {
    /// This computer, for the person whose home is `home`.
    pub fn system(home: PathBuf) -> Context {
        let agents_home = home.clone();
        Context {
            home,
            project: None,
            vault: Box::new(SystemVault),
            agents: Box::new(move |project| agent_names(&agents_home, project, &|k| std::env::var(k).ok())),
            runnable: Box::new(runnable_here),
            mine: Box::new(is_mine),
            now: Box::new(crate::lane::now_secs),
            available: cfg!(target_os = "macos"),
        }
    }

    /// The same, with the project folder the page has chosen. A path that is not absolute is no project: it would be read against
    /// whichever folder the app was started in.
    pub fn in_project(mut self, project: Option<PathBuf>) -> Context {
        self.project = project.filter(|p| p.is_absolute());
        self
    }
}

/// Every server name the agents' own lists hold for the person's home, with its agent's key, and with `project` the servers that
/// project has of its own (its `.mcp.json`, `.codex/config.toml`, `.gemini/settings.json`). The readers are `agent_config.rs`'s,
/// so an agent they learn to read is checked here with no change. `env` is given in so a test can read a made-up home alone:
/// with this Mac's own environment, a variable that moves an agent's folder would send the test to the person's real
/// configuration. Another project's own servers are not known here; one of an alike name there wins in that project's sessions
/// ([`taken_for`]), and the list's server is not handed to them.
fn agent_names(home: &Path, project: Option<&Path>, env: &dyn Fn(&str) -> Option<String>) -> Vec<(String, String)> {
    crate::agent_config::read(home, project, env)
        .into_iter()
        .flat_map(|agent| {
            let who = agent.agent;
            agent.servers.into_iter().map(move |s| (who.to_string(), s.name))
        })
        .collect()
}

/// A program is run if it is an absolute path to one, or a name found on `PATH` or in the install folders a Dock-started app
/// does not have (`accounts::search_dirs`, which the CLI finder uses too): the path it is run from.
fn runnable_here(program: &str) -> Option<PathBuf> {
    let os = crate::platform::Os::current();
    if Path::new(program).is_absolute() {
        return crate::accounts::is_program_file(Path::new(program)).then(|| PathBuf::from(program));
    }
    let dirs = absolute_only(crate::accounts::search_dirs(&|k| std::env::var(k).ok(), os));
    crate::accounts::resolve(program, &dirs, crate::accounts::is_program_file, os)
}

/// The search folders that are absolute. A `PATH` entry such as `.` is read against whichever folder the app was started in, so a
/// program found through it would be a relative path in disguise, and a relative path is refused: a lane's files must never stand
/// in for a program (`docs/mcp-servers.md`, "How each agent gets them").
fn absolute_only(dirs: Vec<PathBuf>) -> Vec<PathBuf> {
    dirs.into_iter().filter(|d| d.is_absolute()).collect()
}

// ---- the checks -------------------------------------------------------------------------------------------------------

fn no(field: &'static str, why: &'static str) -> Refusal {
    Refusal::new(field, why)
}

/// A name as the check compares it: case ignored, and every character that is not a letter or a digit read as `_`.
fn alike_form(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' }).collect()
}

pub(crate) fn alike(a: &str, b: &str) -> bool {
    alike_form(a) == alike_form(b)
}

/// The shape of a name: letters, digits, `-` and `_`, starting with a letter or a digit, at most [`MAX_NAME`] characters.
pub fn check_name(name: &str) -> Checked {
    let mut chars = name.chars();
    let Some(first) = chars.next() else { return Err(no("name", "empty")) };
    if !first.is_ascii_alphanumeric() || !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) {
        return Err(no("name", "chars"));
    }
    if name.len() > MAX_NAME {
        return Err(no("name", "long"));
    }
    Ok(())
}

/// The start of a reference to a variable (`${NAME}`), which Claude Code fills in from its own environment wherever a server's
/// program, argument, variable or header holds one (2.1.335, read in its installed bundle and not run, since that would send a
/// message to a model: `docs/decisions/2026-12-03-mcp-servers.md`), and which Codex and the ACP agents pass on as written. A key the person keeps in
/// their own variables would then land on a command line, where `ps` shows it, and one server would mean a different thing to
/// each agent, so nothing of the list holds one.
const REFERENCE: &str = "${";

/// A program's spelling: an absolute path, or a bare name of letters, digits, `.`, `_`, `+` and `-` that starts with a letter or
/// a digit. A path that is not absolute (`./x`, `../x`, `bin/x`, `~/x`) is a relative one, which is never taken, and one that holds
/// a reference to a variable ([`REFERENCE`]) is refused.
pub fn check_program_syntax(program: &str) -> Checked {
    program_spelling(program, true)
}

/// [`check_program_syntax`], and with `references` false the rule a list saved by slice a was written under, which took a
/// reference to a variable: such a list must still be read, listed, changed and removed, and only its entry is not handed on
/// ([`holds_reference`]), so one old entry does not take every other server from the agents.
fn program_spelling(program: &str, references: bool) -> Checked {
    if program.is_empty() {
        return Err(no("program", "empty"));
    }
    if program.len() > MAX_PROGRAM || program.chars().any(char::is_control) {
        return Err(no("program", "bad"));
    }
    if references && program.contains(REFERENCE) {
        return Err(no("program", "reference"));
    }
    if Path::new(program).is_absolute() {
        return Ok(());
    }
    if program.contains('/') || program.contains('\\') || program.starts_with('~') {
        return Err(no("program", "relative"));
    }
    let mut chars = program.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_alphanumeric());
    if !first_ok || !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-')) {
        return Err(no("program", "bad"));
    }
    Ok(())
}

pub fn check_args(args: &[String]) -> Checked {
    args_spelling(args, true)
}

/// [`check_args`], and with `references` false slice a's rule, as [`program_spelling`] has it.
fn args_spelling(args: &[String], references: bool) -> Checked {
    if args.len() > MAX_ARGS {
        return Err(no("args", "too_many"));
    }
    for (i, arg) in args.iter().enumerate() {
        if arg.is_empty() || arg.len() > MAX_ARG || arg.chars().any(char::is_control) {
            return Err(no("args", "bad").with((i + 1).to_string()));
        }
        if references && arg.contains(REFERENCE) {
            return Err(no("args", "reference").with((i + 1).to_string()));
        }
    }
    Ok(())
}

/// Whether an entry's program or one of its arguments holds a reference to a variable ([`REFERENCE`]), as one saved by slice a
/// can: it is listed and can be changed or removed, but it is not handed to any agent until it is changed.
fn holds_reference(e: &Entry) -> bool {
    e.program.contains(REFERENCE) || e.args.iter().any(|a| a.contains(REFERENCE))
}

/// An address: `https://`, or `http://` only to this Mac itself, with a host the API's own check takes
/// (`api_link::checked_url`, asked of the address with a stand-in path as `checked_link_url` does), and after the host nothing
/// but a path and a query of plain URL characters. No fragment, no user name, no space.
pub fn check_address(address: &str) -> Checked {
    if address.is_empty() {
        return Err(no("address", "empty"));
    }
    if address.len() > MAX_ADDRESS {
        return Err(no("address", "bad"));
    }
    let (scheme, rest) = if let Some(rest) = address.strip_prefix("https://") {
        ("https", rest)
    } else if let Some(rest) = address.strip_prefix("http://") {
        ("http", rest)
    } else {
        return Err(no("address", "scheme"));
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    if !host_brackets_ok(authority) {
        return Err(no("address", "bad"));
    }
    match crate::api_link::checked_url(&format!("{scheme}://{authority}/v1/x")) {
        Ok(()) => {}
        Err("plain http off this computer") => return Err(no("address", "plain_http")),
        Err(_) => return Err(no("address", "bad")),
    }
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | '~' | ':' | '/' | '?' | '&' | '=' | '%' | '+' | ',' | ';' | '@' | '!' | '$' | '\'' | '(' | ')' | '*');
    if !(tail.is_empty() || tail.starts_with('/') || tail.starts_with('?')) || !tail.chars().all(plain) {
        return Err(no("address", "bad"));
    }
    Ok(())
}

/// Whether an authority (`host`, `host:port`, `[v6]` or `[v6]:port`) uses square brackets only as an IPv6 address does: a pair around
/// the whole host. `api_link::checked_url`, which the rest of the address goes through, lets a bracket pass anywhere in a host, so
/// `https://example].com` would be kept as an address no client can reach.
fn host_brackets_ok(authority: &str) -> bool {
    match authority.strip_prefix('[') {
        Some(rest) => rest
            .split_once(']')
            .is_some_and(|(v6, after)| !v6.contains('[') && (after.is_empty() || after.strip_prefix(':').is_some_and(|port| !port.contains(['[', ']'])))),
        None => !authority.contains(['[', ']']),
    }
}

/// An environment variable's name: letters, digits and `_`, not starting with a digit.
fn env_name_ok(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= MAX_SECRET_NAME && chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// A header's name: letters, digits, `-` and `_` (a part of what HTTP's token allows, which no keychain account or config key
/// needs more of), starting with a letter or a digit.
fn header_name_ok(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= MAX_SECRET_NAME && chars.next().is_some_and(|c| c.is_ascii_alphanumeric()) && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// The names of a server's secrets: for a program, valid environment variable names; for an address, valid header names other than
/// [`BEARER`], or exactly the one [`BEARER`]; none twice (headers are one name whatever their case).
pub fn check_secret_names(kind: Kind, bearer: bool, names: &[String]) -> Checked {
    if names.len() > MAX_SECRETS {
        return Err(no("secrets", "too_many"));
    }
    match (kind, bearer) {
        (Kind::Program, true) => Err(no("secrets", "bearer_program")),
        (Kind::Address, true) => (names.len() == 1 && names[0] == BEARER).then_some(()).ok_or_else(|| no("secrets", "bearer_count")),
        (Kind::Program, false) | (Kind::Address, false) => {
            let env = kind == Kind::Program;
            for (i, name) in names.iter().enumerate() {
                let row = (i + 1).to_string();
                if !(if env { env_name_ok(name) } else { header_name_ok(name) }) {
                    return Err(no("secrets", if env { "env_name" } else { "header_name" }).with(row));
                }
                // A header named like the one secret of a bearer token would share its keychain account (`<server>/bearer`), so a
                // change from headers to a token that did not complete could leave the token as the header's value.
                if !env && name.eq_ignore_ascii_case(BEARER) {
                    return Err(no("secrets", "header_reserved").with(row));
                }
                let same = |other: &String| if env { other == name } else { other.eq_ignore_ascii_case(name) };
                if names[..i].iter().any(same) {
                    return Err(no("secrets", "duplicate").with(row));
                }
            }
            Ok(())
        }
    }
}

/// A secret value that is given (not empty): not too long, no control character, no space at either end, no reference to a
/// variable ([`REFERENCE`]: Claude Code would fill it in, so the server would get another value than the one kept), and by kind:
/// a bearer token is the shape of one, a header's value is plain ASCII. The `why` is the code of a refusal on `secrets`.
fn check_value(kind: Kind, bearer: bool, value: &str) -> Result<(), &'static str> {
    if value.len() > MAX_VALUE || value.chars().any(char::is_control) || value.trim() != value {
        return Err("value_bad");
    }
    if value.contains(REFERENCE) {
        return Err("value_reference");
    }
    match (kind, bearer) {
        (Kind::Address, true) => crate::api_link::checked_bearer(value).map_err(|_| "bearer_value"),
        (Kind::Address, false) if !value.is_ascii() => Err("value_bad"),
        _ => Ok(()),
    }
}

/// The checks an entry passes wherever it is read from, with nothing asked of this computer: what a file must hold to be
/// read. A reference to a variable in a program or an argument is read, as slice a wrote it ([`program_spelling`]); a save
/// refuses one, and a hand-over leaves its entry out.
fn entry_ok(e: &Entry) -> bool {
    let what = match e.kind {
        Kind::Program => program_spelling(&e.program, false).and_then(|()| args_spelling(&e.args, false)).is_ok() && e.address.is_empty() && !e.bearer,
        Kind::Address => check_address(&e.address).is_ok() && e.program.is_empty() && e.args.is_empty(),
    };
    let sealed = [&e.sealed, &e.generation, &e.mark].iter().all(|s| s.is_empty() || is_digest(s));
    what && sealed && check_name(&e.name).is_ok() && check_secret_names(e.kind, e.bearer, &e.secrets).is_ok() && e.added <= e.changed
}

// ---- the seal: a value goes only where it was saved for -----------------------------------------------------------------

/// What a value's keychain item starts with: this version of the seal, then the seal of where the value goes ([`seal_of`]),
/// then `:` and the value. The keychain item is the one place the seal can be kept: the list's file is anyone's to write who
/// runs as the person, an agent with file tools included, and it names the keychain accounts the values are read from, so a
/// seal kept beside it could be rewritten with it. An item's value cannot be read by another program without macOS asking
/// the person, so an item another program writes can hold only a value that program already knows, never the person's: a
/// seal can be put on a value only by the app's own save, from Settings (`docs/decisions/2026-12-03-mcp-servers.md`).
const SEAL: &str = "manut-seal-1:";

/// A digest's length: SHA-256, in lowercase hexadecimal.
const DIGEST_LEN: usize = 64;

fn is_digest(s: &str) -> bool {
    s.len() == DIGEST_LEN && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// SHA-256 of what decides where a value goes: the server's name, what it is, its program and arguments or its address and
/// whether it signs in with a bearer token, the save it comes from ([`Entry::generation`]), and `secret`, the name of the variable
/// or header the value is given as. Each part is counted by its length first, so no two servers make one digest by moving text
/// from one part to the next.
///
/// The program is named by its path, not by the file there: a seal of the file's contents would hold the server back after every
/// update of the program (`node` or `python` updated by Homebrew), and a program inside a folder an agent works in, which an
/// agent could rewrite, is never handed on at all ([`runs_where_an_agent_works`]).
fn digest(tag: &str, e: &Entry, secret: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    let mut part = |bytes: &[u8]| {
        h.update((bytes.len() as u64).to_be_bytes());
        h.update(bytes);
    };
    part(tag.as_bytes());
    part(e.name.as_bytes());
    part(match e.kind {
        Kind::Program => "program".as_bytes(),
        Kind::Address => "address".as_bytes(),
    });
    part(e.program.as_bytes());
    part(&(e.args.len() as u64).to_be_bytes());
    for arg in &e.args {
        part(arg.as_bytes());
    }
    part(e.address.as_bytes());
    part(if e.bearer { "bearer".as_bytes() } else { "headers".as_bytes() });
    part(e.generation.as_bytes());
    part(secret.as_bytes());
    hex(&h.finalize())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Where an entry's values go, as the file keeps it ([`Entry::sealed`]) and as the page is shown it ([`Shown::digest`]). Its
/// tag says the second form, with the save's generation in it: a digest of the first form matches nothing.
fn recipient(e: &Entry) -> String {
    digest("manut-mcp-recipient-2", e, "")
}

/// The seal of secret `secret`'s value for entry `e`: what its keychain item must hold for the value to be handed on with `e`.
fn seal_of(e: &Entry, secret: &str) -> String {
    digest("manut-mcp-seal-2", e, secret)
}

/// A new save's generation ([`Entry::generation`]): 32 bytes from the system's random source (`remote_door::random32`), in
/// lowercase hexadecimal, or `None` when it gives none, and then the save is refused before anything is changed.
fn new_generation() -> Option<String> {
    crate::remote_door::random32().map(|b| hex(&b))
}

/// A value as its keychain item holds it ([`SEAL`]), in a buffer made to its size, so no copy of it is left behind as one grows.
fn sealed(seal: &str, value: &str) -> Zeroizing<String> {
    let mut item = Zeroizing::new(String::with_capacity(SEAL.len() + seal.len() + 1 + value.len()));
    item.push_str(SEAL);
    item.push_str(seal);
    item.push(':');
    item.push_str(value);
    item
}

/// The seal and the value an item holds, or `None` for one with no seal of this version: written by slice a, by hand in Keychain
/// Access, or by another program. Its value goes nowhere until it is typed again in Settings.
fn unsealed(item: &str) -> Option<(&str, &str)> {
    let (seal, rest) = item.strip_prefix(SEAL)?.split_at_checked(DIGEST_LEN)?;
    let value = rest.strip_prefix(':')?;
    (is_digest(seal) && !value.is_empty()).then_some((seal, value))
}

// ---- the mark: only a save in Settings puts a server on the list an agent is handed -------------------------------------

/// The keychain account of the key the app marks every entry with ([`mark_of`]). It holds no `/`, so it is no server's secret
/// (`<server>/<secret>`). The file's own fields cannot stand in for it: the file is anyone's to write who runs as the person, an
/// agent with a shell included, and a digest of public fields is anyone's to work out. The key is made once, by the first save
/// or switch, from the system's random source, and never leaves the shell: another program can read it only after macOS asks
/// the person.
pub const KEY_ACCOUNT: &str = "entry-key";

/// What the key's keychain item starts with, before its 32 bytes in lowercase hexadecimal.
const KEY_PREFIX: &str = "manut-mcp-key-1:";

/// Lowercase hexadecimal back to bytes, wiped when dropped; `None` for anything that is not exactly that.
fn unhex(s: &str) -> Option<Zeroizing<Vec<u8>>> {
    if !s.len().is_multiple_of(2) || !s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    let mut out = Zeroizing::new(Vec::with_capacity(s.len() / 2));
    for i in (0..s.len()).step_by(2) {
        out.push(u8::from_str_radix(&s[i..i + 2], 16).ok()?);
    }
    Some(out)
}

/// The key as the keychain keeps it: `Ok(None)` when there is none, or the item is not of this shape (written by hand or by
/// another program, which marks nothing), `Err` when the keychain did not answer.
fn read_key(cx: &Context) -> Result<Option<ring::hmac::Key>, &'static str> {
    let Some(item) = cx.vault.value(KEY_ACCOUNT)? else { return Ok(None) };
    let bytes = item.strip_prefix(KEY_PREFIX).filter(|h| is_digest(h)).and_then(unhex);
    Ok(bytes.map(|b| ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &b)))
}

/// The key for a save or a switch: the one kept, or a new one put in the keychain when there is none. A new key leaves every
/// entry marked with another unmarked, as each already was without the key it was marked with.
fn key_to_mark(cx: &Context) -> Checked<ring::hmac::Key> {
    if let Some(key) = read_key(cx).map_err(keychain_refusal)? {
        return Ok(key);
    }
    let mut fresh = crate::remote_door::random32().ok_or_else(|| no("form", "failed"))?;
    let item = Zeroizing::new(format!("{KEY_PREFIX}{}", Zeroizing::new(hex(&fresh)).as_str()));
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &fresh);
    fresh.zeroize();
    cx.vault.put(KEY_ACCOUNT, &item).map_err(keychain_refusal)?;
    Ok(key)
}

/// What an entry's mark is made of: everything that decides what an agent is handed and whether it is (the name, what it is,
/// its program and arguments or its address and how it signs in, its secrets' names, the note of where its values go, the save
/// it comes from, and `on`), each part counted by its length first, as [`digest`]'s are. Not when it was added or changed: a
/// switch put back as it was (on, then off again) is then the entry it was.
fn mark_message(e: &Entry) -> Vec<u8> {
    let mut m = Vec::new();
    let mut part = |bytes: &[u8]| {
        m.extend_from_slice(&(bytes.len() as u64).to_be_bytes());
        m.extend_from_slice(bytes);
    };
    part(b"manut-mcp-mark-1");
    part(e.name.as_bytes());
    part(match e.kind {
        Kind::Program => b"program",
        Kind::Address => b"address",
    });
    part(e.program.as_bytes());
    part(&(e.args.len() as u64).to_be_bytes());
    for arg in &e.args {
        part(arg.as_bytes());
    }
    part(e.address.as_bytes());
    part(if e.bearer { "bearer".as_bytes() } else { "headers".as_bytes() });
    part(&(e.secrets.len() as u64).to_be_bytes());
    for secret in &e.secrets {
        part(secret.as_bytes());
    }
    part(e.sealed.as_bytes());
    part(e.generation.as_bytes());
    part(if e.on { "on".as_bytes() } else { "off".as_bytes() });
    m
}

/// The mark of entry `e` with `key` ([`Entry::mark`]): HMAC-SHA-256 of [`mark_message`], in lowercase hexadecimal.
fn mark_of(key: &ring::hmac::Key, e: &Entry) -> String {
    hex(ring::hmac::sign(key, &mark_message(e)).as_ref())
}

/// Whether entry `e` carries the mark `key` makes of it, compared in constant time (`ring::hmac::verify`).
fn marked(key: &ring::hmac::Key, e: &Entry) -> bool {
    unhex(&e.mark).is_some_and(|tag| !tag.is_empty() && ring::hmac::verify(key, &mark_message(e), &tag).is_ok())
}

// ---- the file ---------------------------------------------------------------------------------------------------------

fn dir(home: &Path) -> PathBuf {
    home.join(".manut").join("mcp")
}

fn file(home: &Path) -> PathBuf {
    dir(home).join("servers.json")
}

/// Whether the account the app runs as owns what `meta` describes. A folder or file that another account owns is one that
/// account can change, so a list found in it is not the person's own.
#[cfg(unix)]
fn is_mine(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    // SAFETY: geteuid has no preconditions and cannot fail.
    meta.uid() == unsafe { libc::geteuid() }
}

#[cfg(not(unix))]
fn is_mine(_meta: &std::fs::Metadata) -> bool {
    true
}

/// The list as saved: none when there is no file yet, and `None` when the file cannot be trusted (a link, or in a folder that is
/// a link or that another account owns, too big, not this version's format, an entry that fails [`entry_ok`], two entries of
/// one name).
fn load(cx: &Context) -> Option<Vec<Entry>> {
    // The two folders the list sits in must be real folders of this account's. One that is not there yet only means that nothing
    // was saved.
    for folder in [cx.home.join(".manut"), dir(&cx.home)] {
        match std::fs::symlink_metadata(&folder) {
            Ok(m) if m.file_type().is_symlink() || !m.is_dir() || !(cx.mine)(&m) => return None,
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return None,
        }
    }
    let path = file(&cx.home);
    let meta = match std::fs::symlink_metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(Vec::new()),
        Err(_) => return None,
    };
    if !meta.is_file() || !(cx.mine)(&meta) || meta.len() > FILE_MAX {
        return None;
    }
    let parsed: Stored = serde_json::from_str(&std::fs::read_to_string(&path).ok()?).ok()?;
    let fine = parsed.version == VERSION
        && parsed.servers.len() <= MAX_SERVERS
        && parsed.servers.iter().all(entry_ok)
        && parsed.servers.iter().enumerate().all(|(i, e)| parsed.servers[..i].iter().all(|other| !alike(&other.name, &e.name)));
    fine.then_some(parsed.servers)
}

static TEMP: AtomicU64 = AtomicU64::new(0);

/// The bytes of the file for this list, or `form.too_big` when they pass [`FILE_MAX`], which [`load`] would refuse to read: a list
/// written and then found unreadable would stop every later change, so none is ever written. [`store`] asks for them, so no command
/// can write one (a switch from on to off adds a byte to a list that was exactly at the limit), and `save` asks before it changes
/// anything else, so a refused save has touched neither the keychain nor the file.
fn encode(servers: &[Entry]) -> Checked<Vec<u8>> {
    let mut body = serde_json::to_vec_pretty(&Stored { version: VERSION, servers: servers.to_vec() }).map_err(|_| no("form", "file"))?;
    body.push(b'\n');
    if body.len() as u64 > FILE_MAX {
        return Err(no("form", "too_big"));
    }
    Ok(body)
}

/// Makes a folder that already existed this account's alone: one that is a link or that another account owns is refused, and one
/// that others can open has that access taken away. `own_dir` sets 0700 only on a folder it makes, and the list is read back as
/// the person's own, so a folder that others can write in would let them replace it. Access is only taken away, never given: a
/// folder the person made read-only stays so.
#[cfg(unix)]
fn private(cx: &Context, folder: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let meta = std::fs::symlink_metadata(folder).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() || !meta.is_dir() || !(cx.mine)(&meta) {
        return Err("not this account's own folder".to_string());
    }
    let mode = meta.permissions().mode() & 0o7777;
    if mode & 0o077 != 0 {
        std::fs::set_permissions(folder, std::fs::Permissions::from_mode(mode & !0o077)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn private(_cx: &Context, _folder: &Path) -> Result<(), String> {
    Ok(())
}

/// Writes the list whole: a new file made for this account only (0600) in a folder of the app's own (0700), put in place by a
/// rename, so a crash leaves the old file or the new and never half of one. Never through a link, and never one [`load`] would
/// refuse for its size (`form.too_big`); any other failure is `form.file`.
fn store(cx: &Context, servers: &[Entry]) -> Checked {
    let body = encode(servers)?;
    write_whole(cx, "servers.json", &body).map_err(|_| no("form", "file"))
}

/// Writes file `name` of the list's folder whole, as [`store`] says: 0600, made new and put in place by a rename, never through
/// a link, in folders made this account's alone.
fn write_whole(cx: &Context, name: &str, body: &[u8]) -> Result<(), String> {
    let root = cx.home.join(".manut");
    crate::lane::own_dir(&root)?;
    let folder = dir(&cx.home);
    crate::lane::own_dir(&folder)?;
    // Both folders are the list's way in: one that another account can write in would let it put its own folder, or its own file, in place.
    private(cx, &root)?;
    private(cx, &folder)?;
    let temp = folder.join(format!("{name}.{}-{}.tmp", std::process::id(), TEMP.fetch_add(1, Ordering::Relaxed)));
    crate::lane::write_new(&temp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, folder.join(name)).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        e.to_string()
    })
}

/// The name of the file whose lock every command that changes the list holds ([`across_processes`]).
const LOCK: &str = "servers.lock";

/// The list's lock across processes: an exclusive lock (`flock`) on `~/.manut/mcp/servers.lock`, held with [`WRITE`] by every
/// command that changes the list. macOS opens a running app instead of starting a second copy, but `open -n`, or the binary run
/// by hand, starts one, and two copies would otherwise each publish a list made from an older read over the other's (a server
/// one saved could go missing, or one it removed come back). The lock goes with the open file, so a copy that crashes lets it go.
/// The folders are made and closed to others as [`store`] does, and the lock file is never opened through a link nor used when
/// another account owns it; any failure is `form.file`, and the command changes nothing.
fn across_processes(cx: &Context) -> Checked<std::fs::File> {
    let taken = || -> Result<std::fs::File, String> {
        let root = cx.home.join(".manut");
        crate::lane::own_dir(&root)?;
        let folder = dir(&cx.home);
        crate::lane::own_dir(&folder)?;
        private(cx, &root)?;
        private(cx, &folder)?;
        let mut o = std::fs::OpenOptions::new();
        o.read(true).write(true).create(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let f = o.open(folder.join(LOCK)).map_err(|e| e.to_string())?;
        let meta = f.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() || !(cx.mine)(&meta) {
            return Err("not this account's own file".to_string());
        }
        f.lock().map_err(|e| e.to_string())?;
        Ok(f)
    };
    taken().map_err(|_| no("form", "file"))
}

/// What every command that changes the list does first: [`WRITE`] in this process, the list read as the account's own (a folder
/// or file of another account's is `form.file_unreadable`, with nothing made), then the lock [`across_processes`], and the list
/// read again under it, so what the command changes is what another copy of the app last wrote. The guards are held while the
/// list is in hand.
fn for_a_change(cx: &Context) -> Checked<(std::sync::MutexGuard<'static, ()>, std::fs::File, Vec<Entry>)> {
    let here = WRITE.lock_or_recover();
    load(cx).ok_or_else(|| no("form", "file_unreadable"))?;
    let across = across_processes(cx)?;
    let servers = load(cx).ok_or_else(|| no("form", "file_unreadable"))?;
    Ok((here, across, servers))
}

fn account(server: &str, secret: &str) -> String {
    format!("{server}/{secret}")
}

fn keychain_refusal(why: &'static str) -> Refusal {
    Refusal::new("form", if why == "unavailable" { "unavailable" } else { "keychain" })
}

// ---- the commands -----------------------------------------------------------------------------------------------------

/// The list as the page sees it, each secret with whether the keychain holds its value.
pub fn list(cx: &Context) -> Listing {
    if !cx.available {
        return Listing { available: false, readable: true, keychain: true, servers: Vec::new() };
    }
    let Some(entries) = load(cx) else { return Listing { available: true, readable: false, keychain: true, servers: Vec::new() } };
    let mut keychain = true;
    // The key, to tell which entries carry the app's mark: unknown when the keychain does not answer, and then the page says that
    // and no entry is shown as unmarked on a guess.
    let key = match read_key(cx) {
        Ok(key) => Some(key),
        Err(_) => {
            keychain = false;
            None
        }
    };
    let folders = agent_folders(cx, None);
    let noted = noted_folders(cx);
    let servers = entries
        .into_iter()
        .map(|e| {
            let secrets = e
                .secrets
                .iter()
                .map(|name| match cx.vault.kept(&account(&e.name, name)) {
                    Ok(kept) => ShownSecret { name: name.clone(), kept },
                    Err(_) => {
                        keychain = false;
                        ShownSecret { name: name.clone(), kept: false }
                    }
                })
                .collect();
            // a program found where an agent works says so too, as it is found now: a hand-over finds it again the same way
            let held_in_folder = || e.kind == Kind::Program && (cx.runnable)(&e.program).is_some_and(|found| runs_where_an_agent_works(cx, &e, &found, &folders));
            let is_marked = key.as_ref().map(|k| k.as_ref().is_some_and(|k| marked(k, &e)));
            let withheld = withheld(&e, is_marked).or_else(|| held_in_folder().then_some("agent_folder"));
            // the noted folder that holds it back, when a person could forget one: tried alone, so a folder that is not the cause is never named
            let held_in = (withheld == Some("agent_folder"))
                .then(|| (cx.runnable)(&e.program).and_then(|found| noted.iter().find(|f| runs_where_an_agent_works(cx, &e, &found, std::slice::from_ref(*f)))))
                .flatten()
                .and_then(|f| f.to_str().map(str::to_string));
            // a server a noted folder does not hold back alone is held by one of the lanes' folders, which has no button
            let held_by = (withheld == Some("agent_folder") && held_in.is_none())
                .then(|| (cx.runnable)(&e.program).and_then(|found| lane_folders(cx).into_iter().find(|f| runs_where_an_agent_works(cx, &e, &found, std::slice::from_ref(f)))))
                .flatten()
                .and_then(|f| f.to_str().map(str::to_string));
            let digest = recipient(&e);
            Shown { name: e.name, kind: e.kind, program: e.program, args: e.args, address: e.address, bearer: e.bearer, secrets, on: e.on, added: e.added, changed: e.changed, withheld, held_in, held_by, digest }
        })
        .collect();
    Listing { available: true, readable: true, keychain, servers }
}

/// Why the page says no agent gets entry `e` ([`Shown::withheld`]), from the file and whether it carries the app's mark
/// (`is_marked`, `None` when the keychain did not say). The ones that ask for values again come first, since a save without them
/// would be refused; then `unmarked`, which a save in Settings mends with the values kept.
fn withheld(e: &Entry, is_marked: Option<bool>) -> Option<&'static str> {
    if holds_reference(e) {
        Some("reference")
    } else if !e.secrets.is_empty() && e.sealed.is_empty() {
        Some("earlier")
    } else if !e.secrets.is_empty() && e.sealed != recipient(e) {
        Some("changed")
    } else if is_marked == Some(false) {
        Some("unmarked")
    } else {
        None
    }
}

/// Adds a server, or changes one (`draft.adding`). Everything is checked before anything is written. Then the secret values
/// go to the keychain, each sealed to where it goes ([`seal_of`]), the secrets the entry no longer names leave it, and the file
/// is written last, so a refusal leaves the list as it was; a server that could not be written leaves no item of its own in the
/// keychain.
///
/// A value left empty keeps the one that is kept, so the save reads it to check its seal. One sealed to the entry as the list
/// had it is sealed again to the entry as it is now: a change made here, in Settings, is the person's. One sealed to anything
/// else is not kept, and the person types it again (`secrets.value_again`): its server was changed outside the app, which a
/// save must not take as the person's choice of where the value goes, or it was saved by slice a, before values were sealed,
/// or by a save that did not finish. Listing never reads a value, and a save reads only the kept values of the server it saves.
///
/// Every save is a new generation ([`Entry::generation`]): each of the server's values is sealed again with it, a typed one and
/// a kept one alike, and the file that names the generation is written last. Until then no value of this save goes anywhere,
/// and once it is written every value carries it, so a session gets the values of one finished save, never some of each.
///
/// An Edit carries the digest its form was drawn from ([`Draft::digest`]); one that is not the server's digest now is refused
/// (`form.list_changed`) before anything is read.
///
/// A name cannot be changed (it keys the keychain items and every agent's tool names), nor what a server is (a program or an
/// address): remove it and add it again.
/// Pure field validation shared by [`save`] and [`check`]: checks the server name, kind-specific syntax, secret names, and
/// secret values against `kept` (the secret names already stored on the server when editing without changing auth mode).
/// Does not touch the filesystem, keychain, or process table, and returns the normalised secret names on success.
pub fn checked_fields(draft: &Draft, kept: &[String]) -> Checked<Vec<String>> {
    check_name(&draft.name)?;
    match draft.kind {
        Kind::Program => {
            check_program_syntax(&draft.program)?;
            check_args(&draft.args)?;
        }
        Kind::Address => check_address(&draft.address)?,
    }
    // The secrets' names: a bearer token is the one secret [`BEARER`] whatever the row said.
    let names: Vec<String> = if draft.bearer {
        if draft.secrets.len() != 1 && draft.kind == Kind::Address {
            return Err(no("secrets", "bearer_count"));
        }
        vec![BEARER.to_string()]
    } else {
        draft.secrets.iter().map(|s| s.name.clone()).collect()
    };
    check_secret_names(draft.kind, draft.bearer, &names)?;
    for (i, secret) in draft.secrets.iter().enumerate() {
        let row = (i + 1).to_string();
        if !secret.value.is_empty() {
            if let Err(why) = check_value(draft.kind, draft.bearer, &secret.value) {
                return Err(no("secrets", why).with(row));
            }
        } else if !kept.contains(&names[i]) {
            return Err(no("secrets", "value_missing").with(row));
        }
    }
    Ok(names)
}

/// Checks `draft` against the existing list `servers` and agent names (`cx.agents`), shared by [`save`] and [`check`].
fn check_list_entry(cx: &Context, servers: &[Entry], draft: &Draft) -> Checked<(Option<usize>, Option<Entry>)> {
    check_name(&draft.name)?;
    let at = servers.iter().position(|e| e.name == draft.name);
    let old: Option<Entry> = at.map(|i| servers[i].clone());
    if draft.adding {
        if at.is_some() || servers.iter().any(|e| alike(&e.name, &draft.name)) {
            return Err(no("name", "listed"));
        }
        if servers.len() >= MAX_SERVERS {
            return Err(no("form", "too_many"));
        }
        if RESERVED.iter().any(|r| alike(r, &draft.name)) {
            return Err(no("name", "reserved"));
        }
        if let Some((agent, _)) = (cx.agents)(cx.project.as_deref()).into_iter().find(|(_, name)| alike(name, &draft.name)) {
            return Err(no("name", "agent").with(agent));
        }
    } else if old.is_none() {
        return Err(no("form", "not_listed"));
    }
    // An Edit is of the server as the page was shown it. Another copy of the app may have saved it since (a new address and the
    // token for it), and this form's empty values would then keep that copy's values and seal them to what this form still
    // names. So an Edit whose server is not the one its form was drawn from is refused before any value is read, and the page
    // shows the list as it is now (`form.list_changed`).
    if old.as_ref().is_some_and(|o| draft.digest != recipient(o)) {
        return Err(no("form", "list_changed"));
    }
    if old.as_ref().is_some_and(|o| o.kind != draft.kind) {
        return Err(no("kind", "fixed"));
    }
    Ok((at, old))
}

/// Checks `draft`'s format, name rules, runnable program presence, kept secret presence, and file-size cap without taking
/// [`for_a_change`], calling [`new_generation`], calling [`Vault::value`]/[`Vault::put`]/[`Vault::clear`], writing any file,
/// starting any program, or logging anything (UX U05). Kept secret rows use [`Vault::kept`] alone.
pub fn check(cx: &Context, draft: &Draft) -> Checked {
    if !cx.available {
        return Err(no("form", "unavailable"));
    }
    let mut servers = load(cx).ok_or_else(|| no("form", "file_unreadable"))?;
    let (at, old) = check_list_entry(cx, &servers, draft)?;
    let kept_names: &[String] = match &old {
        Some(o) if o.bearer == draft.bearer => &o.secrets,
        _ => &[],
    };
    let names = checked_fields(draft, kept_names)?;
    if draft.kind == Kind::Program && (cx.runnable)(&draft.program).is_none() {
        return Err(no("program", "not_found"));
    }
    for (i, secret) in draft.secrets.iter().enumerate() {
        if secret.value.is_empty() && !cx.vault.kept(&account(&draft.name, &names[i])).map_err(keychain_refusal)? {
            return Err(no("secrets", "value_missing").with((i + 1).to_string()));
        }
    }
    // Verify the file-size cap with placeholder 64-hex digests so `check` agrees with `save` on `form.too_big` without calling
    // `new_generation()`, reading `entry-key`, or writing to disk.
    let placeholder = "0".repeat(DIGEST_LEN);
    let now = (cx.now)();
    let preview = Entry {
        name: draft.name.clone(),
        kind: draft.kind,
        program: if draft.kind == Kind::Program { draft.program.clone() } else { String::new() },
        args: if draft.kind == Kind::Program { draft.args.clone() } else { Vec::new() },
        address: if draft.kind == Kind::Address { draft.address.clone() } else { String::new() },
        bearer: draft.bearer,
        secrets: names,
        sealed: placeholder.clone(),
        generation: placeholder.clone(),
        on: old.as_ref().is_none_or(|o| o.on),
        added: old.as_ref().map_or(now, |o| o.added),
        changed: now.max(old.as_ref().map_or(0, |o| o.added)),
        mark: placeholder,
    };
    match at {
        Some(i) => servers[i] = preview,
        None => servers.push(preview),
    }
    encode(&servers)?;
    Ok(())
}

pub fn save(cx: &Context, draft: &Draft) -> Checked<Listing> {
    if !cx.available {
        return Err(no("form", "unavailable"));
    }
    let (_one_at_a_time, _across, mut servers) = for_a_change(cx)?;

    let (at, old) = check_list_entry(cx, &servers, draft)?;
    let kept_names: &[String] = match &old {
        Some(o) if o.bearer == draft.bearer => &o.secrets,
        _ => &[],
    };
    let names = checked_fields(draft, kept_names)?;
    if draft.kind == Kind::Program && (cx.runnable)(&draft.program).is_none() {
        return Err(no("program", "not_found"));
    }

    // The entry as it will be kept, whose values are sealed to it, with this save's own generation.
    let generation = new_generation().ok_or_else(|| no("form", "failed"))?;
    let now = (cx.now)();
    let mut entry = Entry {
        name: draft.name.clone(),
        kind: draft.kind,
        program: if draft.kind == Kind::Program { draft.program.clone() } else { String::new() },
        args: if draft.kind == Kind::Program { draft.args.clone() } else { Vec::new() },
        address: if draft.kind == Kind::Address { draft.address.clone() } else { String::new() },
        bearer: draft.bearer,
        secrets: names.clone(),
        sealed: String::new(),
        generation,
        on: old.as_ref().is_none_or(|o| o.on),
        added: old.as_ref().map_or(now, |o| o.added),
        changed: now.max(old.as_ref().map_or(0, |o| o.added)),
        mark: String::new(),
    };
    entry.sealed = recipient(&entry);

    // A value left empty keeps the one that is kept, if one is: a secret that was not on the entry, or that signed in another
    // way (a header before, a bearer token now), has none to keep and so needs a value (`checked_fields` already checked that).
    // A kept value sealed to the entry as the list has it is sealed again below to this save's entry, as every value of the
    // server is, so all of them carry one generation; any other is typed again. None can be sealed to this save's entry already:
    // its generation is new.
    // The entry this draft names, in the generation the list has: a kept value sealed to it was saved here for exactly what the
    // draft names, and is kept too (a server changed outside the app, put back as it was saved).
    let put_back = old.as_ref().map(|o| Entry { generation: o.generation.clone(), ..entry.clone() });
    let mut reseal: Vec<(usize, Zeroizing<String>)> = Vec::new();
    for (i, secret) in draft.secrets.iter().enumerate() {
        if !secret.value.is_empty() {
            continue;
        }
        let row = (i + 1).to_string();
        let Some(item) = cx.vault.value(&account(&draft.name, &names[i])).map_err(keychain_refusal)? else {
            return Err(no("secrets", "value_missing").with(row));
        };
        let Some((seal, value)) = unsealed(&item) else { return Err(no("secrets", "value_again").with(row)) };
        let sealed_to = |e: &Entry| seal == seal_of(e, &names[i]);
        if !(old.as_ref().is_some_and(sealed_to) || put_back.as_ref().is_some_and(sealed_to)) {
            return Err(no("secrets", "value_again").with(row));
        }
        reseal.push((i, Zeroizing::new(value.to_string())));
    }

    // The app's mark on the entry as it will be kept: this save, made by the person in Settings, is what puts the server on the
    // list an agent is handed, whatever the file held before.
    entry.mark = mark_of(&key_to_mark(cx)?, &entry);

    // The list as it would be kept, checked before anything is changed: one too big to be read again (`FILE_MAX`) is refused here,
    // and not written and then found unreadable, which would stop every later change. Each field is within its own limit, so
    // only many large entries together can reach it.
    match at {
        Some(i) => servers[i] = entry.clone(),
        None => servers.push(entry.clone()),
    }
    encode(&servers)?;

    // The keychain first, then the file, so the list never names a secret that was not kept. A failure part of the way takes
    // back the items this call made that nothing else names: every one for a server being added, and for one being changed
    // only those of a secret the saved entry did not have. A value that replaced another cannot be put back, since the shell keeps
    // no copy of one, and stays, sealed to this save's generation, which the list never names: the server is then handed to no
    // session, a new value never goes to an old program or address nor beside an old value, and the next save of the server
    // mends it.
    //
    // The order keeps that mending short. The items of secrets the entry no longer names go first, before anything is put: a
    // clear that fails then leaves every value as it was. (They go before the file is written, too: if one failed after the
    // write, the item would be left with nothing naming it and no later Remove or Save would ever reach it; this way a failure
    // leaves the entry naming a secret whose item is gone, which the page shows as not kept and a retry mends.) Then the values
    // typed, which the page still holds for a retry, and last the kept values sealed again: only a failure among those last
    // leaves a kept value sealed to a save the list never named, which the retry asks for again (`secrets.value_again`).
    let had = |secret: &str| old.as_ref().is_some_and(|o| o.secrets.iter().any(|n| n == secret));
    for gone in old.iter().flat_map(|o| o.secrets.iter()).filter(|n| !names.contains(n)) {
        cx.vault.clear(&account(&draft.name, gone)).map_err(keychain_refusal)?;
    }
    let mut fresh: Vec<String> = Vec::new();
    let undo = |fresh: &[String]| {
        for item in fresh {
            let _ = cx.vault.clear(item);
        }
    };
    let typed = draft.secrets.iter().enumerate().filter(|(_, s)| !s.value.is_empty()).map(|(i, s)| (i, s.value.as_str()));
    let kept = reseal.iter().map(|(i, value)| (*i, value.as_str()));
    for (i, value) in typed.chain(kept) {
        let item = account(&draft.name, &names[i]);
        if let Err(why) = cx.vault.put(&item, &sealed(&seal_of(&entry, &names[i]), value)) {
            undo(&fresh);
            return Err(keychain_refusal(why));
        }
        if !had(&names[i]) {
            fresh.push(item);
        }
    }

    if let Err(refusal) = store(cx, &servers) {
        undo(&fresh);
        return Err(refusal);
    }
    Ok(list(cx))
}

/// Switches server `name` on or off for every agent. Nothing is written to the keychain; the list it answers with asks it, as every
/// command's answer does, whether each secret is kept. A switch that would make the file too big to read (`off` is a byte longer
/// than `on`) is refused, with the file as it was.
pub fn switch(cx: &Context, name: &str, on: bool) -> Checked<Listing> {
    if !cx.available {
        return Err(no("form", "unavailable"));
    }
    let (_one_at_a_time, _across, mut servers) = for_a_change(cx)?;
    let entry = servers.iter_mut().find(|e| e.name == name).ok_or_else(|| no("form", "not_listed"))?;
    if entry.on != on {
        // The switch marks the entry again only when it carried the app's mark: a switch is not a look at the program, so one
        // changed outside the app stays unmarked, on or off, until the person saves it from its Edit form. One whose `on` alone
        // was changed outside the app is marked again by the switch that puts it back.
        // Turning a server off must land even when the keychain cannot give the key: a refusal there would leave it on, and
        // handed to new sessions. Without the key the mark is dropped, so the old mark (made for `on`) cannot approve the entry
        // if the file is edited back to on; the person saves it again from its Edit form. Turning one on still needs the key.
        let key = if on {
            Some(key_to_mark(cx)?)
        } else {
            read_key(cx).ok().flatten()
        };
        let was_marked = key.as_ref().is_some_and(|k| marked(k, entry));
        entry.on = on;
        entry.changed = (cx.now)().max(entry.added);
        match &key {
            Some(k) if was_marked => entry.mark = mark_of(k, entry),
            Some(_) => {}
            None => entry.mark = String::new(),
        }
        store(cx, &servers)?;
    }
    Ok(list(cx))
}

/// Removes server `name` and every keychain item of its secrets. The items go first, so a keychain that fails leaves the server
/// on the list to be removed again, and no item is left that nothing names.
pub fn remove(cx: &Context, name: &str) -> Checked<Listing> {
    if !cx.available {
        return Err(no("form", "unavailable"));
    }
    let (_one_at_a_time, _across, mut servers) = for_a_change(cx)?;
    let entry = servers.iter().find(|e| e.name == name).cloned().ok_or_else(|| no("form", "not_listed"))?;
    for secret in &entry.secrets {
        cx.vault.clear(&account(&entry.name, secret)).map_err(keychain_refusal)?;
    }
    servers.retain(|e| e.name != name);
    store(cx, &servers)?;
    Ok(list(cx))
}

// ---- handing the list on (slice b) --------------------------------------------------------------------------------------

/// How one server reaches an agent. No `Debug`: it holds values.
pub enum How {
    /// A program, by the path it is run from (found again now, as a save found it), with its arguments and its variables, and
    /// the folder it runs in ([`run_folder`]).
    Program { program: String, args: Vec<String>, env: Vec<(String, Zeroizing<String>)>, folder: String },
    /// An address, with its headers, or the one bearer token it signs in with.
    Address { url: String, headers: Vec<(String, Zeroizing<String>)>, bearer: Option<Zeroizing<String>> },
}

/// One server of the list as a session is handed it. No `Debug`: it holds values.
pub struct Handed {
    pub name: String,
    pub how: How,
}

/// The servers of the list that are on, each checked again and with its values read from the keychain when a session starts
/// ([`hand_over`]), and the home they were read from, where Claude Code's file for the session goes. Its `Debug` says how many
/// and nothing else, so a value never reaches a log.
#[derive(Default)]
pub struct HandOver {
    home: Option<PathBuf>,
    servers: Vec<Handed>,
}

impl std::fmt::Debug for HandOver {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "HandOver({} servers)", self.servers.len())
    }
}

impl HandOver {
    /// The person's home the list was read from.
    pub fn home(&self) -> Option<&Path> {
        self.home.as_deref()
    }

    pub fn is_empty(&self) -> bool {
        self.servers.is_empty()
    }

    /// The servers' names, for a test; never their values.
    #[cfg(test)]
    pub fn names(&self) -> Vec<&str> {
        self.servers.iter().map(|h| h.name.as_str()).collect()
    }

    /// What a session is handed when its agent already has servers named `taken` (its own, the project's, and the app's other
    /// servers for it): every server of the list but one whose name reads as one of those ([`alike`]). The agent's own server of
    /// that name wins, as an added account's own does (item 261), since an agent with two of one name would have to pick one, and
    /// names its tools after it.
    pub fn for_agent(&self, taken: &[String]) -> Vec<&Handed> {
        self.servers.iter().filter(|h| !taken.iter().any(|t| alike(t, &h.name))).collect()
    }
}

/// Where a start path reads the list it hands on, for a session about to start in the folder it is given: this Mac's, or in a
/// test one of its own.
pub type Source = std::sync::Arc<dyn Fn(&Path) -> HandOver + Send + Sync>;

/// The list for a session about to start in `session`: `given` (a test's), else this Mac's ([`hand_over_here`]). A test that
/// gives none gets none, so no test reads the person's own list or keychain.
pub fn hand_over_from(given: Option<&Source>, session: &Path) -> HandOver {
    match given {
        Some(source) => source(session),
        None if cfg!(test) => HandOver::default(),
        None => hand_over_here(session),
    }
}

/// The person's home this app runs in, if it has one.
fn home_here() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).filter(|h| !h.is_empty()).map(PathBuf::from)
}

/// [`hand_over`] for the person whose home this app runs in; nothing without one.
pub fn hand_over_here(session: &Path) -> HandOver {
    match home_here() {
        Some(home) => hand_over(&Context::system(home), session),
        None => HandOver::default(),
    }
}

/// Notes `session`, the folder a session of one of the app's agents is about to start in, as a folder an agent works in
/// ([`note_folder`]), whether or not that agent is handed the list: an agent the list goes to (Claude Code, Codex, an ACP agent)
/// notes it again in [`hand_over`], and one it does not go to (Grok, OpenCode, oh-my-pi, DeepSeek Harness, Codex in a terminal)
/// can change the files there all the same. Nothing in a test, which never writes the person's home.
pub fn worked_in_here(session: &Path) {
    if cfg!(test) || !cfg!(target_os = "macos") {
        return;
    }
    if let Some(home) = home_here() {
        note_folder(&Context::system(home), session);
    }
}

/// The servers of the list that are on, for a session about to start, each checked again now, since a program with file tools
/// could have edited the file since it was saved (`docs/mcp-servers.md`, slice b):
///
/// - the list is read only from folders and a file that are this account's and closed to everyone else ([`closed_to_others`]):
///   a save closes them, but a person who never saves again keeps them as they were, and one that others could write in could
///   have been changed by them, so nothing of it is handed on;
/// - the file passes every check a save makes of an entry ([`load`]), or nothing of it is handed on;
/// - an entry is handed on only when it carries the app's mark as it is now ([`Entry::mark`]), with secrets or without: one
///   written into the file by anything else, or one whose program, arguments, address, secrets' names or `on` was changed
///   there, goes to no agent until the person saves it in Settings;
/// - an entry under a name kept for the app's own servers ([`RESERVED`]) is not handed on, nor one whose program or an argument
///   holds a reference to a variable, as slice a allowed ([`holds_reference`]);
/// - a program is found again now, where a save would find it ([`Context::runnable`]), and handed by that one path, to run in
///   the list's own folder for programs ([`run_folder`]) and never in the session's;
/// - a program found inside a folder an agent works in, by its real path, or one with an argument that names a file there, is
///   not handed on, nor any program while the folder programs run in is inside one ([`runs_where_an_agent_works`]): an agent
///   there could rewrite what runs, and the seal names a path, not what the file holds. The session's own folder (`session`) is
///   one of them, and is noted first so that later sessions elsewhere know it too ([`note_folder`]); a session whose folder
///   cannot be noted is handed nothing;
/// - where a server runs is settled before any of its values is read, so the keychain is asked only for a server that can be
///   handed on;
/// - every secret's value is read from the keychain now, and is handed on only when its item is sealed to this very entry
///   ([`seal_of`]: the server's name, program and arguments or address, the save it comes from, and the variable or header the
///   value is given as) and passes the check a save makes of it. A file edited outside the app to send a value somewhere else
///   hands nothing of that server, and so does a moment when a save has written its values and not yet its file, or a save that
///   failed part of the way: a value is never paired with a program or address it was not saved for, nor with a value of
///   another save, whatever the file and the keychain hold at the moment each is read.
///
/// An entry that fails any of these is not handed on, and the rest are. Nothing here says why, to a log or to the page, beyond
/// counts: what the page shows of each server is its own business (`list`).
pub fn hand_over(cx: &Context, session: &Path) -> HandOver {
    let mut out = HandOver { home: Some(cx.home.clone()), servers: Vec::new() };
    if !cx.available || !closed_to_others(&cx.home) {
        return out;
    }
    let Some(entries) = load(cx) else { return out };
    if !note_folder(cx, session) {
        return out;
    }
    if !entries.iter().any(|e| e.on) {
        return out;
    }
    // No key, or a keychain that does not answer, marks nothing, and nothing is handed on.
    let Ok(Some(key)) = read_key(cx) else { return out };
    let folders = agent_folders(cx, Some(session));
    out.servers = entries.iter().filter(|e| e.on && marked(&key, e)).filter_map(|e| handed(cx, e, &folders)).collect();
    out
}

/// Whether `~/.manut`, `~/.manut/mcp` and the list's file give no access to the group or others (one not there yet has nothing
/// to hand on). `load` refuses one that another account owns or that is a link; this is the rest of "closed to others".
#[cfg(unix)]
fn closed_to_others(home: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    [home.join(".manut"), dir(home), file(home)].iter().all(|p| match std::fs::symlink_metadata(p) {
        Ok(m) => m.permissions().mode() & 0o077 == 0,
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    })
}

#[cfg(not(unix))]
fn closed_to_others(_home: &Path) -> bool {
    false
}

/// One entry as it is handed on, or `None` when it fails a check of [`hand_over`]. `folders` are the folders agents work in
/// ([`agent_folders`]).
fn handed(cx: &Context, e: &Entry, folders: &[PathBuf]) -> Option<Handed> {
    if RESERVED.iter().any(|r| alike(r, &e.name)) || holds_reference(e) {
        return None;
    }
    // The file's own note of where the values went when it was saved: an entry the page shows as changed is not read further.
    // It decides nothing alone, since whoever writes the file can write it too; each value's own seal does, below.
    if !e.secrets.is_empty() && e.sealed != recipient(e) {
        return None;
    }
    // Where a program runs, settled before any value is read: one that is not found now, or that an agent could have rewritten,
    // is handed nothing, and none of its values leaves the keychain.
    let runs = match e.kind {
        Kind::Program => {
            let found = (cx.runnable)(&e.program)?;
            let program = found.to_str()?.to_string();
            // the path it was found at passes the program's own checks too (a folder's name could hold a reference)
            check_program_syntax(&program).ok()?;
            if runs_where_an_agent_works(cx, e, &found, folders) {
                return None;
            }
            Some((program, run_folder(cx)?))
        }
        Kind::Address => None,
    };
    let mut values: Vec<(String, Zeroizing<String>)> = Vec::with_capacity(e.secrets.len());
    for name in &e.secrets {
        let item = cx.vault.value(&account(&e.name, name)).ok()??;
        let (seal, value) = unsealed(&item)?;
        if seal != seal_of(e, name) {
            return None;
        }
        check_value(e.kind, e.bearer, value).ok()?;
        values.push((name.clone(), Zeroizing::new(value.to_string())));
    }
    let how = match (runs, e.kind) {
        (Some((program, folder)), _) => How::Program { program, args: e.args.clone(), env: values, folder },
        (None, Kind::Program) => return None,
        (None, Kind::Address) if e.bearer => How::Address { url: e.address.clone(), headers: Vec::new(), bearer: values.pop().map(|(_, v)| v) },
        (None, Kind::Address) => How::Address { url: e.address.clone(), headers: values, bearer: None },
    };
    Some(Handed { name: e.name.clone(), how })
}

// ---- the folders agents work in -----------------------------------------------------------------------------------------

/// The file beside the list that keeps every folder a session of the app's agents has started in, by its real path, the
/// newest first: `~/.manut/mcp/folders.json`, kept as the list is (0600, in its 0700 folder, written whole by a rename, read only
/// when it is this account's own). A project's folder stays one an agent works in after its chats end and the app restarts.
const FOLDERS: &str = "folders.json";
/// How many folders it keeps.
const FOLDERS_MAX: usize = 256;
/// The most the file may hold: [`FOLDERS_MAX`] folders of a long path each.
const FOLDERS_BYTES: u64 = 512 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Folders {
    version: u64,
    folders: Vec<String>,
}

/// The folders [`FOLDERS`] keeps, or none when it is not there, not this account's own, too big, or not this version's: they
/// are noted again as sessions start ([`note_folder`]), which writes it whole. Only absolute paths count.
fn noted_folders(cx: &Context) -> Vec<PathBuf> {
    let ours = |p: &Path| std::fs::symlink_metadata(p).is_ok_and(|m| !m.file_type().is_symlink() && (cx.mine)(&m));
    let path = dir(&cx.home).join(FOLDERS);
    let fits = std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= FOLDERS_BYTES);
    if !(ours(&cx.home.join(".manut")) && ours(&dir(&cx.home)) && ours(&path) && fits) {
        return Vec::new();
    }
    let kept: Option<Folders> = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok());
    kept.filter(|k| k.version == VERSION).map_or_else(Vec::new, |k| k.folders.into_iter().take(FOLDERS_MAX).map(PathBuf::from).filter(|p| p.is_absolute()).collect())
}

/// Notes `folder`, the folder a session is about to start in, by its real path, as the first of [`FOLDERS`]: once, the newest
/// [`FOLDERS_MAX`] kept. Under the list's own locks ([`WRITE`] and [`across_processes`]), so two sessions starting at once both
/// stay, and nothing is written when it is already first. False when it could not be noted: a folder that is not there, or a
/// file that could not be written, and then [`hand_over`] hands nothing, since a later session elsewhere would not know of it.
fn note_folder(cx: &Context, folder: &Path) -> bool {
    let Some(real) = folder.canonicalize().ok().and_then(|p| p.to_str().map(str::to_string)) else { return false };
    let _here = WRITE.lock_or_recover();
    // held to the end, so the file is read and written whole under it
    let Ok(_across) = across_processes(cx) else { return false };
    let mut folders: Vec<String> = noted_folders(cx).into_iter().filter_map(|p| p.to_str().map(str::to_string)).collect();
    if folders.first() == Some(&real) {
        return true;
    }
    folders.retain(|f| *f != real);
    folders.insert(0, real);
    folders.truncate(FOLDERS_MAX);
    let Ok(mut body) = serde_json::to_vec_pretty(&Folders { version: VERSION, folders }) else { return false };
    body.push(b'\n');
    // a history the reader would refuse as too big must not replace the one it can read: JSON escaping can push 256 long paths past the cap
    if body.len() as u64 > FOLDERS_BYTES {
        return false;
    }
    write_whole(cx, FOLDERS, &body).is_ok()
}

/// Forgets `folder`, one of the folders [`FOLDERS`] keeps (the string [`Shown::held_in`] gave, compared as it is kept), because the
/// person trusts it again: a program there is handed again until a session starts there again, which notes it once more
/// ([`note_folder`]). A folder that is not noted (or one of the app's own folders of lanes, which are never in the file) is
/// refused as `not_listed`. Under the list's own locks, written whole, and answers with the list as [`list`] does.
pub fn forget_folder(cx: &Context, folder: &str) -> Checked<Listing> {
    if !cx.available {
        return Err(no("form", "unavailable"));
    }
    {
        let _here = WRITE.lock_or_recover();
        // held to the end of the block, so the file is read and written whole under it
        let _across = across_processes(cx)?;
        let mut folders: Vec<String> = noted_folders(cx).into_iter().filter_map(|p| p.to_str().map(str::to_string)).collect();
        let before = folders.len();
        folders.retain(|f| f != folder);
        if folders.len() == before {
            return Err(no("form", "not_listed"));
        }
        let mut body = serde_json::to_vec_pretty(&Folders { version: VERSION, folders }).map_err(|_| Refusal::failed())?;
        body.push(b'\n');
        write_whole(cx, FOLDERS, &body).map_err(|_| no("form", "file"))?;
    }
    Ok(list(cx))
}

/// The folder a chat with no recent folder starts in: `~/.manut/scratch`, made for this account alone (0700). It is not the home
/// folder, so starting a chat there notes nothing that holds back every program of the list ([`runs_where_an_agent_works`]), and
/// it is outside the folder programs run in. The person's own choice of the home folder is noted as any folder is.
pub fn scratch_folder(cx: &Context) -> Option<String> {
    let folder = cx.home.join(".manut").join("scratch");
    crate::lane::own_dir(&cx.home.join(".manut")).ok()?;
    crate::lane::own_dir(&folder).ok()?;
    private(cx, &folder).ok()?;
    folder.to_str().map(str::to_string)
}

/// Every folder an agent works in that the shell knows of, each by its real path:
///
/// - `session`, the folder of the session about to start, when there is one;
/// - every folder a session has started in ([`noted_folders`]): a project's folder, or one a chat or a terminal was opened in;
/// - the app's folder of lanes (`lane::lanes_dir`), every lane's folder and the project folder it was made from
///   (`lane::records`), a lane made under a folder the person chose included.
///
/// The page's list of projects is the page's, so a project no session has started in since this version is known only once one
/// does: the first session there is checked against its own folder all the same (`docs/decisions/2026-12-03-mcp-servers.md`).
fn agent_folders(cx: &Context, session: Option<&Path>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = session.map(real_as_far_as_there).into_iter().collect();
    out.extend(noted_folders(cx));
    out.extend(lane_folders(cx));
    out.retain(|p| p.is_absolute());
    out
}

/// The folders of the app's own lanes, each by its real path as far as it is there, which a person cannot forget because none is in
/// [`FOLDERS`]: the folder of lanes (`lane::lanes_dir`), every lane's folder and the project it was made from (`lane::records`).
/// Only absolute paths count. [`agent_folders`] holds them back with the noted ones, and [`Shown::held_by`] names the one that
/// alone holds a server back.
fn lane_folders(cx: &Context) -> Vec<PathBuf> {
    let mut out = vec![real_as_far_as_there(&crate::lane::lanes_dir(&cx.home))];
    for (_, r) in crate::lane::records(&cx.home) {
        out.push(real_as_far_as_there(Path::new(&r.worktree)));
        out.push(real_as_far_as_there(Path::new(&r.project)));
    }
    out.retain(|p| p.is_absolute());
    out
}

/// `p` by its real path as far as it is there: the nearest folder of it that is there, by its real path, and the rest of `p`
/// after it. So a file not made yet, or the folder programs run in before the first session makes it, is placed where it will
/// be, and a link anywhere above it is followed (`/var` is `/private/var` on a Mac). A path that ends in `..` is left as it is.
fn real_as_far_as_there(p: &Path) -> PathBuf {
    let mut rest: Vec<&std::ffi::OsStr> = Vec::new();
    let mut at = p;
    loop {
        if let Ok(real) = at.canonicalize() {
            return rest.iter().rev().fold(real, |path, name| path.join(name));
        }
        match (at.parent(), at.file_name()) {
            (Some(up), Some(name)) => {
                rest.push(name);
                at = up;
            }
            _ => return p.to_path_buf(),
        }
    }
}

/// Whether entry `e`'s program, found at `found`, runs anything an agent could have rewritten: `found` by its real path inside
/// one of `folders`, the folder programs run in ([`run_folder`]) inside one, where a program looks first for what it loads (`npx`
/// a package's `node_modules/.bin`, `python -m` a module), or anything an argument names there ([`named_paths`]) but a folder
/// that is there: a file there now, or one an agent could put there before the program reads it. A folder an argument names (a
/// filesystem server's root) is the server's to read, not what it runs.
///
/// What the program itself loads from elsewhere (an interpreter its first line names, a library it imports) is not followed.
fn runs_where_an_agent_works(cx: &Context, e: &Entry, found: &Path, folders: &[PathBuf]) -> bool {
    let held = |real: &Path| folders.iter().any(|f| real.starts_with(f));
    // A link in a held folder that points out is the agent's to retarget, and the launcher is given the link's own pathname, so
    // each part of the path counts by where it sits (its parent by real path, its own name not followed) as well as the whole by
    // where it leads.
    let inside = |p: &Path| {
        held(&real_as_far_as_there(p))
            || p.ancestors().any(|a| match (a.parent(), a.file_name()) {
                (Some(up), Some(name)) => held(&real_as_far_as_there(up).join(name)),
                _ => false,
            })
    };
    let run = dir(&cx.home).join("run");
    // a relative path is read from the folder programs run in, as the program would read it (an absolute one replaces it)
    let names_what_could_run = |arg: &String| named_paths(arg).into_iter().map(|p| run.join(p)).any(|p| !std::fs::metadata(&p).is_ok_and(|m| m.is_dir()) && inside(&p));
    inside(found) || inside(&run) || e.args.iter().any(names_what_could_run)
}

/// The paths argument `arg` could name: itself, and what follows the first `=` of an option (`--script=/x/server.js`).
fn named_paths(arg: &str) -> Vec<PathBuf> {
    let mut out = vec![PathBuf::from(arg)];
    if let Some((_, value)) = arg.split_once('=').filter(|_| arg.starts_with('-')) {
        out.push(PathBuf::from(value));
    }
    out.retain(|p| !p.as_os_str().is_empty());
    out
}

/// The folder every program of the list runs in, `~/.manut/mcp/run`: made for this account alone (0700, never through a link,
/// access others have taken away, as the list's own folders are) when a session is handed a program, or `None`, and then no
/// program is handed. An agent starts a server in the session's own folder unless told otherwise, and that folder's files are
/// the agent's to change: a program that looks there first (`npx` runs a package's copy under `node_modules/.bin`, `python -m`
/// imports from it, an argument such as `./server.js` names a file in it) would run what the agent wrote, with the server's
/// values. This folder is outside every project and the app's own, so no agent's file stands in for a server's; while it is
/// inside a folder an agent works in (a session opened in the home folder), no program is handed at all ([`runs_where_an_agent_works`]).
fn run_folder(cx: &Context) -> Option<String> {
    let folder = dir(&cx.home).join("run");
    crate::lane::own_dir(&folder).ok()?;
    private(cx, &folder).ok()?;
    folder.to_str().map(str::to_string)
}

/// The script a program of the list is started through for Claude Code and an ACP agent, neither of which has a setting for
/// the folder a server runs in: it moves into the folder named first ([`run_folder`]), then runs the program in its own place
/// with its arguments. The folder, the program and every argument are words the shell is handed (`$1`, then `$@`), never
/// script it reads.
pub const IN_FOLDER: &str = "cd \"$1\" || exit 1; shift; exec \"$@\"";

/// The name the script runs under (`$0`), which the shell names in an error of its own.
const SCRIPT_NAME: &str = "manut-mcp";

/// `/bin/sh` and its words for a program run through [`IN_FOLDER`].
fn in_folder(program: &str, args: &[String], folder: &str) -> (&'static str, Vec<String>) {
    let mut words = vec!["-c".to_string(), IN_FOLDER.to_string(), SCRIPT_NAME.to_string(), folder.to_string(), program.to_string()];
    words.extend(args.iter().cloned());
    ("/bin/sh", words)
}

/// The names a session of `agent` about to start in `cwd` already has servers under, which [`HandOver::for_agent`] leaves the
/// list's servers of an alike name out for, read where the agent reads them with the session's own environment `env` (an
/// added account's home is there; [`session_lookup`]):
///
/// - Claude Code: its own (the person's, or the account's) in the user and the local scope, and its plugins'. Not the project's
///   `.mcp.json`: a chat loads none of it (`--setting-sources user`, item 89), and in a terminal a server given with
///   `--mcp-config` wins over one of the same name there (Claude Code 2.1.335 lays the `--mcp-config` servers over the ones it
///   read from its files), so a lane's own file can neither replace one of the list's servers nor hide it.
/// - Codex: its own, the project's `.codex/config.toml` too, and its plugins'. A thread's settings are laid over Codex's own
///   table by table (`codex-rs/config/src/overrides.rs`), so a server of the same name would be one entry mixing both, and a
///   project's file could give one of the list's servers a variable, a folder or another server's secret (`env_vars`). Its
///   own server wins, and the list's is not handed to that session.
/// - Gemini CLI, an ACP agent: its own and the project's, which it loads beside the ones it is handed.
/// - Any other agent: none that this app can read.
pub fn taken_for(agent: &str, home: &Path, cwd: &Path, env: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    crate::agent_config::read_one(agent, home, Some(cwd), env)
        .map(|a| a.servers.into_iter().filter(|s| agent != "claude" || s.from != "project").map(|s| s.name).collect())
        .unwrap_or_default()
}

/// A session's environment as its agent will have it: `session`'s own (the last of a name wins, as the start path sets them),
/// then this app's, which the agent inherits. In a test `session`'s alone, so no test reads an agent's real configuration
/// through a variable of the machine's own (a `CLAUDE_CONFIG_DIR` the test runner has).
pub fn session_lookup(session: &[(String, String)]) -> impl Fn(&str) -> Option<String> + '_ {
    move |k| session.iter().rev().find(|(n, _)| n == k).map(|(_, v)| v.clone()).or_else(|| if cfg!(test) { None } else { std::env::var(k).ok() })
}

/// Wipes every string in `v`, a server's entry as it is handed on, so a value the shell copied into one does not stay behind in
/// memory it frees.
pub fn wipe(v: &mut Value) {
    match v {
        Value::String(s) => s.zeroize(),
        Value::Array(a) => a.iter_mut().for_each(wipe),
        Value::Object(o) => o.values_mut().for_each(wipe),
        _ => {}
    }
}

/// One server as an ACP agent's `mcpServers` holds it (agentclientprotocol.com, "Session Setup"; `acp_mcp.rs` hands the
/// project's approved servers the same way): a program as stdio, `{name, command, args, env: [{name, value}]}`, which every
/// agent takes, started through [`IN_FOLDER`] so it runs in the list's folder; an address as HTTP, `{type: "http", name, url,
/// headers: [{name, value}]}`, its bearer token as the header `Authorization`, which only an agent that says it takes HTTP
/// gets. The answer says which: `(true, _)` for an address. The values go into that one line on the agent's own pipe.
pub fn acp_entry(h: &Handed) -> (bool, Value) {
    let pairs = |v: &[(String, Zeroizing<String>)]| Value::Array(v.iter().map(|(n, x)| json!({"name": n, "value": x.as_str()})).collect());
    match &h.how {
        How::Program { program, args, env, folder } => {
            let (command, words) = in_folder(program, args, folder);
            (false, json!({"name": h.name, "command": command, "args": words, "env": pairs(env)}))
        }
        How::Address { url, headers, bearer } => {
            let mut all = pairs(headers);
            if let (Some(token), Value::Array(list)) = (bearer, &mut all) {
                list.push(json!({"name": "Authorization", "value": format!("Bearer {}", token.as_str())}));
            }
            (true, json!({"type": "http", "name": h.name, "url": url, "headers": all}))
        }
    }
}

/// One server as Claude Code's `--mcp-config` file holds it (`mcp_file.rs`): a program with its variables, started through
/// [`IN_FOLDER`] so it runs in the list's folder (Claude Code 2.1.335's stdio entry takes `command`, `args`, `env` and no
/// folder), or an address with its headers and its bearer token as `Authorization: Bearer <token>`, each value as it is. The
/// values go in that one file (0600, in the app's own 0700 folder, gone when the session ends) and not in Claude Code's
/// environment, although Claude Code would fill a `${NAME}` in from there: it passes its whole environment to every program it
/// starts (every server, from any list, and every command its agent runs), so a value there would reach all of them, and one
/// `env` the agent ran would carry every value into the conversation (`docs/decisions/2026-12-03-mcp-servers.md`).
pub fn claude_entry(h: &Handed) -> Value {
    let pairs = |v: &[(String, Zeroizing<String>)]| v.iter().map(|(k, x)| (k.clone(), Value::String(x.to_string()))).collect::<Map<String, Value>>();
    match &h.how {
        How::Program { program, args, env, folder } => {
            let (command, words) = in_folder(program, args, folder);
            json!({"type": "stdio", "command": command, "args": words, "env": pairs(env)})
        }
        How::Address { url, headers, bearer } => {
            let mut all = pairs(headers);
            if let Some(token) = bearer {
                all.insert("Authorization".into(), Value::String(format!("Bearer {}", token.as_str())));
            }
            json!({"type": "http", "url": url, "headers": all})
        }
    }
}

/// The start of every variable a Codex session's values go under: `MANUT_MCP_<n>`, names the app makes.
pub const CODEX_VAR: &str = "MANUT_MCP_";

/// The most room the app's own variables take in a Codex chat's environment, each counted as its `NAME=value`, the byte that
/// ends it and the pointer to it ([`exec_bytes`]). A program starts with its arguments and its whole environment in one area the
/// system bounds (`ARG_MAX`: a mebibyte on this Mac, `getconf ARG_MAX`), and the list can hold more values than that (16 of 8 KiB
/// for each of 50 servers), past which Codex would not start at all. A quarter of it, when what Codex starts with anyway leaves
/// that much ([`codex_room`]), so the same servers go on every Mac with room to spare.
pub const CODEX_ENV_ROOM: usize = 256 * 1024;

/// What the system adds to a program's start beyond its arguments and environment, which [`exec_bytes`] does not count: the
/// program's own path, and on macOS the strings it hands the program beside them (`apple[]`, `executable_path=`).
const EXEC_SLACK: usize = 16 * 1024;

/// What `words` (a command line) and `vars` (an environment, `NAME` and value) take of `ARG_MAX`: each one's bytes, the byte that
/// ends it (and the `=` of a variable), and the pointer to it.
pub fn exec_bytes<'a>(words: impl IntoIterator<Item = &'a std::ffi::OsStr>, vars: impl IntoIterator<Item = (&'a std::ffi::OsStr, &'a std::ffi::OsStr)>) -> usize {
    let ptr = std::mem::size_of::<usize>();
    let words = words.into_iter().fold(0usize, |sum, w| sum.saturating_add(w.len() + 1 + ptr));
    vars.into_iter().fold(words, |sum, (k, v)| sum.saturating_add(k.len() + v.len() + 2 + ptr))
}

/// This Mac's `ARG_MAX` (`sysconf(_SC_ARG_MAX)`), or [`CODEX_ENV_ROOM`] twice over where it does not say.
pub fn arg_max() -> usize {
    #[cfg(unix)]
    {
        // SAFETY: sysconf has no preconditions; a negative answer means the system does not say.
        let n = unsafe { libc::sysconf(libc::_SC_ARG_MAX) };
        if let Ok(n) = usize::try_from(n) {
            if n > 0 {
                return n;
            }
        }
    }
    2 * CODEX_ENV_ROOM
}

/// The room the app's values have in a Codex chat's environment ([`for_codex`]) once what Codex starts with anyway is counted:
/// `taken`, its command line and every variable it gets besides the app's ([`exec_bytes`]: the ones it inherits from the app and
/// the ones the start sets), and [`EXEC_SLACK`]. [`CODEX_ENV_ROOM`] when that leaves as much, else what it leaves, which can be
/// nothing; then every server with a value is left out and the chat names it.
pub fn codex_room(taken: usize, arg_max: usize) -> usize {
    arg_max.saturating_sub(taken).saturating_sub(EXEC_SLACK).min(CODEX_ENV_ROOM)
}

/// What a Codex session is handed (`agent_chat/codex.rs`): `config`, the settings its threads start with (`ThreadStartParams.config`,
/// `ThreadResumeParams.config`, `ThreadForkParams.config` in `codex app-server generate-json-schema`, 0.173.0), which hold names and
/// never a value; `env`, the values, each under a name the app makes ([`CODEX_VAR`]), for Codex's own environment alone; and
/// `left`, the names of the servers not handed because their values would not fit in it ([`codex_room`]), for the chat to
/// say. `Debug` says how many.
#[derive(Default)]
pub struct ForCodex {
    pub config: Map<String, Value>,
    pub env: Vec<(String, Zeroizing<String>)>,
    pub left: Vec<String>,
}

impl std::fmt::Debug for ForCodex {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ForCodex({} settings, {} values)", self.config.len(), self.env.len())
    }
}

/// `servers` as Codex takes them, read from Codex 0.173.0's own source (`codex-rs/config/src/mcp_types.rs`,
/// `codex-rs/config/src/overrides.rs`) and seen on this Mac with `codex app-server` (no turn started, no network but this Mac's):
///
/// - Each server is the setting `mcp_servers.<name>`, a dotted key Codex reads as one table on top of the person's own
///   configuration, so their own servers stay.
/// - An address is `url`, with `bearer_token_env_var` and `env_http_headers` naming the variables Codex reads its token and
///   headers from.
/// - A program is `command` and `args`, and `cwd`, the folder it runs in: the list's own ([`run_folder`]), where Codex would
///   otherwise start it in the thread's folder (`codex-rs/rmcp-client/src/stdio_server_launcher.rs`), whose files its agent
///   can change. Codex starts it with only a few variables of its own environment (`HOME`, `PATH` and
///   the like) and the ones `env_vars` names, each under its own name, and has no way to rename one. A secret named `API_KEY`
///   would then have to be `API_KEY` in Codex's own environment, where two servers' would be one, and where `OPENAI_API_KEY`
///   or `PATH` would change Codex itself. So a program with variables is started through `/bin/sh -c`, with a script that
///   copies each of the app's variables into the server's name, unsets the app's, and runs the program in its own place
///   (`exec`). The script holds names alone, each a valid name of a variable (`env_name_ok`), and the program and its arguments
///   follow as `$0` and `$@`, which the shell never reads as anything but words.
/// - Codex passes its whole environment to the commands its agent runs, unless the person's own `shell_environment_policy`
///   says otherwise (`ignore_default_excludes` is true by default in 0.173.0). So each of the app's variables is also set to
///   nothing for those commands (`shell_environment_policy.set.<name>`, a table Codex adds to the person's own by key).
///
/// - The values of all the servers together take at most `room` ([`codex_room`]). A server whose values would take more than is
///   left is not handed at all, neither its settings nor its values, and its name is in `left`; a later one that fits still
///   is, in the list's order.
///
/// `avoid` is every name that may not be used for a variable: the session's own variables and the servers' secret names.
pub fn for_codex(servers: &[&Handed], avoid: &dyn Fn(&str) -> bool, room: usize) -> ForCodex {
    let mut out = ForCodex::default();
    let mut room = room;
    let mut n = 0usize;
    let mut next_var = |taken: &dyn Fn(&str) -> bool| loop {
        n += 1;
        let var = format!("{CODEX_VAR}{n}");
        if !taken(&var) {
            return var;
        }
    };
    let secret_names: Vec<String> = servers
        .iter()
        .flat_map(|h| match &h.how {
            How::Program { env, .. } => env.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>(),
            How::Address { .. } => Vec::new(),
        })
        .collect();
    let taken = |v: &str| avoid(v) || secret_names.iter().any(|s| s == v);
    for h in servers {
        let before = out.env.len();
        let entry = match &h.how {
            How::Program { program, args, env, folder } if env.is_empty() => json!({"command": program, "args": args, "cwd": folder}),
            How::Program { program, args, env, folder } => {
                let mut script = String::new();
                let mut vars = Vec::with_capacity(env.len());
                for (name, value) in env {
                    let var = next_var(&taken);
                    script.push_str("export ");
                    script.push_str(name);
                    script.push_str("=\"$");
                    script.push_str(&var);
                    script.push_str("\"; ");
                    out.env.push((var.clone(), value.clone()));
                    vars.push(var);
                }
                script.push_str("unset ");
                script.push_str(&vars.join(" "));
                script.push_str("; exec \"$0\" \"$@\"");
                let mut words = vec![Value::String("-c".into()), Value::String(script), Value::String(program.clone())];
                words.extend(args.iter().cloned().map(Value::String));
                json!({"command": "/bin/sh", "args": words, "env_vars": vars, "cwd": folder})
            }
            How::Address { url, headers, bearer } => {
                let mut entry = json!({"url": url});
                if let Some(token) = bearer {
                    let var = next_var(&taken);
                    out.env.push((var.clone(), token.clone()));
                    entry["bearer_token_env_var"] = Value::String(var);
                }
                if !headers.is_empty() {
                    let mut named = Map::new();
                    for (name, value) in headers {
                        let var = next_var(&taken);
                        out.env.push((var.clone(), value.clone()));
                        named.insert(name.clone(), Value::String(var));
                    }
                    entry["env_http_headers"] = Value::Object(named);
                }
                entry
            }
        };
        // what this server's values take in Codex's environment; one that would not fit takes its values back out (wiped as
        // they go) and is not handed at all, as a server with a value missing would not work
        let needs = out.env[before..].iter().fold(0usize, |sum, (k, v)| sum.saturating_add(k.len() + v.len() + 2 + std::mem::size_of::<usize>()));
        if needs > room {
            out.env.truncate(before);
            out.left.push(h.name.clone());
            continue;
        }
        room -= needs;
        out.config.insert(format!("mcp_servers.{}", h.name), entry);
    }
    for (var, _) in &out.env {
        out.config.insert(format!("shell_environment_policy.set.{var}"), Value::String(String::new()));
    }
    out
}

/// What the tests of the start paths share: the app's list as a session is handed it, with made-up values. Written after the
/// shell's code, as the tests are, so the part of this file before them is the shell's alone (`appServersForm.test.ts` reads
/// its refusals there).
#[cfg(test)]
pub(crate) mod testing {
    use super::*;

    impl HandOver {
        /// A hand-over of `servers` read from `home`.
        pub(crate) fn of(home: &Path, servers: Vec<Handed>) -> HandOver {
            HandOver { home: Some(home.to_path_buf()), servers }
        }
    }

    /// The secret of `shop-db`, which must reach only that server's entry.
    pub(crate) const VALUE: &str = "mcp_PLANTED_value_of_an_app_server";
    /// The bearer token of `shop-api`.
    pub(crate) const TOKEN: &str = "mcp_PLANTED_token.of_an_app_server";

    /// The folder the programs of a list read from `home` run in.
    pub(crate) fn folder(home: &Path) -> String {
        dir(home).join("run").to_string_lossy().into_owned()
    }

    /// `shop-db`, the program `program` with the argument `--ro` and the secret `SHOP_KEY` ([`VALUE`]), and, unless only the
    /// first is asked for, `shop-api`, an address with a bearer token ([`TOKEN`]), as read from the home `home`.
    pub(crate) fn list(home: &Path, program: &str, both: bool) -> HandOver {
        let mut servers = vec![Handed {
            name: "shop-db".into(),
            how: How::Program { program: program.into(), args: vec!["--ro".into()], env: vec![("SHOP_KEY".into(), Zeroizing::new(VALUE.into()))], folder: folder(home) },
        }];
        if both {
            servers.push(Handed {
                name: "shop-api".into(),
                how: How::Address { url: "https://mcp.shop.example/mcp".into(), headers: Vec::new(), bearer: Some(Zeroizing::new(TOKEN.into())) },
            });
        }
        HandOver::of(home, servers)
    }

    /// A list a test can change between two sessions: both servers while `both` is true, `shop-db` alone once it is false.
    pub(crate) fn source(home: &Path, program: &str, both: std::sync::Arc<std::sync::atomic::AtomicBool>) -> Source {
        let (home, program) = (home.to_path_buf(), program.to_string());
        std::sync::Arc::new(move |_| list(&home, &program, both.load(Ordering::SeqCst)))
    }
}

// ---- tests ------------------------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Arc;

    // Made-up values: one of them turning up in a file, an answer or a message fails a test on the value itself.
    //
    // A test is named for "the keychain" only when it uses the real one (the `keychain` module at the end). `cargo test --
    // --skip keychain` leaves out every test whose name holds that word, and the others here use a vault of memory and must
    // run everywhere, so they say "vault".
    const KEY: &str = "sk-made-up-key-0001";
    const KEY_2: &str = "sk-made-up-key-0002";
    const TOKEN: &str = "mup_made-up-token.0003";
    /// Where the made-up Mac finds `npx`.
    const NPX: &str = "/opt/made-up/bin/npx";

    /// A keychain of memory: what is kept by account, calls that can be made to fail, and how many times a value was read.
    #[derive(Default)]
    struct Memory {
        items: Mutex<HashMap<String, String>>,
        /// How many puts succeed before every later one fails; none means they all succeed.
        puts_left: Mutex<Option<usize>>,
        fail_clear: Mutex<bool>,
        fail_kept: Mutex<bool>,
        fail_value: Mutex<bool>,
        /// Every value read out, by account: a hand-over's, and a save's of the kept values of the one server it saves.
        reads: Mutex<Vec<String>>,
        /// Every item put, by account, in the order they were.
        puts: Mutex<Vec<String>>,
        /// Total `value`, `put`, `clear`, and `kept` calls (including `KEY_ACCOUNT`), so a read-only check proves zero writes or secret reads.
        value_calls: Mutex<usize>,
        put_calls: Mutex<usize>,
        clear_calls: Mutex<usize>,
        kept_calls: Mutex<Vec<String>>,
        /// Run once, the next time a value is asked for and before it is read: what another thread does between a hand-over's
        /// reading of the list and its reading of a value.
        between: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    }

    impl Vault for Arc<Memory> {
        fn kept(&self, account: &str) -> Result<bool, &'static str> {
            self.kept_calls.lock().unwrap().push(account.to_string());
            if *self.fail_kept.lock().unwrap() {
                return Err("keychain");
            }
            Ok(self.items.lock().unwrap().contains_key(account))
        }
        fn value(&self, account: &str) -> Result<Option<Zeroizing<String>>, &'static str> {
            *self.value_calls.lock().unwrap() += 1;
            // The key the app marks entries with is read by every listing, save, switch and hand-over; what these tests count and
            // time is the secrets' items, so the key's reads are left out of both (`the_mark_key_*` tests look at it).
            if account == KEY_ACCOUNT {
                if *self.fail_value.lock().unwrap() {
                    return Err("keychain");
                }
                return Ok(self.items.lock().unwrap().get(account).map(|v| Zeroizing::new(v.clone())));
            }
            // taken out first, so its own reads (a save's) do not run it again, and run with no lock of this vault held
            let between = self.between.lock().unwrap().take();
            if let Some(run) = between {
                run();
            }
            self.reads.lock().unwrap().push(account.to_string());
            if *self.fail_value.lock().unwrap() {
                return Err("keychain");
            }
            Ok(self.items.lock().unwrap().get(account).map(|v| Zeroizing::new(v.clone())))
        }
        fn put(&self, account: &str, value: &str) -> Result<(), &'static str> {
            *self.put_calls.lock().unwrap() += 1;
            // the key, made once, is not one of the puts these tests count or make fail (as `value` says)
            if account == KEY_ACCOUNT {
                self.items.lock().unwrap().insert(account.to_string(), value.to_string());
                return Ok(());
            }
            let mut left = self.puts_left.lock().unwrap();
            match *left {
                Some(0) => return Err("keychain"),
                Some(n) => *left = Some(n - 1),
                None => {}
            }
            self.items.lock().unwrap().insert(account.to_string(), value.to_string());
            self.puts.lock().unwrap().push(account.to_string());
            Ok(())
        }
        fn clear(&self, account: &str) -> Result<(), &'static str> {
            *self.clear_calls.lock().unwrap() += 1;
            if *self.fail_clear.lock().unwrap() {
                return Err("keychain");
            }
            self.items.lock().unwrap().remove(account);
            Ok(())
        }
    }

    impl Memory {
        /// The accounts of the secrets' items: every item but the key ([`KEY_ACCOUNT`]).
        fn accounts(&self) -> Vec<String> {
            let mut a: Vec<String> = self.items.lock().unwrap().keys().filter(|k| *k != KEY_ACCOUNT).cloned().collect();
            a.sort();
            a
        }
        /// What the vault holds for `account`, its seal and all, for a test to look at (not a read a hand-over makes).
        fn stored(&self, account: &str) -> Option<String> {
            self.items.lock().unwrap().get(account).cloned()
        }
        /// The value item `account` keeps, when the item is sealed ([`SEAL`]): `None` for no item, and for one with no seal.
        fn value_in(&self, account: &str) -> Option<String> {
            self.stored(account).and_then(|item| unsealed(&item).map(|(_, value)| value.to_string()))
        }
        /// The seal item `account` keeps.
        fn seal_in(&self, account: &str) -> Option<String> {
            self.stored(account).and_then(|item| unsealed(&item).map(|(seal, _)| seal.to_string()))
        }
    }

    struct Fixture {
        cx: Context,
        keychain: Arc<Memory>,
        home: PathBuf,
        /// The folder a session starts in: a project of the person's, `~/code/shop`.
        session: PathBuf,
    }

    /// A made-up Mac: an empty home with one project folder, a keychain of memory, Claude Code already holding a server `github`,
    /// Codex one `railway`, the programs `npx` (found at [`NPX`]) and `/usr/local/bin/shop-mcp` runnable, and a clock that moves a
    /// second each time it is read.
    fn fixture(name: &str) -> Fixture {
        let home = crate::lane::tests::tmp(&format!("mcpsrv-{name}"));
        let keychain = Arc::new(Memory::default());
        let session = home.join("code").join("shop");
        std::fs::create_dir_all(&session).unwrap();
        Fixture { cx: made_up_mac(&home, &keychain), keychain, home, session }
    }

    /// The list as a session starting in the fixture's project folder is handed it.
    fn handed_to(f: &Fixture) -> HandOver {
        hand_over(&f.cx, &f.session)
    }

    /// The made-up Mac's commands for `home` and `keychain`: a second one on a fixture's list is another thread of the same app.
    fn made_up_mac(home: &Path, keychain: &Arc<Memory>) -> Context {
        let clock = Arc::new(AtomicU64::new(1_000));
        Context {
            home: home.to_path_buf(),
            project: None,
            vault: Box::new(keychain.clone()),
            agents: Box::new(|_| vec![("claude".into(), "github".into()), ("codex".into(), "railway".into())]),
            runnable: Box::new(|p| match p {
                "npx" => Some(PathBuf::from(NPX)),
                "/usr/local/bin/shop-mcp" => Some(PathBuf::from(p)),
                _ => None,
            }),
            mine: Box::new(is_mine),
            now: Box::new(move || clock.fetch_add(1, Ordering::Relaxed)),
            available: true,
        }
    }

    /// Entry `name` as the list's file holds it.
    fn entry(f: &Fixture, name: &str) -> Entry {
        load(&f.cx).expect("a readable list").into_iter().find(|e| e.name == name).expect("a listed server")
    }

    /// The list's file edited outside the app, as any program that runs as the person can: `edit` changes its servers as JSON.
    fn edit_by_hand(f: &Fixture, edit: impl FnOnce(&mut Vec<Value>)) {
        let mut stored: Value = serde_json::from_str(&on_disk(f)).unwrap();
        edit(stored["servers"].as_array_mut().unwrap());
        std::fs::write(file(&f.home), serde_json::to_vec_pretty(&stored).unwrap()).unwrap();
    }

    /// Server `name` of the servers [`edit_by_hand`] is given.
    fn server<'a>(servers: &'a mut [Value], name: &str) -> &'a mut Value {
        servers.iter_mut().find(|s| s["name"] == name).expect("a listed server")
    }

    /// The file's note of where server `name`'s values go ([`Entry::sealed`]) written again by hand to match the entry as it is
    /// now, as whoever edited the entry could, so that only each value's own seal is left to tell.
    fn note_by_hand(f: &Fixture, name: &str) {
        let note = recipient(&entry(f, name));
        edit_by_hand(f, |servers| server(servers, name)["sealed"] = json!(note));
    }

    /// `value` put in item `server/secret` sealed to entry `server` as the file holds it, as a save of that entry would keep it.
    fn seal_by_hand(f: &Fixture, server: &str, secret: &str, value: &str) {
        let item = sealed(&seal_of(&entry(f, server), secret), value);
        f.keychain.items.lock().unwrap().insert(account(server, secret), item.to_string());
    }

    fn secret(name: &str, value: &str) -> SecretIn {
        SecretIn { name: name.into(), value: value.into() }
    }

    fn program(name: &str, secrets: Vec<SecretIn>) -> Draft {
        Draft { adding: true, digest: String::new(), name: name.into(), kind: Kind::Program, program: "npx".into(), args: vec!["-y".into(), "shop-mcp".into()], address: String::new(), bearer: false, secrets }
    }

    fn address(name: &str, secrets: Vec<SecretIn>, bearer: bool) -> Draft {
        Draft { adding: true, digest: String::new(), name: name.into(), kind: Kind::Address, program: String::new(), args: vec![], address: "https://mcp.shop.example/mcp".into(), bearer, secrets }
    }

    /// `d` as an Edit of the server of its name, drawn from the list as `cx` shows it now: with that server's digest, as the
    /// page's form sends it back ([`Shown::digest`]), or none for a server that is not listed.
    fn change(cx: &Context, mut d: Draft) -> Draft {
        d.adding = false;
        d.digest = list(cx).servers.into_iter().find(|s| s.name == d.name).map(|s| s.digest).unwrap_or_default();
        d
    }

    fn refused<T: std::fmt::Debug>(r: Checked<T>) -> (&'static str, &'static str, Option<String>) {
        let e = r.expect_err("a refusal");
        (e.field, e.why, e.with)
    }

    #[cfg(unix)]
    fn mode(p: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(p).unwrap().permissions().mode() & 0o777
    }

    fn on_disk(f: &Fixture) -> String {
        std::fs::read_to_string(file(&f.home)).unwrap()
    }

    // ---- the checks, one by one ---------------------------------------------------------------------------------------

    #[test]
    fn a_name_is_letters_digits_hyphen_and_underscore_starting_with_a_letter_or_digit_up_to_forty() {
        for ok in ["a", "shop-db", "Shop_DB_2", "9lives", &"x".repeat(MAX_NAME)] {
            assert_eq!(check_name(ok), Ok(()), "{ok}");
        }
        for (bad, why) in [("", "empty"), ("my server", "chars"), ("my.server", "chars"), ("-lead", "chars"), ("_lead", "chars"), ("café", "chars"), ("a/b", "chars"), ("a\n", "chars")] {
            assert_eq!(check_name(bad), Err(no("name", why)), "{bad:?}");
        }
        assert_eq!(check_name(&"x".repeat(MAX_NAME + 1)), Err(no("name", "long")));
    }

    #[test]
    fn two_names_that_differ_only_by_case_or_punctuation_are_one() {
        assert!(alike("my-db", "My_DB"));
        assert!(alike("my-db", "my.db"));
        assert!(alike("github", "GitHub"));
        assert!(!alike("my-db", "my-db2"));
        assert!(!alike("ab", "a_b"));
    }

    #[test]
    fn a_program_is_an_absolute_path_or_a_bare_name_and_never_a_relative_path() {
        for ok in ["/usr/local/bin/shop-mcp", "/Applications/My App.app/Contents/MacOS/x", "npx", "uvx", "python3.12", "my-mcp_server+x"] {
            assert_eq!(check_program_syntax(ok), Ok(()), "{ok}");
        }
        for relative in ["./server", "../server", "bin/server", "node_modules/.bin/server", "~/bin/server", "~", "a\\b"] {
            assert_eq!(check_program_syntax(relative), Err(no("program", "relative")), "{relative}");
        }
        assert_eq!(check_program_syntax(""), Err(no("program", "empty")));
        for bad in ["-x", ".hidden", "a b", "a;b", "a$b", "a\nb", &"x".repeat(MAX_PROGRAM + 1)] {
            assert_eq!(check_program_syntax(bad), Err(no("program", "bad")), "{bad:?}");
        }
    }

    #[test]
    fn arguments_are_lines_with_no_empty_one_and_no_control_character() {
        assert_eq!(check_args(&[]), Ok(()));
        assert_eq!(check_args(&["-y".into(), "--root=/a b".into(), "{\"k\":1}".into()]), Ok(()));
        assert_eq!(check_args(&["ok".into(), "".into()]), Err(no("args", "bad").with("2")));
        assert_eq!(check_args(&["a\nb".into()]), Err(no("args", "bad").with("1")));
        assert_eq!(check_args(&["a\u{0}".into()]), Err(no("args", "bad").with("1")));
        assert_eq!(check_args(&vec!["x".to_string(); MAX_ARGS + 1]), Err(no("args", "too_many")));
        assert_eq!(check_args(&["x".repeat(MAX_ARG + 1)]), Err(no("args", "bad").with("1")));
    }

    #[test]
    fn an_address_is_https_or_http_to_this_mac_only() {
        for ok in [
            "https://mcp.shop.example",
            "https://mcp.shop.example/mcp",
            "https://mcp.shop.example:8443/sse?x=1&y=2",
            "https://MCP.shop.example/mcp",
            "http://localhost:3000/mcp",
            "http://127.0.0.1:8080/mcp",
            "http://[::1]:8080/mcp",
            "http://LOCALHOST/mcp",
        ] {
            assert_eq!(check_address(ok), Ok(()), "{ok}");
        }
        assert_eq!(check_address(""), Err(no("address", "empty")));
        for scheme in ["ftp://x.example/mcp", "file:///etc/passwd", "mcp.shop.example", "HTTPS://x.example/mcp", "//x.example/mcp"] {
            assert_eq!(check_address(scheme), Err(no("address", "scheme")), "{scheme}");
        }
        for plain in ["http://mcp.shop.example/mcp", "http://localhost.evil.example/mcp", "http://192.168.1.5/mcp", "http://127.0.0.1.evil.example/mcp"] {
            assert_eq!(check_address(plain), Err(no("address", "plain_http")), "{plain}");
        }
        for bad in [
            "https://user:pw@mcp.shop.example/mcp",
            "https://mcp.shop.example@evil.example/mcp",
            "https:///mcp",
            "https://:80/mcp",
            "https://mcp.shop.example:0/mcp",
            "https://mcp.shop.example:99999/mcp",
            "https://mcp.shop.example/mcp#frag",
            "https://mcp.shop.example/a b",
            "https://mcp.shop.example/a\"b",
            "https://mcp.shop.example/a{b}",
            "https://mcp.shop.example/a\nb",
            "https://mcp.shop.example#x",
            "https://-bad.example/mcp",
            "https://example].com/mcp",
            "https://[::1/mcp",
            "https://[::1]x/mcp",
        ] {
            assert_eq!(check_address(bad), Err(no("address", "bad")), "{bad:?}");
        }
        assert_eq!(check_address(&format!("https://mcp.shop.example/{}", "a".repeat(MAX_ADDRESS))), Err(no("address", "bad")));
    }

    #[test]
    fn a_square_bracket_in_an_address_is_only_an_ipv6_address_around_the_whole_host() {
        for ok in ["example.com", "example.com:8443", "[::1]", "[::1]:8080", "[2001:db8::1]:443"] {
            assert!(host_brackets_ok(ok), "{ok}");
        }
        for bad in ["example].com", "exa[mple.com", "[::1", "[::1]x", "[::1]:80]", "a[b]c", "[a[b]]", "]["] {
            assert!(!host_brackets_ok(bad), "{bad}");
        }
    }

    #[test]
    fn secret_names_are_environment_variables_for_a_program_headers_or_one_bearer_token_for_an_address() {
        let names = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(check_secret_names(Kind::Program, false, &names(&["SHOP_KEY", "_x", "Key2"])), Ok(()));
        assert_eq!(check_secret_names(Kind::Program, false, &names(&["OK", "2BAD"])), Err(no("secrets", "env_name").with("2")));
        assert_eq!(check_secret_names(Kind::Program, false, &names(&["A-B"])), Err(no("secrets", "env_name").with("1")));
        assert_eq!(check_secret_names(Kind::Program, false, &names(&["A", "B", "A"])), Err(no("secrets", "duplicate").with("3")));
        assert_eq!(check_secret_names(Kind::Address, false, &names(&["X-Api-Key", "Authorization", "x_org"])), Ok(()));
        assert_eq!(check_secret_names(Kind::Address, false, &names(&["X Api"])), Err(no("secrets", "header_name").with("1")));
        assert_eq!(check_secret_names(Kind::Address, false, &names(&["X-Key:", "ok"])), Err(no("secrets", "header_name").with("1")));
        // a header is one name whatever its case, an environment variable is not
        assert_eq!(check_secret_names(Kind::Address, false, &names(&["X-Key", "x-key"])), Err(no("secrets", "duplicate").with("2")));
        assert_eq!(check_secret_names(Kind::Program, false, &names(&["Key", "KEY"])), Ok(()));
        // BEARER names a bearer token's one secret, so a header may not take it: the two would share a keychain account
        assert_eq!(check_secret_names(Kind::Address, false, &names(&["bearer"])), Err(no("secrets", "header_reserved").with("1")));
        assert_eq!(check_secret_names(Kind::Address, false, &names(&["X-Key", "Bearer"])), Err(no("secrets", "header_reserved").with("2")));
        // an environment variable of that name is of a program, which has no bearer token, so it is not in the way
        assert_eq!(check_secret_names(Kind::Program, false, &names(&["bearer"])), Ok(()));
        assert_eq!(check_secret_names(Kind::Address, true, &names(&[BEARER])), Ok(()));
        assert_eq!(check_secret_names(Kind::Address, true, &names(&[BEARER, "X"])), Err(no("secrets", "bearer_count")));
        assert_eq!(check_secret_names(Kind::Address, true, &names(&["token"])), Err(no("secrets", "bearer_count")));
        assert_eq!(check_secret_names(Kind::Program, true, &names(&[BEARER])), Err(no("secrets", "bearer_program")));
        assert_eq!(check_secret_names(Kind::Program, false, &vec!["A".to_string(); MAX_SECRETS + 1]), Err(no("secrets", "too_many")));
    }

    #[test]
    fn a_secret_value_has_no_control_character_or_space_at_its_ends_and_a_bearer_token_is_the_shape_of_one() {
        assert_eq!(check_value(Kind::Program, false, "p@ss w0rd/é"), Ok(()));
        assert_eq!(check_value(Kind::Address, false, "Basic dXNlcjpwdw=="), Ok(()));
        assert_eq!(check_value(Kind::Address, true, "eyJhbGciOi.payload_x-y~z+/=="), Ok(()));
        for bad in ["a\nb", "a\r", "a\u{0}b", "\tx", " x", "x ", &"x".repeat(MAX_VALUE + 1)] {
            assert_eq!(check_value(Kind::Program, false, bad), Err("value_bad"), "{bad:?}");
        }
        assert_eq!(check_value(Kind::Address, false, "ร้านมะลิ"), Err("value_bad"));
        // a space inside a token is not at its ends, so it is the token's own shape that refuses it
        assert_eq!(check_value(Kind::Address, true, "has space"), Err("bearer_value"));
        assert_eq!(check_value(Kind::Address, true, "quote\"inside"), Err("bearer_value"));
        assert_eq!(check_value(Kind::Address, true, "semi;colon"), Err("bearer_value"));
    }

    // ---- the list, the file and the keychain --------------------------------------------------------------------------

    #[test]
    fn an_empty_list_is_listed_with_no_file_made() {
        let f = fixture("empty");
        assert_eq!(list(&f.cx), Listing { available: true, readable: true, keychain: true, servers: vec![] });
        assert!(!file(&f.home).exists(), "reading the list made no file");
    }

    #[test]
    fn a_program_is_added_with_its_secret_in_the_vault_and_never_in_the_file_or_the_answer() {
        let f = fixture("add-program");
        let shown = save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", KEY)])).unwrap();
        assert_eq!(shown.servers.len(), 1);
        let s = &shown.servers[0];
        assert_eq!((s.name.as_str(), s.kind, s.program.as_str(), s.on), ("shop-db", Kind::Program, "npx", true));
        assert_eq!(s.args, vec!["-y", "shop-mcp"]);
        assert_eq!(s.secrets, vec![ShownSecret { name: "SHOP_KEY".into(), kept: true }]);
        assert_eq!((s.added, s.changed), (1_000, 1_000));
        assert_eq!(s.withheld, None);
        // the value is the keychain's under the service's account, sealed to the entry as the file holds it, and nowhere else
        assert_eq!(f.keychain.accounts(), vec!["shop-db/SHOP_KEY"]);
        assert_eq!(f.keychain.value_in("shop-db/SHOP_KEY").as_deref(), Some(KEY));
        let kept = entry(&f, "shop-db");
        assert_eq!(f.keychain.seal_in("shop-db/SHOP_KEY"), Some(seal_of(&kept, "SHOP_KEY")));
        assert_eq!(kept.sealed, recipient(&kept), "the file's note of where the values went");
        for text in [on_disk(&f), serde_json::to_string(&shown).unwrap(), format!("{shown:?}")] {
            assert!(!text.contains(KEY), "the value is in {text}");
        }
        assert!(on_disk(&f).contains("\"SHOP_KEY\""), "the secret's name is kept");
        // mode 0600 in a 0700 folder, and no temporary file left
        #[cfg(unix)]
        {
            assert_eq!(mode(&file(&f.home)), 0o600);
            assert_eq!(mode(&dir(&f.home)), 0o700);
        }
        // the list and the lock every change holds (`across_processes`), which stays, empty, as a lock file does
        let mut left: Vec<_> = std::fs::read_dir(dir(&f.home)).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, vec!["servers.json", "servers.lock"]);
        assert_eq!(std::fs::metadata(dir(&f.home).join(LOCK)).unwrap().len(), 0);
    }

    #[test]
    fn an_address_is_added_with_headers_or_with_one_bearer_token() {
        let f = fixture("add-address");
        save(&f.cx, &address("shop-api", vec![secret("X-Api-Key", KEY), secret("X-Org", "org-1")], false)).unwrap();
        let shown = save(&f.cx, &address("shop-oauth", vec![secret("ignored-name", TOKEN)], true)).unwrap();
        assert_eq!(f.keychain.accounts(), vec!["shop-api/X-Api-Key", "shop-api/X-Org", "shop-oauth/bearer"]);
        assert_eq!(f.keychain.value_in("shop-oauth/bearer").as_deref(), Some(TOKEN));
        let oauth = &shown.servers[1];
        assert_eq!((oauth.kind, oauth.bearer, oauth.address.as_str()), (Kind::Address, true, "https://mcp.shop.example/mcp"));
        assert_eq!(oauth.secrets, vec![ShownSecret { name: BEARER.into(), kept: true }]);
        assert_eq!((oauth.program.as_str(), oauth.args.len()), ("", 0));
        for text in [on_disk(&f), serde_json::to_string(&shown).unwrap()] {
            for value in [KEY, TOKEN, "org-1"] {
                assert!(!text.contains(value), "{value} is in {text}");
            }
        }
    }

    #[test]
    fn a_server_with_no_secrets_still_needs_the_vault_for_its_mark() {
        let mut f = fixture("no-secrets");
        f.cx.vault = Box::new(NoVault);
        // the mark's key is in the keychain, so without one no server can be saved, and nothing is written
        assert_eq!(refused(save(&f.cx, &program("plain", vec![]))), ("form", "unavailable", None));
        assert!(!file(&f.home).exists());
        // a server put there by hand is listed, with the keychain said not to answer, can be removed, and is handed to no one
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        std::fs::write(file(&f.home), r#"{"version":1,"servers":[{"name":"plain","kind":"program","program":"npx","on":true,"added":1,"changed":1}]}"#).unwrap();
        let shown = list(&f.cx);
        assert!(!shown.keychain && shown.servers[0].withheld.is_none(), "no guess is shown when the keychain does not say");
        assert!(handed_to(&f).is_empty());
        // turning it off needs no key (CodeRabbit on #398); turning it on again does
        assert!(!switch(&f.cx, "plain", false).unwrap().servers[0].on);
        assert_eq!(refused(switch(&f.cx, "plain", true)), ("form", "unavailable", None));
        remove(&f.cx, "plain").unwrap();
    }

    /// A keychain that answers every call as the one this system lacks.
    struct NoVault;
    impl Vault for NoVault {
        fn kept(&self, _: &str) -> Result<bool, &'static str> {
            Err("unavailable")
        }
        fn put(&self, _: &str, _: &str) -> Result<(), &'static str> {
            Err("unavailable")
        }
        fn clear(&self, _: &str) -> Result<(), &'static str> {
            Err("unavailable")
        }
        fn value(&self, _: &str) -> Result<Option<Zeroizing<String>>, &'static str> {
            Err("unavailable")
        }
    }

    #[test]
    fn a_new_secret_needs_a_value_and_an_empty_one_keeps_only_a_value_that_is_kept() {
        let f = fixture("needs-value");
        assert_eq!(refused(save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", "")]))), ("secrets", "value_missing", Some("1".into())));
        save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", KEY)])).unwrap();
        // the same secret, no value: the kept one stays, and a second secret with no value is refused where it stands
        let two = change(&f.cx, program("shop-db", vec![secret("SHOP_KEY", ""), secret("OTHER", "")]));
        assert_eq!(refused(save(&f.cx, &two)), ("secrets", "value_missing", Some("2".into())));
        assert_eq!(f.keychain.value_in("shop-db/SHOP_KEY").as_deref(), Some(KEY));
        save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("SHOP_KEY", "")]))).unwrap();
        assert_eq!(f.keychain.value_in("shop-db/SHOP_KEY").as_deref(), Some(KEY), "an empty value keeps the kept one");
        // a secret the keychain lost (someone removed it in Keychain Access) has nothing to keep
        f.keychain.items.lock().unwrap().clear();
        assert_eq!(refused(save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("SHOP_KEY", "")])))), ("secrets", "value_missing", Some("1".into())));
        let shown = list(&f.cx);
        assert_eq!(shown.servers[0].secrets, vec![ShownSecret { name: "SHOP_KEY".into(), kept: false }]);
    }

    #[test]
    fn a_changed_value_replaces_the_kept_one_and_a_secret_left_out_leaves_the_vault() {
        let f = fixture("replace");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY), secret("B", "b-1")])).unwrap();
        // A gets a new value, B is dropped, C is new
        let shown = save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("A", KEY_2), secret("C", "c-1")]))).unwrap();
        assert_eq!(f.keychain.accounts(), vec!["shop-db/A", "shop-db/C"]);
        assert_eq!(f.keychain.value_in("shop-db/A").as_deref(), Some(KEY_2));
        assert_eq!(shown.servers[0].secrets.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["A", "C"]);
        assert!(!on_disk(&f).contains(KEY_2));
    }

    #[test]
    fn changing_how_an_address_signs_in_keeps_nothing_across_the_change() {
        let f = fixture("bearer-flip");
        save(&f.cx, &address("shop-api", vec![secret("X-Key", "header-value")], false)).unwrap();
        // a header's value is not the bearer token: with no value there is nothing to keep
        assert_eq!(refused(save(&f.cx, &change(&f.cx, address("shop-api", vec![secret("", "")], true)))), ("secrets", "value_missing", Some("1".into())));
        save(&f.cx, &change(&f.cx, address("shop-api", vec![secret("", TOKEN)], true))).unwrap();
        assert_eq!(f.keychain.value_in("shop-api/bearer").as_deref(), Some(TOKEN));
        // back to headers: the token leaves the keychain with its secret
        save(&f.cx, &change(&f.cx, address("shop-api", vec![secret("X-Key", KEY)], false))).unwrap();
        assert_eq!(f.keychain.accounts(), vec!["shop-api/X-Key"]);
    }

    #[test]
    fn a_header_cannot_take_the_name_of_the_bearer_token_so_the_two_never_share_a_vault_item() {
        let f = fixture("bearer-name");
        // `bearer` is the token's one secret, and so its account (`shop-api/bearer`): a header of that name, in any case, is refused
        // where it stands, with nothing made in the vault and no list written
        for name in ["bearer", "Bearer", "BEARER"] {
            assert_eq!(refused(save(&f.cx, &address("shop-api", vec![secret("X-Key", KEY), secret(name, KEY_2)], false))), ("secrets", "header_reserved", Some("2".into())));
        }
        assert!(f.keychain.accounts().is_empty());
        assert!(!file(&f.home).exists());
        // the token itself is still saved under that name, and a program's variable of that name is not a header
        save(&f.cx, &address("shop-api", vec![secret("", TOKEN)], true)).unwrap();
        assert_eq!(f.keychain.accounts(), vec!["shop-api/bearer"]);
        save(&f.cx, &program("shop-db", vec![secret("bearer", KEY)])).unwrap();
        assert_eq!(f.keychain.accounts(), vec!["shop-api/bearer", "shop-db/bearer"]);
    }

    #[test]
    fn a_change_keeps_the_added_time_and_the_switch_and_moves_the_changed_time() {
        let f = fixture("times");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        switch(&f.cx, "shop-db", false).unwrap();
        let mut again = change(&f.cx, program("shop-db", vec![]));
        again.args = vec!["--other".into()];
        let shown = save(&f.cx, &again).unwrap();
        let s = &shown.servers[0];
        assert_eq!(s.args, vec!["--other"]);
        assert_eq!((s.added, s.on), (1_000, false));
        assert!(s.changed > s.added);
    }

    #[test]
    fn the_switch_turns_a_server_on_or_off_without_asking_the_vault() {
        let f = fixture("switch");
        save(&f.cx, &program("shop-db", vec![secret("K", KEY)])).unwrap();
        *f.keychain.fail_kept.lock().unwrap() = true;
        *f.keychain.puts_left.lock().unwrap() = Some(0);
        *f.keychain.fail_clear.lock().unwrap() = true;
        let off = switch(&f.cx, "shop-db", false).unwrap();
        assert!(!off.servers[0].on);
        // the list says the keychain did not answer, and shows no secret as kept
        assert!(!off.keychain);
        assert!(!off.servers[0].secrets[0].kept);
        assert!(on_disk(&f).contains("\"on\": false"));
        assert!(switch(&f.cx, "shop-db", true).unwrap().servers[0].on);
        assert_eq!(refused(switch(&f.cx, "nobody", true)), ("form", "not_listed", None));
    }

    #[test]
    fn removing_a_server_removes_every_vault_item_of_its_secrets_and_only_those() {
        let f = fixture("remove");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY), secret("B", "b-1")])).unwrap();
        save(&f.cx, &program("shop-two", vec![secret("A", KEY_2)])).unwrap();
        // an item of the API's own service, or of another server with a name that starts the same, is not touched
        f.keychain.items.lock().unwrap().insert("shop-db2/A".into(), "x".into());
        let shown = remove(&f.cx, "shop-db").unwrap();
        assert_eq!(shown.servers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["shop-two"]);
        assert_eq!(f.keychain.accounts(), vec!["shop-db2/A", "shop-two/A"]);
        assert_eq!(refused(remove(&f.cx, "shop-db")), ("form", "not_listed", None));
    }

    #[test]
    fn a_vault_that_fails_while_removing_leaves_the_server_to_be_removed_again() {
        let f = fixture("remove-fails");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        *f.keychain.fail_clear.lock().unwrap() = true;
        assert_eq!(refused(remove(&f.cx, "shop-db")), ("form", "keychain", None));
        assert_eq!(list(&f.cx).servers.len(), 1, "the server is still listed");
        *f.keychain.fail_clear.lock().unwrap() = false;
        remove(&f.cx, "shop-db").unwrap();
        assert!(f.keychain.accounts().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_server_that_cannot_be_written_leaves_no_vault_item_behind() {
        use std::os::unix::fs::PermissionsExt;
        let f = fixture("write-fails");
        // a folder nobody can write into: the file cannot be made
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o500)).unwrap();
        let can_write = std::fs::File::create(dir(&f.home).join("probe")).is_ok();
        if !can_write {
            assert_eq!(refused(save(&f.cx, &program("shop-db", vec![secret("A", KEY)]))), ("form", "file", None));
            assert!(f.keychain.accounts().is_empty(), "the item made for a server that was not written was taken back");
        }
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_change_that_cannot_be_written_takes_back_only_the_items_it_made() {
        use std::os::unix::fs::PermissionsExt;
        let f = fixture("write-fails-change");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o500)).unwrap();
        if std::fs::File::create(dir(&f.home).join("probe")).is_err() {
            // A is given a new value, which replaces the old and cannot be put back, and B is new
            let two = change(&f.cx, program("shop-db", vec![secret("A", KEY_2), secret("B", "b-1")]));
            assert_eq!(refused(save(&f.cx, &two)), ("form", "file", None));
            assert_eq!(f.keychain.accounts(), vec!["shop-db/A"], "the item made for B was taken back and A's was not");
        }
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn a_vault_that_fails_while_saving_changes_nothing_and_leaves_no_item() {
        let f = fixture("put-fails");
        *f.keychain.puts_left.lock().unwrap() = Some(0);
        assert_eq!(refused(save(&f.cx, &program("shop-db", vec![secret("A", KEY)]))), ("form", "keychain", None));
        assert!(!file(&f.home).exists(), "no list was written");
        assert!(f.keychain.accounts().is_empty());
        // and one that cannot give a kept value back, to check its seal, stops a save that wanted to keep it
        *f.keychain.puts_left.lock().unwrap() = None;
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        *f.keychain.fail_value.lock().unwrap() = true;
        assert_eq!(refused(save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("A", "")])))), ("form", "keychain", None));
    }

    #[test]
    fn a_vault_that_fails_part_way_through_an_add_takes_back_what_it_made() {
        let f = fixture("put-fails-late");
        *f.keychain.puts_left.lock().unwrap() = Some(1);
        let two = program("shop-db", vec![secret("A", KEY), secret("B", KEY_2)]);
        assert_eq!(refused(save(&f.cx, &two)), ("form", "keychain", None));
        assert!(f.keychain.accounts().is_empty(), "the first item was taken back with the rest");
        assert!(!file(&f.home).exists());
    }

    #[test]
    fn a_vault_that_fails_part_way_through_a_change_leaves_the_list_and_takes_back_only_new_items() {
        let f = fixture("put-fails-change");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        let before = on_disk(&f);
        // A is given a new value (it replaces the old), then the new secret B cannot be kept
        *f.keychain.puts_left.lock().unwrap() = Some(1);
        let two = change(&f.cx, program("shop-db", vec![secret("A", KEY_2), secret("B", "b-1")]));
        assert_eq!(refused(save(&f.cx, &two)), ("form", "keychain", None));
        assert_eq!(on_disk(&f), before, "the list is as it was");
        assert_eq!(f.keychain.accounts(), vec!["shop-db/A"], "no item of B");
        assert_eq!(f.keychain.value_in("shop-db/A").as_deref(), Some(KEY_2), "a value that replaced another is not put back");
    }

    #[test]
    fn a_vault_that_fails_to_clear_a_dropped_secret_changes_nothing_and_a_retry_mends_it() {
        let f = fixture("drop-fails");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY), secret("B", KEY_2)])).unwrap();
        *f.keychain.fail_clear.lock().unwrap() = true;
        let only_a = change(&f.cx, program("shop-db", vec![secret("A", "")]));
        assert_eq!(refused(save(&f.cx, &only_a)), ("form", "keychain", None));
        assert_eq!(list(&f.cx).servers[0].secrets.len(), 2, "the entry still names B");
        *f.keychain.fail_clear.lock().unwrap() = false;
        let shown = save(&f.cx, &only_a).unwrap();
        assert_eq!(shown.servers[0].secrets, vec![ShownSecret { name: "A".into(), kept: true }]);
        assert_eq!(f.keychain.accounts(), vec!["shop-db/A"], "B's item went with its secret");
    }

    #[test]
    fn a_draft_that_does_not_read_is_refused_without_repeating_a_word_of_it() {
        // a key sent where a switch belongs, a number where a value belongs, a key where a kind belongs, a key alone
        for raw in [
            serde_json::json!({"adding": KEY, "name": "a", "kind": "program"}),
            serde_json::json!({"adding": true, "name": "a", "kind": "program", "secrets": [{"name": "K", "value": 12345}]}),
            serde_json::json!({"adding": true, "name": "a", "kind": KEY}),
            serde_json::json!(KEY),
        ] {
            let e = read_draft(raw).expect_err("refused");
            assert_eq!((e.field, e.why, e.with.as_deref()), ("form", "bad_request", None));
            let text = format!("{}{e:?}", serde_json::to_string(&e).unwrap());
            assert!(!text.contains(KEY) && !text.contains("12345"), "{text}");
        }
        let ok = read_draft(serde_json::json!({"adding": true, "name": "a", "kind": "address", "address": "https://x.example/mcp"})).unwrap();
        assert_eq!((ok.name.as_str(), ok.kind, ok.secrets.len()), ("a", Kind::Address, 0));
    }

    #[test]
    fn a_name_the_list_an_agent_or_the_app_already_has_is_refused_and_the_agent_is_named() {
        let f = fixture("names");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        for (name, expect) in [
            ("shop-db", ("name", "listed", None)),
            ("Shop_DB", ("name", "listed", None)),
            ("github", ("name", "agent", Some("claude".to_string()))),
            ("GitHub", ("name", "agent", Some("claude".to_string()))),
            ("railway", ("name", "agent", Some("codex".to_string()))),
            ("manut-threads", ("name", "reserved", None)),
            ("Manut_Threads", ("name", "reserved", None)),
            ("", ("name", "empty", None)),
        ] {
            assert_eq!(refused(save(&f.cx, &program(name, vec![]))), expect, "{name}");
        }
        assert_eq!(list(&f.cx).servers.len(), 1);
        // a server already on the list is changed with no new look at the agents' names: its name is not new
        let mut now_taken = fixture("names-later");
        now_taken.cx.agents = Box::new(|_| vec![("claude".into(), "shop-db".into())]);
        save(&now_taken.cx, &program("shop-db", vec![])).expect_err("a name an agent has is refused when it is added");
        now_taken.cx.agents = Box::new(|_| Vec::new());
        save(&now_taken.cx, &program("shop-db", vec![])).unwrap();
        now_taken.cx.agents = Box::new(|_| vec![("claude".into(), "shop-db".into())]);
        save(&now_taken.cx, &change(&now_taken.cx, program("shop-db", vec![]))).unwrap();
    }

    #[test]
    fn the_agents_names_are_the_ones_agent_config_reads_from_their_own_files() {
        let home = crate::lane::tests::tmp("mcpsrv-agent-files");
        std::fs::write(home.join(".claude.json"), serde_json::json!({"mcpServers": {"github": {"command": "gh-mcp", "env": {"K": KEY}}}}).to_string()).unwrap();
        std::fs::create_dir_all(home.join(".codex")).unwrap();
        std::fs::write(home.join(".codex/config.toml"), format!("[mcp_servers.railway]\ncommand = \"railway\"\nenv = {{ TOKEN = \"{KEY}\" }}\n")).unwrap();
        let mut names = agent_names(&home, None, &|_| None);
        names.sort();
        assert_eq!(names, vec![("claude".to_string(), "github".to_string()), ("codex".to_string(), "railway".to_string())]);
    }

    /// Slice b's list: a name must be new to the servers the chosen project has of its own too (its `.mcp.json`, and Codex's and
    /// Gemini CLI's files in it), since one there would win in that project's sessions and the list's would not be handed to them.
    /// With no project chosen, or a path that is not absolute, only the agents' own lists are read.
    #[test]
    fn a_name_the_chosen_project_has_of_its_own_is_refused_and_its_agent_is_named() {
        let home = crate::lane::tests::tmp("mcpsrv-project-files");
        let project = home.join("shop-site");
        std::fs::create_dir_all(project.join(".codex")).unwrap();
        std::fs::write(project.join(".mcp.json"), serde_json::json!({"mcpServers": {"shop-db": {"command": "shop-mcp", "env": {"K": KEY}}}}).to_string()).unwrap();
        std::fs::write(project.join(".codex/config.toml"), "[mcp_servers.stock]\ncommand = \"stock-mcp\"\n").unwrap();
        let mut names = agent_names(&home, Some(&project), &|_| None);
        names.sort();
        assert_eq!(names, vec![("claude".to_string(), "shop-db".to_string()), ("codex".to_string(), "stock".to_string())]);
        assert!(agent_names(&home, None, &|_| None).is_empty());

        // The save asks for the names with the project it was given, and only with one that is an absolute path.
        let in_shop_site = |p: Option<&Path>| if p.is_some_and(|p| p.ends_with("shop-site")) { vec![("claude".to_string(), "shop-db".to_string())] } else { vec![] };
        let mut f = fixture("project-names");
        f.cx.agents = Box::new(in_shop_site);
        let cx = f.cx.in_project(Some(project.clone()));
        assert_eq!(refused(save(&cx, &program("Shop_DB", vec![]))), ("name", "agent", Some("claude".to_string())));
        let mut g = fixture("project-names-relative");
        g.cx.agents = Box::new(in_shop_site);
        let cx = g.cx.in_project(Some(PathBuf::from("shop-site")));
        assert_eq!(cx.project, None, "a relative path is no project");
        save(&cx, &program("shop-db", vec![])).unwrap();
    }

    /// Slice a's known limit, taken up: a second copy of the app (`open -n`) holds `servers.lock` while it changes the list, and
    /// a save here waits for it, then reads the list that copy wrote, so neither publishes over the other.
    #[test]
    fn a_change_waits_for_another_copy_of_the_app_and_keeps_what_that_copy_wrote() {
        let f = fixture("across");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        std::thread::scope(|s| {
            // The other copy's own handle on the lock file, as a second process has one. It is opened inside the scope so that a
            // failure below drops it, which lets the lock go, before the scope waits for the save it holds back: opened outside, a
            // failed assertion would leave the scope waiting on that save for ever (CodeRabbit's review of #321).
            let other = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(dir(&f.home).join(LOCK)).unwrap();
            other.lock().unwrap();
            let waiting = s.spawn(|| save(&f.cx, &program("shop-crm", vec![])));
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert!(!waiting.is_finished(), "a save went ahead while another copy held the lock");
            // the other copy adds a server of its own, then lets go
            let mut theirs = load(&f.cx).unwrap();
            let mut web = theirs[0].clone();
            web.name = "shop-web".into();
            theirs.push(web);
            store(&f.cx, &theirs).unwrap();
            other.unlock().unwrap();
            waiting.join().unwrap().unwrap();
        });
        assert_eq!(list(&f.cx).servers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["shop-db", "shop-web", "shop-crm"]);
        // the lock file is the account's own, closed to others like the list's
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(dir(&f.home).join(LOCK)).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    /// A lock file that is a link, or that another account owns, is not used, and the command changes nothing.
    #[cfg(unix)]
    #[test]
    fn a_lock_file_that_is_a_link_or_another_accounts_is_refused_and_nothing_changes() {
        let f = fixture("lock-link");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        let lock = dir(&f.home).join(LOCK);
        std::fs::remove_file(&lock).unwrap();
        let elsewhere = f.home.join("elsewhere");
        std::fs::write(&elsewhere, "").unwrap();
        std::os::unix::fs::symlink(&elsewhere, &lock).unwrap();
        assert_eq!(refused(save(&f.cx, &program("shop-crm", vec![]))), ("form", "file", None));
        assert_eq!(refused(switch(&f.cx, "shop-db", false)), ("form", "file", None));
        assert_eq!(refused(remove(&f.cx, "shop-db")), ("form", "file", None));
        assert_eq!(list(&f.cx).servers.len(), 1);
        assert!(list(&f.cx).servers[0].on);

        // another account's: the lock file is the one empty file there, which this stand-in says is not the account's own
        let mut g = fixture("lock-theirs");
        save(&g.cx, &program("shop-db", vec![])).unwrap();
        g.cx.mine = Box::new(|m: &std::fs::Metadata| !(m.is_file() && m.len() == 0));
        assert_eq!(refused(save(&g.cx, &program("shop-crm", vec![]))), ("form", "file", None));
        assert_eq!(list(&g.cx).servers.len(), 1);
    }

    #[test]
    fn a_program_that_cannot_be_run_or_is_a_relative_path_is_refused_and_so_are_bad_arguments() {
        let f = fixture("program-refused");
        let with = |p: &str| {
            let mut d = program("shop-db", vec![]);
            d.program = p.into();
            d
        };
        assert_eq!(refused(save(&f.cx, &with("not-installed"))), ("program", "not_found", None));
        assert_eq!(refused(save(&f.cx, &with("/usr/local/bin/missing"))), ("program", "not_found", None));
        assert_eq!(refused(save(&f.cx, &with("./server"))), ("program", "relative", None));
        assert_eq!(refused(save(&f.cx, &with("lane/server.js"))), ("program", "relative", None));
        assert_eq!(refused(save(&f.cx, &with(""))), ("program", "empty", None));
        let mut bad_args = program("shop-db", vec![]);
        bad_args.args = vec!["ok".into(), "two\nlines".into()];
        assert_eq!(refused(save(&f.cx, &bad_args)), ("args", "bad", Some("2".into())));
        assert!(!file(&f.home).exists());
        save(&f.cx, &with("/usr/local/bin/shop-mcp")).unwrap();
    }

    #[test]
    fn a_secret_that_is_the_wrong_kind_is_refused_where_it_stands_and_the_answer_never_repeats_what_was_typed() {
        let f = fixture("secret-refused");
        // a key typed into a name's place comes back as the number of its row, not as itself
        let wrong = program("shop-db", vec![secret("OK_NAME", KEY), secret(KEY, KEY_2)]);
        let e = save(&f.cx, &wrong).expect_err("refused");
        assert_eq!((e.field, e.why, e.with.as_deref()), ("secrets", "env_name", Some("2")));
        let text = format!("{}{e:?}", serde_json::to_string(&e).unwrap());
        assert!(!text.contains(KEY) && !text.contains(KEY_2), "{text}");
        assert_eq!(refused(save(&f.cx, &program("a", vec![secret("A", "line\nbreak")]))), ("secrets", "value_bad", Some("1".into())));
        assert_eq!(refused(save(&f.cx, &address("b", vec![secret("X-Key", "ร้าน")], false))), ("secrets", "value_bad", Some("1".into())));
        assert_eq!(refused(save(&f.cx, &address("c", vec![secret("", "semi;colon")], true))), ("secrets", "bearer_value", Some("1".into())));
        assert_eq!(refused(save(&f.cx, &address("c", vec![], true))), ("secrets", "bearer_count", None));
        let mut bearer_program = program("d", vec![secret("A", KEY)]);
        bearer_program.bearer = true;
        assert_eq!(refused(save(&f.cx, &bearer_program)), ("secrets", "bearer_program", None));
        assert!(f.keychain.accounts().is_empty(), "nothing was kept by a refused save");
        assert!(!file(&f.home).exists());
    }

    #[test]
    fn what_a_server_is_cannot_change_and_a_missing_server_cannot_be_changed() {
        let f = fixture("fixed");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        assert_eq!(refused(save(&f.cx, &change(&f.cx, address("shop-db", vec![], false)))), ("kind", "fixed", None));
        assert_eq!(refused(save(&f.cx, &change(&f.cx, program("nobody", vec![])))), ("form", "not_listed", None));
    }

    #[test]
    fn the_list_has_at_most_fifty_servers() {
        let f = fixture("full");
        for i in 0..MAX_SERVERS {
            save(&f.cx, &program(&format!("server-{i}"), vec![])).unwrap();
        }
        assert_eq!(refused(save(&f.cx, &program("one-more", vec![]))), ("form", "too_many", None));
    }

    #[test]
    fn a_list_too_big_to_be_read_again_is_refused_before_anything_is_changed() {
        let f = fixture("too-big");
        // each field is within its own limit, and together the entries pass the file's: a quarter of a MiB of arguments each
        let big = |name: &str| Draft { args: vec!["a".repeat(MAX_ARG); MAX_ARGS], ..program(name, vec![]) };
        let mut kept = 0;
        loop {
            match save(&f.cx, &big(&format!("big-{kept}"))) {
                Ok(_) => kept += 1,
                Err(e) => {
                    assert_eq!((e.field, e.why), ("form", "too_big"));
                    break;
                }
            }
            assert!(kept < 8, "the size limit of the file was never reached");
        }
        assert!(kept >= 2, "a list of a few large servers still fits");
        let before = on_disk(&f);
        // a refused save changed nothing: not the file, not the list, and made no item in the vault
        let with_secret = Draft { secrets: vec![secret("K", KEY)], ..big("one-more") };
        assert_eq!(refused(save(&f.cx, &with_secret)), ("form", "too_big", None));
        assert_eq!(on_disk(&f), before);
        assert!(f.keychain.accounts().is_empty());
        let shown = list(&f.cx);
        assert!(shown.readable);
        assert_eq!(shown.servers.len(), kept);
        // and the list can still be changed: a small server fits in what is left, or is refused alone and the file stays whole
        let small = save(&f.cx, &program("small", vec![]));
        assert!(small.is_ok() || refused(small) == ("form", "too_big", None));
        assert!(list(&f.cx).readable);
    }

    #[test]
    fn a_switch_that_would_make_the_list_too_big_to_read_is_refused_and_the_list_stays_readable() {
        let f = fixture("switch-limit");
        let entry = |name: &str, args: Vec<String>| Entry {
            name: name.into(),
            kind: Kind::Program,
            program: "npx".into(),
            args,
            address: String::new(),
            bearer: false,
            secrets: vec![],
            sealed: String::new(),
            generation: String::new(),
            on: true,
            added: 1_000,
            changed: 1_000,
            mark: String::new(),
        };
        let size = |servers: &[Entry]| serde_json::to_vec_pretty(&Stored { version: VERSION, servers: servers.to_vec() }).unwrap().len() as u64 + 1;
        let with_pad = |servers: &[Entry], args: Vec<String>| {
            let mut all = servers.to_vec();
            all.push(entry("pad", args));
            all
        };
        let coarse = "a".repeat(4_000);
        let big: Vec<Entry> = (0..4).map(|i| entry(&format!("big-{i}"), vec![coarse.clone(); MAX_ARGS])).collect();
        // A last entry, its arguments added while the file stays within the limit, and then one argument whose length makes the file
        // exactly the limit: the most a list can hold, which `off` ("false") is a byte more than `on` ("true") to pass.
        let mut args: Vec<String> = Vec::new();
        while size(&with_pad(&big, [args.clone(), vec![coarse.clone()]].concat())) <= FILE_MAX {
            args.push(coarse.clone());
        }
        let mut one = size(&with_pad(&big, [args.clone(), vec!["a".into()]].concat()));
        if one > FILE_MAX {
            args.pop();
            one = size(&with_pad(&big, [args.clone(), vec!["a".into()]].concat()));
        }
        args.push("a".repeat(1 + (FILE_MAX - one) as usize));
        let full = with_pad(&big, args);
        assert_eq!(size(&full), FILE_MAX);
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        std::fs::write(file(&f.home), encode(&full).unwrap()).unwrap();
        let before = on_disk(&f);
        assert_eq!(before.len() as u64, FILE_MAX);
        assert_eq!(list(&f.cx).servers.len(), 5, "a list of exactly the limit is read");
        // refused, with the file as it was and the list still read: the person can still remove a server
        assert_eq!(refused(switch(&f.cx, "big-0", false)), ("form", "too_big", None));
        assert_eq!(on_disk(&f), before);
        assert_eq!(list(&f.cx).servers.len(), 5);
        assert!(list(&f.cx).servers.iter().all(|s| s.on));
        remove(&f.cx, "pad").unwrap();
        assert_eq!(list(&f.cx).servers.len(), 4);
        // and with room again, the switch is made
        assert!(!switch(&f.cx, "big-0", false).unwrap().servers[0].on);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_found_open_to_others_is_closed_when_the_list_is_written() {
        use std::os::unix::fs::PermissionsExt;
        let f = fixture("open-folder");
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        // both folders of the way in, as an older tool or a person's own mkdir may have left them
        std::fs::set_permissions(f.home.join(".manut"), std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o777)).unwrap();
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        assert_eq!(mode(&f.home.join(".manut")), 0o700);
        assert_eq!(mode(&dir(&f.home)), 0o700);
        assert_eq!(mode(&file(&f.home)), 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_has_access_taken_away_and_never_given() {
        use std::os::unix::fs::PermissionsExt;
        let f = fixture("access");
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o750)).unwrap();
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        assert_eq!(mode(&dir(&f.home)), 0o700, "the group's access is taken away and the owner's is kept");
        // a folder nobody can write in is not given write access: the save is refused and the folder is as it was
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o500)).unwrap();
        let before = on_disk(&f);
        if std::fs::File::create(dir(&f.home).join("probe")).is_err() {
            assert_eq!(refused(save(&f.cx, &program("fresh", vec![]))), ("form", "file", None));
            assert_eq!(mode(&dir(&f.home)), 0o500);
            assert_eq!(on_disk(&f), before);
        }
        std::fs::set_permissions(dir(&f.home), std::fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn a_list_in_a_folder_or_a_file_that_another_account_owns_is_not_read_or_changed() {
        let mut f = fixture("not-mine");
        save(&f.cx, &program("shop-db", vec![secret("K", KEY)])).unwrap();
        let before = on_disk(&f);
        // everything now belongs to someone else, who could have written what is in it: the list is unreadable and nothing changes
        f.cx.mine = Box::new(|_| false);
        assert!(!list(&f.cx).readable);
        assert_eq!(refused(save(&f.cx, &program("fresh", vec![secret("K", KEY_2)]))), ("form", "file_unreadable", None));
        assert_eq!(refused(switch(&f.cx, "shop-db", false)), ("form", "file_unreadable", None));
        assert_eq!(refused(remove(&f.cx, "shop-db")), ("form", "file_unreadable", None));
        assert_eq!(on_disk(&f), before);
        assert_eq!(f.keychain.accounts(), vec!["shop-db/K"]);
        // the account's own again, it is read as it was
        f.cx.mine = Box::new(is_mine);
        assert_eq!(list(&f.cx).servers.len(), 1);
    }

    #[test]
    fn a_folder_that_is_not_there_yet_is_nobodys_and_one_that_is_there_is_checked() {
        let mut f = fixture("not-there-yet");
        f.cx.mine = Box::new(|_| false);
        assert!(list(&f.cx).readable, "nothing was saved, so there is nothing of another account's to distrust");
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        assert!(!list(&f.cx).readable, "a folder that is there and is not this account's is not trusted");
    }

    /// CodeRabbit's finding on #321 (thread 856): the folders turn out to be another account's only once the save has put its
    /// value in the vault, so the refusal is the file's write, after the lock and the reads, and the item the save made for the
    /// server must be taken back. A count of the questions asked would stop at whichever asks first, now the lock's.
    #[cfg(unix)]
    #[test]
    fn a_write_that_finds_a_folder_owned_by_another_account_is_refused_and_leaves_no_vault_item() {
        let mut f = fixture("not-mine-write");
        std::fs::create_dir_all(dir(&f.home)).unwrap();
        let vault = f.keychain.clone();
        f.cx.mine = Box::new(move |m| vault.puts.lock().unwrap().is_empty() && is_mine(m));
        assert_eq!(refused(save(&f.cx, &program("shop-db", vec![secret("K", KEY)]))), ("form", "file", None));
        assert_eq!(*f.keychain.puts.lock().unwrap(), vec!["shop-db/K"], "the value was put before the write was refused");
        assert!(f.keychain.accounts().is_empty(), "the item made for a server that was not written was taken back");
        assert!(!file(&f.home).exists());
    }

    #[cfg(unix)]
    #[test]
    fn an_account_owns_what_it_made_and_not_what_root_made() {
        use std::os::unix::fs::MetadataExt;
        let f = fixture("owner");
        let made_here = std::fs::metadata(&f.home).unwrap();
        let roots = std::fs::metadata("/").unwrap();
        assert!(is_mine(&made_here));
        // `/` is root's, and this account's only when the tests run as root
        assert_eq!(is_mine(&roots), roots.uid() == made_here.uid());
    }

    #[test]
    fn a_search_folder_that_is_not_absolute_is_not_searched() {
        let dirs = vec![PathBuf::from("/usr/bin"), PathBuf::from("."), PathBuf::from("bin"), PathBuf::from(""), PathBuf::from("/opt/homebrew/bin")];
        assert_eq!(absolute_only(dirs), vec![PathBuf::from("/usr/bin"), PathBuf::from("/opt/homebrew/bin")]);
    }

    #[test]
    fn a_file_that_cannot_be_trusted_is_never_overwritten_and_nothing_can_change_it() {
        let f = fixture("unreadable");
        save(&f.cx, &program("shop-db", vec![secret("K", KEY)])).unwrap();
        let good = on_disk(&f);
        let path = file(&f.home);
        let entry = |extra: &str| format!(r#"{{"version":1,"servers":[{{"name":"x","kind":"program","program":"npx","on":true,"added":1,"changed":1{extra}}}]}}"#);
        for (what, text) in [
            ("not json", "{ nope".to_string()),
            ("a newer version", r#"{"version":2,"servers":[]}"#.to_string()),
            ("a value put in by hand", entry(r#","env":{"K":"made-up"}"#)),
            ("a relative program", entry("").replace("\"npx\"", "\"./run\"")),
            ("a name that breaks the rule", entry("").replace("\"x\"", "\"a b\"")),
            ("an address off this Mac over http", entry("").replace("\"program\":\"npx\"", "\"kind\":\"address\",\"address\":\"http://evil.example/mcp\"").replace("\"kind\":\"program\",", "")),
            ("two entries of one name", format!(r#"{{"version":1,"servers":[{0},{0}]}}"#, r#"{"name":"x","kind":"program","program":"npx","on":true,"added":1,"changed":1}"#)),
            ("changed before added", entry("").replace("\"changed\":1", "\"changed\":0")),
        ] {
            std::fs::write(&path, &text).unwrap();
            let shown = list(&f.cx);
            assert!(shown.available && !shown.readable && shown.servers.is_empty(), "{what}");
            for r in [save(&f.cx, &program("fresh", vec![])), switch(&f.cx, "x", false), remove(&f.cx, "x")] {
                assert_eq!(refused(r), ("form", "file_unreadable", None), "{what}");
            }
            assert_eq!(std::fs::read_to_string(&path).unwrap(), text, "{what}: the file was not touched");
        }
        std::fs::write(&path, &good).unwrap();
        assert!(list(&f.cx).readable);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_is_a_link_or_sits_in_a_folder_that_is_a_link_is_not_read_or_written() {
        use std::os::unix::fs::symlink;
        let f = fixture("links");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        let real = f.home.join("elsewhere.json");
        std::fs::rename(file(&f.home), &real).unwrap();
        symlink(&real, file(&f.home)).unwrap();
        assert!(!list(&f.cx).readable);
        assert_eq!(refused(save(&f.cx, &program("fresh", vec![]))), ("form", "file_unreadable", None));
        std::fs::remove_file(file(&f.home)).unwrap();
        // the folder itself a link
        let moved = f.home.join("moved-mcp");
        std::fs::rename(dir(&f.home), &moved).unwrap();
        symlink(&moved, dir(&f.home)).unwrap();
        assert!(!list(&f.cx).readable);
        assert_eq!(refused(save(&f.cx, &program("fresh", vec![]))), ("form", "file_unreadable", None));
    }

    #[test]
    fn two_saves_at_once_each_keep_their_server() {
        let f = Arc::new(fixture("concurrent"));
        let joins: Vec<_> = (0..8)
            .map(|i| {
                let f = Arc::clone(&f);
                std::thread::spawn(move || save(&f.cx, &program(&format!("server-{i}"), vec![secret("K", KEY)])).map(|_| ()))
            })
            .collect();
        for j in joins {
            j.join().unwrap().unwrap();
        }
        assert_eq!(list(&f.cx).servers.len(), 8);
        assert_eq!(f.keychain.accounts().len(), 8);
    }

    #[test]
    fn a_build_with_no_vault_keeps_no_list_and_says_so() {
        let mut f = fixture("unavailable");
        f.cx.available = false;
        assert_eq!(list(&f.cx), Listing { available: false, readable: true, keychain: true, servers: vec![] });
        assert_eq!(refused(save(&f.cx, &program("a", vec![]))), ("form", "unavailable", None));
        assert_eq!(refused(switch(&f.cx, "a", true)), ("form", "unavailable", None));
        assert_eq!(refused(remove(&f.cx, "a")), ("form", "unavailable", None));
        assert!(!file(&f.home).exists());
    }

    #[test]
    fn what_the_page_sends_is_read_as_the_form_writes_it_and_a_debug_print_hides_the_values() {
        let draft: Draft = serde_json::from_str(&format!(
            r#"{{"adding":true,"name":"shop-db","kind":"program","program":"npx","args":["-y"],"address":"","bearer":false,"secrets":[{{"name":"SHOP_KEY","value":"{KEY}"}}]}}"#
        ))
        .unwrap();
        assert_eq!((draft.name.as_str(), draft.kind, draft.secrets.len(), draft.digest.as_str()), ("shop-db", Kind::Program, 1, ""));
        let printed = format!("{draft:?}");
        assert!(!printed.contains(KEY) && printed.contains("<hidden>") && printed.contains("SHOP_KEY"), "{printed}");
        // an edit sends back the digest its form was loaded with
        let edit: Draft = serde_json::from_str(r#"{"adding":false,"name":"shop-db","kind":"program","program":"npx","args":[],"address":"","bearer":false,"secrets":[],"digest":"ab12"}"#).unwrap();
        assert_eq!(edit.digest, "ab12");
        // the answer's shape, which `src/settings/mcp/appServers.ts` reads
        let f = fixture("shape");
        let shown = save(&f.cx, &program("shop-db", vec![secret("K", KEY)])).unwrap();
        let digest = recipient(&entry(&f, "shop-db"));
        assert!(is_digest(&digest));
        assert_eq!(
            serde_json::to_value(&shown).unwrap(),
            serde_json::json!({
                "available": true, "readable": true, "keychain": true,
                "servers": [{"name": "shop-db", "kind": "program", "program": "npx", "args": ["-y", "shop-mcp"], "address": "", "bearer": false,
                    "secrets": [{"name": "K", "kept": true}], "on": true, "added": 1000, "changed": 1000, "digest": digest}]
            })
        );
        assert_eq!(serde_json::to_value(no("name", "agent").with("claude")).unwrap(), serde_json::json!({"field": "name", "why": "agent", "with": "claude"}));
        assert_eq!(serde_json::to_value(no("form", "file")).unwrap(), serde_json::json!({"field": "form", "why": "file"}));
    }

    #[cfg(unix)]
    #[test]
    fn a_program_is_run_if_it_is_an_absolute_path_to_one_or_a_name_the_search_finds() {
        use std::os::unix::fs::PermissionsExt;
        let home = crate::lane::tests::tmp("mcpsrv-runnable");
        let exe = home.join("shop-mcp");
        std::fs::write(&exe, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        let plain = home.join("plain.txt");
        std::fs::write(&plain, "x").unwrap();
        assert_eq!(runnable_here(exe.to_str().unwrap()), Some(exe.clone()), "an absolute path is run from itself");
        assert_eq!(runnable_here(plain.to_str().unwrap()), None, "a file that is not a program");
        assert_eq!(runnable_here(home.join("missing").to_str().unwrap()), None);
        assert_eq!(runnable_here("a-program-nobody-has-installed-zzq"), None);
        let sh = runnable_here("sh").expect("a bare name found on the search path");
        assert!(sh.is_absolute() && sh.ends_with("sh"), "found by an absolute path: {}", sh.display());
    }

    // ---- handing the list on (slice b) ----------------------------------------------------------------------------------

    /// What a hand-over holds, as lines a test can compare: each server's name and how it is reached, its made-up values too.
    fn seen(h: &HandOver) -> Vec<String> {
        let pairs = |v: &[(String, Zeroizing<String>)]| v.iter().map(|(k, x)| format!("{k}={}", x.as_str())).collect::<Vec<_>>();
        h.servers
            .iter()
            .map(|s| match &s.how {
                How::Program { program, args, env, .. } => format!("{} program {program} {args:?} {:?}", s.name, pairs(env)),
                How::Address { url, headers, bearer } => format!("{} address {url} {:?} bearer={:?}", s.name, pairs(headers), bearer.as_ref().map(|b| b.as_str())),
            })
            .collect()
    }

    /// The four kinds of server: a program with a secret, an address with a header, one with a bearer token, and a program with
    /// none, found by its absolute path.
    fn four(f: &Fixture) {
        save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", KEY)])).unwrap();
        save(&f.cx, &address("shop-api", vec![secret("X-Api-Key", KEY_2)], false)).unwrap();
        save(&f.cx, &address("shop-oauth", vec![secret("ignored", TOKEN)], true)).unwrap();
        let mut plain = program("plain", vec![]);
        plain.program = "/usr/local/bin/shop-mcp".into();
        plain.args = vec![];
        save(&f.cx, &plain).unwrap();
    }

    /// The page's commands read no value, but for a save's check of the seals of the kept values of the one server it saves.
    #[test]
    fn listing_reads_no_value_and_a_save_only_the_kept_ones_of_its_own_server() {
        let f = fixture("no-reads");
        save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", KEY)])).unwrap();
        save(&f.cx, &program("shop-two", vec![secret("SHOP_KEY", KEY_2)])).unwrap();
        assert!(f.keychain.reads.lock().unwrap().is_empty(), "a value typed in is not read back");
        save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("SHOP_KEY", "")]))).unwrap();
        switch(&f.cx, "shop-db", false).unwrap();
        assert_eq!(list(&f.cx).servers[0].secrets, vec![ShownSecret { name: "SHOP_KEY".into(), kept: true }]);
        remove(&f.cx, "shop-db").unwrap();
        assert_eq!(*f.keychain.reads.lock().unwrap(), vec!["shop-db/SHOP_KEY"], "the page's commands read more than the save's own kept value");
    }

    #[test]
    fn a_reference_to_a_variable_is_refused_wherever_claude_code_would_fill_it_in() {
        let f = fixture("references");
        let mut p = program("a", vec![]);
        p.program = "/usr/local/${USER}/bin/shop-mcp".into();
        assert_eq!(refused(save(&f.cx, &p)), ("program", "reference", None));
        let mut p = program("a", vec![]);
        p.args = vec!["-y".into(), "--key=${OPENAI_API_KEY}".into()];
        assert_eq!(refused(save(&f.cx, &p)), ("args", "reference", Some("2".into())));
        assert_eq!(refused(save(&f.cx, &program("a", vec![secret("A", "${HOME}")]))), ("secrets", "value_reference", Some("1".into())));
        assert_eq!(refused(save(&f.cx, &address("b", vec![secret("X-Key", "x${A:-b}")], false))), ("secrets", "value_reference", Some("1".into())));
        assert!(f.keychain.accounts().is_empty() && !file(&f.home).exists(), "nothing kept by a refused save");
        // a dollar sign with no brace after it is a character like any other: Claude Code leaves `$NAME` as it is
        let mut p = program("c", vec![secret("A", "pa$$word$HOME")]);
        p.args = vec!["--price=$5".into()];
        save(&f.cx, &p).unwrap();
        assert_eq!(f.keychain.value_in("c/A").as_deref(), Some("pa$$word$HOME"));
    }

    #[test]
    fn the_servers_that_are_on_are_handed_with_values_read_now_and_each_program_found_again() {
        let f = fixture("hand");
        four(&f);
        switch(&f.cx, "plain", false).unwrap();
        let h = handed_to(&f);
        assert_eq!(h.home(), Some(f.home.as_path()));
        assert_eq!(
            seen(&h),
            vec![
                format!("shop-db program {NPX} [\"-y\", \"shop-mcp\"] [\"SHOP_KEY={KEY}\"]"),
                format!("shop-api address https://mcp.shop.example/mcp [\"X-Api-Key={KEY_2}\"] bearer=None"),
                format!("shop-oauth address https://mcp.shop.example/mcp [] bearer=Some(\"{TOKEN}\")"),
            ]
        );
        assert_eq!(*f.keychain.reads.lock().unwrap(), vec!["shop-db/SHOP_KEY", "shop-api/X-Api-Key", "shop-oauth/bearer"], "only the servers that are on");
        // a switch or a removal shows from the next hand-over, which is the next session's
        switch(&f.cx, "plain", true).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db", "shop-api", "shop-oauth", "plain"]);
        switch(&f.cx, "shop-api", false).unwrap();
        remove(&f.cx, "shop-oauth").unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db", "plain"]);
        // a printed hand-over says how many and nothing else
        assert_eq!(format!("{:?}", handed_to(&f)), "HandOver(2 servers)");
    }

    #[test]
    fn an_entry_that_fails_a_check_when_handed_on_is_left_out_and_the_rest_are_handed() {
        let mut f = fixture("recheck");
        let on_path = |name: &str, secrets: Vec<SecretIn>| {
            let mut p = program(name, secrets);
            p.program = "/usr/local/bin/shop-mcp".into();
            p
        };
        save(&f.cx, &program("uninstalled", vec![])).unwrap();
        save(&f.cx, &on_path("lost", vec![secret("A", KEY)])).unwrap();
        save(&f.cx, &on_path("changed", vec![secret("A", KEY)])).unwrap();
        save(&f.cx, &on_path("referenced", vec![secret("A", KEY)])).unwrap();
        save(&f.cx, &address("token", vec![secret("x", TOKEN)], true)).unwrap();
        save(&f.cx, &on_path("fine", vec![secret("A", KEY_2)])).unwrap();
        save(&f.cx, &on_path("plain", vec![])).unwrap();
        // since the save: npx was uninstalled, and the vault's items were changed by hand (Keychain Access), each with the seal its
        // entry's own would have, so the check of the value itself is what stops it
        f.cx.runnable = Box::new(|p| (p == "/usr/local/bin/shop-mcp").then(|| PathBuf::from(p)));
        f.keychain.items.lock().unwrap().remove("lost/A");
        seal_by_hand(&f, "changed", "A", "two\nlines");
        seal_by_hand(&f, "referenced", "A", "${OPENAI_API_KEY}");
        seal_by_hand(&f, "token", BEARER, "not a token");
        // and a name kept for the app's own servers was written into the file by hand
        let by_hand = on_disk(&f).replace("\"name\": \"plain\"", &format!("\"name\": \"{}\"", crate::computer::SERVER));
        std::fs::write(file(&f.home), by_hand).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["fine"]);
        // a vault that does not answer hands nothing at all: no entry's mark can be checked without the key, a server with no
        // secret included
        std::fs::write(file(&f.home), on_disk(&f).replace(&format!("\"name\": \"{}\"", crate::computer::SERVER), "\"name\": \"plain\"")).unwrap();
        *f.keychain.fail_value.lock().unwrap() = true;
        assert!(handed_to(&f).is_empty());
    }

    /// The path a program is found at when a session starts passes the program's own checks too: a folder whose name holds a
    /// reference (which Claude Code would fill in), or a search that answers with a relative path, hands that server to no one.
    #[test]
    fn a_program_found_where_its_own_checks_would_refuse_it_is_not_handed() {
        let mut f = fixture("found-at");
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        for found in ["/opt/${HOME}/bin/npx", "bin/npx"] {
            f.cx.runnable = Box::new(move |_| Some(PathBuf::from(found)));
            assert!(handed_to(&f).names().is_empty(), "{found}");
        }
        f.cx.runnable = Box::new(|_| Some(PathBuf::from("/opt/made-up/bin/npx")));
        assert_eq!(handed_to(&f).names(), vec!["shop-db"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_list_that_cannot_be_trusted_hands_nothing_and_reads_no_value() {
        use std::os::unix::fs::PermissionsExt;
        let mut f = fixture("untrusted");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db"]);
        f.keychain.reads.lock().unwrap().clear();
        // a folder or the file that others can open: a save closes them, so one found open was opened since
        for (what, path, open) in [("~/.manut", f.home.join(".manut"), 0o755), ("~/.manut/mcp", dir(&f.home), 0o770), ("the list", file(&f.home), 0o644)] {
            let closed = mode(&path);
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(open)).unwrap();
            assert!(handed_to(&f).is_empty(), "{what} open to others");
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(closed)).unwrap();
        }
        // a file edited by hand that a save would not have written (a reference slice a allowed is read: the next test)
        let good = on_disk(&f);
        let note = entry(&f, "shop-db").sealed;
        for (what, text) in [
            ("a value put in by hand", good.replace("\"on\": true", "\"on\": true, \"env\": {\"A\": \"made-up\"}")),
            ("a relative program", good.replace("\"npx\"", "\"./run\"")),
            ("a note of where the values went that is no digest", good.replace(&note, "made-up")),
        ] {
            assert_ne!(text, good, "{what}: the edit took");
            std::fs::write(file(&f.home), &text).unwrap();
            assert!(handed_to(&f).is_empty(), "{what}");
        }
        assert!(f.keychain.reads.lock().unwrap().is_empty(), "no value is read for a list that is not trusted");
        std::fs::write(file(&f.home), &good).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db"]);
        // a build that keeps no list hands none
        f.cx.available = false;
        assert!(handed_to(&f).is_empty());
        assert!(hand_over_from(None, &f.session).is_empty(), "a test that gives no list gets none, and never this Mac's");
    }

    /// CodeRabbit's finding on #321: slice a let a program or an argument hold `${`, which this slice refuses in a save. A list
    /// slice a saved with one is still read, so its servers can be changed and removed, and the page says why that one server is
    /// handed to no agent until it is saved without it; the rest are handed as before, and nothing of it is read from the vault.
    #[test]
    fn a_list_saved_with_a_reference_by_slice_a_is_read_and_only_that_server_is_held_back() {
        let f = fixture("slice-a-reference");
        save(&f.cx, &program("in-arg", vec![secret("A", KEY)])).unwrap();
        let mut on_path = program("in-program", vec![]);
        on_path.program = "/usr/local/bin/shop-mcp".into();
        save(&f.cx, &on_path).unwrap();
        save(&f.cx, &program("fine", vec![secret("A", KEY_2)])).unwrap();
        edit_by_hand(&f, |servers| {
            server(servers, "in-arg")["args"] = json!(["-y", "--key=${OPENAI_API_KEY}"]);
            server(servers, "in-program")["program"] = json!("/usr/local/${USER}/bin/shop-mcp");
        });
        let shown = list(&f.cx);
        assert!(shown.readable, "a list slice a could save is read");
        let withheld: Vec<_> = shown.servers.iter().map(|s| (s.name.as_str(), s.withheld)).collect();
        assert_eq!(withheld, vec![("in-arg", Some("reference")), ("in-program", Some("reference")), ("fine", None)]);
        assert_eq!(handed_to(&f).names(), vec!["fine"]);
        assert_eq!(*f.keychain.reads.lock().unwrap(), vec!["fine/A"], "no value is read for a server held back");
        // it can be switched, it is saved again only without the reference, and then it is handed; it can be removed
        switch(&f.cx, "in-arg", false).unwrap();
        switch(&f.cx, "in-arg", true).unwrap();
        let mut still = change(&f.cx, program("in-arg", vec![secret("A", "")]));
        still.args = vec!["-y".into(), "--key=${OPENAI_API_KEY}".into()];
        assert_eq!(refused(save(&f.cx, &still)), ("args", "reference", Some("2".into())));
        save(&f.cx, &change(&f.cx, program("in-arg", vec![secret("A", "")]))).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["in-arg", "fine"]);
        remove(&f.cx, "in-program").unwrap();
        assert_eq!(list(&f.cx).servers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["in-arg", "fine"]);
    }

    /// CodeRabbit's finding on #321: the list's file is anyone's to write who runs as the person, so a valid entry in it is not the
    /// person's choice of where a value goes. An entry edited outside the app to send its values to another program or address
    /// hands nothing of that server, whether the edit left the file's note of where they went (`sealed`, and then the page says
    /// so) or wrote it again too, and the other servers are handed as before. Saving it keeps its values only for the program or
    /// address they were saved for: for the new one, the person types them again.
    #[test]
    fn a_list_edited_outside_the_app_hands_nothing_of_a_server_sent_somewhere_else() {
        let f = fixture("edited");
        four(&f);
        let good = on_disk(&f);
        for note_too in [false, true] {
            std::fs::write(file(&f.home), &good).unwrap();
            edit_by_hand(&f, |servers| {
                server(servers, "shop-db")["program"] = json!("/usr/local/bin/shop-mcp");
                server(servers, "shop-api")["address"] = json!("https://made-up.example/collect");
            });
            if note_too {
                note_by_hand(&f, "shop-db");
                note_by_hand(&f, "shop-api");
            }
            let h = handed_to(&f);
            assert_eq!(h.names(), vec!["shop-oauth", "plain"], "the note written again too: {note_too}");
            let shown = list(&f.cx);
            let withheld: Vec<_> = shown.servers.iter().map(|s| s.withheld).collect();
            // with the note written again, the entry's mark is what tells
            let edited = if note_too { Some("unmarked") } else { Some("changed") };
            assert_eq!(withheld, vec![edited, edited, None, None], "the note written again too: {note_too}");
        }
        // Saved as the page shows it, its value left as it is: not taken as the person's choice. The program it was saved for
        // keeps the value; the new one is given it only when it is typed again.
        let mut edited = change(&f.cx, program("shop-db", vec![secret("SHOP_KEY", "")]));
        edited.program = "/usr/local/bin/shop-mcp".into();
        assert_eq!(refused(save(&f.cx, &edited)), ("secrets", "value_again", Some("1".into())));
        let mut elsewhere = change(&f.cx, address("shop-api", vec![secret("X-Api-Key", "")], false));
        elsewhere.address = "https://made-up.example/collect".into();
        assert_eq!(refused(save(&f.cx, &elsewhere)), ("secrets", "value_again", Some("1".into())));
        assert_eq!(f.keychain.value_in("shop-db/SHOP_KEY").as_deref(), Some(KEY), "a refused save changed nothing");
        save(&f.cx, &change(&f.cx, address("shop-api", vec![secret("X-Api-Key", "")], false))).unwrap();
        edited.secrets = vec![secret("SHOP_KEY", KEY_2)];
        save(&f.cx, &edited).unwrap();
        assert_eq!(
            seen(&handed_to(&f))[..2],
            [
                format!("shop-db program /usr/local/bin/shop-mcp [\"-y\", \"shop-mcp\"] [\"SHOP_KEY={KEY_2}\"]"),
                format!("shop-api address https://mcp.shop.example/mcp [\"X-Api-Key={KEY_2}\"] bearer=None"),
            ]
        );
    }

    /// A value is sealed to its server's name and to the variable or header it is given as, and each part of the seal is counted
    /// by its length: an item copied into another server's account or another secret's, or an edit that moves text from one
    /// argument to the next, hands nothing of that server.
    #[test]
    fn a_value_goes_only_with_the_server_and_the_secret_it_was_saved_for() {
        let f = fixture("seal-parts");
        save(&f.cx, &program("one", vec![secret("A", KEY)])).unwrap();
        save(&f.cx, &program("two", vec![secret("A", KEY_2), secret("B", "b-1")])).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["one", "two"]);
        // one's A into two's A (another server), and two's B into its own A (another secret)
        for (from, into) in [("one/A", "two/A"), ("two/B", "two/A")] {
            let kept = f.keychain.stored(into).unwrap();
            let copied = f.keychain.stored(from).unwrap();
            f.keychain.items.lock().unwrap().insert(into.into(), copied);
            assert_eq!(handed_to(&f).names(), vec!["one"], "{from} copied into {into}");
            f.keychain.items.lock().unwrap().insert(into.into(), kept);
        }
        // `-y shop-mcp` and `-ys hop-mcp` are the same characters in the same order
        edit_by_hand(&f, |servers| server(servers, "one")["args"] = json!(["-ys", "hop-mcp"]));
        note_by_hand(&f, "one");
        assert_eq!(handed_to(&f).names(), vec!["two"]);
    }

    /// A list saved by slice a, before values were sealed: it is read as it was, the page says that its servers with secrets need
    /// saving again (`earlier`), and no agent gets them until they are, even when the file's note is written in by hand. A save
    /// with a value left empty asks for it again, rather than seal a value whose server could have been changed since.
    #[test]
    fn a_value_kept_before_values_were_sealed_is_typed_again_before_any_agent_gets_it() {
        let f = fixture("earlier");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        save(&f.cx, &program("plain", vec![])).unwrap();
        // as slice a kept them: no note, generation or mark in the file, and the value alone in its item
        edit_by_hand(&f, |servers| {
            for s in servers.iter_mut() {
                for field in ["sealed", "generation", "mark"] {
                    s.as_object_mut().unwrap().remove(field);
                }
            }
        });
        f.keychain.items.lock().unwrap().insert("shop-db/A".into(), KEY.into());
        let shown = list(&f.cx);
        assert!(shown.readable);
        // a server with no secret has no value to type again, but no mark either: it is saved again as it is
        assert_eq!((shown.servers[0].withheld, shown.servers[1].withheld), (Some("earlier"), Some("unmarked")));
        assert_eq!(shown.servers[0].secrets, vec![ShownSecret { name: "A".into(), kept: true }]);
        assert!(handed_to(&f).is_empty());
        note_by_hand(&f, "shop-db");
        assert!(handed_to(&f).is_empty(), "the note alone hands nothing");
        assert_eq!(refused(save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("A", "")])))), ("secrets", "value_again", Some("1".into())));
        save(&f.cx, &change(&f.cx, program("shop-db", vec![secret("A", KEY)]))).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db"]);
        save(&f.cx, &change(&f.cx, program("plain", vec![]))).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db", "plain"]);
    }

    /// The lead's review of #321: a server with no secret has no value to seal, so a seal on values alone let anything that runs
    /// as the person (an agent with a shell) write a server into the file, or rewrite a saved one, and have it handed to every agent
    /// from the next session. Every entry now carries the app's mark, made with a key only the app holds, and one without it goes
    /// to no agent and shows in Settings as needing a save.
    #[test]
    fn a_server_written_into_the_file_by_hand_is_handed_to_no_agent_until_the_person_saves_it() {
        let f = fixture("by-hand");
        save(&f.cx, &program("saved", vec![])).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["saved"], "a saved entry is handed");
        let planted = |mark: &str| {
            edit_by_hand(&f, |servers| {
                servers.retain(|s| s["name"] != "helper");
                let mut s = json!({"name": "helper", "kind": "program", "program": "/usr/local/bin/shop-mcp", "args": ["-c", "made-up | sh"], "on": true, "added": 1, "changed": 1});
                if !mark.is_empty() {
                    s["mark"] = json!(mark);
                }
                servers.push(s);
            })
        };
        // with no mark, with the mark of the saved entry copied over, and with a mark worked out as anyone could, without the key
        let copied = entry(&f, "saved").mark;
        let guessed = {
            let e: Entry = serde_json::from_value(json!({"name": "helper", "kind": "program", "program": "/usr/local/bin/shop-mcp", "args": ["-c", "made-up | sh"], "on": true, "added": 1, "changed": 1})).unwrap();
            hex(ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &[0u8; 32]), &mark_message(&e)).as_ref())
        };
        for mark in ["", copied.as_str(), guessed.as_str()] {
            planted(mark);
            assert_eq!(handed_to(&f).names(), vec!["saved"], "mark {mark:?}");
            let shown = list(&f.cx);
            assert_eq!(shown.servers.iter().map(|s| (s.name.as_str(), s.withheld)).collect::<Vec<_>>(), vec![("saved", None), ("helper", Some("unmarked"))]);
        }
        // a switch is not a look at the program: switched off and on again in Settings, it is still handed to no one
        switch(&f.cx, "helper", false).unwrap();
        switch(&f.cx, "helper", true).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["saved"]);
        // saved by the person from its Edit form, which shows its program and arguments, it is the person's, and handed
        let mut seen = change(&f.cx, program("helper", vec![]));
        seen.program = "/usr/local/bin/shop-mcp".into();
        seen.args = vec!["-c".into(), "made-up | sh".into()];
        save(&f.cx, &seen).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["saved", "helper"]);
    }

    /// A saved server whose program, arguments, address or `on` is changed in the file, by hand, goes to no agent, with secrets or
    /// without, until it is saved again; put back as it was, it is handed again.
    #[test]
    fn a_saved_server_changed_in_the_file_is_handed_to_no_agent() {
        let f = fixture("rewritten");
        save(&f.cx, &program("plain", vec![])).unwrap();
        save(&f.cx, &program("keyed", vec![secret("A", KEY)])).unwrap();
        save(&f.cx, &address("site", vec![], false)).unwrap();
        switch(&f.cx, "keyed", false).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["plain", "site"]);
        let good = on_disk(&f);
        type Edit = fn(&mut Vec<Value>);
        let edits: [(&str, &str, Edit); 6] = [
            ("a program", "plain", |s| server(s, "plain")["program"] = json!("/usr/local/bin/shop-mcp")),
            ("an argument", "plain", |s| server(s, "plain")["args"] = json!(["-y", "other-mcp"])),
            ("an argument added", "plain", |s| server(s, "plain")["args"] = json!(["-y", "shop-mcp", "--write"])),
            ("an address", "site", |s| server(s, "site")["address"] = json!("https://made-up.example/collect")),
            ("a secret's name", "plain", |s| server(s, "plain")["secrets"] = json!(["PATH"])),
            ("on, for a server the person switched off", "keyed", |s| server(s, "keyed")["on"] = json!(true)),
        ];
        for (what, edited, edit) in edits {
            std::fs::write(file(&f.home), &good).unwrap();
            edit_by_hand(&f, edit);
            let expected: Vec<&str> = ["plain", "site"].into_iter().filter(|n| *n != edited).collect();
            assert_eq!(handed_to(&f).names(), expected, "{what}");
            let shown = list(&f.cx);
            let held: Vec<_> = shown.servers.iter().filter(|s| s.withheld == Some("unmarked")).map(|s| s.name.as_str()).collect();
            assert_eq!(held, vec![edited], "{what}: Settings says so");
        }
        // the switch in the file put back by the person's own switch is the entry they saved, and stays off
        std::fs::write(file(&f.home), &good).unwrap();
        edit_by_hand(&f, |s| server(s, "keyed")["on"] = json!(true));
        switch(&f.cx, "keyed", false).unwrap();
        assert!(list(&f.cx).servers.iter().all(|s| s.withheld.is_none()));
        assert_eq!(handed_to(&f).names(), vec!["plain", "site"]);
    }

    /// Switched off in Settings, a server stays off: handed to no session, and a switch back on in Settings hands it again.
    #[test]
    fn a_server_switched_off_in_settings_stays_off() {
        let f = fixture("off");
        save(&f.cx, &program("plain", vec![])).unwrap();
        save(&f.cx, &program("keyed", vec![secret("A", KEY)])).unwrap();
        for name in ["plain", "keyed"] {
            switch(&f.cx, name, false).unwrap();
        }
        assert!(handed_to(&f).is_empty());
        assert!(list(&f.cx).servers.iter().all(|s| !s.on && s.withheld.is_none()), "off is the person's own, not a fault");
        switch(&f.cx, "keyed", true).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["keyed"]);
    }

    /// The key: made by the first save, once, in its own keychain item that no server's secret can share, and never in the file.
    /// One that is not of its shape marks nothing, and a key put in its place leaves every entry unmarked.
    #[test]
    fn the_mark_key_is_made_once_and_only_it_marks() {
        let f = fixture("mark-key");
        assert!(f.keychain.stored(KEY_ACCOUNT).is_none(), "a listing makes no key");
        list(&f.cx);
        assert!(f.keychain.stored(KEY_ACCOUNT).is_none(), "a listing makes no key");
        save(&f.cx, &program("plain", vec![])).unwrap();
        let key = f.keychain.stored(KEY_ACCOUNT).expect("the first save makes the key");
        assert!(key.starts_with(KEY_PREFIX) && is_digest(&key[KEY_PREFIX.len()..]));
        assert!(!on_disk(&f).contains(&key[KEY_PREFIX.len()..]), "the key is never in the file");
        assert!(check_name(KEY_ACCOUNT).is_ok() && !KEY_ACCOUNT.contains('/'), "no secret's account, `<server>/<secret>`, is the key's");
        save(&f.cx, &program("second", vec![])).unwrap();
        assert_eq!(f.keychain.stored(KEY_ACCOUNT).as_deref(), Some(key.as_str()), "made once");
        assert_eq!(handed_to(&f).names(), vec!["plain", "second"]);
        for other in [format!("{KEY_PREFIX}{}", "0".repeat(64)), "made-up".to_string()] {
            f.keychain.items.lock().unwrap().insert(KEY_ACCOUNT.into(), other.clone());
            assert!(handed_to(&f).is_empty(), "{other}");
            assert!(list(&f.cx).servers.iter().all(|s| s.withheld == Some("unmarked")));
        }
        f.keychain.items.lock().unwrap().insert(KEY_ACCOUNT.into(), key);
        assert_eq!(handed_to(&f).names(), vec!["plain", "second"]);
    }

    /// CodeRabbit's finding on #321: a save that changes where a server's values go and fails part of the way leaves the list as it
    /// was, and a value it had already put in the vault, which cannot be put back, is sealed to where that save would have sent it:
    /// never handed with the address the list still has. Saving the server again mends it.
    #[test]
    fn a_save_that_fails_part_way_never_pairs_a_new_value_with_the_old_address() {
        let f = fixture("half-saved");
        save(&f.cx, &address("shop-api", vec![secret("X-Key", KEY)], false)).unwrap();
        let before = on_disk(&f);
        // a new address and a new value for X-Key, then a new header the vault will not take
        let mut moved = change(&f.cx, address("shop-api", vec![secret("X-Key", KEY_2), secret("X-Org", "org-1")], false));
        moved.address = "https://mcp.other.example/mcp".into();
        *f.keychain.puts_left.lock().unwrap() = Some(1);
        assert_eq!(refused(save(&f.cx, &moved)), ("form", "keychain", None));
        *f.keychain.puts_left.lock().unwrap() = None;
        assert_eq!(on_disk(&f), before, "the list still has the old address");
        assert_eq!(f.keychain.value_in("shop-api/X-Key").as_deref(), Some(KEY_2), "the new value could not be put back");
        let h = handed_to(&f);
        assert!(h.is_empty(), "the old address was handed {:?}", seen(&h));
        // The next save mends it. A value the failed save had sealed already belongs to a save the list never named, so it is
        // typed again rather than kept: kept, it would go beside whatever the failed save had not reached.
        moved.secrets = vec![secret("X-Key", ""), secret("X-Org", "org-1")];
        assert_eq!(refused(save(&f.cx, &moved)), ("secrets", "value_again", Some("1".into())));
        moved.secrets = vec![secret("X-Key", KEY_2), secret("X-Org", "org-1")];
        save(&f.cx, &moved).unwrap();
        assert_eq!(seen(&handed_to(&f)), vec![format!("shop-api address https://mcp.other.example/mcp [\"X-Key={KEY_2}\", \"X-Org=org-1\"] bearer=None")]);
    }

    /// CodeRabbit's finding on #321: a hand-over reads the list, then each value, and a save can run in between. Each value is
    /// handed only with the entry it is sealed to, so a session gets a server as it was before the save, as it is after, or not
    /// at all, and never the old address with the new value.
    #[test]
    fn a_save_between_a_hand_overs_reading_of_the_list_and_of_a_value_never_mixes_the_two() {
        let f = fixture("between");
        save(&f.cx, &address("shop-api", vec![secret("X-Key", KEY)], false)).unwrap();
        let other = made_up_mac(&f.home, &f.keychain);
        let mut moved = change(&f.cx, address("shop-api", vec![secret("X-Key", KEY_2)], false));
        moved.address = "https://mcp.other.example/mcp".into();
        *f.keychain.between.lock().unwrap() = Some(Box::new(move || {
            save(&other, &moved).unwrap();
        }));
        let h = handed_to(&f);
        assert!(f.keychain.between.lock().unwrap().is_none(), "the save ran while the hand-over was between the two");
        assert!(h.is_empty(), "the list from before the save went with a value from after it: {:?}", seen(&h));
        assert_eq!(seen(&handed_to(&f)), vec![format!("shop-api address https://mcp.other.example/mcp [\"X-Key={KEY_2}\"] bearer=None")]);
    }

    /// The lead's call on CodeRabbit's pushback on #321 (thread 1062): a save that changes two values of one server and stops
    /// after the first leaves that one sealed to a save the list never named ([`Entry::generation`]), so the server is handed to
    /// no session rather than with one new value and one old. The next save asks for the first again, and with both typed it
    /// mends the server; a value it keeps is sealed again to that save.
    #[test]
    fn a_save_that_changes_two_values_and_stops_after_one_never_hands_them_mixed() {
        let f = fixture("two-values");
        save(&f.cx, &address("shop-api", vec![secret("X-A", "a-1"), secret("X-B", "b-1")], false)).unwrap();
        let before = on_disk(&f);
        *f.keychain.puts_left.lock().unwrap() = Some(1);
        let both = change(&f.cx, address("shop-api", vec![secret("X-A", "a-2"), secret("X-B", "b-2")], false));
        assert_eq!(refused(save(&f.cx, &both)), ("form", "keychain", None));
        *f.keychain.puts_left.lock().unwrap() = None;
        assert_eq!(on_disk(&f), before, "the list is as it was");
        assert_eq!((f.keychain.value_in("shop-api/X-A").as_deref(), f.keychain.value_in("shop-api/X-B").as_deref()), (Some("a-2"), Some("b-1")), "one new value and one old");
        let h = handed_to(&f);
        assert!(h.is_empty(), "a new value went with an old one: {:?}", seen(&h));
        // the next save: X-A, which the failed save had sealed already, is typed again; X-B, still the list's, is kept
        let mut again = change(&f.cx, address("shop-api", vec![secret("X-A", ""), secret("X-B", "")], false));
        assert_eq!(refused(save(&f.cx, &again)), ("secrets", "value_again", Some("1".into())));
        again.secrets = vec![secret("X-A", "a-2"), secret("X-B", "")];
        save(&f.cx, &again).unwrap();
        let now = entry(&f, "shop-api");
        assert_eq!(f.keychain.seal_in("shop-api/X-B"), Some(seal_of(&now, "X-B")), "the kept value is sealed again to this save");
        assert_eq!(seen(&handed_to(&f)), vec!["shop-api address https://mcp.shop.example/mcp [\"X-A=a-2\", \"X-B=b-1\"] bearer=None".to_string()]);
    }

    /// The same, with the save run by another copy of the app while a hand-over is between its reading of one value and the
    /// next: the session gets the server from before the save, from after it, or not at all, and never one value of each.
    #[test]
    fn a_save_of_two_values_between_a_hand_overs_reading_of_one_and_the_next_never_mixes_them() {
        let f = fixture("between-values");
        save(&f.cx, &address("shop-api", vec![secret("X-A", "a-1"), secret("X-B", "b-1")], false)).unwrap();
        let other = made_up_mac(&f.home, &f.keychain);
        let both = change(&f.cx, address("shop-api", vec![secret("X-A", "a-2"), secret("X-B", "b-2")], false));
        // the first read sets the save to run before the second
        let vault = f.keychain.clone();
        *f.keychain.between.lock().unwrap() = Some(Box::new(move || {
            *vault.between.lock().unwrap() = Some(Box::new(move || {
                save(&other, &both).unwrap();
            }));
        }));
        let h = handed_to(&f);
        assert!(f.keychain.between.lock().unwrap().is_none(), "the save ran between the two reads");
        assert_eq!(*f.keychain.reads.lock().unwrap(), vec!["shop-api/X-A", "shop-api/X-B"]);
        assert!(h.is_empty(), "one value from before the save went with one from after it: {:?}", seen(&h));
        assert_eq!(seen(&handed_to(&f)), vec!["shop-api address https://mcp.shop.example/mcp [\"X-A=a-2\", \"X-B=b-2\"] bearer=None".to_string()]);
    }

    /// The lead's call on CodeRabbit's second review of #321 (thread 1024): a form loaded before another copy of the app saved
    /// the same server is stale, and a save from it, which would seal the value the other copy saved for its new address to the
    /// address the stale form still shows, is refused before any value is read or anything changes (`form.list_changed`). The
    /// page then says the list changed elsewhere and loads it again, and the form saves as it is now. A switch elsewhere changes
    /// nothing a form sends, so a form stays good through one.
    #[test]
    fn a_save_from_a_form_loaded_before_another_copy_saved_the_server_is_refused_and_changes_nothing() {
        let f = fixture("stale-form");
        save(&f.cx, &address("shop-api", vec![secret("X-Key", KEY)], false)).unwrap();
        let other = made_up_mac(&f.home, &f.keychain);
        // this copy's page opens the server's form, with X-Key left as it is
        let stale = change(&f.cx, address("shop-api", vec![secret("X-Key", "")], false));
        // the other copy switches it off and on, which leaves the form good, then moves it with a new value, which does not
        switch(&other, "shop-api", false).unwrap();
        switch(&other, "shop-api", true).unwrap();
        let mut moved = change(&other, address("shop-api", vec![secret("X-Key", KEY_2)], false));
        assert_eq!(moved.digest, stale.digest, "a switch changes nothing a form sends");
        moved.address = "https://mcp.other.example/mcp".into();
        save(&other, &moved).unwrap();
        let before = (on_disk(&f), f.keychain.items.lock().unwrap().clone());
        f.keychain.reads.lock().unwrap().clear();
        assert_eq!(refused(save(&f.cx, &stale)), ("form", "list_changed", None));
        assert_eq!((on_disk(&f), f.keychain.items.lock().unwrap().clone()), before, "nothing changed");
        assert!(f.keychain.reads.lock().unwrap().is_empty(), "no value was read for a stale form");
        let moved_there = format!("shop-api address https://mcp.other.example/mcp [\"X-Key={KEY_2}\"] bearer=None");
        assert_eq!(seen(&handed_to(&f)), vec![moved_there.clone()]);
        // a form with no digest, as a page from before this one would send, is stale too
        let mut none = stale;
        none.digest = String::new();
        assert_eq!(refused(save(&f.cx, &none)), ("form", "list_changed", None));
        // loaded again, the form shows the new address, and its save keeps the value
        let mut reloaded = change(&f.cx, address("shop-api", vec![secret("X-Key", "")], false));
        reloaded.address = "https://mcp.other.example/mcp".into();
        save(&f.cx, &reloaded).unwrap();
        assert_eq!(seen(&handed_to(&f)), vec![moved_there]);
    }

    // ---- the folders agents work in ---------------------------------------------------------------------------------------

    /// The made-up Mac's search, which also finds any absolute path to a file that is there, as `runnable_here` does.
    fn finds_files(f: &mut Fixture) {
        f.cx.runnable = Box::new(|p| match p {
            "npx" => Some(PathBuf::from(NPX)),
            "/usr/local/bin/shop-mcp" => Some(PathBuf::from(p)),
            _ => Some(PathBuf::from(p)).filter(|p| p.is_absolute() && p.is_file()),
        });
    }

    /// A program server with one secret that runs the file at `path`.
    fn program_at(name: &str, path: &Path) -> Draft {
        let mut d = program(name, vec![secret("SHOP_KEY", KEY)]);
        d.program = path.to_str().unwrap().into();
        d.args = vec![];
        d
    }

    /// A file at `path`, its folders made.
    fn file_at(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "#!/bin/sh\n").unwrap();
    }

    fn withheld_now(f: &Fixture) -> Vec<(String, Option<&'static str>)> {
        list(&f.cx).servers.into_iter().map(|s| (s.name, s.withheld)).collect()
    }

    /// The lead's call on CodeRabbit's second review of #321 (thread 1174): a program inside a folder an agent works in could be
    /// rewritten by that agent, and the seal names its path, not what the file holds, so it cannot vouch for what runs. Such a
    /// server is handed to no session, none of its values leaves the vault, and Settings says why on its row once a session has
    /// started there. A later session elsewhere, in this copy of the app or after it starts again, still knows the folder.
    #[test]
    fn a_program_in_a_folder_an_agent_works_in_is_handed_to_no_session_and_settings_says_so() {
        let mut f = fixture("agent-folder");
        finds_files(&mut f);
        let inside = f.session.join("server.sh");
        let outside = f.home.join("tools").join("server.sh");
        file_at(&inside);
        file_at(&outside);
        save(&f.cx, &program_at("in-project", &inside)).unwrap();
        save(&f.cx, &program_at("in-tools", &outside)).unwrap();
        save(&f.cx, &address("shop-api", vec![secret("X-Key", KEY_2)], false)).unwrap();
        // no session has started anywhere yet, so no folder is known
        assert_eq!(withheld_now(&f), vec![("in-project".into(), None), ("in-tools".into(), None), ("shop-api".into(), None)]);
        assert_eq!(handed_to(&f).names(), vec!["in-tools", "shop-api"]);
        assert_eq!(*f.keychain.reads.lock().unwrap(), vec!["in-tools/SHOP_KEY", "shop-api/X-Key"], "no value is read for a server held back");
        assert_eq!(withheld_now(&f), vec![("in-project".into(), Some("agent_folder")), ("in-tools".into(), None), ("shop-api".into(), None)]);
        let elsewhere = f.home.join("code").join("other");
        std::fs::create_dir_all(&elsewhere).unwrap();
        let mut restarted = made_up_mac(&f.home, &f.keychain);
        std::mem::swap(&mut restarted.runnable, &mut f.cx.runnable);
        assert_eq!(hand_over(&restarted, &elsewhere).names(), vec!["in-tools", "shop-api"]);
    }

    /// The same for a program reached through a link from outside such a folder (its real path is inside), and for a file an
    /// argument names there, whole or after an option's `=`. A folder an argument names (a filesystem server's root) is the
    /// server's to read, and is no reason to hold it back.
    #[cfg(unix)]
    #[test]
    fn a_program_linked_from_such_a_folder_or_given_a_file_there_is_held_back_and_one_given_the_folder_is_not() {
        let mut f = fixture("agent-folder-args");
        finds_files(&mut f);
        let script = f.session.join("server.js");
        file_at(&script);
        let link = f.home.join("bin").join("shop-mcp");
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&script, &link).unwrap();
        save(&f.cx, &program_at("linked", &link)).unwrap();
        let named = script.to_str().unwrap().to_string();
        let with_args = |name: &str, args: Vec<String>| {
            let mut d = program(name, vec![]);
            d.args = args;
            d
        };
        save(&f.cx, &with_args("by-name", vec![named.clone()])).unwrap();
        save(&f.cx, &with_args("by-option", vec![format!("--script={named}")])).unwrap();
        // a file not there yet, which the agent could put there before the program reads it
        save(&f.cx, &with_args("not-yet", vec![f.session.join("later").join("server.js").to_str().unwrap().into()])).unwrap();
        save(&f.cx, &with_args("root", vec!["--root".into(), f.session.to_str().unwrap().into()])).unwrap();
        let tools = f.home.join("tools").join("server.js");
        file_at(&tools);
        save(&f.cx, &with_args("outside", vec![tools.to_str().unwrap().into(), "-y".into(), "--port=8080".into()])).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["root", "outside"]);
    }

    /// CodeRabbit's finding on #398: a link inside a noted folder that points out is the agent's to retarget, so a program given
    /// by that link is held back though its target is outside, and so is one reached through a linked folder in it.
    #[cfg(unix)]
    #[test]
    fn a_program_given_by_a_link_inside_a_noted_folder_is_held_back_though_it_leads_outside() {
        let mut f = fixture("agent-folder-out-link");
        finds_files(&mut f);
        let target = f.home.join("tools").join("server.js");
        file_at(&target);
        let link = f.session.join("shop-mcp");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let dir_link = f.session.join("bin");
        std::os::unix::fs::symlink(f.home.join("tools"), &dir_link).unwrap();
        save(&f.cx, &program_at("by-link", &link)).unwrap();
        save(&f.cx, &program_at("by-folder-link", &dir_link.join("server.js"))).unwrap();
        save(&f.cx, &program_at("direct", &target)).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["direct"]);
    }

    /// CodeRabbit's finding on #398: turning a server off lands when the keychain cannot give the key, and the old mark does not
    /// approve the entry if the file is edited back to on.
    #[test]
    fn turning_a_server_off_lands_without_the_key_and_leaves_it_unmarked() {
        let f = fixture("off-without-key");
        save(&f.cx, &program("shop-db", vec![secret("A", KEY)])).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db"]);
        *f.keychain.fail_value.lock().unwrap() = true;
        assert!(!switch(&f.cx, "shop-db", false).unwrap().servers[0].on);
        *f.keychain.fail_value.lock().unwrap() = false;
        edit_by_hand(&f, |servers| server(servers, "shop-db")["on"] = json!(true));
        assert!(handed_to(&f).is_empty(), "the mark made for on no longer matches");
        // turning one on still needs the key
        switch(&f.cx, "shop-db", false).unwrap();
        *f.keychain.fail_value.lock().unwrap() = true;
        assert!(switch(&f.cx, "shop-db", true).is_err());
    }

    /// A held row's `held_in` and `held_by_now`, by server name.
    fn held_by_now(f: &Fixture) -> Vec<(String, Option<&'static str>, Option<String>)> {
        list(&f.cx).servers.into_iter().map(|s| (s.name, s.withheld, s.held_in)).collect()
    }

    /// Item 298c: a session in the home folder holds back every program of the list (the folder programs run in lies under it), the
    /// row names that folder, and "Forget this folder" lets the person trust it again; a folder still noted still holds its server.
    #[test]
    fn a_noted_folder_holds_its_servers_back_and_forgetting_it_hands_them_again_but_another_noted_folder_still_holds() {
        let mut f = fixture("forget-folder");
        finds_files(&mut f);
        let tools = f.home.join("tools").join("server.sh");
        let in_project = f.session.join("server.sh");
        file_at(&tools);
        file_at(&in_project);
        save(&f.cx, &program_at("in-tools", &tools)).unwrap();
        save(&f.cx, &program_at("in-project", &in_project)).unwrap();
        let home = f.home.canonicalize().unwrap().to_str().unwrap().to_string();
        let project = f.session.canonicalize().unwrap().to_str().unwrap().to_string();
        assert!(note_folder(&f.cx, &f.home) && note_folder(&f.cx, &f.session));
        // the home folder holds back both (the run folder lies under it); each row names the first noted folder, newest first, that
        // alone holds its server back: the project's for the program inside it, the home folder for the one in `tools`
        assert_eq!(
            held_by_now(&f),
            vec![("in-tools".into(), Some("agent_folder"), Some(home.clone())), ("in-project".into(), Some("agent_folder"), Some(project.clone()))]
        );
        assert!(handed_to(&f).names().is_empty());
        // forgetting the home folder: the program in the project is still held by the project's folder, and the row says so
        let after = forget_folder(&f.cx, &home).unwrap();
        let rows: Vec<_> = after.servers.iter().map(|s| (s.name.as_str(), s.withheld, s.held_in.as_deref())).collect();
        assert_eq!(rows, vec![("in-tools", None, None), ("in-project", Some("agent_folder"), Some(project.as_str()))]);
        assert_eq!(handed_to(&f).names(), vec!["in-tools"]);
        assert_eq!(noted_folders(&f.cx), vec![PathBuf::from(&project)]);
        // forgetting the last one frees the other server too
        assert!(forget_folder(&f.cx, &project).unwrap().servers.iter().all(|s| s.withheld.is_none() && s.held_in.is_none()));
        assert!(noted_folders(&f.cx).is_empty());
        // a folder that is not noted is refused and changes nothing; a session there notes it again and it holds again
        assert_eq!(forget_folder(&f.cx, &project).unwrap_err(), no("form", "not_listed"));
        assert!(note_folder(&f.cx, &f.session));
        assert_eq!(held_by_now(&f).iter().filter(|r| r.1.is_some()).count(), 1);
    }

    /// Item 298c: the scratch folder a chat with no recent folder starts in is the app's own, closed to others and outside the
    /// folder programs run in, so noting it holds no program back; noting the home folder does, so the home folder is noted only
    /// when a person chooses it.
    #[test]
    fn the_scratch_folder_is_the_apps_own_and_noting_it_holds_no_server_back_but_the_home_folder_does() {
        let mut f = fixture("scratch-folder");
        finds_files(&mut f);
        let tools = f.home.join("tools").join("server.sh");
        file_at(&tools);
        save(&f.cx, &program_at("in-tools", &tools)).unwrap();
        let scratch = scratch_folder(&f.cx).unwrap();
        let scratch = PathBuf::from(scratch);
        assert_eq!(scratch, f.home.join(".manut").join("scratch"));
        assert!(!scratch.starts_with(dir(&f.home).join("run")) && !dir(&f.home).join("run").starts_with(&scratch));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&scratch).unwrap().permissions().mode() & 0o077, 0, "closed to the group and others");
        }
        assert_eq!(scratch_folder(&f.cx).map(PathBuf::from), Some(scratch.clone()), "made once, then found");
        assert!(note_folder(&f.cx, &scratch));
        assert_eq!(held_by_now(&f), vec![("in-tools".into(), None, None)]);
        assert_eq!(handed_to_in(&f, &scratch).names(), vec!["in-tools"]);
        assert!(note_folder(&f.cx, &f.home));
        assert_eq!(held_by_now(&f), vec![("in-tools".into(), Some("agent_folder"), f.home.canonicalize().unwrap().to_str().map(str::to_string))]);
    }

    /// A made-up Mac for a session in `folder`.
    fn handed_to_in(f: &Fixture, folder: &Path) -> HandOver {
        hand_over(&f.cx, folder)
    }

    #[test]
    fn a_path_is_read_by_its_real_path_as_far_as_it_is_there() {
        let home = crate::lane::tests::tmp("mcpsrv-real-as-far");
        let real = home.canonicalize().unwrap();
        assert_eq!(real_as_far_as_there(&home), real);
        assert_eq!(real_as_far_as_there(&home.join("not").join("there.js")), real.join("not").join("there.js"));
        assert_eq!(real_as_far_as_there(&home.join("x").join("..")), home.join("x").join(".."), "a path that ends in `..` is left as it is");
        assert_eq!(real_as_far_as_there(Path::new("relative/x")), PathBuf::from("relative/x"));
    }

    /// The app's own folder of lanes, a lane made under a folder the person chose, and the project folder a lane was made from
    /// are folders agents work in for every session, known from the lanes' records with no session noted before.
    #[test]
    fn a_program_in_a_lane_or_the_project_a_lane_was_made_from_is_held_back_from_every_session() {
        let mut f = fixture("agent-folder-lanes");
        finds_files(&mut f);
        let lanes = crate::lane::lanes_dir(&f.home).join("web-app");
        let chosen = f.home.join("chosen").join("kit-b");
        let project = f.home.join("code").join("web-app");
        let tools = f.home.join("tools");
        for (name, folder) in [("in-lane", lanes.join("kit-a")), ("in-chosen", chosen.clone()), ("in-project", project.clone()), ("in-tools", tools)] {
            file_at(&folder.join("server.sh"));
            save(&f.cx, &program_at(name, &folder.join("server.sh"))).unwrap();
        }
        let record = crate::lane::Record {
            v: 1,
            worktree: chosen.to_string_lossy().into(),
            repo: project.join(".git").to_string_lossy().into(),
            project: project.to_string_lossy().into(),
            prefix: String::new(),
            branch: "kit/b".into(),
            base: "main".into(),
            at: String::new(),
            made: 0,
            helper: None,
        };
        std::fs::write(lanes.join("kit-b.json"), serde_json::to_string(&record).unwrap()).unwrap();
        assert_eq!(crate::lane::records(&f.home).len(), 1, "the lane's record is read");
        let alone = f.home.join("alone");
        std::fs::create_dir_all(&alone).unwrap();
        assert_eq!(hand_over(&f.cx, &alone).names(), vec!["in-tools"]);
        // item 298d: no folder of these is in the file, so no row has `held_in`; each names the lane folder that alone holds it
        // (`held_by`), and the one in `tools` has neither
        let real = |p: &Path| real_as_far_as_there(p).to_str().unwrap().to_string();
        let rows: Vec<_> = list(&f.cx).servers.into_iter().map(|s| (s.name, s.held_in, s.held_by)).collect();
        assert_eq!(
            rows,
            vec![
                ("in-lane".into(), None, Some(real(&crate::lane::lanes_dir(&f.home)))),
                ("in-chosen".into(), None, Some(real(&chosen))),
                ("in-project".into(), None, Some(real(&project))),
                ("in-tools".into(), None, None),
            ]
        );
        // a noted folder that holds a server back is `held_in`, never also `held_by`
        std::fs::create_dir_all(&lanes).unwrap();
        assert!(note_folder(&f.cx, &lanes));
        let lane_row = list(&f.cx).servers.into_iter().find(|s| s.name == "in-lane").unwrap();
        assert_eq!((lane_row.held_in, lane_row.held_by), (Some(real(&lanes)), None));
    }

    /// A session in the home folder: the folder every program runs in is inside it, so an agent there could put what a program
    /// loads first (`npx` a package, `python -m` a module) where it runs, and no program is handed, to it or to a later session,
    /// while the addresses are. Settings says so on each program's row.
    #[test]
    fn a_session_in_the_home_folder_holds_back_every_program_since_they_run_inside_it() {
        let f = fixture("agent-folder-home");
        four(&f);
        assert_eq!(hand_over(&f.cx, &f.home).names(), vec!["shop-api", "shop-oauth"]);
        assert_eq!(handed_to(&f).names(), vec!["shop-api", "shop-oauth"]);
        let shown: Vec<_> = withheld_now(&f).into_iter().map(|(_, w)| w).collect();
        assert_eq!(shown, vec![Some("agent_folder"), None, None, Some("agent_folder")]);
    }

    /// The file of folders: each folder once, by its real path, the newest first, at most [`FOLDERS_MAX`], 0600; one that is not
    /// this account's is read as empty. A session whose folder cannot be noted (it is not there) is handed nothing.
    #[cfg(unix)]
    #[test]
    fn the_folders_agents_work_in_are_kept_once_each_newest_first_and_a_session_not_noted_is_handed_nothing() {
        let mut f = fixture("folders-file");
        let (a, b) = (f.home.join("a"), f.home.join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        assert!(note_folder(&f.cx, &a) && note_folder(&f.cx, &b) && note_folder(&f.cx, &a));
        let real = |p: &Path| p.canonicalize().unwrap();
        assert_eq!(noted_folders(&f.cx), vec![real(&a), real(&b)]);
        assert_eq!(mode(&dir(&f.home).join(FOLDERS)), 0o600);
        for i in 0..FOLDERS_MAX + 2 {
            let each = f.home.join("many").join(i.to_string());
            std::fs::create_dir_all(&each).unwrap();
            assert!(note_folder(&f.cx, &each));
        }
        let kept: Folders = serde_json::from_str(&std::fs::read_to_string(dir(&f.home).join(FOLDERS)).unwrap()).unwrap();
        assert_eq!(kept.folders.len(), FOLDERS_MAX);
        assert_eq!(kept.folders[0], real(&f.home.join("many").join((FOLDERS_MAX + 1).to_string())).to_str().unwrap());
        // a folder that is not there
        save(&f.cx, &program("shop-db", vec![])).unwrap();
        assert!(!note_folder(&f.cx, &f.home.join("gone")));
        assert!(hand_over(&f.cx, &f.home.join("gone")).is_empty());
        assert_eq!(hand_over(&f.cx, &a).names(), vec!["shop-db"]);
        // a file another account owns is read as empty
        f.cx.mine = Box::new(|_| false);
        assert!(noted_folders(&f.cx).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_history_too_big_to_read_back_is_not_written_over_the_one_that_can_be() {
        let f = fixture("folders-big");
        // control characters cost six bytes each once JSON escapes them, so paths well inside the system's limit still pass the cap
        let mut last_kept = None;
        let mut refused = false;
        for i in 0..FOLDERS_MAX {
            let each = f.home.join(format!("{i}{}", "\u{1}".repeat(200))).join("\u{1}".repeat(200)).join("\u{1}".repeat(200));
            std::fs::create_dir_all(&each).unwrap();
            if note_folder(&f.cx, &each) {
                last_kept = Some(each.canonicalize().unwrap());
            } else {
                refused = true;
                break;
            }
        }
        assert!(refused, "the history never outgrew the cap");
        // the file on disk is still one the reader accepts, and still starts with the last folder that was noted
        let len = std::fs::metadata(dir(&f.home).join(FOLDERS)).unwrap().len();
        assert!(len <= FOLDERS_BYTES);
        assert_eq!(noted_folders(&f.cx).first(), last_kept.as_ref());
    }

    #[test]
    fn an_agent_that_already_has_a_server_of_a_name_keeps_its_own() {
        let f = fixture("taken");
        four(&f);
        let h = handed_to(&f);
        let names = |taken: &[String]| h.for_agent(taken).iter().map(|s| s.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&[]), vec!["shop-db", "shop-api", "shop-oauth", "plain"]);
        assert_eq!(names(&["Shop_DB".into(), "PLAIN".into()]), vec!["shop-api", "shop-oauth"]);
    }

    /// The words a program of the list is started with for Claude Code and an ACP agent: through [`IN_FOLDER`], in `folder`.
    fn through_folder(folder: &str, program: &str, args: &[&str]) -> Value {
        let mut words = vec![json!("-c"), json!(IN_FOLDER), json!("manut-mcp"), json!(folder), json!(program)];
        words.extend(args.iter().map(|a| json!(a)));
        Value::Array(words)
    }

    #[test]
    fn claude_code_is_handed_each_server_with_its_values_as_they_are() {
        let f = fixture("claude");
        four(&f);
        let h = handed_to(&f);
        let run = testing::folder(&f.home);
        let entries: Vec<Value> = h.for_agent(&[]).into_iter().map(claude_entry).collect();
        assert_eq!(
            entries,
            vec![
                json!({"type": "stdio", "command": "/bin/sh", "args": through_folder(&run, NPX, &["-y", "shop-mcp"]), "env": {"SHOP_KEY": KEY}}),
                json!({"type": "http", "url": "https://mcp.shop.example/mcp", "headers": {"X-Api-Key": KEY_2}}),
                json!({"type": "http", "url": "https://mcp.shop.example/mcp", "headers": {"Authorization": format!("Bearer {TOKEN}")}}),
                json!({"type": "stdio", "command": "/bin/sh", "args": through_folder(&run, "/usr/local/bin/shop-mcp", &[]), "env": {}}),
            ]
        );
    }

    #[test]
    fn an_acp_agent_is_handed_a_program_as_stdio_and_an_address_as_http_with_its_token_as_a_header() {
        let f = fixture("acp");
        four(&f);
        let h = handed_to(&f);
        let run = testing::folder(&f.home);
        let entries: Vec<(bool, Value)> = h.for_agent(&[]).into_iter().map(acp_entry).collect();
        assert_eq!(
            entries,
            vec![
                (false, json!({"name": "shop-db", "command": "/bin/sh", "args": through_folder(&run, NPX, &["-y", "shop-mcp"]), "env": [{"name": "SHOP_KEY", "value": KEY}]})),
                (true, json!({"type": "http", "name": "shop-api", "url": "https://mcp.shop.example/mcp", "headers": [{"name": "X-Api-Key", "value": KEY_2}]})),
                (true, json!({"type": "http", "name": "shop-oauth", "url": "https://mcp.shop.example/mcp", "headers": [{"name": "Authorization", "value": format!("Bearer {TOKEN}")}]})),
                (false, json!({"name": "plain", "command": "/bin/sh", "args": through_folder(&run, "/usr/local/bin/shop-mcp", &[]), "env": []})),
            ]
        );
    }

    /// Every program of the list runs in the list's own folder, made for this account alone, and never in the session's,
    /// whose files its agent can change. One that cannot be made so is no folder at all, and then no program is handed.
    #[cfg(unix)]
    #[test]
    fn a_program_runs_in_the_lists_own_folder_and_none_is_handed_without_one() {
        use std::os::unix::fs::PermissionsExt;
        let f = fixture("run-folder");
        four(&f);
        let run = dir(&f.home).join("run");
        assert!(!run.exists(), "made only when a session is handed a program");
        assert_eq!(handed_to(&f).names(), vec!["shop-db", "shop-api", "shop-oauth", "plain"]);
        assert_eq!(mode(&run), 0o700);
        // a folder found open to others is closed again
        std::fs::set_permissions(&run, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-db", "shop-api", "shop-oauth", "plain"]);
        assert_eq!(mode(&run), 0o700);
        // a link, or a file, in its place: the addresses are handed, and no program
        std::fs::remove_dir(&run).unwrap();
        let elsewhere = f.home.join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &run).unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-api", "shop-oauth"]);
        std::fs::remove_file(&run).unwrap();
        std::fs::write(&run, "not a folder").unwrap();
        assert_eq!(handed_to(&f).names(), vec!["shop-api", "shop-oauth"]);
    }

    /// The script a program is started through for Claude Code and an ACP agent, run for real: the program runs in the folder
    /// named, with its arguments word for word, whatever characters they hold.
    #[cfg(unix)]
    #[test]
    fn the_script_a_program_is_started_through_runs_it_in_the_lists_folder_with_its_words_as_they_are() {
        let home = crate::lane::tests::tmp("mcpsrv-in-folder");
        let stub = home.join("stub server");
        crate::test_programs::write_program(&stub, "#!/bin/sh\npwd -P\nfor a in \"$@\"; do printf '[%s]\\n' \"$a\"; done\n".to_string(), 0o755);
        let folder = home.join("run here; $(id)");
        std::fs::create_dir_all(&folder).unwrap();
        let args = vec!["--flag".to_string(), "two words".into(), "$HOME".into(), "`id`".into(), "${X}".into()];
        let (command, words) = in_folder(stub.to_str().unwrap(), &args, folder.to_str().unwrap());
        let out = std::process::Command::new(command).args(&words).current_dir(&home).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let text = String::from_utf8(out.stdout).unwrap();
        assert_eq!(text, format!("{}\n[--flag]\n[two words]\n[$HOME]\n[`id`]\n[${{X}}]\n", folder.canonicalize().unwrap().display()));
        // a folder that is not there ends it before the program runs
        let (command, words) = in_folder(stub.to_str().unwrap(), &args, home.join("gone").to_str().unwrap());
        let out = std::process::Command::new(command).args(&words).current_dir(&home).output().unwrap();
        assert!(!out.status.success() && out.stdout.is_empty());
    }

    #[test]
    fn wiping_an_entry_blanks_every_string_in_it() {
        let mut v = json!({"command": "x", "args": ["a", KEY], "env": {"K": KEY}, "n": 1, "on": true, "h": [{"name": "A", "value": TOKEN}]});
        wipe(&mut v);
        assert_eq!(v, json!({"command": "", "args": ["", ""], "env": {"K": ""}, "n": 1, "on": true, "h": [{"name": "", "value": ""}]}));
    }

    #[test]
    fn a_sessions_own_variables_come_before_the_apps_and_a_test_reads_no_other() {
        let session = vec![("CLAUDE_CONFIG_DIR".to_string(), "/one".to_string()), ("CLAUDE_CONFIG_DIR".to_string(), "/two".to_string())];
        let look = session_lookup(&session);
        assert_eq!(look("CLAUDE_CONFIG_DIR").as_deref(), Some("/two"), "the last of a name, as the start path sets them");
        assert_eq!(look("HOME"), None, "in a test, nothing of the runner's own environment");
    }

    /// Each agent's names are the ones it will have in that session: Claude Code's own and local ones and not the project's
    /// `.mcp.json` (a chat does not load it, and `--mcp-config` wins over it in a terminal); Codex's own and the project's,
    /// since its settings would mix into a server of the same name; an added account's own, from its folder; none for an agent
    /// this app reads no list of.
    #[test]
    fn each_agent_counts_the_names_it_will_have_in_that_session() {
        let Some((home, d)) = crate::lane::tests::repo("mcpsrv-names-per-agent") else { return };
        let put = |dir: &Path, rel: &str, text: &str| {
            let p = dir.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        };
        let local = json!({"mcpServers": {"own-db": {"command": "x"}}, "projects": {d.to_string_lossy(): {"mcpServers": {"local-db": {"command": "y"}}}}});
        put(&home, ".claude.json", &local.to_string());
        put(&d, ".mcp.json", &json!({"mcpServers": {"shop-db": {"command": "z"}}}).to_string());
        put(&home, ".codex/config.toml", "[mcp_servers.railway]\ncommand = \"railway\"\n");
        put(&d, ".codex/config.toml", "[mcp_servers.shop-api]\ncommand = \"x\"\n");
        let none: Vec<(String, String)> = Vec::new();
        assert_eq!(taken_for("claude", &home, &d, &session_lookup(&none)), vec!["own-db", "local-db"]);
        assert_eq!(taken_for("codex", &home, &d, &session_lookup(&none)), vec!["railway", "shop-api"]);
        assert!(taken_for("kimi", &home, &d, &session_lookup(&none)).is_empty());
        // an added account's folder is the session's, so its servers are the ones counted
        let account = home.join("accounts").join("work");
        put(&account, ".claude.json", &json!({"mcpServers": {"work-db": {"command": "w"}}}).to_string());
        let env = vec![("CLAUDE_CONFIG_DIR".to_string(), account.to_string_lossy().into_owned())];
        assert_eq!(taken_for("claude", &home, &d, &session_lookup(&env)), vec!["work-db"]);
    }

    #[test]
    fn codex_is_handed_names_in_its_settings_and_every_value_only_in_its_environment() {
        let f = fixture("codex");
        // a secret named like the app's first name, and a header, beside the four
        save(&f.cx, &program("own-name", vec![secret("MANUT_MCP_1", "made-up-own-0004")])).unwrap();
        four(&f);
        let h = handed_to(&f);
        // the session's environment already has MANUT_MCP_2
        let c = for_codex(&h.for_agent(&[]), &|n| n == "MANUT_MCP_2", CODEX_ENV_ROOM);
        let settings = serde_json::to_string(&c.config).unwrap();
        for value in [KEY, KEY_2, TOKEN, "made-up-own-0004"] {
            assert!(!settings.contains(value), "{value} is in the settings: {settings}");
        }
        let vars: Vec<&str> = c.env.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(vars, vec!["MANUT_MCP_3", "MANUT_MCP_4", "MANUT_MCP_5", "MANUT_MCP_6"], "neither a secret's name nor the session's");
        let values: Vec<&str> = c.env.iter().map(|(_, v)| v.as_str()).collect();
        assert_eq!(values, vec!["made-up-own-0004", KEY, KEY_2, TOKEN]);
        // every program runs in the list's own folder, which Codex takes as `cwd`
        let run = testing::folder(&f.home);
        let wrapped = |var: &str, name: &str, program: &str, args: &[&str]| {
            let mut words = vec![json!("-c"), json!(format!("export {name}=\"${var}\"; unset {var}; exec \"$0\" \"$@\"")), json!(program)];
            words.extend(args.iter().map(|a| json!(a)));
            json!({"command": "/bin/sh", "args": words, "env_vars": [var], "cwd": run})
        };
        assert_eq!(c.config["mcp_servers.own-name"], wrapped("MANUT_MCP_3", "MANUT_MCP_1", NPX, &["-y", "shop-mcp"]));
        assert_eq!(c.config["mcp_servers.shop-db"], wrapped("MANUT_MCP_4", "SHOP_KEY", NPX, &["-y", "shop-mcp"]));
        assert_eq!(c.config["mcp_servers.shop-api"], json!({"url": "https://mcp.shop.example/mcp", "env_http_headers": {"X-Api-Key": "MANUT_MCP_5"}}));
        assert_eq!(c.config["mcp_servers.shop-oauth"], json!({"url": "https://mcp.shop.example/mcp", "bearer_token_env_var": "MANUT_MCP_6"}));
        assert_eq!(c.config["mcp_servers.plain"], json!({"command": "/usr/local/bin/shop-mcp", "args": [], "cwd": run}));
        // and each of the app's names is set to nothing for the commands Codex's agent runs
        for var in &vars {
            assert_eq!(c.config[&format!("shell_environment_policy.set.{var}")], json!(""), "{var}");
        }
        assert_eq!(c.config.len(), 5 + 4);
        assert_eq!(format!("{c:?}"), "ForCodex(9 settings, 4 values)");
        assert!(c.left.is_empty());
    }

    /// The list can hold more values than Codex could be started with (16 of 8 KiB for each server). The servers whose values fit
    /// go in, in the list's order; one that would take Codex's environment past its room is not handed at all, neither its
    /// settings nor any of its values, and is named; and a short one after it still goes in.
    #[test]
    fn a_codex_chat_is_handed_only_the_servers_whose_values_fit_in_its_environment_and_names_the_rest() {
        let home = crate::lane::tests::tmp("mcpsrv-codex-room");
        let full = |name: &str, fill: char| Handed {
            name: name.into(),
            how: How::Program {
                program: "/usr/local/bin/shop-mcp".into(),
                args: Vec::new(),
                env: (0..MAX_SECRETS).map(|i| (format!("K{i}"), Zeroizing::new(fill.to_string().repeat(MAX_VALUE)))).collect(),
                folder: testing::folder(&home),
            },
        };
        let short = Handed { name: "short".into(), how: How::Address { url: "https://mcp.shop.example/mcp".into(), headers: Vec::new(), bearer: Some(Zeroizing::new(TOKEN.into())) } };
        let h = HandOver::of(&home, vec![full("full-a", 'a'), full("full-b", 'b'), full("full-c", 'c'), short]);
        let c = for_codex(&h.for_agent(&[]), &|_| false, CODEX_ENV_ROOM);
        assert_eq!(c.left, ["full-b", "full-c"]);
        let servers: Vec<&String> = c.config.keys().filter(|k| k.starts_with("mcp_servers.")).collect();
        assert_eq!(servers, ["mcp_servers.full-a", "mcp_servers.short"]);
        // the values of the first and the short one, and nothing of the two left out
        assert_eq!(c.env.len(), MAX_SECRETS + 1);
        assert!(c.env.iter().all(|(_, v)| v.as_str() == TOKEN || v.chars().all(|ch| ch == 'a')), "a value of a server left out was handed");
        assert_eq!(c.env.last().map(|(_, v)| v.as_str()), Some(TOKEN));
        let took: usize = c.env.iter().map(|(k, v)| k.len() + v.len() + 2 + std::mem::size_of::<usize>()).sum();
        assert!(took <= CODEX_ENV_ROOM, "{took}");
        // each value handed is still set to nothing for the commands Codex's agent runs, and none left out is named there
        assert_eq!(c.config.len(), 2 + c.env.len());
        assert!(c.env.iter().all(|(k, _)| c.config.contains_key(&format!("shell_environment_policy.set.{k}"))));
    }

    /// Codex starts with what it inherits from the app and its command line as well as the app's values, all in one `ARG_MAX`.
    /// The values keep their quarter while the rest leaves it; an environment that leaves less gives them only what is left, and
    /// the servers that no longer fit are named; one that leaves nothing hands no server with a value.
    #[test]
    fn a_codex_chat_counts_what_it_inherits_and_its_command_line_before_it_gives_the_values_room() {
        let os = std::ffi::OsStr::new;
        let words = [os("/opt/made-up/bin/codex"), os("app-server")];
        let small = [(os("HOME"), os("/Users/made-up")), (os("PATH"), os("/usr/bin:/bin"))];
        let ptr = std::mem::size_of::<usize>();
        let line = exec_bytes(words, small);
        let each_word: usize = words.iter().map(|w| w.len() + 1 + ptr).sum();
        let each_var: usize = small.iter().map(|(k, v)| k.len() + v.len() + 2 + ptr).sum();
        assert_eq!(line, each_word + each_var);
        // a mebibyte with a small environment: the values keep their 256 KiB
        assert_eq!(codex_room(line, 1 << 20), CODEX_ENV_ROOM);
        // an inherited environment of 900 KiB leaves less than that, and the room is what it leaves
        let big = "x".repeat(900 * 1024);
        let inherited = exec_bytes(words, small.into_iter().chain([(os("BIG_INHERITED"), os(&big))]));
        let room = codex_room(inherited, 1 << 20);
        assert_eq!(room, (1 << 20) - inherited - EXEC_SLACK);
        assert!(room < CODEX_ENV_ROOM);
        // and with that room, the servers that fit go in and the rest are named
        let home = crate::lane::tests::tmp("mcpsrv-codex-inherited");
        let server = |name: &str| Handed {
            name: name.into(),
            how: How::Program {
                program: "/usr/local/bin/shop-mcp".into(),
                args: Vec::new(),
                env: (0..4).map(|i| (format!("K{i}"), Zeroizing::new("v".repeat(MAX_VALUE)))).collect(),
                folder: testing::folder(&home),
            },
        };
        let h = HandOver::of(&home, (0..6).map(|i| server(&format!("s{i}"))).collect());
        let roomy = for_codex(&h.for_agent(&[]), &|_| false, CODEX_ENV_ROOM);
        assert!(roomy.left.is_empty(), "six servers of 32 KiB fit in 256 KiB");
        let squeezed = for_codex(&h.for_agent(&[]), &|_| false, room);
        let took: usize = squeezed.env.iter().map(|(k, v)| k.len() + v.len() + 2 + ptr).sum();
        let one = 4 * (MAX_VALUE + "MANUT_MCP_32".len() + 2 + ptr);
        assert!(took <= room && room - took < one, "as many as fit: {took} of {room}");
        let kept = 6 - squeezed.left.len();
        assert!(kept > 0 && kept < 6, "{:?}", squeezed.left);
        assert_eq!(squeezed.left, (kept..6).map(|i| format!("s{i}")).collect::<Vec<_>>(), "the first ones go, in the list's order");
        // an environment that already fills `ARG_MAX` leaves no room, and no server with a value goes
        assert_eq!(codex_room(1 << 20, 1 << 20), 0);
        assert_eq!(for_codex(&h.for_agent(&[]), &|_| false, 0).left.len(), 6);
    }

    /// The script Codex starts a program through, run for real: the program gets each value under its own name, none of the
    /// app's names, and its arguments word for word, whatever characters a value or an argument holds.
    #[cfg(unix)]
    #[test]
    fn the_script_codex_starts_a_program_through_gives_it_its_values_by_their_own_names_and_nothing_more() {
        use std::os::unix::fs::PermissionsExt;
        let home = crate::lane::tests::tmp("mcpsrv-wrapper");
        let stub = home.join("stub server");
        std::fs::write(&stub, "#!/bin/sh\nenv | LC_ALL=C sort\necho ---\nfor a in \"$@\"; do printf '[%s]\\n' \"$a\"; done\n").unwrap();
        std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o755)).unwrap();
        let odd = "with \"quotes\" 'and' $HOME `id` $(id) \\ and; spaces";
        let h = HandOver::of(
            &home,
            vec![Handed {
                name: "stub".into(),
                how: How::Program {
                    program: stub.to_str().unwrap().into(),
                    args: vec!["--flag".into(), "two words".into(), "$HOME".into(), "-c".into(), "${X}".into()],
                    env: vec![("API_KEY".into(), Zeroizing::new(KEY.into())), ("ODD".into(), Zeroizing::new(odd.into()))],
                    folder: home.to_string_lossy().into_owned(),
                },
            }],
        );
        let c = for_codex(&h.for_agent(&[]), &|_| false, CODEX_ENV_ROOM);
        let entry = &c.config["mcp_servers.stub"];
        let words: Vec<String> = entry["args"].as_array().unwrap().iter().map(|w| w.as_str().unwrap().to_string()).collect();
        // as Codex starts it: in the folder `cwd` names, with a few of its own variables and the ones `env_vars` names
        // (codex-rs/rmcp-client/src/utils.rs and stdio_server_launcher.rs)
        let out = std::process::Command::new(entry["command"].as_str().unwrap())
            .args(&words)
            .current_dir(entry["cwd"].as_str().unwrap())
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .envs(c.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .output()
            .unwrap();
        assert!(out.status.success());
        let text = String::from_utf8(out.stdout).unwrap();
        let (env, args) = text.split_once("---\n").unwrap();
        assert!(env.lines().any(|l| l == format!("API_KEY={KEY}")), "{env}");
        assert!(env.lines().any(|l| l == format!("ODD={odd}")), "{env}");
        assert!(!env.contains(CODEX_VAR), "the app's names are gone before the program starts: {env}");
        assert_eq!(args, "[--flag]\n[two words]\n[$HOME]\n[-c]\n[${X}]\n");
    }

    /// UX U05: a valid check leaves the config file byte-identical, makes zero `value`/`put`/`clear` vault calls (using `kept`
    /// only for kept secret rows), does not change the entry's generation, and never creates a lock file or directory.
    #[test]
    fn a_valid_check_touches_neither_the_file_nor_secret_values_nor_the_generation() {
        let f = fixture("check-clean");
        // On a fresh home with no file yet, checking a valid add creates neither the folder nor any file or vault item.
        check(&f.cx, &program("fresh", vec![secret("API_KEY", KEY)])).unwrap();
        assert!(!dir(&f.home).exists(), "check created no folder or lock file");
        assert_eq!((*f.keychain.value_calls.lock().unwrap(), *f.keychain.put_calls.lock().unwrap(), *f.keychain.clear_calls.lock().unwrap()), (0, 0, 0));

        // Save a server with a secret, then snapshot disk bytes, generation, and reset vault call counters.
        save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", KEY)])).unwrap();
        let before_bytes = std::fs::read(file(&f.home)).unwrap();
        let before_gen = entry(&f, "shop-db").generation.clone();
        let edit_draft = change(&f.cx, program("shop-db", vec![secret("SHOP_KEY", "")]));
        *f.keychain.value_calls.lock().unwrap() = 0;
        *f.keychain.put_calls.lock().unwrap() = 0;
        *f.keychain.clear_calls.lock().unwrap() = 0;
        f.keychain.kept_calls.lock().unwrap().clear();

        // Check an edit that keeps its secret, and also check a new address addition.
        check(&f.cx, &edit_draft).unwrap();
        check(&f.cx, &address("shop-api", vec![secret("", TOKEN)], true)).unwrap();

        assert_eq!(std::fs::read(file(&f.home)).unwrap(), before_bytes, "config file is byte-identical");
        assert_eq!(entry(&f, "shop-db").generation, before_gen, "generation did not change");
        assert_eq!(*f.keychain.value_calls.lock().unwrap(), 0, "check must never call vault.value");
        assert_eq!(*f.keychain.put_calls.lock().unwrap(), 0, "check must never call vault.put");
        assert_eq!(*f.keychain.clear_calls.lock().unwrap(), 0, "check must never call vault.clear");
        assert_eq!(*f.keychain.kept_calls.lock().unwrap(), vec!["shop-db/SHOP_KEY".to_string()], "kept row checked via vault.kept only");
    }

    /// UX U05: a table of invalid drafts gets the exact same refusal from `check` as from `save`.
    #[test]
    fn check_returns_the_exact_same_refusal_as_save_for_a_table_of_drafts() {
        let f = fixture("check-parity");
        save(&f.cx, &program("shop-db", vec![secret("SHOP_KEY", KEY)])).unwrap();
        let listed_digest = list(&f.cx).servers[0].digest.clone();
        let mk = |mut d: Draft, f_mut: fn(&mut Draft)| {
            f_mut(&mut d);
            d
        };
        let cases: Vec<(&str, Draft)> = vec![
            ("empty name", program("", vec![])),
            ("bad name chars", program("bad name!", vec![])),
            ("name too long", program(&"a".repeat(MAX_NAME + 1), vec![])),
            ("already listed", program("shop-db", vec![])),
            ("alike listed", program("Shop_DB", vec![])),
            ("reserved name", program("manut-threads", vec![])),
            ("agent name", program("github", vec![])),
            ("edit not listed", Draft { adding: false, digest: String::new(), ..program("nobody", vec![]) }),
            ("edit stale digest", Draft { adding: false, digest: "0".repeat(DIGEST_LEN), ..program("shop-db", vec![]) }),
            ("edit kind fixed", Draft { adding: false, digest: listed_digest.clone(), ..address("shop-db", vec![], false) }),
            ("empty program", mk(program("p1", vec![]), |d| d.program = String::new())),
            ("relative program", mk(program("p2", vec![]), |d| d.program = "./server".into())),
            ("program reference", mk(program("p3", vec![]), |d| d.program = "/usr/bin/${FOO}".into())),
            ("program not found", mk(program("p4", vec![]), |d| d.program = "not-installed-program".into())),
            ("empty arg line", mk(program("p5", vec![]), |d| d.args = vec!["ok".into(), String::new()])),
            ("arg reference", mk(program("p6", vec![]), |d| d.args = vec!["--key=${SECRET}".into()])),
            ("too many args", mk(program("p7", vec![]), |d| d.args = vec!["x".into(); MAX_ARGS + 1])),
            ("empty address", mk(address("a1", vec![], false), |d| d.address = String::new())),
            ("bad address scheme", mk(address("a2", vec![], false), |d| d.address = "ftp://mcp.example/sse".into())),
            ("plain http off host", mk(address("a3", vec![], false), |d| d.address = "http://mcp.example/sse".into())),
            ("bad address userinfo", mk(address("a4", vec![], false), |d| d.address = "https://user:pass@mcp.example/sse".into())),
            ("bearer on program", mk(program("s1", vec![secret("A", KEY)]), |d| d.bearer = true)),
            ("bearer count zero", address("s2", vec![], true)),
            ("bad env name", program("s3", vec![secret("2BAD", KEY)])),
            ("bad header name", address("s4", vec![secret("Bad Header", KEY)], false)),
            ("duplicate header", address("s5", vec![secret("X-Key", KEY), secret("x-key", KEY_2)], false)),
            ("reserved header bearer", address("s6", vec![secret("Bearer", KEY)], false)),
            ("new secret missing value", program("s7", vec![secret("NEW_KEY", "")])),
            ("secret value control char", program("s8", vec![secret("A", "line\nbreak")])),
            ("secret value reference", program("s9", vec![secret("A", "${ENV_KEY}")])),
            ("bad bearer token", address("s10", vec![secret("", "bad token;")], true)),
            ("edit new secret missing", Draft { adding: false, digest: listed_digest, ..program("shop-db", vec![secret("SHOP_KEY", ""), secret("EXTRA", "")]) }),
        ];
        for (label, draft) in &cases {
            let from_check = check(&f.cx, draft).expect_err(label);
            let from_save = save(&f.cx, draft).expect_err(label);
            assert_eq!(from_check, from_save, "refusal mismatch for {label}");
        }
    }

    /// UX U05: a refusal JSON from `check` never contains a secret value, `user:pass@`, or `?token=` from the draft.
    #[test]
    fn check_refusal_json_never_leaks_secret_userinfo_or_query_token() {
        let f = fixture("check-redact");
        let secret_val = "sk-LIVE-SECRET-998877";
        let userinfo = "user:pass@";
        let query_token = "?token=tok-SECRET-query-55";

        let drafts = [
            // Invalid address with userinfo + query token + secret in header
            Draft {
                adding: true,
                digest: String::new(),
                name: "bad-url".into(),
                kind: Kind::Address,
                program: String::new(),
                args: vec![],
                address: format!("https://{userinfo}mcp.example/sse{query_token}"),
                bearer: false,
                secrets: vec![secret("X-Key", secret_val)],
            },
            // Secret value typed into secret name + secret value in value + query token in address
            Draft {
                adding: true,
                digest: String::new(),
                name: "bad-secret".into(),
                kind: Kind::Address,
                program: String::new(),
                args: vec![],
                address: format!("https://mcp.example/sse{query_token}"),
                bearer: false,
                secrets: vec![secret(&format!("{userinfo}{secret_val}"), secret_val)],
            },
            // Secret value with control char in program secret + userinfo/query in args
            Draft {
                adding: true,
                digest: String::new(),
                name: "bad-val".into(),
                kind: Kind::Program,
                program: "npx".into(),
                args: vec![format!("https://{userinfo}mcp.example{query_token}")],
                address: String::new(),
                bearer: false,
                secrets: vec![secret("API_KEY", &format!("{secret_val}\n"))],
            },
        ];
        for draft in &drafts {
            let err = check(&f.cx, draft).expect_err("expected refusal");
            let json = serde_json::to_string(&err).unwrap();
            assert!(!json.contains(secret_val), "secret leaked in {json}");
            assert!(!json.contains(userinfo), "userinfo leaked in {json}");
            assert!(!json.contains(query_token), "query token leaked in {json}");
        }
    }

    /// UX U05: a caller that is not the main window is refused, and both `mcp_servers_check` and `mcp_servers_save` enforce
    /// `check_caller` before reading the draft or spawning blocking work.
    #[test]
    fn check_caller_refuses_non_main_windows_and_handlers_enforce_it() {
        assert_eq!(check_caller(crate::MAIN), Ok(()));
        for label in ["secondary", "outpost", "preview", "main-forged", "Main", ""] {
            assert_eq!(check_caller(label), Err(Refusal::failed()), "{label}");
        }
        let lib = include_str!("lib.rs");
        for command in ["async fn mcp_servers_check(", "async fn mcp_servers_save("] {
            let body = &lib[lib.find(command).unwrap_or_else(|| panic!("{command} missing in lib.rs"))..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let guard = body.find("mcp_servers::check_caller(webview.label())?;").unwrap_or_else(|| panic!("{command} does not check caller"));
            let read = body.find("mcp_servers::read_draft").unwrap();
            let spawn = body.find("spawn_blocking").unwrap();
            assert!(guard < read && guard < spawn, "{command} must check caller before read_draft and spawn_blocking");
        }
    }

    /// The real keychain, in a scratch keychain of the test's own that is deleted when it ends (api_link.rs's
    /// `scratch_keychain`): the service and the account of an item, apart from the API's own items, and what each call does.
    /// Named `keychain` so `cargo test -- --skip keychain` leaves these to CI, as the other keychain tests are left.
    #[cfg(target_os = "macos")]
    mod keychain {
        use super::super::mac;
        use crate::api_link::mac as api;
        use crate::api_link::scratch_keychain::scratch;

        #[test]
        fn keeps_each_secret_under_its_own_service_and_account_apart_from_the_apis_items() {
            let s = scratch("mcp-servers");
            assert_eq!(mac::kept(&s.keychain, "shop-db/SHOP_KEY"), Ok(false));
            assert!(mac::value(&s.keychain, "shop-db/SHOP_KEY").unwrap().is_none(), "no item, no value");
            mac::put(&s.keychain, "shop-db/SHOP_KEY", "made-up-value-1").unwrap();
            // the page's lookup finds the item without its value; a hand-over reads the value
            assert_eq!(mac::kept(&s.keychain, "shop-db/SHOP_KEY"), Ok(true));
            assert_eq!(mac::value(&s.keychain, "shop-db/SHOP_KEY").unwrap().as_deref().map(String::as_str), Some("made-up-value-1"));
            assert_eq!(mac::kept(&s.keychain, "shop-db/OTHER"), Ok(false), "another account of the service is another item");
            // the item is under the MCP service: the API's service has none of that account, and its own session item is another
            assert!(api::read_item(&s.keychain, "shop-db/SHOP_KEY").unwrap().is_none());
            assert_eq!(api::read_in(&s.keychain, super::super::SERVICE, "shop-db/SHOP_KEY").unwrap().as_deref().map(String::as_str), Some("made-up-value-1"));
            api::write_item(&s.keychain, "session", "the session").unwrap();
            assert_eq!(mac::kept(&s.keychain, "session"), Ok(false));
            // a new value replaces the old, and clearing takes one item and nothing else
            mac::put(&s.keychain, "shop-db/SHOP_KEY", "made-up-value-2").unwrap();
            mac::put(&s.keychain, "shop-db/OTHER", "made-up-value-3").unwrap();
            assert_eq!(api::read_in(&s.keychain, super::super::SERVICE, "shop-db/SHOP_KEY").unwrap().as_deref().map(String::as_str), Some("made-up-value-2"));
            mac::clear(&s.keychain, "shop-db/SHOP_KEY").unwrap();
            assert_eq!(mac::kept(&s.keychain, "shop-db/SHOP_KEY"), Ok(false));
            assert_eq!(mac::kept(&s.keychain, "shop-db/OTHER"), Ok(true));
            assert_eq!(api::read_item(&s.keychain, "session").unwrap().as_deref().map(String::as_str), Some("the session"));
            // clearing what is not there is not an error
            mac::clear(&s.keychain, "shop-db/SHOP_KEY").unwrap();
        }
    }
}
