//! What keeps running: the commands this app's own terminals and chats started and that still run, and the previews of its
//! lanes, each with how long it has run and the ports it listens on, and Stop (docs/code-editor.md, "Watching it run"; the
//! page is src/running/).
//!
//! Which processes are the app's own is settled in one place: [`Sessions::roots`], [`ChatSessions::roots`] and
//! [`Previews::roots`], the program of each session and each preview this app started. Everything here walks down from those programs, through the processes they
//! started, and reads nothing else. A Stop names a command by its session, its process id and when it started, and the
//! shell finds that process under that session again before it signals anything, so a number the page made up, a
//! process that took a finished one's number, or the session's own shell is never touched. A process's environment is
//! never kept or sent (macOS hands it over together with the arguments, and the reader steps past it), and no command
//! line leaves the shell for a process outside those trees.
//!
//! One read goes past those trees: [`listening_on`], for the preview window's gate (item 108m), finds the TCP sockets
//! listening on one port on this computer that a read can find (on Linux every one, and on macOS every one in a descriptor
//! table of a process this user runs), so the gate can tell when another program holds the very address a preview is
//! loaded at. It reads each socket's address, port and the kernel's name for it, and nothing else of any process. A socket
//! kept out of every descriptor table is not in it; the gate's bind at the loaded address finds that one
//! (`preview_view::taken_at`).
//!
//! What counts as a command: under a login shell (a Shell terminal), whatever its person ran from it; under an agent (a
//! chat, or a terminal running one), only what the agent ran through its own shell (`sh -c …`). The agent's other
//! children, the MCP servers it keeps for the whole session, a language server, a helper, are not commands, and listing
//! them with a Stop would make a list nobody trusts.
//!
//! The walk is pure ([`commands`], [`to_stop`]) over the [`Procs`] it is given, so most of it is tested with a table of
//! processes the test writes. [`System`] is the real one: macOS reads with libproc, Linux with `/proc`, with no shelling
//! out. Windows has no such reader yet, so the page is told `unsupported` and draws nothing.
#![cfg_attr(not(unix), allow(dead_code))]

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::path::PathBuf;
use std::time::Instant;

use serde::Serialize;

use crate::agent_chat::ChatSessions;
use crate::preview::Previews;
use crate::sessions::Sessions;

/// How deep a tree is walked, how many processes of one session are looked at, how many commands one session lists and
/// how much of a command line is sent: a runaway tree (a fork bomb, a build that starts thousands) costs a bounded look.
const MAX_DEPTH: usize = 12;
const MAX_PROCS: usize = 400;
const MAX_ROWS: usize = 40;
const MAX_ARGS: usize = 64;
const MAX_ARG_CHARS: usize = 4_096;

/// A command has this long to end after the polite signal before it is killed.
#[cfg(unix)]
const GRACE: std::time::Duration = std::time::Duration::from_secs(3);

/// What kind of session a command belongs to: a terminal (the shell's pty), a chat (an agent on pipes), or a lane's preview
/// (preview.rs: the project's dev server, which is itself the command). The same words the page uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Pty,
    Chat,
    Preview,
}

impl Kind {
    pub fn parse(word: &str) -> Option<Kind> {
        match word {
            "pty" => Some(Kind::Pty),
            "chat" => Some(Kind::Chat),
            "preview" => Some(Kind::Preview),
            _ => None,
        }
    }
}

/// The program of one session this app started: where the walk starts, and the folder the session started in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub kind: Kind,
    pub session: u32,
    pub pid: u32,
    pub folder: PathBuf,
    /// Captured while the child is still owned, before a reaper can free its pid for another process.
    pub started: Option<u64>,
}

/// Every session of this app that has a program running now, and every preview.
#[cfg_attr(not(unix), allow(dead_code))]
pub fn roots_of(sessions: &Sessions, chats: &ChatSessions, previews: &Previews) -> Vec<Root> {
    let ptys = sessions.roots().into_iter().map(|(session, pid, folder, started)| Root { kind: Kind::Pty, session, pid, folder, started });
    let chat = chats.roots().into_iter().map(|(session, pid, folder, started)| Root { kind: Kind::Chat, session, pid, folder, started });
    let shown = previews.roots().into_iter().map(|(session, pid, folder, started)| Root { kind: Kind::Preview, session, pid, folder, started });
    ptys.chain(chat).chain(shown).collect()
}

/// What the system says of one process. `argv` is as the system holds it (the program first); it is empty when the
/// system would not say.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Info {
    pub exe: String,
    pub argv: Vec<String>,
    /// When it started, ms since the epoch.
    pub started: Option<u64>,
}

/// One listening TCP socket: the address it is bound to, its port, and the kernel's own name for the socket. The address is
/// what tells a preview on `::1` from another program on `127.0.0.1` with the same port, which a port number alone cannot
/// (item 108l). The name tells a preview's own socket from another program's on the very same address and port (item
/// 108m): on Linux the socket's inode, and on macOS the handle `proc_pidfdinfo` gives it (`soi_so`, a keyed hash of where
/// the kernel keeps the socket), which is the same whichever process is asked about it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Listener {
    pub addr: IpAddr,
    pub port: u16,
    pub socket: u64,
}

/// The processes of this computer, as far as the walk reads them.
pub trait Procs {
    /// The processes whose parent is `pid`.
    fn children(&self, pid: u32) -> Vec<u32>;
    /// `None` when there is no such process (any more), or the system would not say what it is.
    fn info(&self, pid: u32) -> Option<Info>;
    /// The TCP sockets `pid` itself is listening on, each with the address it is bound to.
    fn listeners(&self, pid: u32) -> Vec<Listener>;
    /// The TCP ports `pid` itself is listening on.
    fn ports(&self, pid: u32) -> Vec<u16> {
        self.listeners(pid).into_iter().map(|l| l.port).collect()
    }
    /// Only the metrics sampler calls this, after checking the attributed process's identity again.
    fn counters(&self, _pid: u32) -> Option<Counters> { None }
    /// Every process this user can see, or none where the reader cannot list them. Only [`detached`] calls it, to find a
    /// command that left its parent (item 270); everything else walks down from a session's program.
    fn all(&self) -> Vec<u32> { Vec::new() }
    /// The process group and the session `pid` belongs to; `None` when it is gone or the system would not say.
    fn groups(&self, _pid: u32) -> Option<Groups> { None }
}

/// The process group and session of one process (`getpgid`, `getsid`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Groups {
    pub pgid: u32,
    pub sid: u32,
}

/// Read once while a newly spawned child cannot yet have been reaped. This identity travels with its session root.
pub fn process_start(pid: u32) -> Option<u64> {
    #[cfg(unix)]
    return system::started(pid);
    #[cfg(not(unix))]
    { let _ = pid; None }
}

/// Cumulative CPU in nanoseconds and memory in bytes, before a percentage is calculated.
#[derive(Debug, Clone, Copy)]
pub struct Counters {
    pub memory_bytes: u64,
    pub cpu_ns: u64,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub memory_bytes: u64,
    /// One fully occupied core is 100%; the first read has no percentage yet.
    pub cpu_percent: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct ResourceRow {
    pub kind: Kind,
    pub session: u32,
    pub folder: String,
    pub pid: u32,
    pub started: Option<u64>,
    pub usage: Option<Usage>,
}

#[derive(Debug, Default, Serialize)]
pub struct ResourceSnapshot {
    pub app: Option<Usage>,
    pub sessions: Vec<ResourceRow>,
    pub commands: Vec<ResourceRow>,
}

/// Holds only the previous on-demand sample. There is no thread or timer in the shell.
#[derive(Default)]
pub struct ResourceMeter {
    previous: HashMap<(u32, u64), (u64, Instant)>,
}

impl ResourceMeter {
    pub fn read(&mut self, roots: &[Root], reset: bool) -> Result<ResourceSnapshot, String> {
        if reset { self.previous.clear(); }
        #[cfg(unix)]
        return Ok(self.sample(&system::System::new(), roots, std::process::id(), Instant::now()));
        #[cfg(not(unix))]
        { let _ = roots; Err("unsupported".into()) }
    }

    fn sample(&mut self, os: &dyn Procs, roots: &[Root], app: u32, at: Instant) -> ResourceSnapshot {
        let mut sessions = Vec::new();
        let mut commands = Vec::new();
        for root in roots {
            let Some(info) = os.info(root.pid) else { continue };
            if root.started.is_none() || info.started != root.started { continue; }
            let session = resource_tree(os, root, root.pid, &info);
            let listed = if root.kind == Kind::Preview { vec![(root.pid, info)] } else { command_roots(os, root.pid) };
            let children: Vec<_> = listed.into_iter().map(|(pid, info)| resource_tree(os, root, pid, &info)).collect();
            // A root replaced during the walk must not authorise any of the replacement's descendants either.
            if !os.info(root.pid).is_some_and(|now| now.started == root.started) { continue; }
            sessions.push(session);
            commands.extend(children);
        }
        let own = os.info(app).map(|i| (app, i));
        let mut sampled = HashMap::new();
        let mut next = HashMap::new();
        for (pid, info) in sessions.iter().chain(&commands).flat_map(|(_, tree)| tree).chain(own.iter()) {
            // A preview and a session, or a command and its session, can name the same process. Read it only once.
            if sampled.contains_key(pid) { continue; }
            let value = checked_counters(os, *pid, info).map(|c| {
                let key = (*pid, info.started.unwrap());
                let cpu_percent = self.previous.get(&key).and_then(|(cpu, then)| {
                    let seconds = at.checked_duration_since(*then)?.as_secs_f64();
                    (seconds > 0.0).then(|| c.cpu_ns.checked_sub(*cpu).map(|ns| ns as f64 / 1e9 / seconds * 100.0)).flatten()
                });
                next.insert(key, (c.cpu_ns, at));
                Usage { memory_bytes: c.memory_bytes, cpu_percent }
            });
            sampled.insert(*pid, value);
        }
        self.previous = next;
        let finish = |groups: Vec<(ResourceRow, Vec<(u32, Info)>)>| groups.into_iter().map(|(mut row, tree)| {
            row.usage = tree.iter().try_fold(Usage { memory_bytes: 0, cpu_percent: Some(0.0) }, |total, (pid, _)| {
                let value = sampled.get(pid).copied().flatten()?;
                Some(Usage { memory_bytes: total.memory_bytes.checked_add(value.memory_bytes)?, cpu_percent: total.cpu_percent.zip(value.cpu_percent).map(|(a, b)| a + b) })
            }).filter(|_| !tree.is_empty());
            row
        }).collect();
        ResourceSnapshot { app: sampled.get(&app).copied().flatten(), sessions: finish(sessions), commands: finish(commands) }
    }
}

/// A reused pid must be refused before its counters are read, just as before a signal.
fn checked_counters(os: &dyn Procs, pid: u32, then: &Info) -> Option<Counters> {
    if then.started.is_none() || !same(os, pid, then) { return None; }
    let value = os.counters(pid)?;
    // Refuse a process that ended or changed during the system call as well.
    same(os, pid, then).then_some(value)
}

/// A session's listeners, without arguments or process ids crossing into the lane rows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortRow {
    pub kind: Kind,
    pub session: u32,
    pub folder: String,
    pub ports: Vec<u16>,
    /// Where each of those ports listens, for the shell's own gates (the preview window loads the address a preview
    /// listens on, not a name). The page is sent the ports as before and never these.
    #[serde(skip)]
    pub listeners: Vec<Listener>,
    pub config: Option<String>,
    pub url: Option<String>,
}

/// The shell chooses every root. The page cannot nominate a process or a port to inspect.
pub fn lane_ports(home: &std::path::Path, roots: &[Root]) -> Result<Vec<PortRow>, String> {
    #[cfg(unix)]
    return Ok(session_ports(&system::System::new(), &lane_roots(home, roots)));
    #[cfg(not(unix))]
    { let _ = (home, roots); Err("unsupported".into()) }
}

/// Every TCP socket listening on `port` on this computer that a read can find, each with the kernel's name for it: what the
/// preview window's gate reads to learn whether another program holds the address a preview is loaded at (item 108m). It
/// runs on the thread that asks, which the gate keeps off the main one. `Err` is a read that could not be made whole (a
/// process this user runs that would not be read, a list that may have been cut short, more than the bounds), which the
/// gate takes as a refusal and never as "nobody else".
///
/// Linux lists every socket on the machine in `/proc/net/tcp` and `tcp6`. macOS has such a list too
/// (`net.inet.tcp.pcblist_n`, which `netstat` reads), but on macOS 27 it gives a program without Apple's private
/// `com.apple.private.network.statistics` entitlement its own sockets only, so it could never show another program's. So
/// on macOS every process this user runs is read, as the previews' own are: only this user's programs and root's can take
/// an address and port a socket of this user's already covers (XNU's `in_pcbbind` and `in6_pcbbind` refuse any other user
/// one on which a wildcard lookup finds a different user's socket), and root can do anything here anyway. What that read
/// cannot see is a socket in no descriptor table it reads: one a program of this user's keeps as a Mach fileport, one inside
/// an SCM_RIGHTS message nobody has received, one handed to a setuid program it started. The gate finds such a socket on the
/// loaded address by binding there (`preview_view::taken_at`), which no hiding place escapes.
pub fn listening_on(port: u16) -> Result<Vec<Listener>, String> {
    #[cfg(unix)]
    return system::listening_on(port);
    #[cfg(not(unix))]
    { let _ = port; Err("unsupported".into()) }
}

/// Whether the socket `fd` of this process has another holder: another descriptor, in this process or another (a program
/// started while the descriptor could still be inherited), a fileport, or a message in flight. macOS reports it for a
/// file whose references number more than one (`PROC_FP_SHARED`). The preview gate's probe asks it of each socket it makes
/// before it binds one (`preview_view::lone_socket`). `Err` is a read that failed.
#[cfg(target_os = "macos")]
pub fn socket_shared(fd: i32) -> Result<bool, String> {
    system::socket_shared(fd)
}

fn lane_roots(home: &std::path::Path, roots: &[Root]) -> Vec<Root> {
    roots.iter().filter_map(|root| {
        let folder = crate::preview::lane_folder(home, &root.folder).ok()?;
        Some(Root { folder, ..root.clone() })
    }).collect()
}

/// Capture identities before the reads, and refuse a replacement both before and after each system call.
fn session_ports(os: &dyn Procs, roots: &[Root]) -> Vec<PortRow> {
    let mut rows = Vec::new();
    let mut configs = HashMap::new();
    for root in roots {
        let Some(info) = os.info(root.pid) else { continue };
        if root.started.is_none() || info.started != root.started { continue; }
        let tree: Vec<_> = subtree(os, root.pid).into_iter().filter_map(|pid| {
            if pid == root.pid { Some((pid, info.clone())) } else { os.info(pid).map(|i| (pid, i)) }
        }).collect();
        if !same(os, root.pid, &info) { continue; }
        let mut listeners: Vec<_> = tree.iter().flat_map(|(pid, then)| checked_listeners(os, *pid, then)).collect();
        if !same(os, root.pid, &info) { continue; }
        listeners.retain(|l| l.port != 0);
        listeners.sort_unstable();
        listeners.dedup();
        // The ports are read from the same listeners, so the two lists can never disagree about what listens.
        let mut ports: Vec<u16> = listeners.iter().map(|l| l.port).collect();
        ports.sort_unstable();
        ports.dedup();
        let config = configs.entry(root.folder.clone()).or_insert_with(|| port_config(&root.folder)).clone();
        rows.push(PortRow { kind: root.kind, session: root.session, folder: root.folder.to_string_lossy().into_owned(), ports, listeners, config, url: None });
    }
    let urls: Vec<_> = rows.iter().map(|r| if r.kind == Kind::Preview { preview_port_url(&rows, r.session) } else { None }).collect();
    for (row, url) in rows.iter_mut().zip(urls) { row.url = url; }
    rows
}

fn checked_listeners(os: &dyn Procs, pid: u32, then: &Info) -> Vec<Listener> {
    if then.started.is_none() || !same(os, pid, then) { return Vec::new(); }
    let listeners = os.listeners(pid);
    if same(os, pid, then) { listeners } else { Vec::new() }
}

/// Project data is never executed or followed through a file link. Only masked label fields reach the page.
fn port_config(folder: &std::path::Path) -> Option<String> {
    use std::io::Read;
    const MAX: u64 = 64 * 1024;
    let path = folder.join("ports.json");
    let meta = std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX { return None; }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX { return None; }
    let mut text = String::new();
    file.take(MAX + 1).read_to_string(&mut text).ok()?;
    if text.len() as u64 > MAX { return None; }
    let parsed: serde_json::Value = serde_json::from_str(&text).ok()?;
    let entries = parsed.get("ports")?.as_array()?;
    if entries.len() > 256 { return None; }
    let entries: Vec<_> = entries.iter().map(|e| {
        let port = e.get("port").and_then(serde_json::Value::as_u64);
        let label = e.get("label").and_then(serde_json::Value::as_str).and_then(|s| {
            // Refuse invisible controls before masking, so removing them later cannot reveal a disguised key.
            static CONTROLS: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
            if CONTROLS.get_or_init(|| regex::Regex::new(r"[\p{Cc}\p{Cf}]").unwrap()).is_match(s) { return None; }
            // Mask before shortening, so clipping cannot turn a key into an unrecognised fragment.
            Some(crate::tasks::mask_secrets(s).chars().take(120).collect::<String>())
        });
        serde_json::json!({ "port": port, "label": label })
    }).collect();
    Some(serde_json::json!({ "ports": entries }).to_string())
}

/// Only a preview's own tree can supply an address when its output printed none.
fn preview_port_url(rows: &[PortRow], session: u32) -> Option<String> {
    let row = rows.iter().find(|r| r.kind == Kind::Preview && r.session == session)?;
    Some(format!("http://localhost:{}/", row.ports.first()?))
}

fn resource_tree(os: &dyn Procs, root: &Root, pid: u32, info: &Info) -> (ResourceRow, Vec<(u32, Info)>) {
    let row = ResourceRow { kind: root.kind, session: root.session, folder: root.folder.to_string_lossy().into_owned(), pid, started: info.started, usage: None };
    let tree = subtree(os, pid).into_iter().filter_map(|p| if p == pid { Some((p, info.clone())) } else { os.info(p).map(|i| (p, i)) }).collect();
    (row, tree)
}

/// One command that still runs: the page's `RunningRow` (src/running/model.ts), field for field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Row {
    pub kind: Kind,
    pub session: u32,
    pub folder: String,
    pub pid: u32,
    pub started: Option<u64>,
    pub argv: Vec<String>,
    /// The ports it, or any process it started, listens on, lowest first.
    pub ports: Vec<u16>,
}

// ---------------------------------------------------------------------------------------------
// What is a command
// ---------------------------------------------------------------------------------------------

const SHELLS: [&str; 10] = ["sh", "bash", "zsh", "dash", "ksh", "mksh", "ash", "fish", "csh", "tcsh"];

fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

fn is_shell(info: &Info) -> bool {
    SHELLS.contains(&file_name(&info.exe))
}

/// What a shell's own arguments say it does.
#[derive(Debug, PartialEq, Eq)]
enum Use {
    /// `-c <script>`, `-lc <script>`: a command run for someone else.
    Command,
    /// It was given a file: a program like any other.
    Script,
    /// Only options: a login shell, or a shell the person started inside one.
    Interactive,
}

/// How a shell is used, by its arguments after its own name. A cluster of letters with a `c` in it (`-c`, `-lc`, `-ic`)
/// is a command; the first word that is no option is a script; `-o` and `+o` take the option's name with them.
fn shell_use(argv: &[String]) -> Use {
    let mut i = 1;
    while i < argv.len() {
        let a = argv[i].as_str();
        let cluster = a.len() > 1 && a.starts_with('-') && !a.starts_with("--") && a[1..].chars().all(|c| c.is_ascii_alphabetic());
        if cluster && a.contains('c') {
            return Use::Command;
        }
        if !a.starts_with('-') && !a.starts_with('+') {
            return Use::Script;
        }
        if a == "-o" || a == "+o" {
            i += 1;
        }
        i += 1;
    }
    Use::Interactive
}

#[derive(Debug, PartialEq, Eq)]
enum Class {
    /// A shell a person types into: its children are what they ran.
    Launcher,
    /// A shell given a command to run: it is the command's own.
    Wrapper,
    /// A coding agent's CLI (`fg.rs` knows them): its children are its helpers, and what it ran through its own shell.
    Agent,
    /// Anything else.
    Program,
}

fn classify(info: &Info) -> Class {
    if is_shell(info) {
        return match shell_use(&info.argv) {
            Use::Command => Class::Wrapper,
            Use::Script => Class::Program,
            Use::Interactive => Class::Launcher,
        };
    }
    let argv: Vec<&str> = info.argv.iter().map(String::as_str).collect();
    let real = |p: &str| std::fs::canonicalize(p).ok().map(|r| r.to_string_lossy().into_owned());
    if crate::fg::agent_for_process(&info.exe, &argv, real).is_some() { Class::Agent } else { Class::Program }
}

/// Which children of a process are commands.
#[derive(Clone, Copy)]
enum Under {
    /// A login shell, or a shell inside one: any program its person ran.
    Shell,
    /// An agent: only a shell it gave a command to.
    Agent,
}

/// The commands under `pid`, each with what the system says of it: the processes that are the command's own, not what
/// they started (that belongs to the command).
fn walk(os: &dyn Procs, pid: u32, under: Under, depth: usize, seen: &mut HashSet<u32>, budget: &mut usize, out: &mut Vec<(u32, Info)>) {
    if depth >= MAX_DEPTH {
        return;
    }
    for child in os.children(pid) {
        if *budget == 0 {
            return;
        }
        if !seen.insert(child) {
            continue;
        }
        *budget -= 1;
        let Some(info) = os.info(child) else { continue };
        match (classify(&info), under) {
            (Class::Launcher, _) => walk(os, child, Under::Shell, depth + 1, seen, budget, out),
            (Class::Agent, _) => walk(os, child, Under::Agent, depth + 1, seen, budget, out),
            (Class::Wrapper, _) | (Class::Program, Under::Shell) => out.push((child, info)),
            (Class::Program, Under::Agent) => {}
        }
    }
}

/// The commands under one session's program. A session whose program is itself a shell (a Shell terminal) is walked as a
/// shell; any other program is an agent.
fn command_roots(os: &dyn Procs, root: u32) -> Vec<(u32, Info)> {
    let Some(info) = os.info(root) else { return Vec::new() };
    let under = if is_shell(&info) { Under::Shell } else { Under::Agent };
    let mut out = Vec::new();
    let mut seen = HashSet::from([root]);
    let mut budget = MAX_PROCS;
    walk(os, root, under, 0, &mut seen, &mut budget, &mut out);
    if matches!(under, Under::Shell) {
        out.extend(detached(os, root));
    }
    out.truncate(MAX_ROWS);
    out
}

/// The commands of a terminal that left their parent for good (item 270): a program its person started with `nohup … &`
/// or a double fork is adopted by the system's first process, so a walk down from the shell never finds it, but it keeps the
/// process group or the session the shell gave it. Only a terminal's shell that leads its own session (a pty's does) is
/// asked, and only a process that kept that group or session and is no longer under the shell counts, so an agent's helpers,
/// which no person ran, and a chat's program, which shares the app's own group, are never read this way. A process that
/// started a new session (`setsid`, a real daemon) is out of reach by either, and is said so in the docs. Of the
/// processes found only the top of each tree is a command, as in a walk: what it started belongs to it.
fn detached(os: &dyn Procs, root: u32) -> Vec<(u32, Info)> {
    let leads = os.groups(root).is_some_and(|g| g.sid == root);
    if !leads {
        return Vec::new();
    }
    let me = std::process::id();
    let inside: HashSet<u32> = subtree(os, root).into_iter().collect();
    let kept: Vec<u32> = os
        .all()
        .into_iter()
        .take(MAX_PROCS * 10)
        .filter(|p| *p != me && !inside.contains(p))
        .filter(|p| os.groups(*p).is_some_and(|g| g.sid == root || g.pgid == root))
        .collect();
    // what a kept process started is its own: only a process no other kept one started is a command
    let below: HashSet<u32> = kept.iter().flat_map(|p| subtree(os, *p).into_iter().skip(1)).collect();
    let mut found = Vec::new();
    for pid in kept.into_iter().filter(|p| !below.contains(p)) {
        let Some(info) = os.info(pid) else { continue };
        // a shell that waits for its person is no command, but what it ran is, as under the terminal's own shell
        if classify(&info) == Class::Launcher {
            let mut seen = HashSet::from([pid]);
            let mut budget = MAX_PROCS;
            walk(os, pid, Under::Shell, 1, &mut seen, &mut budget, &mut found);
        } else {
            found.push((pid, info));
        }
    }
    found.sort_by_key(|(pid, info)| (info.started, *pid));
    found
}

/// `pid` and every process it started, the command's own first and each parent before its children. Bounded as the walk is.
fn subtree(os: &dyn Procs, pid: u32) -> Vec<u32> {
    let mut all = vec![pid];
    let mut seen = HashSet::from([pid]);
    let mut at = 0;
    while at < all.len() && all.len() < MAX_PROCS {
        for c in os.children(all[at]) {
            if all.len() < MAX_PROCS && seen.insert(c) {
                all.push(c);
            }
        }
        at += 1;
    }
    all
}

/// The ports a command listens on: its own and those of everything it started, lowest first, each once. A dev server is
/// usually a grandchild (`pnpm` starts `sh`, which starts `node`), so the port is the tree's.
fn tree_ports(os: &dyn Procs, pid: u32) -> Vec<u16> {
    let mut ports: Vec<u16> = subtree(os, pid).into_iter().flat_map(|p| os.ports(p)).collect();
    ports.sort_unstable();
    ports.dedup();
    ports
}

/// A command line as far as the page takes it.
fn capped(argv: Vec<String>) -> Vec<String> {
    argv.into_iter().take(MAX_ARGS).map(|a| if a.chars().count() > MAX_ARG_CHARS { a.chars().take(MAX_ARG_CHARS).collect() } else { a }).collect()
}

/// Every command still running under `roots`. A preview's program is itself the command (`pnpm run dev`), listed with the
/// ports of everything it started, read as they are now.
pub fn commands(os: &dyn Procs, roots: &[Root]) -> Vec<Row> {
    let mut rows = Vec::new();
    for root in roots {
        if root.kind == Kind::Preview {
            if let Some(info) = os.info(root.pid) {
                rows.push(Row {
                    kind: root.kind,
                    session: root.session,
                    folder: root.folder.to_string_lossy().into_owned(),
                    pid: root.pid,
                    started: info.started,
                    argv: capped(info.argv),
                    ports: tree_ports(os, root.pid),
                });
            }
            continue;
        }
        for (pid, info) in command_roots(os, root.pid) {
            rows.push(Row {
                kind: root.kind,
                session: root.session,
                folder: root.folder.to_string_lossy().into_owned(),
                pid,
                started: info.started,
                argv: capped(info.argv),
                ports: tree_ports(os, pid),
            });
        }
    }
    rows
}

// ---------------------------------------------------------------------------------------------
// Stop
// ---------------------------------------------------------------------------------------------

/// Which command to stop: the page's `RunningTarget`. The start time is what tells it from another process that took
/// its number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Target {
    pub kind: Kind,
    pub session: u32,
    pub pid: u32,
    pub started: Option<u64>,
}

/// The command `t` names, and everything it started, as they are now: `None` unless it is a command of that session still
/// running with that start time. Only a command is accepted, never a session's own program or a process deeper in a
/// command's tree, so a Stop can end nothing a list did not show. The app's own process is left out whatever the table says.
pub fn to_stop(os: &dyn Procs, roots: &[Root], t: &Target) -> Option<Vec<(u32, Info)>> {
    let root = roots.iter().find(|r| r.kind == t.kind && r.session == t.session)?;
    command_roots(os, root.pid).into_iter().find(|(pid, info)| *pid == t.pid && info.started == t.started)?;
    let me = std::process::id();
    Some(subtree(os, t.pid).into_iter().filter(|p| *p != me).filter_map(|p| os.info(p).map(|i| (p, i))).collect())
}

/// The process listed then is still the one at `pid`: a finished process's number can belong to another by now.
fn same(os: &dyn Procs, pid: u32, then: &Info) -> bool {
    os.info(pid).is_some_and(|now| now.started == then.started && now.exe == then.exe)
}

// ---------------------------------------------------------------------------------------------
// The two commands of the shell
// ---------------------------------------------------------------------------------------------

/// Every command this app's sessions started that still runs. `Err("unsupported")` where there is no reader (Windows):
/// the page then draws nothing.
pub fn list(roots: &[Root]) -> Result<Vec<Row>, String> {
    #[cfg(unix)]
    return Ok(commands(&system::System::new(), roots));
    #[cfg(not(unix))]
    {
        let _ = roots;
        Err("unsupported".into())
    }
}

/// Stop a command and what it started: `Ok("stopping")` once the polite signal (SIGTERM) is sent to each of them, top
/// down so a supervisor that would start its worker again hears first; whatever still runs after [`GRACE`] is killed. `Ok("gone")`
/// when it is not there to stop: it ended already, or it is no command of that session.
pub fn stop(roots: &[Root], t: &Target) -> Result<&'static str, String> {
    #[cfg(unix)]
    return Ok(system::stop_in(&system::System::new(), roots, t, GRACE));
    #[cfg(not(unix))]
    {
        let _ = (roots, t);
        Err("unsupported".into())
    }
}

// ---------------------------------------------------------------------------------------------
// The real processes (unix)
// ---------------------------------------------------------------------------------------------

#[cfg(unix)]
mod system {
    use std::collections::HashSet;
    use std::thread;
    use std::time::{Duration, Instant};

    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

    use super::{same, to_stop, Counters, Groups, Info, Listener, Procs, Root, Target};

    /// An IPv4 address an IPv6 socket carries in its mapped form (`::ffff:127.0.0.1`) is that IPv4 address: one program
    /// listens on it, whichever family the system names it by, and the gate compares addresses by value.
    pub(super) fn canonical(addr: IpAddr) -> IpAddr {
        match addr {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(IpAddr::V6(v6), IpAddr::V4),
            v4 => v4,
        }
    }

    /// How many children of one process are read.
    #[cfg(target_os = "macos")]
    const MAX_CHILDREN: usize = 256;

    /// Reads the processes of this computer. One is made for each look, so what it caches (Linux: who is whose child) is
    /// never older than the look.
    pub struct System {
        #[cfg(not(target_os = "macos"))]
        kids: std::cell::OnceCell<std::collections::HashMap<u32, Vec<u32>>>,
    }

    impl System {
        pub fn new() -> System {
            System {
                #[cfg(not(target_os = "macos"))]
                kids: std::cell::OnceCell::new(),
            }
        }
    }

    pub(super) fn started(pid: u32) -> Option<u64> {
        #[cfg(target_os = "macos")]
        return macos::started(pid);
        #[cfg(not(target_os = "macos"))]
        return linux::started(pid);
    }

    pub(super) fn listening_on(port: u16) -> Result<Vec<Listener>, String> {
        #[cfg(target_os = "macos")]
        return macos::listening_on(port);
        #[cfg(not(target_os = "macos"))]
        return linux::listening_on(port);
    }

    #[cfg(target_os = "macos")]
    pub(super) fn socket_shared(fd: i32) -> Result<bool, String> {
        macos::socket_shared(fd)
    }

    /// The most processes, and socket descriptors in all of them, one read of every listener on macOS looks at. This
    /// Mac's user ran 689 processes holding 1,475 sockets when the read was written, which it read in 3 ms. A read past
    /// either bound is refused whole rather than cut short, so a load test that holds tens of thousands of connections
    /// open keeps the preview window shut while it runs.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) const SCAN_PROCS_MAX: usize = 8_192;
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) const SCAN_SOCKETS_MAX: usize = 32_768;

    /// What the macOS read of every listener asks of the system: the processes this user runs, the socket descriptors of
    /// one, and what one of those listens on. Each answer is what the call gave or the errno it failed with, so that the
    /// read's rules (`scan`: what is skipped, what refuses the whole read, and its bounds) are tested with a table a test
    /// writes, on any unix.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) trait Holders {
        fn pids(&self) -> Result<Vec<u32>, i32>;
        fn sockets(&self, pid: u32) -> Result<Vec<i32>, i32>;
        /// `None` for a socket that is not a listening TCP socket.
        fn listener(&self, pid: u32, fd: i32) -> Result<Option<Listener>, i32>;
        /// Whether `pid` still runs as this user, asked of a process that refused to be read: false only for one gone, or
        /// one the system says now runs as another user.
        fn still_ours(&self, pid: u32) -> bool;
    }

    /// Every listener on `port` that `holders` hold. A process that ended since it was listed, or that waits to be reaped,
    /// holds nothing (`ESRCH`: a process that has exited has no files left), and so does a descriptor closed or replaced
    /// by one that is not a socket since its process's list was read (`EBADF`, `ENOTSOCK`). A process that refuses to be
    /// read (`EPERM`) because it no longer runs as this user is out of the read, as every other user's process is: one that
    /// started a setuid program since the list was made (`ps`, `top` and `sudo` are, on macOS), which dev tools do all the
    /// time. Any other failure, a process still this user's that refuses to be read among them, refuses the whole read,
    /// since what it holds is not known.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) fn scan(holders: &dyn Holders, port: u16) -> Result<Vec<Listener>, String> {
        let pids = holders.pids().map_err(|e| format!("the processes could not be listed ({e})"))?;
        if pids.len() > SCAN_PROCS_MAX {
            return Err("too many processes to read".into());
        }
        let (mut read, mut found) = (0usize, Vec::new());
        for pid in pids {
            let fds = match holders.sockets(pid) {
                Ok(fds) => fds,
                Err(libc::ESRCH) => continue,
                Err(libc::EPERM) if !holders.still_ours(pid) => continue,
                Err(e) => return Err(format!("process {pid} could not be read ({e})")),
            };
            for fd in fds {
                read += 1;
                if read > SCAN_SOCKETS_MAX {
                    return Err("too many sockets to read".into());
                }
                match holders.listener(pid, fd) {
                    Ok(Some(l)) if l.port == port => found.push(l),
                    Ok(_) | Err(libc::EBADF | libc::ENOTSOCK | libc::ESRCH) => {}
                    Err(libc::EPERM) if !holders.still_ours(pid) => break,
                    Err(e) => return Err(format!("a socket of process {pid} could not be read ({e})")),
                }
            }
        }
        Ok(found)
    }

    /// Every listening row of a `/proc/net/tcp` (or `tcp6`) table on `port`, whoever's socket it is, with its inode as the
    /// kernel's name for it: Linux's read of every listener on the machine (item 108m). Unlike `parse_listening`, a row it
    /// cannot read refuses the whole table, since a row left out could be the very socket the gate looks for.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub(super) fn parse_table(table: &str, port: u16) -> Result<Vec<Listener>, String> {
        let mut found = Vec::new();
        for line in table.lines().skip(1) {
            let f: Vec<&str> = line.split_whitespace().collect();
            let (Some(local), Some(state), Some(inode)) = (f.get(1), f.get(3), f.get(9)) else {
                return Err("a TCP table row that could not be read".into());
            };
            let (addr, at) = local.rsplit_once(':').ok_or("a TCP table row with no port")?;
            let at = u16::from_str_radix(at, 16).map_err(|_| "a TCP table row with no port")?;
            if *state != "0A" || at != port {
                continue;
            }
            let addr = proc_address(addr).ok_or("a TCP table row with no address")?;
            let socket = inode.parse::<u64>().map_err(|_| "a TCP table row with no inode")?;
            found.push(Listener { addr, port: at, socket });
        }
        Ok(found)
    }

    impl Procs for System {
        fn children(&self, pid: u32) -> Vec<u32> {
            #[cfg(target_os = "macos")]
            return macos::children(pid);
            #[cfg(not(target_os = "macos"))]
            return self.kids.get_or_init(linux::parent_map).get(&pid).cloned().unwrap_or_default();
        }

        fn info(&self, pid: u32) -> Option<Info> {
            let mut path = [0u8; 4096];
            let n = crate::fg::exe_path(pid, &mut path)?;
            let exe = String::from_utf8_lossy(&path[..n]).into_owned();
            let mut raw = Vec::new();
            // argv can fail to read for a moment on a loaded Mac: the process is still there, and says no words
            let argv = if crate::fg::argv_bytes(pid, &mut raw) && !raw.is_empty() { raw.split(|b| *b == 0).map(|a| String::from_utf8_lossy(a).into_owned()).collect() } else { Vec::new() };
            #[cfg(target_os = "macos")]
            let started = macos::started(pid);
            #[cfg(not(target_os = "macos"))]
            let started = linux::started(pid);
            Some(Info { exe, argv, started })
        }

        fn listeners(&self, pid: u32) -> Vec<Listener> {
            #[cfg(target_os = "macos")]
            return macos::listening(pid);
            #[cfg(not(target_os = "macos"))]
            return linux::listening(pid);
        }

        fn counters(&self, pid: u32) -> Option<Counters> {
            #[cfg(target_os = "macos")]
            return macos::counters(pid);
            #[cfg(not(target_os = "macos"))]
            return linux::counters(pid);
        }

        fn all(&self) -> Vec<u32> {
            #[cfg(target_os = "macos")]
            return macos::all();
            #[cfg(not(target_os = "macos"))]
            return linux::all();
        }

        fn groups(&self, pid: u32) -> Option<Groups> {
            let p = libc::pid_t::try_from(pid).ok()?;
            let (pgid, sid) = unsafe { (libc::getpgid(p), libc::getsid(p)) };
            (pgid > 0 && sid > 0).then(|| Groups { pgid: pgid as u32, sid: sid as u32 })
        }
    }

    /// SIGTERM to a command and everything it started, then, off this thread, SIGKILL to whatever is still the same
    /// process once `grace` has passed. Each process is looked at again right before each signal, so a number that went
    /// to another process in between is never signalled.
    pub fn stop_in(os: &dyn Procs, roots: &[Root], t: &Target, grace: Duration) -> &'static str {
        let Some(procs) = to_stop(os, roots, t) else { return "gone" };
        for (pid, info) in &procs {
            if same(os, *pid, info) {
                signal(*pid, libc::SIGTERM);
            }
        }
        let _ = thread::Builder::new().name("manut-running-stop".into()).spawn(move || {
            let os = System::new();
            let deadline = Instant::now() + grace;
            while Instant::now() < deadline && procs.iter().any(|(p, i)| same(&os, *p, i)) {
                thread::sleep(Duration::from_millis(25));
            }
            for (pid, info) in &procs {
                if same(&os, *pid, info) {
                    signal(*pid, libc::SIGKILL);
                }
            }
        });
        "stopping"
    }

    /// Process 0 and 1 are the system's: a signal to them is never sent from here.
    fn signal(pid: u32, sig: libc::c_int) {
        if pid > 1 {
            unsafe {
                libc::kill(pid as libc::pid_t, sig);
            }
        }
    }

    /// The `socket:[12345]` a `/proc/<pid>/fd` link reads as, as the inode.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub(super) fn socket_inode(link: &str) -> Option<u64> {
        link.strip_prefix("socket:[")?.strip_suffix(']')?.parse().ok()
    }

    /// Linux stat fields 14/15 are this process's CPU ticks, excluding its children's; field 24 is RSS in pages.
    /// Counting after the last parenthesis also accepts a program name with spaces and parentheses.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub(super) fn stat_counters(stat: &str, hz: libc::c_long, page_size: libc::c_long) -> Option<Counters> {
        if hz <= 0 || page_size <= 0 { return None; }
        let fields: Vec<&str> = stat.rsplit_once(')')?.1.split_whitespace().collect();
        let field = |n: usize| fields.get(n - 3)?.parse::<u64>().ok();
        let ticks = field(14)?.checked_add(field(15)?)?;
        let cpu_ns = u64::try_from(u128::from(ticks) * 1_000_000_000 / hz as u128).ok()?;
        Some(Counters { memory_bytes: field(24)?.checked_mul(page_size as u64)?, cpu_ns })
    }

    /// The address of a `/proc/net/tcp` row's local address, as the kernel prints it: eight hex digits for an IPv4 address,
    /// thirty-two for an IPv6 one, each 32-bit word printed as the machine holds it, so the bytes are the words' native
    /// bytes in order (`0100007F` is 127.0.0.1 and `...01000000` is `::1` on a little-endian machine, and on a big-endian
    /// one the same bytes come out of the same words).
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    fn proc_address(hex: &str) -> Option<IpAddr> {
        let word = |at: usize| u32::from_str_radix(hex.get(at..at + 8)?, 16).ok().map(u32::to_ne_bytes);
        match hex.len() {
            8 => Some(IpAddr::V4(Ipv4Addr::from(word(0)?))),
            32 => {
                let mut raw = [0u8; 16];
                for (i, part) in raw.chunks_exact_mut(4).enumerate() {
                    part.copy_from_slice(&word(i * 8)?);
                }
                Some(canonical(IpAddr::V6(Ipv6Addr::from(raw))))
            }
            _ => None,
        }
    }

    /// The listening sockets in a `/proc/net/tcp` (or `tcp6`) table whose inode is one of `inodes`: the rows whose state is
    /// `0A` (LISTEN), by the local address and the port after its colon, in hex, each named by its inode. A row whose
    /// address cannot be read is left out, never given an address it did not have.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub(super) fn parse_listening(table: &str, inodes: &HashSet<u64>) -> Vec<Listener> {
        table
            .lines()
            .skip(1)
            .filter_map(|line| {
                let f: Vec<&str> = line.split_whitespace().collect();
                let (local, state, inode) = (f.get(1)?, f.get(3)?, f.get(9)?.parse::<u64>().ok()?);
                if *state != "0A" || !inodes.contains(&inode) {
                    return None;
                }
                let (addr, port) = local.rsplit_once(':')?;
                Some(Listener { addr: proc_address(addr)?, port: u16::from_str_radix(port, 16).ok()?, socket: inode })
            })
            .collect()
    }

    /// A process's start as `/proc/<pid>/stat` says it: field 22, in clock ticks since boot. The program's name (field 2)
    /// is in parentheses and may hold spaces and parentheses, so the fields are counted from the last `)`.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub(super) fn stat_start_ticks(stat: &str) -> Option<u64> {
        stat.rsplit_once(')')?.1.split_whitespace().nth(19)?.parse().ok()
    }

    #[cfg(target_os = "macos")]
    mod macos {
        /// sys/proc_info.h: `PROC_PIDFDSOCKETINFO`, and where in a `struct socket_fdinfo` (792 bytes, the same on arm64 and
        /// x86_64: checked with the SDK's own header) the kernel's name for the socket, the socket's kind, its local port,
        /// its TCP state, which family its local address is in and the address itself are (`offsetof` on the SDK's
        /// structures gave 160, 256, 268, 344, 288 and 312). libc does not carry the structure, so it is read by offset, and
        /// a test listens on a port of its own, in each family, to prove the offsets.
        const PROC_PIDFDSOCKETINFO: libc::c_int = 3;
        const SOCKET_FDINFO_SIZE: usize = 792;
        /// `soi_so`: XNU's `fill_socketinfo` writes `VM_KERNEL_ADDRHASH` of the socket there, a keyed hash of where the
        /// kernel keeps it, so it names the socket alone and is the same whichever process is asked about it.
        const OFF_SOCKET: usize = 160;
        const OFF_KIND: usize = 256;
        const OFF_LOCAL_PORT: usize = 268;
        const OFF_TCP_STATE: usize = 344;
        const OFF_VFLAG: usize = 288;
        const OFF_LOCAL_ADDR: usize = 312;
        /// `fi_status` of the `proc_fileinfo` a `socket_fdinfo` begins with (`offsetof` gave 4), and its `PROC_FP_SHARED`,
        /// which XNU's `fill_fileinfo` sets while the file has more than one reference: another descriptor, in this process
        /// or another, a fileport, or a message in flight.
        const OFF_FILE_STATUS: usize = 4;
        const PROC_FP_SHARED: u32 = 1;
        /// `SOCKINFO_TCP` and `TSI_S_LISTEN`.
        const KIND_TCP: i32 = 2;
        const STATE_LISTEN: i32 = 1;
        /// `INI_IPV4` and `INI_IPV6`: which families a socket's local address may be read in. A dual-stack IPv6 socket has both.
        const VFLAG_V4: u8 = 0x1;
        const VFLAG_V6: u8 = 0x2;

        pub fn children(pid: u32) -> Vec<u32> {
            let mut buf = [0 as libc::pid_t; super::MAX_CHILDREN];
            let n = unsafe { libc::proc_listchildpids(pid as libc::pid_t, buf.as_mut_ptr().cast(), std::mem::size_of_val(&buf) as libc::c_int) };
            if n <= 0 {
                return Vec::new();
            }
            buf.iter().take(n as usize).filter(|p| **p > 0).map(|p| *p as u32).collect()
        }

        /// Every process id this user can see (`proc_listallpids`): asked for its count first, then read with room to spare
        /// for processes that start between the two calls.
        pub fn all() -> Vec<u32> {
            let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
            if count <= 0 {
                return Vec::new();
            }
            let mut buf = vec![0 as libc::pid_t; count as usize + 64];
            let n = unsafe { libc::proc_listallpids(buf.as_mut_ptr().cast(), (buf.len() * std::mem::size_of::<libc::pid_t>()) as libc::c_int) };
            if n <= 0 {
                return Vec::new();
            }
            buf.iter().take(n as usize).filter(|p| **p > 0).map(|p| *p as u32).collect()
        }

        /// When `pid` started, ms since the epoch (`proc_pidinfo` PROC_PIDTBSDINFO).
        pub fn started(pid: u32) -> Option<u64> {
            let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
            let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
            let n = unsafe { libc::proc_pidinfo(pid as libc::c_int, libc::PROC_PIDTBSDINFO, 0, (&mut info as *mut libc::proc_bsdinfo).cast(), size) };
            (n == size).then(|| info.pbi_start_tvsec * 1000 + info.pbi_start_tvusec / 1000)
        }

        /// Port of Paradev's macos-process-metrics/src/addon.cc at e21ae8734c81033fd9bba2458f4d50fe6d60bc13.
        /// MIT, Copyright (c) 2025-2026 Superset Inc. The full notice is in CREDITS.md.
        /// Physical footprint includes compressed memory, as Activity Monitor does. XNU supplies CPU in Mach time units.
        pub fn counters(pid: u32) -> Option<super::Counters> {
            let mut ru: libc::rusage_info_v4 = unsafe { std::mem::zeroed() };
            let ok = unsafe { libc::proc_pid_rusage(pid as libc::c_int, libc::RUSAGE_INFO_V4, (&mut ru as *mut libc::rusage_info_v4).cast()) };
            if ok != 0 { return None; }
            // Intel's ratio is 1:1, but Apple silicon's is not. Without this conversion CPU is understated. The call is
            // declared here from <mach/mach_time.h> because libc's binding is deprecated in favour of the mach2 crate, and
            // one call does not warrant a dependency.
            #[repr(C)]
            struct Timebase { numer: u32, denom: u32 }
            extern "C" {
                fn mach_timebase_info(info: *mut Timebase) -> libc::c_int;
            }
            static TIMEBASE: std::sync::OnceLock<Option<(u32, u32)>> = std::sync::OnceLock::new();
            let (numer, denom) = (*TIMEBASE.get_or_init(|| {
                let mut tb = Timebase { numer: 0, denom: 0 };
                (unsafe { mach_timebase_info(&mut tb) } == 0 && tb.denom > 0).then_some((tb.numer, tb.denom))
            }))?;
            let ticks = ru.ri_user_time.checked_add(ru.ri_system_time)?;
            let cpu_ns = u64::try_from(u128::from(ticks) * u128::from(numer) / u128::from(denom)).ok()?;
            Some(super::Counters { memory_bytes: ru.ri_phys_footprint, cpu_ns })
        }

        /// The local port of a `socket_fdinfo` that is a TCP socket in LISTEN. The port is a network-order `u16` in an `int`.
        pub fn listener_port(buf: &[u8; SOCKET_FDINFO_SIZE]) -> Option<u16> {
            let int = |at: usize| i32::from_ne_bytes([buf[at], buf[at + 1], buf[at + 2], buf[at + 3]]);
            (int(OFF_KIND) == KIND_TCP && int(OFF_TCP_STATE) == STATE_LISTEN).then(|| u16::from_be(int(OFF_LOCAL_PORT) as u16))
        }

        /// The local address of a `socket_fdinfo`. A socket with the IPv6 flag (a dual-stack one has both) holds its sixteen
        /// bytes in `insi_laddr`; an IPv4-only one holds its address in the last four of them, as `in4in6_addr` lays it out.
        /// A socket with neither flag says no address, and none is made up for it.
        pub fn local_address(buf: &[u8; SOCKET_FDINFO_SIZE]) -> Option<std::net::IpAddr> {
            let raw: [u8; 16] = buf[OFF_LOCAL_ADDR..OFF_LOCAL_ADDR + 16].try_into().ok()?;
            let vflag = buf[OFF_VFLAG];
            if vflag & VFLAG_V6 != 0 {
                Some(super::canonical(std::net::IpAddr::V6(raw.into())))
            } else if vflag & VFLAG_V4 != 0 {
                Some(std::net::IpAddr::V4(std::net::Ipv4Addr::new(raw[12], raw[13], raw[14], raw[15])))
            } else {
                None
            }
        }

        /// A `socket_fdinfo` that is a TCP socket in LISTEN, with the address and port it listens on and its name.
        pub fn listener_of(buf: &[u8; SOCKET_FDINFO_SIZE]) -> Option<super::Listener> {
            let socket = u64::from_ne_bytes(buf[OFF_SOCKET..OFF_SOCKET + 8].try_into().ok()?);
            Some(super::Listener { addr: local_address(buf)?, port: listener_port(buf)?, socket })
        }

        /// The TCP sockets `pid` listens on: each of its sockets is read (`proc_pidinfo` PROC_PIDLISTFDS, then
        /// `proc_pidfdinfo` for each socket). Nothing is opened, and nothing is read from a socket.
        pub fn listening(pid: u32) -> Vec<super::Listener> {
            use super::Holders;
            let Ok(fds) = ThisUser.sockets(pid) else { return Vec::new() };
            fds.into_iter().filter_map(|fd| ThisUser.listener(pid, fd).ok().flatten()).collect()
        }

        /// Every TCP socket listening on `port` in any process this user runs (`super::scan`). The kernel's own list of
        /// sockets is not read: macOS gives it whole only to a program with Apple's private entitlement (`listening_on`).
        pub fn listening_on(port: u16) -> Result<Vec<super::Listener>, String> {
            super::scan(&ThisUser, port)
        }

        /// Whether this process's socket `fd` has another holder (`crate::running::socket_shared`).
        pub fn socket_shared(fd: i32) -> Result<bool, String> {
            let mut buf = [0u8; SOCKET_FDINFO_SIZE];
            clear_errno();
            let n = unsafe { libc::proc_pidfdinfo(libc::getpid(), fd, PROC_PIDFDSOCKETINFO, buf.as_mut_ptr().cast(), SOCKET_FDINFO_SIZE as libc::c_int) };
            if n as usize != SOCKET_FDINFO_SIZE {
                return Err(format!("the socket could not be read ({})", match errno() { 0 => libc::EIO, e => e }));
            }
            let status = u32::from_ne_bytes(buf[OFF_FILE_STATUS..OFF_FILE_STATUS + 4].try_into().map_err(|_| "no status")?);
            Ok(status & PROC_FP_SHARED != 0)
        }

        /// `PROC_UID_ONLY` (sys/proc_info.h): the processes whose effective user is the one named.
        const PROC_UID_ONLY: u32 = 4;
        /// The most descriptors read of one process. A process with more refuses the read, which is never cut short.
        const FDS_MAX: usize = 262_144;

        /// `errno`, which is cleared before each call below: libproc answers a failure with 0, as it does a process with
        /// no descriptors at all, and only `errno` tells the two apart.
        fn clear_errno() {
            unsafe { *libc::__error() = 0 }
        }
        fn errno() -> i32 {
            unsafe { *libc::__error() }
        }

        /// The processes this user runs and their sockets, as the kernel shows them to any program of the same user.
        pub struct ThisUser;

        impl super::Holders for ThisUser {
            fn pids(&self) -> Result<Vec<u32>, i32> {
                let uid = unsafe { libc::geteuid() };
                let each = std::mem::size_of::<libc::pid_t>();
                clear_errno();
                let need = unsafe { libc::proc_listpids(PROC_UID_ONLY, uid, std::ptr::null_mut(), 0) };
                if need <= 0 {
                    return Err(errno());
                }
                // The kernel sizes the list for every process on the machine and twenty more. With more room still, a
                // list that fills all of it is one that may have been cut short by processes started since.
                let room = need as usize / each + 64;
                let mut pids = vec![0 as libc::pid_t; room];
                clear_errno();
                let got = unsafe { libc::proc_listpids(PROC_UID_ONLY, uid, pids.as_mut_ptr().cast(), (room * each) as libc::c_int) };
                if got <= 0 {
                    return Err(errno());
                }
                let n = got as usize / each;
                if n >= room {
                    return Err(libc::ENOMEM);
                }
                Ok(pids[..n].iter().filter(|p| **p > 0).map(|p| *p as u32).collect())
            }

            fn sockets(&self, pid: u32) -> Result<Vec<i32>, i32> {
                let pid = pid as libc::c_int;
                let each = std::mem::size_of::<libc::proc_fdinfo>();
                clear_errno();
                let need = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, std::ptr::null_mut(), 0) };
                if need <= 0 {
                    return match errno() { 0 => Ok(Vec::new()), e => Err(e) };
                }
                let room = need as usize / each + 16;
                if room > FDS_MAX {
                    return Err(libc::E2BIG);
                }
                let mut fds: Vec<libc::proc_fdinfo> = vec![unsafe { std::mem::zeroed() }; room];
                clear_errno();
                let got = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, fds.as_mut_ptr().cast(), (room * each) as libc::c_int) };
                if got <= 0 {
                    return match errno() { 0 => Ok(Vec::new()), e => Err(e) };
                }
                let n = got as usize / each;
                // As with the processes: a list that fills its room may have been cut short by descriptors opened since.
                if n >= room {
                    return Err(libc::ENOMEM);
                }
                Ok(fds[..n].iter().filter(|f| f.proc_fdtype == libc::PROX_FDTYPE_SOCKET as u32).map(|f| f.proc_fd).collect())
            }

            fn listener(&self, pid: u32, fd: i32) -> Result<Option<super::Listener>, i32> {
                let mut buf = [0u8; SOCKET_FDINFO_SIZE];
                clear_errno();
                let n = unsafe { libc::proc_pidfdinfo(pid as libc::c_int, fd, PROC_PIDFDSOCKETINFO, buf.as_mut_ptr().cast(), SOCKET_FDINFO_SIZE as libc::c_int) };
                if n as usize == SOCKET_FDINFO_SIZE {
                    return Ok(listener_of(&buf));
                }
                // A short answer, or a failure that left no errno, is no socket read: it refuses the read, never skipped.
                Err(match errno() { 0 => libc::EIO, e => e })
            }

            fn still_ours(&self, pid: u32) -> bool {
                // The short description of a process is given for any process, whoever runs it (XNU's
                // `PROC_PIDT_SHORTBSDINFO` asks no same-user check), and says who runs it now, its effective user being
                // what the descriptor reads compare.
                let mut info: libc::proc_bsdshortinfo = unsafe { std::mem::zeroed() };
                let size = std::mem::size_of::<libc::proc_bsdshortinfo>() as libc::c_int;
                clear_errno();
                let n = unsafe { libc::proc_pidinfo(pid as libc::c_int, libc::PROC_PIDT_SHORTBSDINFO, 0, (&mut info as *mut libc::proc_bsdshortinfo).cast(), size) };
                if n == size {
                    return info.pbsi_uid == unsafe { libc::geteuid() };
                }
                // Gone is not this user's any more; anything else is not known to have changed, and its refusal stands.
                errno() != libc::ESRCH
            }
        }

        #[cfg(test)]
        pub(super) const TEST_LAYOUT: super::Layout = super::Layout {
            size: SOCKET_FDINFO_SIZE, socket: OFF_SOCKET, kind: OFF_KIND, port: OFF_LOCAL_PORT, state: OFF_TCP_STATE, vflag: OFF_VFLAG,
            addr: OFF_LOCAL_ADDR, tcp: KIND_TCP, listen: STATE_LISTEN, v4: VFLAG_V4, v6: VFLAG_V6,
        };
    }

    #[cfg(not(target_os = "macos"))]
    mod linux {
        use std::collections::{HashMap, HashSet};
        use std::sync::OnceLock;

        /// Who is whose child, from one pass over `/proc`: reading every process's parent for each question would be a
        /// pass for each process the walk looks at.
        pub fn parent_map() -> HashMap<u32, Vec<u32>> {
            let mut map: HashMap<u32, Vec<u32>> = HashMap::new();
            let Ok(dir) = std::fs::read_dir("/proc") else { return map };
            for entry in dir.flatten() {
                let Some(pid) = entry.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) else { continue };
                let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else { continue };
                let parent = stat.rsplit_once(')').and_then(|(_, rest)| rest.split_whitespace().nth(1)).and_then(|f| f.parse::<u32>().ok());
                if let Some(parent) = parent {
                    map.entry(parent).or_default().push(pid);
                }
            }
            map
        }

        /// Every process id in `/proc`.
        pub fn all() -> Vec<u32> {
            let Ok(dir) = std::fs::read_dir("/proc") else { return Vec::new() };
            dir.flatten().filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok()).collect()
        }

        /// When the computer started, seconds since the epoch (`btime` of `/proc/stat`): it does not change while this runs.
        fn boot_time() -> Option<u64> {
            static BTIME: OnceLock<Option<u64>> = OnceLock::new();
            *BTIME.get_or_init(|| std::fs::read_to_string("/proc/stat").ok()?.lines().find_map(|l| l.strip_prefix("btime ")?.trim().parse::<u64>().ok()))
        }

        pub fn started(pid: u32) -> Option<u64> {
            let ticks = super::stat_start_ticks(&std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?)?;
            let hz = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
            (hz > 0).then(|| boot_time().map(|b| b * 1000 + ticks * 1000 / hz as u64))?
        }

        pub fn counters(pid: u32) -> Option<super::Counters> {
            let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
            super::stat_counters(&stat, unsafe { libc::sysconf(libc::_SC_CLK_TCK) }, unsafe { libc::sysconf(libc::_SC_PAGESIZE) })
        }

        /// The TCP sockets `pid` listens on: the inodes of its sockets (`/proc/<pid>/fd`), matched to the listening rows of
        /// this computer's TCP tables.
        pub fn listening(pid: u32) -> Vec<super::Listener> {
            let Ok(dir) = std::fs::read_dir(format!("/proc/{pid}/fd")) else { return Vec::new() };
            let inodes: HashSet<u64> = dir.filter_map(|e| std::fs::read_link(e.ok()?.path()).ok()).filter_map(|l| super::socket_inode(&l.to_string_lossy())).collect();
            if inodes.is_empty() {
                return Vec::new();
            }
            let mut listeners = Vec::new();
            for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
                if let Ok(text) = std::fs::read_to_string(table) {
                    listeners.extend(super::parse_listening(&text, &inodes));
                }
            }
            listeners
        }

        /// The largest TCP table read whole, about a hundred thousand sockets at the length of a row. A larger one refuses
        /// the read rather than be read in part.
        const TABLE_MAX: usize = 16 << 20;

        /// Every TCP socket listening on `port` on this machine, from the two tables that list every socket in it, each
        /// named by its inode (`super::parse_table`).
        pub fn listening_on(port: u16) -> Result<Vec<super::Listener>, String> {
            use std::io::Read;
            let mut found = Vec::new();
            for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
                let file = match std::fs::File::open(table) {
                    Ok(file) => file,
                    // A kernel built without IPv6 has no tcp6 table, and no IPv6 socket to find in one.
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound && table.ends_with('6') => continue,
                    Err(e) => return Err(format!("{table} could not be read ({e})")),
                };
                let mut text = String::new();
                file.take(TABLE_MAX as u64 + 1).read_to_string(&mut text).map_err(|e| format!("{table} could not be read ({e})"))?;
                if text.len() > TABLE_MAX {
                    return Err(format!("{table} is too large to read"));
                }
                found.extend(super::parse_table(&text, port)?);
            }
            Ok(found)
        }
    }

    /// Where a macOS `socket_fdinfo`'s fields are, for the test that builds one by hand.
    #[cfg(test)]
    pub(super) struct Layout {
        pub size: usize,
        pub socket: usize,
        pub kind: usize,
        pub port: usize,
        pub state: usize,
        pub vflag: usize,
        pub addr: usize,
        pub tcp: i32,
        pub listen: i32,
        pub v4: u8,
        pub v6: u8,
    }

    #[cfg(test)]
    pub(super) fn layout() -> Option<Layout> {
        #[cfg(target_os = "macos")]
        return Some(macos::TEST_LAYOUT);
        #[cfg(not(target_os = "macos"))]
        return None;
    }

    #[cfg(all(test, target_os = "macos"))]
    pub(super) use macos::{listener_of, listener_port, local_address};
}

#[cfg(all(test, unix))]
use system::System;

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// A table of processes the test writes: whose child each is, what it says of itself, and what it listens on.
    #[derive(Default)]
    struct Fake {
        kids: HashMap<u32, Vec<u32>>,
        info: HashMap<u32, Info>,
        listening: HashMap<u32, Vec<Listener>>,
        metrics: HashMap<u32, Counters>,
        reads: std::cell::RefCell<Vec<u32>>,
        port_reads: std::cell::RefCell<Vec<u32>>,
        replace_on_walk: Option<u32>,
        walked: std::cell::Cell<bool>,
        /// The name the last socket the test made was given: each one gets the next, as the kernel names each for itself.
        named: u64,
        /// The process group and session of each process the test says one for.
        groups: HashMap<u32, Groups>,
    }

    impl Fake {
        fn add(&mut self, parent: u32, pid: u32, exe: &str, argv: &[&str], started: u64) -> &mut Fake {
            self.kids.entry(parent).or_default().push(pid);
            self.info.insert(pid, Info { exe: exe.into(), argv: argv.iter().map(|a| a.to_string()).collect(), started: Some(started) });
            self
        }
        /// A new socket at `addr` and `port`, with a name of its own.
        fn socket(&mut self, addr: IpAddr, port: u16) -> Listener {
            self.named += 1;
            Listener { addr, port, socket: self.named }
        }
        /// `ports` on the IPv4 loopback, which is where a dev server most often listens.
        fn listen(&mut self, pid: u32, ports: &[u16]) -> &mut Fake {
            let loopback = IpAddr::from([127, 0, 0, 1]);
            let sockets = ports.iter().map(|&port| self.socket(loopback, port)).collect();
            self.listening.insert(pid, sockets);
            self
        }
        /// One socket at an exact address, besides any `pid` already has.
        fn listen_at(&mut self, pid: u32, addr: &str, port: u16) -> &mut Fake {
            let socket = self.socket(addr.parse().unwrap(), port);
            self.listening.entry(pid).or_default().push(socket);
            self
        }
    }

    impl Procs for Fake {
        fn children(&self, pid: u32) -> Vec<u32> {
            if self.replace_on_walk == Some(pid) { self.walked.set(true); }
            self.kids.get(&pid).cloned().unwrap_or_default()
        }
        fn info(&self, pid: u32) -> Option<Info> {
            let mut info = self.info.get(&pid).cloned()?;
            if self.replace_on_walk == Some(pid) && self.walked.get() { info.started = info.started.map(|s| s + 1); }
            Some(info)
        }
        fn listeners(&self, pid: u32) -> Vec<Listener> {
            self.port_reads.borrow_mut().push(pid);
            self.listening.get(&pid).cloned().unwrap_or_default()
        }
        fn counters(&self, pid: u32) -> Option<Counters> {
            self.reads.borrow_mut().push(pid);
            self.metrics.get(&pid).copied()
        }
        fn all(&self) -> Vec<u32> {
            let mut all: Vec<u32> = self.info.keys().copied().collect();
            all.sort_unstable();
            all
        }
        fn groups(&self, pid: u32) -> Option<Groups> {
            self.groups.get(&pid).copied()
        }
    }

    #[test]
    fn resources_read_only_attributed_pids_once_and_sum_each_tree() {
        let mut f = shell_terminal();
        f.add(1, 90, "/bin/stranger", &["stranger"], 9_000);
        f.add(1, 99, "/app/manut", &["manut"], 9_001);
        for pid in [10, 11, 12, 13, 90, 99] {
            f.metrics.insert(pid, Counters { memory_bytes: 1024, cpu_ns: 10 });
        }
        let mut meter = ResourceMeter::default();
        let at = Instant::now();
        let roots = [root(Kind::Pty, 1, 10)];
        let first = meter.sample(&f, &roots, 99, at);
        assert_eq!(first.app.unwrap().memory_bytes, 1024);
        assert_eq!(first.sessions[0].usage.unwrap().memory_bytes, 4096);
        assert_eq!(first.commands[0].usage.unwrap().memory_bytes, 3072);
        assert!(first.sessions[0].usage.unwrap().cpu_percent.is_none());
        let mut read = f.reads.borrow().clone();
        read.sort_unstable();
        assert_eq!(read, [10, 11, 12, 13, 99]);
        for v in f.metrics.values_mut() { v.cpu_ns += 500_000_000; }
        let next = meter.sample(&f, &roots, 99, at + std::time::Duration::from_secs(2));
        assert_eq!(next.app.unwrap().cpu_percent, Some(25.0));
        assert_eq!(next.sessions[0].usage.unwrap().cpu_percent, Some(100.0));
        assert_eq!(next.commands[0].usage.unwrap().cpu_percent, Some(75.0));
        f.reads.borrow_mut().clear();
        meter.sample(&f, &[], 99, at + std::time::Duration::from_secs(4));
        assert_eq!(*f.reads.borrow(), [99]);
        assert_eq!(meter.previous.len(), 1);
    }

    #[test]
    fn resources_refuse_a_reused_ended_or_unknown_start_before_reading() {
        let mut f = shell_terminal();
        let then = f.info(11).unwrap();
        f.metrics.insert(11, Counters { memory_bytes: 10, cpu_ns: 20 });
        assert!(checked_counters(&f, 11, &then).is_some());
        f.reads.borrow_mut().clear();
        f.info.get_mut(&11).unwrap().started = Some(2_001);
        assert!(checked_counters(&f, 11, &then).is_none());
        f.info.get_mut(&11).unwrap().started = None;
        assert!(checked_counters(&f, 11, &Info { started: None, ..then.clone() }).is_none());
        f.info.remove(&11);
        assert!(checked_counters(&f, 11, &then).is_none());
        assert!(f.reads.borrow().is_empty(), "a refused identity must never reach the metrics reader");
    }

    #[test]
    fn resources_keep_preview_and_chat_ids_apart_and_never_invent_missing_readings() {
        let mut f = shell_terminal();
        for pid in [10, 11, 12, 13] { f.metrics.insert(pid, Counters { memory_bytes: 1_000, cpu_ns: 20 }); }
        let roots = [root(Kind::Chat, 1, 10), Root { started: Some(2_000), ..root(Kind::Preview, 1, 11) }];
        let mut meter = ResourceMeter::default();
        let snapshot = meter.sample(&f, &roots, 99, Instant::now());
        assert!(snapshot.app.is_none());
        assert_eq!(snapshot.sessions.iter().map(|r| (r.kind, r.session)).collect::<Vec<_>>(), [(Kind::Chat, 1), (Kind::Preview, 1)]);
        assert_eq!(snapshot.sessions[1].usage.unwrap().memory_bytes, 3_000);
        assert_eq!(snapshot.commands[1].kind, Kind::Preview);
        f.metrics.remove(&12);
        assert!(meter.sample(&f, &roots, 99, Instant::now()).sessions.iter().all(|r| r.usage.is_none()));
    }

    #[test]
    fn resources_refuse_a_root_reused_after_attribution_before_any_tree_is_read() {
        let mut f = shell_terminal();
        let roots = [root(Kind::Pty, 1, 10)];
        // The original session has ended while the blocking worker was queued. Its pid now belongs to a stranger.
        f.info.get_mut(&10).unwrap().started = Some(9_000);
        for pid in [10, 11, 12, 13] { f.metrics.insert(pid, Counters { memory_bytes: 1, cpu_ns: 1 }); }
        let mut meter = ResourceMeter::default();
        let sample = meter.sample(&f, &roots, 99, Instant::now());
        assert!(sample.sessions.is_empty());
        assert!(sample.commands.is_empty());
        assert!(f.reads.borrow().is_empty());
        f.info.get_mut(&10).unwrap().started = None;
        assert!(meter.sample(&f, &roots, 99, Instant::now()).sessions.is_empty());
        // A replacement during traversal must refuse the entire tree, before even a descendant's counters are read.
        f.info.get_mut(&10).unwrap().started = Some(1_000);
        f.replace_on_walk = Some(10);
        let during_walk = meter.sample(&f, &roots, 99, Instant::now());
        assert!(during_walk.sessions.is_empty());
        assert!(during_walk.commands.is_empty());
        assert!(f.reads.borrow().is_empty());
    }

    fn root(kind: Kind, session: u32, pid: u32) -> Root {
        Root { kind, session, pid, folder: PathBuf::from("/home/you/code/app"), started: Some(1_000) }
    }

    #[test]
    fn lane_ports_read_only_the_attributed_trees() {
        let mut f = shell_terminal();
        f.add(1, 90, "/bin/stranger", &["stranger"], 9_000);
        f.listen(12, &[3000, 3000]).listen(13, &[]).listen(90, &[9000]);
        let rows = session_ports(&f, &[root(Kind::Chat, 1, 10)]);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].ports, [3000]);
        assert_eq!(*f.port_reads.borrow(), [10, 11, 12, 13]);
    }

    #[test]
    fn a_lane_row_keeps_where_each_port_listens_and_the_page_is_never_sent_it() {
        let mut f = shell_terminal();
        // One port on two addresses, which a number alone cannot tell apart, and a wildcard on another port. The socket vite
        // listens on at 127.0.0.1 (the table's first) is held by its shell too, as a socket is held by every process that
        // was handed it: one socket, under one name.
        f.listen_at(12, "::1", 5173).listen_at(13, "0.0.0.0", 24678).listen_at(13, "127.0.0.1", 0);
        let vites = f.listening[&13][0];
        f.listening.entry(12).or_default().push(vites);
        let rows = session_ports(&f, &[root(Kind::Preview, 1, 10)]);
        // Each socket with the name the table gave it, in the order the test made them.
        let at = |addr: &str, port: u16, socket: u64| Listener { addr: addr.parse().unwrap(), port, socket };
        // Sorted by address, each once, and a socket on port 0 left out as the ports are.
        assert_eq!(rows[0].listeners, [at("0.0.0.0", 24678, 3), at("127.0.0.1", 5173, 1), at("::1", 5173, 2)]);
        // The ports are those same listeners' ports, lowest first, each once, as before.
        assert_eq!(rows[0].ports, [5173, 24678]);
        // Another socket on the very same address and port (both with SO_REUSEPORT) is another listener, told apart by its
        // name (item 108m), while the page's ports still say the port once.
        f.listen_at(12, "127.0.0.1", 5173);
        let rows = session_ports(&f, &[root(Kind::Preview, 1, 10)]);
        assert_eq!(rows[0].listeners, [at("0.0.0.0", 24678, 3), at("127.0.0.1", 5173, 1), at("127.0.0.1", 5173, 5), at("::1", 5173, 2)]);
        assert_eq!(rows[0].ports, [5173, 24678]);
        // The page's row is what it was: the ports, never the addresses.
        let sent = serde_json::to_value(&rows[0]).unwrap();
        assert_eq!(sent["ports"], serde_json::json!([5173, 24678]));
        assert!(sent.get("listeners").is_none(), "{sent}");
        assert!(!sent.to_string().contains("127.0.0.1") && !sent.to_string().contains("::1"), "{sent}");
    }

    #[test]
    fn lane_ports_refuse_reused_roots_before_reading_any_ports() {
        let mut f = shell_terminal();
        let roots = [root(Kind::Chat, 1, 10)];
        f.info.get_mut(&10).unwrap().started = Some(9_000);
        assert!(session_ports(&f, &roots).is_empty());
        assert!(f.port_reads.borrow().is_empty());
        f.info.get_mut(&10).unwrap().started = Some(1_000);
        f.replace_on_walk = Some(10);
        assert!(session_ports(&f, &roots).is_empty());
        assert!(f.port_reads.borrow().is_empty());
    }

    #[test]
    fn lane_preview_frame_refuses_another_lanes_port() {
        let mut f = shell_terminal();
        f.listen(12, &[3000]);
        f.add(1, 90, "/bin/node", &["node"], 9_000).listen(90, &[9000]);
        f.add(1, 91, "/bin/node", &["node"], 9_100).listen(91, &[7000]);
        let roots = [root(Kind::Chat, 1, 10), Root { started: Some(9_000), ..root(Kind::Preview, 2, 90) }, Root { started: Some(9_100), ..root(Kind::Preview, 3, 91) }];
        let rows = session_ports(&f, &roots);
        assert_eq!(rows[1].url.as_deref(), Some("http://localhost:9000/"));
        assert_eq!(rows[2].url.as_deref(), Some("http://localhost:7000/"));
        assert_eq!(preview_port_url(&rows, 2).as_deref(), Some("http://localhost:9000/"));
        assert_eq!(preview_port_url(&rows, 1), None);
        assert_eq!(preview_port_url(&rows, 99), None);
        // Even a terminal with the preview's numeric session id supplies no frame address.
        let terminal = session_ports(&f, &[root(Kind::Pty, 2, 10)]);
        assert_eq!(preview_port_url(&terminal, 2), None);
    }

    #[test]
    fn lane_ports_refuse_changed_descendant_identities_before_and_after_the_read() {
        let f = shell_terminal();
        let original = f.info(12).unwrap();
        let reused = Info { started: Some(42), ..original.clone() };
        assert!(checked_listeners(&f, 12, &reused).is_empty());
        assert!(checked_listeners(&f, 12, &Info { started: None, ..original }).is_empty());
        assert!(f.port_reads.borrow().is_empty());
        struct ChangesOnRead(Fake);
        impl Procs for ChangesOnRead {
            fn children(&self, pid: u32) -> Vec<u32> { self.0.children(pid) }
            fn info(&self, pid: u32) -> Option<Info> {
                let mut info = self.0.info(pid)?;
                if !self.0.port_reads.borrow().is_empty() { info.started = Some(42); }
                Some(info)
            }
            fn listeners(&self, pid: u32) -> Vec<Listener> { self.0.listeners(pid) }
        }
        let changed = ChangesOnRead(f);
        let original = changed.info(12).unwrap();
        assert!(checked_listeners(&changed, 12, &original).is_empty());
        assert_eq!(*changed.0.port_reads.borrow(), [12]);
    }

    #[test]
    fn lane_ports_filter_out_terminals_outside_a_lane_and_read_only_bounded_masked_label_data() {
        let tmp = std::env::temp_dir().join(format!("manut-lane-ports-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let dir = tmp.join(".manut/lanes/shop/a");
        std::fs::create_dir_all(&dir).unwrap();
        let mut f = shell_terminal();
        let lane = Root { folder: dir.clone(), ..root(Kind::Chat, 1, 10) };
        let external = Root { folder: tmp.clone(), ..root(Kind::Pty, 2, 90) };
        f.add(1, 90, "/bin/node", &["node"], 1_000).listen(90, &[9000]);
        let owned = lane_roots(&tmp, &[lane, external]);
        assert_eq!(owned.len(), 1);
        session_ports(&f, &owned);
        assert!(!f.port_reads.borrow().contains(&90));
        let file = dir.join("ports.json");
        assert_eq!(port_config(&dir), None);
        std::fs::write(&file, "bad json").unwrap();
        assert_eq!(port_config(&dir), None);
        std::fs::write(&file, vec![b'x'; 65537]).unwrap();
        assert_eq!(port_config(&dir), None);
        let label = "STRIPE_SECRET_KEY=sk-FAKE0000000000000000TEST";
        std::fs::write(&file, serde_json::json!({"ports": [{"port": 3000, "label": label}], "ignored": "never sent"}).to_string()).unwrap();
        let read = port_config(&dir).unwrap();
        assert!(!read.contains("FAKE000000"));
        assert!(!read.contains("ignored"));
        let read: serde_json::Value = serde_json::from_str(&read).unwrap();
        assert!(read["ports"][0]["label"].as_str().unwrap().contains(crate::tasks::mask_mark()));
        for label in ["Web\u{202e}", "\u{1b}[31mWeb", "STRIPE_SECRET_KEY=sk-\u{200b}FAKE0000000000000000TEST"] {
            std::fs::write(&file, serde_json::json!({"ports": [{"port": 3000, "label": label}]}).to_string()).unwrap();
            let read: serde_json::Value = serde_json::from_str(&port_config(&dir).unwrap()).unwrap();
            assert!(read["ports"][0]["label"].is_null());
        }
        #[cfg(unix)]
        {
            std::fs::remove_file(&file).unwrap();
            std::os::unix::fs::symlink(tmp.join("outside.json"), &file).unwrap();
            std::fs::write(tmp.join("outside.json"), "{}").unwrap();
            assert_eq!(port_config(&dir), None);
        }
        std::fs::remove_dir_all(tmp).unwrap();
    }

    /// Claude Code's wrapper for a Bash command, as a live process list shows it.
    const CLAUDE_WRAP: &str = "source /Users/you/.claude/shell-snapshots/snapshot-zsh-1.sh 2>/dev/null || true && eval 'pnpm dev' < /dev/null && pwd -P >| /tmp/claude-1-cwd";

    /// A Shell terminal: the login shell, with what its person ran.
    fn shell_terminal() -> Fake {
        let mut f = Fake::default();
        f.info.insert(10, Info { exe: "/bin/zsh".into(), argv: vec!["-zsh".into()], started: Some(1_000) });
        f.add(10, 11, "/opt/homebrew/bin/node", &["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "dev"], 2_000);
        f.add(11, 12, "/bin/sh", &["sh", "-c", "vite"], 2_010);
        f.add(12, 13, "/opt/homebrew/bin/node", &["node", "/code/app/node_modules/vite/bin/vite.js"], 2_020);
        f.listen(13, &[5173]);
        f
    }

    #[test]
    fn a_shell_terminal_lists_what_its_person_ran_with_the_ports_of_all_it_started() {
        let f = shell_terminal();
        let rows = commands(&f, &[root(Kind::Pty, 1, 10)]);
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!((r.kind, r.session, r.pid, r.started), (Kind::Pty, 1, 11, Some(2_000)));
        assert_eq!(r.argv, ["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "dev"]);
        // the port is the grandchild's, and the row is the command, not the `sh` and the `node` under it
        assert_eq!(r.ports, [5173]);
        assert_eq!(r.folder, "/home/you/code/app");
    }

    #[test]
    fn a_preview_is_its_own_command_with_the_ports_of_all_it_started_and_lists_nothing_under_it() {
        // `pnpm run dev` in a lane's folder: pnpm starts `sh -c vite`, which starts the node that listens
        let mut f = Fake::default();
        f.info.insert(30, Info { exe: "/opt/homebrew/bin/node".into(), argv: vec!["node".into(), "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs".into(), "run".into(), "dev".into()], started: Some(4_000) });
        f.add(30, 31, "/bin/sh", &["sh", "-c", "vite"], 4_010);
        f.add(31, 32, "/opt/homebrew/bin/node", &["node", "/lanes/web-app/promptpay-qr/node_modules/vite/bin/vite.js"], 4_020);
        f.listen(32, &[5173, 24678]);
        let lane = Root { kind: Kind::Preview, session: 1, pid: 30, folder: PathBuf::from("/home/you/.manut/lanes/web-app/promptpay-qr"), started: Some(4_000) };
        let rows = commands(&f, std::slice::from_ref(&lane));
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!((r.kind, r.session, r.pid, r.started), (Kind::Preview, 1, 30, Some(4_000)));
        assert_eq!(r.argv, ["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "run", "dev"]);
        assert_eq!(r.ports, [5173, 24678]);
        assert_eq!(r.folder, "/home/you/.manut/lanes/web-app/promptpay-qr");
        // a preview that ended is no row
        assert!(commands(&f, &[Root { pid: 99, ..lane.clone() }]).is_empty());
        // the same number as a chat's is another kind: a chat's Stop never reaches a preview, nor the other way round
        assert_eq!(Kind::parse("preview"), Some(Kind::Preview));
        assert!(to_stop(&f, std::slice::from_ref(&lane), &Target { kind: Kind::Chat, session: 1, pid: 30, started: Some(4_000) }).is_none());
    }

    /// The terminal of `shell_terminal` (a session leader, pid 10), with `nohup vite &` left behind: its parent is gone, so the
    /// system's first process (1) has it, and it kept the terminal's session and its own group.
    fn terminal_with_a_detached_server() -> Fake {
        let mut f = shell_terminal();
        f.groups.insert(10, Groups { pgid: 10, sid: 10 });
        f.add(1, 30, "/opt/homebrew/bin/node", &["node", "/code/app/node_modules/vite/bin/vite.js"], 4_000);
        f.add(30, 31, "/bin/sh", &["sh", "-c", "esbuild --service"], 4_010);
        f.listen(30, &[5174]);
        f.groups.insert(30, Groups { pgid: 30, sid: 10 });
        f.groups.insert(31, Groups { pgid: 30, sid: 10 });
        f
    }

    #[test]
    fn a_command_that_left_its_shell_is_found_by_the_session_it_kept() {
        let f = terminal_with_a_detached_server();
        let rows = commands(&f, &[root(Kind::Pty, 1, 10)]);
        let pids: Vec<u32> = rows.iter().map(|r| r.pid).collect();
        // the tree's own command first, then the one that left; what the leftover started is its own, not a row
        assert_eq!(pids, [11, 30]);
        assert_eq!(rows[1].ports, [5174]);
    }

    #[test]
    fn a_command_that_left_is_found_by_the_group_it_kept_but_a_daemon_of_its_own_session_and_group_is_not() {
        let mut f = terminal_with_a_detached_server();
        // a real daemon (`setsid`): another session and another group, out of reach, and not listed
        f.add(1, 40, "/usr/bin/daemon", &["daemon"], 4_100);
        f.groups.insert(40, Groups { pgid: 40, sid: 40 });
        // kept the group of the terminal's shell, but moved to another session
        f.add(1, 41, "/usr/bin/sleep", &["sleep", "99"], 4_200);
        f.groups.insert(41, Groups { pgid: 10, sid: 41 });
        let pids: Vec<u32> = commands(&f, &[root(Kind::Pty, 1, 10)]).iter().map(|r| r.pid).collect();
        assert_eq!(pids, [11, 30, 41]);
    }

    #[test]
    fn a_shell_that_left_is_no_command_but_what_it_ran_is() {
        let mut f = terminal_with_a_detached_server();
        f.add(1, 50, "/bin/bash", &["bash"], 5_000);
        f.groups.insert(50, Groups { pgid: 50, sid: 10 });
        f.add(50, 51, "/bin/sleep", &["sleep", "30"], 5_100);
        f.groups.insert(51, Groups { pgid: 51, sid: 10 });
        let pids: Vec<u32> = commands(&f, &[root(Kind::Pty, 1, 10)]).iter().map(|r| r.pid).collect();
        assert_eq!(pids, [11, 30, 51]);
    }

    #[test]
    fn only_a_terminal_that_leads_its_session_is_read_for_leavers() {
        // a chat's agent shares the app's own session: nothing that shares it is its command
        let mut f = terminal_with_a_detached_server();
        f.groups.insert(10, Groups { pgid: 10, sid: 7 });
        let pids: Vec<u32> = commands(&f, &[root(Kind::Pty, 1, 10)]).iter().map(|r| r.pid).collect();
        assert_eq!(pids, [11]);
        // and an agent is never read this way, whatever its group says: its helpers are not commands
        let mut g = Fake::default();
        g.info.insert(20, Info { exe: "/usr/local/bin/claude".into(), argv: vec!["claude".into()], started: Some(1) });
        g.groups.insert(20, Groups { pgid: 20, sid: 20 });
        g.add(1, 21, "/usr/bin/node", &["node", "mcp-server"], 2);
        g.groups.insert(21, Groups { pgid: 21, sid: 20 });
        assert!(commands(&g, &[root(Kind::Chat, 2, 20)]).is_empty());
    }

    #[test]
    fn stop_takes_a_command_that_left_and_what_it_started() {
        let f = terminal_with_a_detached_server();
        let t = target(Kind::Pty, 1, 30, Some(4_000));
        let pids: Vec<u32> = to_stop(&f, &[root(Kind::Pty, 1, 10)], &t).unwrap().iter().map(|(p, _)| *p).collect();
        assert_eq!(pids, [30, 31]);
        // another session's number, or a leftover that is not the one listed, is refused
        assert!(to_stop(&f, &[root(Kind::Pty, 1, 10)], &target(Kind::Pty, 1, 30, Some(4_001))).is_none());
        assert!(to_stop(&f, &[root(Kind::Pty, 1, 10)], &target(Kind::Pty, 1, 31, Some(4_010))).is_none());
    }

    #[test]
    fn a_shell_inside_a_shell_is_not_a_command_but_what_it_ran_is() {
        let mut f = shell_terminal();
        f.add(10, 14, "/bin/bash", &["bash"], 3_000);
        f.add(14, 15, "/bin/sleep", &["sleep", "30"], 3_100);
        f.add(10, 16, "/usr/bin/git", &["git", "status"], 3_200);
        f.add(10, 17, "/bin/bash", &["bash", "/code/app/build.sh"], 3_300);
        let pids: Vec<u32> = commands(&f, &[root(Kind::Pty, 1, 10)]).iter().map(|r| r.pid).collect();
        // `bash` itself, which waits for its person, is not listed: the `sleep` it ran is; a shell given a script is one
        assert_eq!(pids, [11, 15, 16, 17]);
    }

    #[test]
    fn an_agent_lists_only_what_it_ran_through_its_own_shell() {
        let mut f = Fake::default();
        f.info.insert(20, Info { exe: "/Users/you/.local/share/claude/versions/2.1.3".into(), argv: vec!["claude".into(), "--output-format".into(), "stream-json".into()], started: Some(1_000) });
        // the helpers it keeps for the whole session
        f.add(20, 21, "/opt/homebrew/bin/node", &["node", "/opt/homebrew/bin/railway", "mcp"], 1_100);
        f.add(20, 22, "/usr/bin/python3", &["python3", "/Users/you/.local/bin/headroom", "mcp"], 1_200);
        f.add(21, 28, "/bin/sh", &["sh", "-c", "railway-mcp-helper"], 1_300);
        // what it ran
        f.add(20, 23, "/bin/zsh", &["/bin/zsh", "-c", CLAUDE_WRAP], 5_000);
        f.add(23, 24, "/opt/homebrew/bin/node", &["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "dev"], 5_010);
        f.listen(24, &[3000]);
        f.add(20, 25, "/usr/bin/rg", &["rg", "needle"], 6_000);
        let rows = commands(&f, &[root(Kind::Chat, 4, 20)]);
        assert_eq!(rows.iter().map(|r| r.pid).collect::<Vec<_>>(), [23]);
        assert_eq!(rows[0].kind, Kind::Chat);
        assert_eq!(rows[0].ports, [3000]);
        assert_eq!(rows[0].argv[1], "-c");
    }

    #[test]
    fn an_agent_run_from_a_shell_is_an_agent_and_not_a_command() {
        let mut f = Fake::default();
        f.info.insert(30, Info { exe: "/bin/zsh".into(), argv: vec!["-zsh".into()], started: Some(1_000) });
        f.add(30, 31, "/Users/you/.local/share/claude/versions/2.1.3", &["claude"], 2_000);
        f.add(31, 32, "/opt/homebrew/bin/node", &["node", "/opt/homebrew/bin/railway", "mcp"], 2_100);
        f.add(31, 33, "/bin/zsh", &["/bin/zsh", "-c", "pnpm test"], 4_000);
        f.add(30, 34, "/bin/sleep", &["sleep", "60"], 4_500);
        let pids: Vec<u32> = commands(&f, &[root(Kind::Pty, 1, 30)]).iter().map(|r| r.pid).collect();
        assert_eq!(pids, [33, 34]);
    }

    #[test]
    fn an_agent_started_through_a_node_script_is_one_agent_with_its_native_binary() {
        let mut f = Fake::default();
        f.info.insert(40, Info { exe: "/opt/homebrew/bin/node".into(), argv: vec!["node".into(), "/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js".into()], started: Some(1_000) });
        f.add(40, 41, "/opt/homebrew/lib/node_modules/@openai/codex/vendor/aarch64-apple-darwin/codex/codex", &["codex"], 1_100);
        f.add(41, 42, "/bin/zsh", &["/bin/zsh", "-lc", "pnpm test"], 3_000);
        let rows = commands(&f, &[root(Kind::Chat, 2, 40)]);
        assert_eq!(rows.iter().map(|r| r.pid).collect::<Vec<_>>(), [42]);
    }

    #[test]
    fn the_flags_of_a_shell_tell_a_command_from_a_script_from_a_login_shell() {
        let words = |a: &[&str]| a.iter().map(|w| w.to_string()).collect::<Vec<_>>();
        for (argv, want) in [
            (&["zsh", "-c", "ls"][..], Use::Command),
            (&["bash", "-lc", "ls"][..], Use::Command),
            (&["sh", "-ic", "ls"][..], Use::Command),
            (&["bash", "-l", "-c", "ls"][..], Use::Command),
            (&["bash", "-o", "errexit", "-c", "ls"][..], Use::Command),
            (&["bash", "build.sh", "-c"][..], Use::Script),
            (&["bash", "-x", "build.sh"][..], Use::Script),
            (&["-zsh"][..], Use::Interactive),
            (&["zsh", "-l"][..], Use::Interactive),
            (&["bash", "--login", "--norc"][..], Use::Interactive),
            (&["bash", "-o", "vi"][..], Use::Interactive),
        ] {
            assert_eq!(shell_use(&words(argv)), want, "{argv:?}");
        }
    }

    #[test]
    fn ports_are_those_of_the_whole_command_lowest_first_each_once() {
        let mut f = shell_terminal();
        f.listen(11, &[24678, 5173]);
        f.listen(12, &[5173]);
        assert_eq!(commands(&f, &[root(Kind::Pty, 1, 10)])[0].ports, [5173, 24678]);
    }

    #[test]
    fn a_session_whose_program_is_gone_lists_nothing() {
        let f = shell_terminal();
        assert!(commands(&f, &[root(Kind::Pty, 1, 999)]).is_empty());
    }

    #[test]
    fn a_tree_that_loops_or_runs_away_is_looked_at_in_a_bounded_way() {
        let mut f = Fake::default();
        f.info.insert(10, Info { exe: "/bin/zsh".into(), argv: vec!["-zsh".into()], started: Some(1) });
        // a child that is its own ancestor's parent, and a thousand siblings
        f.add(10, 11, "/bin/sleep", &["sleep", "1"], 2);
        f.kids.entry(11).or_default().push(10);
        for n in 0..1_000 {
            f.add(10, 100 + n, "/bin/sleep", &["sleep", "2"], 3 + n as u64);
        }
        let rows = commands(&f, &[root(Kind::Pty, 1, 10)]);
        assert_eq!(rows.len(), MAX_ROWS);
        // a chain deeper than the walk goes
        let mut chain = Fake::default();
        chain.info.insert(1_000, Info { exe: "/bin/zsh".into(), argv: vec!["zsh".into()], started: Some(1) });
        let mut parent = 1_000;
        for n in 1..=(MAX_DEPTH as u32 + 5) {
            chain.add(parent, 1_000 + n, "/bin/bash", &["bash"], 1 + n as u64);
            parent = 1_000 + n;
        }
        chain.add(parent, 9_999, "/bin/sleep", &["sleep", "3"], 99);
        assert!(commands(&chain, &[root(Kind::Pty, 1, 1_000)]).is_empty());
    }

    #[test]
    fn a_command_line_is_cut_where_the_page_takes_it() {
        let mut f = Fake::default();
        f.info.insert(10, Info { exe: "/bin/zsh".into(), argv: vec!["-zsh".into()], started: Some(1) });
        let many: Vec<String> = std::iter::once("tool".to_string()).chain((0..200).map(|n| format!("--a{n}"))).collect();
        f.info.insert(11, Info { exe: "/usr/bin/tool".into(), argv: many, started: Some(2) });
        f.kids.insert(10, vec![11]);
        f.add(10, 12, "/usr/bin/tool", &["tool"], 3);
        f.info.get_mut(&12).unwrap().argv.push("é".repeat(MAX_ARG_CHARS * 2));
        let rows = commands(&f, &[root(Kind::Pty, 1, 10)]);
        assert_eq!(rows[0].argv.len(), MAX_ARGS);
        assert_eq!(rows[1].argv[1].chars().count(), MAX_ARG_CHARS);
    }

    #[test]
    fn a_row_is_the_json_the_page_reads() {
        // The file the page's own test reads too (src/running/host.test.ts), so neither side can change the shape alone.
        let want: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/running-rows.json")).unwrap();
        let folder = || "/home/you/code/baanmali-preorder".to_string();
        let rows = vec![
            Row {
                kind: Kind::Pty,
                session: 7,
                folder: folder(),
                pid: 4242,
                started: Some(1_795_491_078_871),
                argv: ["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "dev"].map(String::from).to_vec(),
                ports: vec![3000, 24678],
            },
            Row { kind: Kind::Chat, session: 2, folder: folder(), pid: 4400, started: None, argv: ["/bin/zsh", "-c", "vitest --watch"].map(String::from).to_vec(), ports: vec![] },
            Row {
                kind: Kind::Preview,
                session: 1,
                folder: "/home/you/.manut/lanes/baanmali-preorder/promptpay-qr".to_string(),
                pid: 4500,
                started: Some(1_795_491_090_000),
                argv: ["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "run", "dev"].map(String::from).to_vec(),
                ports: vec![5173],
            },
        ];
        assert_eq!(serde_json::to_value(&rows).unwrap(), want);
        assert_eq!(Kind::parse("pty"), Some(Kind::Pty));
        assert_eq!(Kind::parse("chat"), Some(Kind::Chat));
        assert_eq!(Kind::parse("preview"), Some(Kind::Preview));
        assert_eq!(Kind::parse("tab"), None);
    }

    // ---- Stop, by the table -------------------------------------------------------------------

    fn target(kind: Kind, session: u32, pid: u32, started: Option<u64>) -> Target {
        Target { kind, session, pid, started }
    }

    #[test]
    fn stop_takes_a_listed_command_and_everything_it_started_parent_first() {
        let f = shell_terminal();
        let got = to_stop(&f, &[root(Kind::Pty, 1, 10)], &target(Kind::Pty, 1, 11, Some(2_000))).unwrap();
        assert_eq!(got.iter().map(|(p, _)| *p).collect::<Vec<_>>(), [11, 12, 13]);
    }

    #[test]
    fn stop_takes_nothing_a_list_did_not_show() {
        let f = shell_terminal();
        let roots = [root(Kind::Pty, 1, 10), root(Kind::Chat, 1, 999)];
        let ok = target(Kind::Pty, 1, 11, Some(2_000));
        assert!(to_stop(&f, &roots, &ok).is_some());
        // another session, or another kind of session with the same number
        assert!(to_stop(&f, &roots, &Target { session: 2, ..ok }).is_none());
        assert!(to_stop(&f, &roots, &Target { kind: Kind::Chat, ..ok }).is_none());
        // the same number from another run of a command: it started at another time
        assert!(to_stop(&f, &roots, &Target { started: Some(2_001), ..ok }).is_none());
        assert!(to_stop(&f, &roots, &Target { started: None, ..ok }).is_none());
        // the session's own shell, a process deeper in the command, and one under no session at all
        assert!(to_stop(&f, &roots, &target(Kind::Pty, 1, 10, Some(1_000))).is_none());
        assert!(to_stop(&f, &roots, &target(Kind::Pty, 1, 13, Some(2_020))).is_none());
        assert!(to_stop(&f, &roots, &target(Kind::Pty, 1, 4_242, Some(2_000))).is_none());
        // no sessions: nothing
        assert!(to_stop(&f, &[], &ok).is_none());
    }

    #[test]
    fn stop_never_takes_the_app_itself_even_if_a_table_says_it_runs_under_a_command() {
        let mut f = shell_terminal();
        let me = std::process::id();
        f.add(13, me, "/app/manut", &["manut"], 9_000);
        let got = to_stop(&f, &[root(Kind::Pty, 1, 10)], &target(Kind::Pty, 1, 11, Some(2_000))).unwrap();
        assert!(!got.iter().any(|(p, _)| *p == me));
    }

    #[test]
    fn a_process_is_the_one_listed_only_while_it_has_the_same_program_and_start() {
        let f = shell_terminal();
        let then = f.info(11).unwrap();
        assert!(same(&f, 11, &then));
        // its number went to another process: another start, or another program
        assert!(!same(&f, 11, &Info { started: Some(1), ..then.clone() }));
        assert!(!same(&f, 11, &Info { exe: "/bin/other".into(), ..then.clone() }));
        // it is gone
        assert!(!same(&f, 4_242, &then));
    }

    #[cfg(unix)]
    mod real {
        use super::super::*;
        use std::process::{Child, Command, Stdio};
        use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

        fn wait_for<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
            let until = Instant::now() + Duration::from_secs(10);
            loop {
                if let Some(v) = f() {
                    return v;
                }
                assert!(Instant::now() < until, "gave up waiting for {what}");
                std::thread::sleep(Duration::from_millis(40));
            }
        }

        fn sh(script: &str) -> Child {
            Command::new("/bin/sh").args(["-c", script]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap()
        }

        fn root_of(child: &Child) -> Root {
            Root { kind: Kind::Pty, session: 1, pid: child.id(), folder: PathBuf::from("/tmp"), started: process_start(child.id()) }
        }

        /// Everything under `child`, and `child`, ended: a test leaves nothing running.
        fn reap(mut child: Child) {
            for p in subtree(&look(), child.id()) {
                unsafe { libc::kill(p as libc::pid_t, libc::SIGKILL) };
            }
            let _ = child.kill();
            let _ = child.wait();
        }

        /// A new look at the computer's processes. A `System` keeps who is whose child (on Linux) for as long as it lives, so
        /// each look that waits for a process to appear takes a new one.
        fn look() -> System {
            System::new()
        }

        fn alive(pid: u32) -> bool {
            look().info(pid).is_some()
        }

        #[test]
        fn resources_read_this_process_footprint_and_cpu_between_two_reads() {
            let mut meter = ResourceMeter::default();
            let first = meter.read(&[], true).unwrap().app.expect("the test's own process can be read");
            assert!(first.memory_bytes > 0);
            assert!(first.cpu_percent.is_none());
            let until = Instant::now() + Duration::from_millis(80);
            let mut value = 1u64;
            while Instant::now() < until { value = std::hint::black_box(value.wrapping_mul(17).wrapping_add(3)); }
            let next = meter.read(&[], false).unwrap().app.unwrap();
            assert!(next.memory_bytes > 0);
            assert!(next.cpu_percent.unwrap() > 0.0, "the busy test process used CPU between its two reads");
            let cpu_time = || {
                let mut ru: libc::rusage = unsafe { std::mem::zeroed() };
                assert_eq!(unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut ru) }, 0);
                (ru.ru_utime.tv_sec as u64 + ru.ru_stime.tv_sec as u64) * 1_000_000_000 + (ru.ru_utime.tv_usec as u64 + ru.ru_stime.tv_usec as u64) * 1000
            };
            let before = cpu_time();
            let os = look();
            let own = os.info(std::process::id()).unwrap();
            let counters = checked_counters(&os, std::process::id(), &own).unwrap();
            let after = cpu_time();
            // A tick treated as a nanosecond on Apple silicon underreports by the Mach timebase factor.
            assert!(counters.cpu_ns + 20_000_000 >= before && counters.cpu_ns <= after + 20_000_000,
                "CPU must be nanoseconds: getrusage {before}..{after}, reader {}", counters.cpu_ns);
            assert!(meter.read(&[], true).unwrap().app.unwrap().cpu_percent.is_none());
        }

        #[test]
        fn resources_refuse_a_real_process_once_it_ends() {
            let mut child = sh("sleep 60");
            let info = wait_for("the test child's counters after exec", || {
                let os = look();
                let info = os.info(child.id())?;
                checked_counters(&os, child.id(), &info).map(|_| info)
            });
            child.kill().unwrap();
            child.wait().unwrap();
            assert!(checked_counters(&look(), child.id(), &info).is_none());
        }

        #[test]
        fn roots_name_terminals_and_chats_apart_though_their_numbers_may_match() {
            let tmp = std::env::temp_dir().canonicalize().unwrap();
            let sessions = Sessions::default();
            let chats = ChatSessions::default();
            let pty = sessions.spawn(vec!["/bin/sh".into(), "-c".into(), "sleep 66".into()], &tmp, None, &[], 80, 24, |_| {}).unwrap();
            let chat = chats.spawn(vec!["/bin/sh".into(), "-c".into(), "trap '' HUP; sleep 67".into()], &tmp, None, &[], Box::new(crate::agent_chat::Claude::default()), |_| {}).unwrap();
            let previews = Previews::default();
            // each table counts from one, so the same number can be a terminal and a chat: the kind tells them apart
            let roots = roots_of(&sessions, &chats, &previews);
            assert_eq!(roots.iter().map(|r| (r.kind, r.session)).collect::<Vec<_>>(), [(Kind::Pty, pty), (Kind::Chat, chat)]);
            assert!(roots.iter().all(|r| r.pid > 1 && r.folder == tmp), "{roots:?}");
            sessions.close_all();
            chats.close_all();
            assert!(roots_of(&sessions, &chats, &previews).is_empty());
        }

        #[test]
        fn reads_a_real_command_under_a_real_session_with_its_arguments_and_start() {
            let session = sh("sleep 61 & wait");
            let root = root_of(&session);
            let row = wait_for("the sleep", || commands(&look(), std::slice::from_ref(&root)).into_iter().find(|r| r.argv.get(1).is_some_and(|a| a == "61")));
            assert!(row.argv[0].ends_with("sleep"), "{:?}", row.argv);
            assert!(row.ports.is_empty());
            let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
            let started = row.started.expect("the system says when it started");
            assert!(now >= started.saturating_sub(2_000) && now - started.min(now) < 20_000, "started {started}, now {now}");
            reap(session);
        }

        #[test]
        fn the_real_list_holds_this_process_and_says_its_group_and_session() {
            let os = system::System::new();
            let me = std::process::id();
            assert!(os.all().contains(&me));
            let g = os.groups(me).expect("this process has a group");
            assert!(g.pgid > 0 && g.sid > 0);
            assert_eq!(os.groups(u32::MAX), None);
        }

        #[test]
        fn reads_the_port_this_process_listens_on_and_not_a_connection_to_it() {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let client = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            let (_peer, _) = listener.accept().unwrap();
            let ports = System::new().ports(std::process::id());
            assert!(ports.contains(&port), "{ports:?} should hold {port}");
            // the connection's own end is no listener
            let own = client.local_addr().unwrap().port();
            assert!(!ports.contains(&own), "{ports:?} must not hold the client's {own}");
            drop(client);
            drop(listener);
            assert!(!System::new().ports(std::process::id()).contains(&port));
        }

        #[test]
        fn reads_the_address_this_process_listens_on_in_each_family_and_tells_one_port_on_two_addresses_apart() {
            let v4 = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = v4.local_addr().unwrap().port();
            // The very case of item 108l: another socket on the same port at the other loopback address. A machine with no
            // IPv6 loopback (a container) cannot make it, and then only the IPv4 half is checked.
            let v6 = std::net::TcpListener::bind(("::1", port)).ok();
            let mine = System::new().listeners(std::process::id());
            let at = |mine: &[Listener], addr: &str| mine.iter().any(|l| (l.addr, l.port) == (addr.parse().unwrap(), port));
            assert!(at(&mine, "127.0.0.1"), "{mine:?} should hold 127.0.0.1:{port}");
            assert_eq!(at(&mine, "::1"), v6.is_some(), "{mine:?}: ::1:{port} is there exactly when it was bound");
            // The page's list of ports does not tell them apart, and the listeners do.
            assert!(System::new().ports(std::process::id()).contains(&port));
            // Let go of the IPv4 one and only the IPv6 one is left: the address, not the port, says what ended.
            drop(v4);
            let mine = System::new().listeners(std::process::id());
            assert!(!at(&mine, "127.0.0.1"), "{mine:?}");
            assert_eq!(at(&mine, "::1"), v6.is_some(), "{mine:?}");
        }

        /// A TCP listener on 127.0.0.1:`port` (0 for any) with SO_REUSEPORT, so that a second can stand on the same address
        /// and port: the way another program stands where a preview listens. Loopback only.
        fn shared_listener(port: u16) -> std::net::TcpListener {
            use std::os::fd::FromRawFd;
            unsafe {
                let fd = libc::socket(libc::AF_INET, libc::SOCK_STREAM, 0);
                assert!(fd >= 0, "socket: {}", std::io::Error::last_os_error());
                let listener = std::net::TcpListener::from_raw_fd(fd);
                // As std does for its own sockets, so no other test's child keeps this one past its exec.
                assert_eq!(libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC), 0);
                let one: libc::c_int = 1;
                for option in [libc::SO_REUSEADDR, libc::SO_REUSEPORT] {
                    let set = libc::setsockopt(fd, libc::SOL_SOCKET, option, (&one as *const libc::c_int).cast(), std::mem::size_of::<libc::c_int>() as libc::socklen_t);
                    assert_eq!(set, 0, "setsockopt: {}", std::io::Error::last_os_error());
                }
                let mut addr: libc::sockaddr_in = std::mem::zeroed();
                #[cfg(target_os = "macos")]
                {
                    addr.sin_len = std::mem::size_of::<libc::sockaddr_in>() as u8;
                }
                addr.sin_family = libc::AF_INET as libc::sa_family_t;
                addr.sin_port = port.to_be();
                addr.sin_addr.s_addr = u32::from(std::net::Ipv4Addr::LOCALHOST).to_be();
                let bound = libc::bind(fd, (&addr as *const libc::sockaddr_in).cast(), std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t);
                assert_eq!(bound, 0, "bind 127.0.0.1:{port}: {}", std::io::Error::last_os_error());
                assert_eq!(libc::listen(fd, 8), 0, "listen: {}", std::io::Error::last_os_error());
                listener
            }
        }

        /// Item 108m: the read of every listener finds a socket another program holds on the very address and port this
        /// process listens on, and names the two apart as each one's own process's read names it. macOS's own list of
        /// sockets (`net.inet.tcp.pcblist_n`) shows a program its own sockets only, so a read built on it passes any test
        /// whose sockets are all its own, and fails this one.
        #[test]
        fn the_read_of_every_listener_finds_another_programs_socket_on_the_very_address_and_port_and_names_it_apart() {
            use std::os::fd::AsRawFd;
            use std::os::unix::process::CommandExt;
            let ours = shared_listener(0);
            let port = ours.local_addr().unwrap().port();
            let theirs = shared_listener(port);
            let fd = theirs.as_raw_fd();
            // The child alone is handed the second socket, as a copy without CLOEXEC that `sleep` keeps; the test's own copy
            // has CLOEXEC and is closed once the child runs, so the child is its only holder.
            let mut child = unsafe {
                Command::new("sleep")
                    .arg("30")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .pre_exec(move || if libc::dup(fd) >= 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) })
                    .spawn()
                    .unwrap()
            };
            drop(theirs);
            let on_port = |pid: u32| System::new().listeners(pid).into_iter().filter(|l| l.port == port).collect::<Vec<_>>();
            let their_socket = wait_for("the child's socket", || on_port(child.id()).first().copied());
            let mine = on_port(std::process::id());
            assert_eq!(mine.len(), 1, "{mine:?}");
            let (mine, loopback) = (mine[0], IpAddr::from([127, 0, 0, 1]));
            assert_eq!((mine.addr, their_socket.addr), (loopback, loopback));
            assert_ne!(mine.socket, their_socket.socket, "two sockets on one address and port have two names");
            // The read of every listener finds both, each with the name its own process's read gives it, and nothing else.
            let everyone = listening_on(port).unwrap();
            assert!(everyone.contains(&mine) && everyone.contains(&their_socket), "{everyone:?} should hold {mine:?} and {their_socket:?}");
            assert!(everyone.iter().all(|l| l.port == port && l.addr == loopback), "{everyone:?}");
            // The child ends, and its socket with it; the test's own is still found.
            let _ = child.kill();
            let _ = child.wait();
            wait_for("the child's socket to close", || (!listening_on(port).unwrap().contains(&their_socket)).then_some(()));
            assert!(listening_on(port).unwrap().contains(&mine));
            drop(ours);
        }

        #[test]
        fn reads_the_port_of_a_server_a_command_started_two_levels_down() {
            if Command::new("python3").arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| !s.success()).unwrap_or(true) {
                eprintln!("no python3 here: skipped");
                return;
            }
            let dir = std::env::temp_dir().join(format!("manut-running-port-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let file = dir.join("port");
            let py = "import socket,sys,time; s=socket.socket(); s.bind(('127.0.0.1',0)); s.listen(); open(sys.argv[1],'w').write(str(s.getsockname()[1])); time.sleep(60)";
            // session shell, then a script (a command), then the server under it
            let session = sh(&format!("sh -c \"python3 -c \\\"{py}\\\" {}; true\" & wait", file.display()));
            let port: u16 = wait_for("the server's port", || std::fs::read_to_string(&file).ok()?.trim().parse().ok());
            let root = root_of(&session);
            let row = wait_for("the command with the port", || commands(&look(), std::slice::from_ref(&root)).into_iter().find(|r| r.ports.contains(&port)));
            assert_eq!(row.ports, [port]);
            let preview = Root { kind: Kind::Preview, session: 7, ..root.clone() };
            let listeners = session_ports(&look(), &[preview]);
            assert_eq!(listeners[0].ports, [port]);
            assert_eq!(preview_port_url(&listeners, 7), Some(format!("http://localhost:{port}/")));
            assert_eq!(preview_port_url(&listeners, 8), None);
            reap(session);
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn stops_a_command_and_what_it_started_and_nothing_else() {
            // the command is a shell given a script that starts a `sleep`; a sibling command and a stranger must live
            let session = sh("sh -c 'sleep 62; true' & sleep 63 & wait");
            let stranger = sh("sleep 64");
            let roots = [root_of(&session)];
            let (wrapper, sleeper) = wait_for("both commands", || {
                let os = look();
                let rows = commands(&os, &roots);
                let w = rows.iter().find(|r| r.argv.get(1).is_some_and(|a| a == "-c"))?.clone();
                let s = rows.iter().find(|r| r.argv.get(1).is_some_and(|a| a == "63"))?.clone();
                // the wrapper's own `sleep` must be there before it is stopped
                (!w.ports.is_empty() || subtree(&os, w.pid).len() > 1).then_some((w, s))
            });
            let inner: Vec<u32> = subtree(&look(), wrapper.pid);
            assert!(inner.len() >= 2, "{inner:?}");
            let t = Target { kind: Kind::Pty, session: 1, pid: wrapper.pid, started: wrapper.started };
            assert_eq!(system::stop_in(&look(), &roots, &t, Duration::from_millis(300)), "stopping");
            wait_for("the command and its sleep to end", || inner.iter().all(|p| !alive(*p)).then_some(()));
            assert!(alive(sleeper.pid), "the sibling command was left alone");
            assert!(alive(stranger.id()), "a process under no session was left alone");
            assert!(alive(session.id()), "the session's own program was left alone");
            // again: it is not there
            assert_eq!(system::stop_in(&look(), &roots, &t, Duration::from_millis(300)), "gone");
            reap(session);
            reap(stranger);
        }

        #[test]
        fn a_stale_start_time_stops_nothing() {
            let session = sh("sleep 65 & wait");
            let roots = [root_of(&session)];
            let row = wait_for("the sleep", || commands(&look(), &roots).into_iter().find(|r| r.argv.get(1).is_some_and(|a| a == "65")));
            let stale = Target { kind: Kind::Pty, session: 1, pid: row.pid, started: row.started.map(|s| s + 1) };
            assert_eq!(system::stop_in(&look(), &roots, &stale, Duration::from_millis(100)), "gone");
            std::thread::sleep(Duration::from_millis(400));
            assert!(alive(row.pid));
            reap(session);
        }

        #[test]
        fn a_command_that_ignores_the_polite_signal_is_killed_after_the_grace() {
            let session = sh("sh -c 'trap \"\" TERM; while true; do sleep 1; done' & wait");
            let roots = [root_of(&session)];
            let row = wait_for("the looping command", || commands(&look(), &roots).into_iter().find(|r| r.argv.get(1).is_some_and(|a| a == "-c")));
            // give its shell time to set the trap before the signal
            std::thread::sleep(Duration::from_millis(300));
            let t = Target { kind: Kind::Pty, session: 1, pid: row.pid, started: row.started };
            assert_eq!(system::stop_in(&look(), &roots, &t, Duration::from_millis(400)), "stopping");
            wait_for("the kill", || (!alive(row.pid)).then_some(()));
            reap(session);
        }
    }

    // ---- the readers' parsers (any unix) --------------------------------------------------------

    #[cfg(unix)]
    mod parsers {
        use super::super::system::{parse_listening, parse_table, scan, socket_inode, stat_start_ticks, stat_counters, Holders, SCAN_PROCS_MAX, SCAN_SOCKETS_MAX};
        use super::super::Listener;
        use std::collections::{HashMap, HashSet};

        /// One listener at an exact address, named by its inode, as a test names it.
        fn at(addr: &str, port: u16, inode: u64) -> Listener { Listener { addr: addr.parse().unwrap(), port, socket: inode } }

        #[test]
        fn a_proc_link_names_a_socket_by_its_inode() {
            assert_eq!(socket_inode("socket:[12345]"), Some(12345));
            for no in ["pipe:[1]", "/dev/null", "socket:[x]", "socket:[12", "anon_inode:[eventpoll]"] {
                assert_eq!(socket_inode(no), None, "{no}");
            }
        }

        #[test]
        fn the_listening_rows_of_a_tcp_table_that_belong_to_the_given_sockets_give_their_ports() {
            let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
                \x20  0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345 1 ffff 100 0 0 10 0\n\
                \x20  1: 00000000:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 99999 1 ffff 100 0 0 10 0\n\
                \x20  2: 0100007F:C350 0100007F:0BB8 01 00000000:00000000 00:00000000 00000000  1000        0 55555 1 ffff 100 0 0 10 0\n\
                \x20  3: 00000000000000000000000001000000:1771 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 777 1 ffff 100 0 0 10 0\n";
            let ours: HashSet<u64> = HashSet::from([12345, 55555, 777]);
            // 0BB8 is 3000, 1771 is 6001; the connection (state 01) is no listener and 99999 is another process's
            assert_eq!(parse_listening(table, &ours), [at("127.0.0.1", 3000, 12345), at("::1", 6001, 777)]);
            assert!(parse_listening(table, &HashSet::new()).is_empty());
            assert!(parse_listening("", &ours).is_empty());
            assert!(parse_listening("header only\n", &ours).is_empty());
            assert!(parse_listening("  sl\n garbage line\n 0: x\n", &ours).is_empty());
        }

        #[test]
        fn a_tcp_table_row_gives_the_address_it_listens_on_in_either_family_and_none_it_did_not_have() {
            // Each row is a listener of one of our sockets; only the local address and the port after it differ.
            let row = |local: &str, inode: u64| format!("  0: {local} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 {inode} 1 ffff 100 0 0 10 0\n");
            let table = |rows: &[String]| format!("  sl  local_address ...\n{}", rows.concat());
            let ours: HashSet<u64> = (1..=9).collect();
            let read = |local: &str| parse_listening(&table(&[row(local, 1)]), &ours);
            // IPv4: the loopback, another loopback address, a wildcard and a network address.
            assert_eq!(read("0100007F:1435"), [at("127.0.0.1", 5173, 1)]);
            assert_eq!(read("0200007F:1435"), [at("127.0.0.2", 5173, 1)]);
            assert_eq!(read("00000000:1435"), [at("0.0.0.0", 5173, 1)]);
            assert_eq!(read("0501A8C0:1435"), [at("192.168.1.5", 5173, 1)]);
            // IPv6: the loopback, a wildcard, and an IPv4 address in its mapped form, which is that IPv4 address.
            assert_eq!(read("00000000000000000000000001000000:1435"), [at("::1", 5173, 1)]);
            assert_eq!(read("00000000000000000000000000000000:1435"), [at("::", 5173, 1)]);
            assert_eq!(read("0000000000000000FFFF00000100007F:1435"), [at("127.0.0.1", 5173, 1)]);
            // Two sockets on one port in two families stay two listeners: the port alone would have said one.
            assert_eq!(parse_listening(&table(&[row("0100007F:1435", 1), row("00000000000000000000000001000000:1435", 2)]), &ours), [at("127.0.0.1", 5173, 1), at("::1", 5173, 2)]);
            // An address that is neither eight nor thirty-two hex digits, or not hex, leaves its row out.
            for bad in ["0100:1435", "0100007F00:1435", "ZZZZZZZZ:1435", "0000000000000000FFFF00000100007:1435", ":1435"] {
                assert!(read(bad).is_empty(), "{bad}");
            }
        }

        #[test]
        fn the_whole_tcp_table_gives_every_listener_on_a_port_whoever_holds_it_and_refuses_a_row_it_cannot_read() {
            let row = |local: &str, state: &str, inode: u64| format!("  0: {local} 00000000:0000 {state} 00000000:00000000 00:00000000 00000000  1000        0 {inode} 1 ffff 100 0 0 10 0\n");
            let table = |rows: &[String]| format!("  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n{}", rows.concat());
            // A preview on the wildcard `::`, another program on exactly `::1` with the same port (1435 is 5173), a third on
            // the next port, and a connection to the preview (state 01): the two listeners on the port are found, each by its
            // own inode, whichever process holds it.
            let rows = [
                row("00000000000000000000000000000000:1435", "0A", 11),
                row("00000000000000000000000001000000:1435", "0A", 22),
                row("00000000000000000000000001000000:1436", "0A", 33),
                row("00000000000000000000000001000000:1435", "01", 44),
            ];
            assert_eq!(parse_table(&table(&rows), 5173), Ok(vec![at("::", 5173, 11), at("::1", 5173, 22)]));
            assert_eq!(parse_table(&table(&rows), 5174), Ok(vec![at("::1", 5174, 33)]));
            assert_eq!(parse_table(&table(&rows), 6000), Ok(vec![]));
            // Two sockets on one address and port (both with SO_REUSEPORT) are two listeners, told apart by their inodes.
            let shared = [row("0100007F:1435", "0A", 5), row("0100007F:1435", "0A", 6)];
            assert_eq!(parse_table(&table(&shared), 5173), Ok(vec![at("127.0.0.1", 5173, 5), at("127.0.0.1", 5173, 6)]));
            assert_eq!(parse_table("", 5173), Ok(vec![]));
            assert_eq!(parse_table(&table(&[]), 5173), Ok(vec![]));
            // A row that cannot be read could be the very socket looked for, so it refuses the whole table, where the reader
            // of one process's sockets leaves it out.
            let no_inode = row("0100007F:1435", "0A", 0).replace(" 0 1 ffff", " x 1 ffff");
            for bad in ["  0: garbage\n".to_string(), row("ZZZZ:1435", "0A", 1), row("0100007F", "0A", 1), row("0100007F:XYZ", "0A", 1), row("0100:1435", "0A", 1), no_inode] {
                assert!(parse_table(&table(&[rows[0].clone(), bad.clone()]), 5173).is_err(), "{bad:?}");
            }
        }

        /// Processes, their sockets and what each listens on, as a test writes them, and the errno any of them fails with.
        #[derive(Default, Clone)]
        struct Table {
            /// `None`: the list of processes failed.
            pids: Option<Vec<u32>>,
            sockets: HashMap<u32, Result<Vec<i32>, i32>>,
            listeners: HashMap<(u32, i32), Result<Option<Listener>, i32>>,
            /// The processes that run as another user now, though they were this user's when the list was made.
            left: HashSet<u32>,
        }
        impl Holders for Table {
            fn pids(&self) -> Result<Vec<u32>, i32> { self.pids.clone().ok_or(libc::ENOMEM) }
            fn sockets(&self, pid: u32) -> Result<Vec<i32>, i32> { self.sockets.get(&pid).cloned().unwrap_or(Ok(Vec::new())) }
            fn listener(&self, pid: u32, fd: i32) -> Result<Option<Listener>, i32> { self.listeners.get(&(pid, fd)).cloned().unwrap_or(Ok(None)) }
            fn still_ours(&self, pid: u32) -> bool { !self.left.contains(&pid) }
        }

        #[test]
        fn every_listener_on_a_port_is_found_in_every_process_and_only_what_can_hold_nothing_is_skipped() {
            let (preview, other) = (at("::", 5173, 1), at("::1", 5173, 2));
            let mut t = Table { pids: Some(vec![10, 20, 30, 40]), ..Table::default() };
            // The preview's process, another program of the same user's, one listening on another port, and one whose only
            // socket is no listener.
            t.sockets.insert(10, Ok(vec![3, 4]));
            t.listeners.insert((10, 3), Ok(Some(preview)));
            t.listeners.insert((10, 4), Ok(None));
            t.sockets.insert(20, Ok(vec![7]));
            t.listeners.insert((20, 7), Ok(Some(other)));
            t.sockets.insert(30, Ok(vec![5]));
            t.listeners.insert((30, 5), Ok(Some(at("127.0.0.1", 8080, 3))));
            t.sockets.insert(40, Ok(vec![9]));
            assert_eq!(scan(&t, 5173), Ok(vec![preview, other]));
            assert_eq!(scan(&t, 8080), Ok(vec![at("127.0.0.1", 8080, 3)]));
            assert_eq!(scan(&t, 9999), Ok(vec![]));
            // A process that ended since the list was made, or waits to be reaped, holds nothing, and neither does a
            // descriptor closed, or replaced by one that is no socket, since its process was read.
            t.sockets.insert(30, Err(libc::ESRCH));
            t.sockets.insert(40, Ok(vec![9, 11, 12]));
            t.listeners.insert((40, 9), Err(libc::EBADF));
            t.listeners.insert((40, 11), Err(libc::ENOTSOCK));
            t.listeners.insert((40, 12), Err(libc::ESRCH));
            assert_eq!(scan(&t, 5173), Ok(vec![preview, other]));
            // A process of this user's that will not be read could hold anything, so it refuses the whole read, as does a
            // socket that would not be read, a list that may have been cut short, and a list of processes that failed.
            for refusal in [libc::EPERM, libc::ENOMEM, libc::E2BIG, libc::EIO, 0] {
                let mut process = t.clone();
                process.sockets.insert(30, Err(refusal));
                assert!(scan(&process, 5173).is_err(), "a process that answered {refusal}");
                let mut socket = t.clone();
                socket.listeners.insert((20, 7), Err(refusal));
                assert!(scan(&socket, 5173).is_err(), "a socket that answered {refusal}");
            }
            assert!(scan(&Table { pids: None, ..t.clone() }, 5173).is_err());
            // One that refuses because it runs as another user now (it started `ps`, which is setuid, since the list was
            // made) is out of the read, as another user's process always is; what it was seen to hold before stays found.
            let mut left = t.clone();
            left.sockets.insert(30, Err(libc::EPERM));
            left.sockets.insert(20, Ok(vec![6, 7]));
            left.listeners.insert((20, 6), Ok(Some(at("::1", 5173, 5))));
            left.listeners.insert((20, 7), Err(libc::EPERM));
            left.left.extend([20, 30]);
            assert_eq!(scan(&left, 5173), Ok(vec![preview, at("::1", 5173, 5)]));
            // but only a refusal for that reason: anything else from it still refuses the whole read.
            left.sockets.insert(30, Err(libc::EIO));
            assert!(scan(&left, 5173).is_err());
        }

        #[test]
        fn a_read_of_every_listener_past_its_bounds_is_refused_whole_and_never_cut_short() {
            // More processes than the bound, though none holds a socket, and exactly the bound.
            assert!(scan(&Table { pids: Some((1..=SCAN_PROCS_MAX as u32 + 1).collect()), ..Table::default() }, 5173).is_err());
            assert_eq!(scan(&Table { pids: Some((1..=SCAN_PROCS_MAX as u32).collect()), ..Table::default() }, 5173), Ok(vec![]));
            // More sockets in all than the bound: the one past it is the listener looked for, which a read cut short would miss.
            let mut t = Table { pids: Some(vec![1, 2]), ..Table::default() };
            t.sockets.insert(1, Ok((0..SCAN_SOCKETS_MAX as i32).collect()));
            t.sockets.insert(2, Ok(vec![0]));
            t.listeners.insert((2, 0), Ok(Some(at("::1", 5173, 9))));
            assert!(scan(&t, 5173).is_err());
            t.sockets.insert(1, Ok((0..SCAN_SOCKETS_MAX as i32 - 1).collect()));
            assert_eq!(scan(&t, 5173), Ok(vec![at("::1", 5173, 9)]));
        }

        #[test]
        fn a_start_time_is_the_22nd_field_counted_from_the_last_parenthesis() {
            let stat = "1234 (node) S 1 1234 1234 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 1 0 987654 12345678 1000 18446744073709551615 1 1 0 0 0 0 0 0 0 0 0 0 17 3 0 0 0 0 0";
            assert_eq!(stat_start_ticks(stat), Some(987_654));
            // a name with spaces and parentheses in it
            let odd = "99 (my (weird) name) R 1 99 99 0 -1 4194560 1 0 0 0 1 2 0 0 20 0 1 0 424242 1 1 1";
            assert_eq!(stat_start_ticks(odd), Some(424_242));
            assert_eq!(stat_start_ticks("1 (short) S 1"), None);
            assert_eq!(stat_start_ticks("no parenthesis at all"), None);
        }

        #[test]
        fn resources_linux_counts_own_cpu_ticks_and_rss_pages_with_the_system_units() {
            let stat = "99 (my (weird) name) R 1 99 99 0 -1 4194560 1 0 0 0 125 75 999 999 20 0 1 0 424242 12345678 1000";
            let got = stat_counters(stat, 100, 4096).unwrap();
            assert_eq!(got.cpu_ns, 2_000_000_000);
            assert_eq!(got.memory_bytes, 4_096_000);
            for (text, hz, page) in [("short", 100, 4096), (stat, 0, 4096), (stat, 100, -1)] {
                assert!(stat_counters(text, hz, page).is_none());
            }
            assert!(stat_counters(&stat.replace("1000", "-1"), 100, 4096).is_none());
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_macos_socket_is_read_by_the_offsets_of_the_sdks_own_structure() {
        use super::system::{layout, listener_port};
        let super::system::Layout { size, kind, port, state, tcp, listen, .. } = layout().unwrap();
        let mut buf = [0u8; 792];
        assert_eq!(buf.len(), size);
        let put = |buf: &mut [u8; 792], at: usize, v: i32| buf[at..at + 4].copy_from_slice(&v.to_ne_bytes());
        put(&mut buf, kind, tcp);
        put(&mut buf, state, listen);
        // port 3000 as the network sends it: 0x0BB8, big end first, in the int's low two bytes
        put(&mut buf, port, i32::from(u16::from_ne_bytes(3000u16.to_be_bytes())));
        assert_eq!(listener_port(&buf), Some(3000));
        // a TCP socket that is not listening, a socket of another kind, and a listener of another kind
        let mut not_listening = buf;
        put(&mut not_listening, state, 4);
        assert_eq!(listener_port(&not_listening), None);
        let mut udp = buf;
        put(&mut udp, kind, 1);
        assert_eq!(listener_port(&udp), None);
        assert_eq!(listener_port(&[0u8; 792]), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_macos_socket_gives_its_local_address_by_the_sdks_offsets_in_every_form_it_can_take() {
        use super::system::{layout, listener_of, local_address, Layout};
        let Layout { size, socket: name, kind, port, state, vflag, addr, tcp, listen, v4, v6 } = layout().unwrap();
        // The kernel's name for the socket, as eight bytes the reader takes whole.
        const NAME: u64 = 0x1234_5678_9abc_def0;
        // A listening TCP socket on port 5173 whose local address is `raw` in the family `flags` says.
        let socket = |flags: u8, raw: [u8; 16]| {
            let mut buf = [0u8; 792];
            assert_eq!(buf.len(), size);
            buf[name..name + 8].copy_from_slice(&NAME.to_ne_bytes());
            buf[kind..kind + 4].copy_from_slice(&tcp.to_ne_bytes());
            buf[state..state + 4].copy_from_slice(&listen.to_ne_bytes());
            buf[port..port + 4].copy_from_slice(&i32::from(u16::from_ne_bytes(5173u16.to_be_bytes())).to_ne_bytes());
            buf[vflag] = flags;
            buf[addr..addr + 16].copy_from_slice(&raw);
            buf
        };
        let at = |a: &str| Some(Listener { addr: a.parse().unwrap(), port: 5173, socket: NAME });
        // An IPv4 address sits in the last four bytes of the union, in network order, the first twelve being padding.
        let v4_at = |a: [u8; 4]| { let mut raw = [0u8; 16]; raw[12..].copy_from_slice(&a); raw };
        assert_eq!(listener_of(&socket(v4, v4_at([127, 0, 0, 1]))), at("127.0.0.1"));
        assert_eq!(listener_of(&socket(v4, v4_at([0, 0, 0, 0]))), at("0.0.0.0"));
        assert_eq!(listener_of(&socket(v4, v4_at([192, 168, 1, 5]))), at("192.168.1.5"));
        // An IPv6 address fills the union: the loopback, a wildcard, a dual-stack wildcard (both flags), and a mapped IPv4.
        let loopback6 = { let mut raw = [0u8; 16]; raw[15] = 1; raw };
        assert_eq!(listener_of(&socket(v6, loopback6)), at("::1"));
        assert_eq!(listener_of(&socket(v6, [0; 16])), at("::"));
        assert_eq!(listener_of(&socket(v4 | v6, [0; 16])), at("::"));
        let mapped = { let mut raw = [0u8; 16]; raw[10] = 0xff; raw[11] = 0xff; raw[12..].copy_from_slice(&[127, 0, 0, 1]); raw };
        assert_eq!(listener_of(&socket(v6, mapped)), at("127.0.0.1"));
        // The same bytes mean different addresses in the two families, so the flag decides which way they are read.
        assert_eq!(local_address(&socket(v4, loopback6)).map(|a| a.to_string()).as_deref(), Some("0.0.0.1"));
        assert_eq!(local_address(&socket(v6, v4_at([127, 0, 0, 1]))).map(|a| a.to_string()).as_deref(), Some("::7f00:1"));
        // A socket that says no family has no address to give, so it is no listener at all rather than one made up.
        assert_eq!(local_address(&socket(0, loopback6)), None);
        assert_eq!(listener_of(&socket(0, v4_at([127, 0, 0, 1]))), None);
        // And what is not a listening TCP socket is still none, whatever its address.
        let mut not_listening = socket(v4, v4_at([127, 0, 0, 1]));
        not_listening[state..state + 4].copy_from_slice(&4i32.to_ne_bytes());
        assert_eq!(listener_of(&not_listening), None);
    }
}
