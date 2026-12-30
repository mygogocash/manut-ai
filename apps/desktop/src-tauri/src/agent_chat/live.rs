//! Live chat processes: [`ChatSessions`] starts the allow-listed agent on pipes, feeds its lines to the adapter
//! for that agent, writes the adapter's replies back, hands the events to the page in coalesced batches, and
//! stops the whole process group when a session is closed or the app quits. It knows nothing of any one agent's
//! protocol: that stays behind [`Adapter`].

use super::*;
use super::subagents::{START_DEADLINE, exit_turn_end, exit_why, no_chat_mode, protocol_lines, refused_chat_mode};
use super::codex::Codex;
use std::ffi::OsStr;
use zeroize::Zeroizing;

// ---------------------------------------------------------------------------------------------
// Live chat processes
// ---------------------------------------------------------------------------------------------

/// What a chat session sends back: events, then once, the exit (code; `None` after a signal) with the last
/// lines the program wrote to stderr.
#[derive(Debug, Clone, PartialEq)]
pub enum ChatOut {
    Event(Event),
    Exit(Option<i32>, String),
}

type ChatSink = Arc<Mutex<Box<dyn FnMut(ChatOut) + Send>>>;

/// Input for a chat's writer thread, which owns the program's stdin. `None` once the session is stopping:
/// dropping the last sender ends the writer thread, which closes stdin (the agents' orderly shutdown).
type ChatInputQueue = Arc<Mutex<Option<SyncSender<Vec<u8>>>>>;

struct ChatLive {
    stdin: ChatInputQueue,
    adapter: Arc<Mutex<Box<dyn Adapter>>>,
    sink: ChatSink,
    child: Arc<Mutex<Child>>,
    pid: u32,
    /// The child's original identity is kept before its reaper can release the pid.
    started: Option<u64>,
    /// the program and everything it started (`cmd.exe` and its `node.exe` on Windows)
    tree: Arc<Option<ProcessTree>>,
    exited: Arc<AtomicBool>,
    /// the folder it started in (what keeps running names its commands by it: [`ChatSessions::roots`])
    cwd: PathBuf,
}

/// One chat as a paired phone's list is told of it from the core (item 222, [`ChatSessions::phone_chats`]).
#[derive(Clone, Debug, PartialEq)]
pub struct PhoneChat {
    /// Its SESSIONS id.
    pub session: String,
    /// The chat's id in this process: what an answer or a Stop from the phone names (item 222b).
    pub id: u32,
    /// A turn of it runs now.
    pub working: bool,
    /// Its asks the core holds open: each request id with the generation of its record ([`AgentAsks::open_asks`]).
    ///
    /// [`AgentAsks::open_asks`]: crate::session_core::agent_asks::AgentAsks::open_asks
    pub open_asks: Vec<(String, u64)>,
}

/// Synchronization state for core-owned continuing-chat boot pre-start (item 218b): `list()` waits briefly while boot
/// pre-start is spawning saved continuing chats, and `reset_keeping(&keep)` tells it which sessions the page still wants.
#[derive(Default)]
struct BootRestore {
    active: bool,
    keep: Option<std::collections::HashSet<String>>,
}

/// Every running chat session of this app. [`ChatSessions::close_all`] runs on exit.
#[derive(Default)]
pub struct ChatSessions {
    #[cfg(target_os = "macos")]
    pub(super) daemon: Mutex<Option<crate::term_daemon::client::Backend>>,
    #[cfg(target_os = "macos")]
    pub(super) remote: Mutex<HashMap<u32, super::daemon::Remote>>,
    /// Daemon lanes this app closed by a person's Stop: they are dying, so a Restart or Resume does not wait for
    /// their record to end, and an adoption never picks one.
    #[cfg(target_os = "macos")]
    pub(super) closed_lanes: Mutex<std::collections::HashSet<String>>,
    /// This app's own handle on itself, weak, for daemon reconnect (item 267) and core steer-queue draining (item 219b).
    /// Empty in a ChatSessions not made by [`ChatSessions::new`].
    pub(super) me: std::sync::Weak<ChatSessions>,
    /// Held for the length of one reconnect, so two connections ending together are taken up one after the other.
    #[cfg(target_os = "macos")]
    pub(super) reconnecting: Mutex<()>,
    /// tests: how long a reconnect tries to reach the helper, in place of its ten seconds
    #[cfg(all(test, target_os = "macos"))]
    pub(super) redial_window: Mutex<Option<Duration>>,
    live: Mutex<HashMap<u32, ChatLive>>,
    /// The record of each chat a page that loads may take up again, and the page that listens to it (item 213, `adopt.rs`). Only
    /// a chat in `live` whose adapter says which asks it holds is here.
    pages: Mutex<HashMap<u32, super::adopt::Page>>,
    /// The app's journal (item 217, `session_core/journal.rs`): every event of each chat the page started for a SESSIONS row,
    /// and what the person sent it. None for Buddy's chats and in tests that do not ask for one.
    journal: Mutex<Option<Arc<crate::session_core::journal::Journal>>>,
    /// The SESSIONS id of each journalled chat, by chat id, so the person's own messages join its journal ([`ChatSessions::input`]).
    journaled: Mutex<HashMap<u32, (String, super::adopt::Page)>>,
    /// How many times main's page has begun loading another ([`ChatSessions::detach_pages`]). A chat that was starting when it
    /// changed is attached to a channel of the page that went, and is detached as it is kept ([`ChatSessions::keep_page`]).
    page_gen: AtomicU64,
    /// tests: runs once between a chat's start and its record being kept, as a page that begins loading there would
    #[cfg(test)]
    pub(crate) in_start: Mutex<Option<Box<dyn Fn(&ChatSessions) + Send>>>,
    /// tests: runs after an input was sent and before what the person sent is journalled, as a slow thread would pause there
    #[cfg(test)]
    pub(crate) after_input: Mutex<Option<Box<dyn Fn(&ChatSessions) + Send>>>,
    /// tests: runs with the chat's id right after a message was handed over and before its stop gate goes, as a slow send (a remote
    /// host's over the network) would hold the gate there (item 221g). Cloned out before it runs, so another chat's send never waits
    /// on this lock.
    #[cfg(test)]
    pub(crate) in_send: Mutex<Option<Arc<dyn Fn(u32) + Send + Sync>>>,
    /// What the core does at each turn's end of a chat a page may take up (item 219, `session_core/turn_end.rs`). None for
    /// Manut's chats and in tests that do not ask for one.
    turn_end: Mutex<Option<Arc<crate::session_core::turn_end::TurnEnd>>>,
    /// Every ask of a chat this process runs, an approval-core record decided once before its answer is delivered (item 216,
    /// `session_core/agent_asks.rs`). A chat's events reach it before any page hears them ([`ChatSessions::spawn`]).
    pub(super) asks: Arc<crate::session_core::agent_asks::AgentAsks>,
    /// Which of those chats are mid-turn, and the keep-awake edges that follow (item 216b, `session_core/turns.rs`): seen as the
    /// asks are, before any page, so the Mac stays awake through a turn whether or not a page is open.
    pub(super) turns: Arc<crate::session_core::turns::Turns>,
    /// What a lane's own window sent through the core, by its command id (item 221d, [`ChatSessions::lane_send`]): recorded before the
    /// message goes, so the same id never sends twice.
    lane_commands: Mutex<crate::session_core::lane_commands::LaneCommands>,
    /// What a lane's own window sent while main's page was not answering, held for main's page to send (item 221e,
    /// [`ChatSessions::lane_send`]): the core never sends a window's message itself.
    lane_held: Mutex<crate::session_core::lane_held::LaneHeld>,
    /// Core-owned steer queue for recorded chats (item 219b): survives page reloads and drains one held message per turn end.
    steer_queue: Arc<crate::session_core::steer_queue::SteerQueue>,
    /// Coordination for core-owned continuing-chat boot restore (item 218b).
    boot_restore: Arc<(Mutex<BootRestore>, std::sync::Condvar)>,
    /// Held by a window's Stop from its check of the turn it names until the interrupt is handed over, and by every message sent in
    /// that time (item 221e): no message can start the next turn between the check and the stop, so a Stop reaches only the turn it
    /// named. Since item 221f each chat's reader takes it too, around reading what the agent printed and telling the core and the
    /// pages, so a turn the agent starts by itself (a watcher, a background task's notice) is numbered either before the Stop's check,
    /// which then finds it is not the turn named, or after the interrupt was handed over. What the agent printed and the reader has
    /// not read yet is no turn the core knows of: an agent that begins a turn by itself in that moment is the agent's own doing, and
    /// the interrupt reaches it as it would reach any turn the agent runs (the decisions file, item 221f).
    ///
    /// One gate per chat, by chat id (item 221g): a Stop of one chat, a message to it (a remote host's send over the network among
    /// them) and its reader take only its own, so nothing of another chat's waits on them. A gate is made with its chat (the reader's
    /// at [`ChatSessions::spawn`], the others' at first use while the chat is open) and goes when its chat closes, so the map holds
    /// at most the open chats and the one being added ([`ChatSessions::gate`], [`ChatSessions::prune_gates`]).
    stop_gates: Mutex<HashMap<u32, Arc<Mutex<()>>>>,
    /// DSH chats: no process between messages, a run per message ([`DshChat`])
    dsh: Mutex<HashMap<u32, DshChat>>,
    pub(super) next: AtomicU32,
    /// tests: a shorter [`START_DEADLINE`]
    start_deadline: Option<Duration>,
    /// tests: the home whose `~/.manut/project-notes` holds a chat's instructions file ([`ChatSessions::notes_home`])
    notes_home: Option<PathBuf>,
    /// tests: the app's own MCP server list its chats are handed ([`crate::mcp_servers::hand_over_from`]). A test that gives
    /// none gets none, and the app reads this Mac's.
    pub(crate) app_servers: Option<crate::mcp_servers::Source>,
}

/// Queue `lines` for the chat's writer thread. Never blocks (a pipe takes only so much before a write
/// would): an agent that stops reading its input makes this fail once the queue is full.
fn write_lines(stdin: &ChatInputQueue, lines: &[String]) -> Result<(), String> {
    if lines.is_empty() {
        return Ok(());
    }
    let mut chunk = Vec::new();
    for l in lines {
        chunk.extend_from_slice(l.as_bytes());
        chunk.push(b'\n');
    }
    let tx = stdin.lock().unwrap().clone().ok_or("the session has ended")?;
    match tx.try_send(chunk) {
        Ok(()) => Ok(()),
        Err(TrySendError::Full(_)) => Err("the agent is not reading its input".into()),
        Err(TrySendError::Disconnected(_)) => Err("the session has ended".into()),
    }
}

/// Adjacent `delta` events of one read window become one, so a fast token stream is a few UI messages.
/// The event that tells every page an ask is over because its press was decided and not delivered. It names the generation the
/// press was on, so a newer ask that reused the request id is not closed by it; a press with no generation names none.
/// The most lines of Kit's words kept for one ask (the step, the script and the key note are three), and the most UTF-16 units of one.
pub const SAYS_LINES: usize = 4;
pub const SAYS_LINE_UNITS: usize = 600;

/// What became of the words offered for an ask (`core_ask_says`), as the page reads it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SaysKept {
    Kept,
    Already,
    /// No open ask of that request id and generation in a chat this process runs, or no journal to keep them in.
    Gone,
    /// There was nothing to keep.
    Empty,
}

/// The words as they are kept: masked first and cut after (a key cut in half would no longer be seen as one), at most
/// [`SAYS_LINES`] non-empty lines of at most [`SAYS_LINE_UNITS`] UTF-16 units, a cut line ending in an ellipsis.
fn bounded_says(says: &[String]) -> Vec<String> {
    says.iter()
        .map(|l| crate::mask::mask_secrets(l))
        .filter(|l| !l.trim().is_empty())
        .take(SAYS_LINES)
        .map(|l| {
            if l.encode_utf16().count() <= SAYS_LINE_UNITS {
                return l;
            }
            let mut out = String::new();
            let mut units = 0;
            for c in l.chars() {
                units += c.len_utf16();
                if units > SAYS_LINE_UNITS - 1 {
                    break;
                }
                out.push(c);
            }
            out.push('\u{2026}');
            out
        })
        .collect()
}

fn undelivered_expiry(request_id: &str, ask_gen: Option<u64>) -> serde_json::Value {
    let mut expired = json!({"request_id": request_id, "reason": "cancelled", "undelivered": true});
    if let Some(g) = ask_gen {
        expired["ask_gen"] = json!(g);
    }
    expired
}

fn merge_deltas(events: Vec<Event>) -> Vec<Event> {
    // streamed answer text, and streamed thinking text, each joined with the piece right before it of its own kind
    let joinable = |e: &Event| e.as_object().is_some_and(|m| m.len() == 2 && matches!(s(e, "event").as_str(), "delta" | "thinking") && m.get("text").is_some_and(Value::is_string));
    let mut out: Vec<Event> = Vec::with_capacity(events.len());
    for e in events {
        if let Some(last) = out.last_mut() {
            if joinable(last) && joinable(&e) && s(last, "event") == s(&e, "event") {
                let joined = s(last, "text") + &s(&e, "text");
                last["text"] = Value::String(joined);
                continue;
            }
        }
        out.push(e);
    }
    out
}

fn deliver(sink: &ChatSink, events: Vec<Event>) {
    if events.is_empty() {
        return;
    }
    if let Ok(mut f) = sink.lock() {
        for e in events {
            f(ChatOut::Event(e));
        }
    }
}

/// A chat's sink with the core in front (item 216): each of chat `id`'s events is seen by its asks before the page is given
/// it, so an ask is a record before anyone can answer it, and the chat's end withdraws every ask it still had open. Its turns
/// are counted there too (item 216b), so the keep-awake edges never wait on a page.
fn observed<F>(asks: Arc<crate::session_core::agent_asks::AgentAsks>, turns: Arc<crate::session_core::turns::Turns>, id: u32, mut sink: F) -> impl FnMut(ChatOut) + Send + 'static
where
    F: FnMut(ChatOut) + Send + 'static,
{
    move |mut out| {
        match &mut out {
            ChatOut::Event(e) => {
                asks.observe(id, e);
                asks.stamp(id, e);
                // each turn's number goes on its start and end before any page or the journal hears them (item 221e)
                turns.observe_stamp(id, e);
            }
            ChatOut::Exit(..) => {
                asks.ended(id);
                turns.ended(id);
            }
        }
        sink(out)
    }
}

/// The home folder a chat runs with: the home variable in `env` (last wins, as `Command::env` applies it) when
/// non-empty, else this process's own `HOME` (`USERPROFILE` on Windows). Used so an account-scoped or test `HOME` is
/// never mistaken for a project folder by [`crate::project_files::hold`] or [`crate::project_files::hold_custom`].
fn chat_home(env: &[(String, String)]) -> Option<PathBuf> {
    let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    env.iter()
        .rev()
        .find(|(k, v)| (if cfg!(windows) { k.eq_ignore_ascii_case(key) } else { k == key }) && !v.is_empty())
        .map(|(_, v)| PathBuf::from(v))
        .or_else(|| std::env::var_os(key).filter(|h| !h.is_empty()).map(PathBuf::from))
}

/// The command a chat runs: `argv` in `cwd` on pipes, with the child `PATH` and the chosen account's home
/// variable (`account_env`, empty for the CLI's own login), the same env a terminal session gets. Nothing
/// else is added.
/// A custom agent's environment: the account's, then its registry entry's kept values (`acp_env::for_start`), moved into
/// one buffer that is wiped when dropped. A registry name never repeats an account's variable (`acp_env::name_ok` refuses
/// every account home variable), so neither covers the other.
fn with_registry_env(account_env: &[(String, String)], mut kept: zeroize::Zeroizing<Vec<(String, String)>>) -> zeroize::Zeroizing<Vec<(String, String)>> {
    let mut env = zeroize::Zeroizing::new(account_env.to_vec());
    env.append(&mut kept);
    env
}

pub(crate) fn command_for(argv: &[OsString], cwd: &Path, path_env: Option<OsString>, account_env: &[(String, String)]) -> Result<Command, String> {
    let (prog, rest) = argv.split_first().ok_or("empty argv")?;
    let mut cmd = Command::new(prog);
    cmd.args(rest).current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(p) = path_env {
        cmd.env("PATH", p);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0); // its own group, so close stops helpers it started too
        if std::env::var_os("LANG").is_none() {
            cmd.env("LANG", "en_US.UTF-8");
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    for (k, v) in account_env {
        cmd.env(k, v);
    }
    crate::appimage::host_env(&mut cmd);
    Ok(cmd)
}

/// `--add-dir <dir>` with `dir` as one argument. A Windows `.cmd` shim runs through `cmd.exe /c`, which parses the
/// line itself: there the folder goes in as [`cmd_path_arg`] allows it, and a folder it refuses adds nothing (the
/// person then answers a card per read, as before).
fn add_dir_args(program: &OsString, dir: &Path) -> Vec<OsString> {
    let dir = dir.as_os_str().to_owned();
    if program == "cmd.exe" {
        return match cmd_path_arg(&dir.to_string_lossy()) {
            Ok(d) => vec!["--add-dir".into(), d.into()],
            Err(_) => vec![],
        };
    }
    vec!["--add-dir".into(), dir]
}

/// Grok's chat (`grok … agent stdio`) takes the person's options in two places (item 234b,
/// [`crate::providers::grok_chat_split`]): `grok agent`'s own go in here, between `agent` and `stdio`, and the rest come
/// back to go last of all, as every agent's do. `extra` is `mine` as [`crate::providers::extra_args`] gave it, one for one.
fn grok_args(argv: &mut Vec<OsString>, extra: Vec<OsString>, mine: &[String]) -> Result<Vec<OsString>, String> {
    use crate::providers::GrokPlace;
    let places = crate::providers::grok_chat_split(mine)?;
    let at = argv.windows(2).position(|w| w[0] == "agent" && w[1] == "stdio").ok_or("Grok has no chat mode")? + 1;
    let (mut agent, mut last) = (Vec::new(), Vec::new());
    for (a, place) in extra.into_iter().zip(places) {
        match place {
            GrokPlace::Agent => agent.push(a),
            GrokPlace::Stdio => last.push(a),
            GrokPlace::Left => {}
        }
    }
    argv.splice(at..at, agent);
    Ok(last)
}

/// How long an agent's rule listing ([`RuleProbe`]) may take before the chat is refused.
const RULES_DEADLINE: Duration = Duration::from_secs(30);

/// `probe`'s variable and value for a chat of the program `argv` in `cwd`: the program's fixed rule listings run on
/// pipes with no input, with the same `PATH` and account variable the chat gets, and [`crate::acp_chat::probe_rules`]
/// reads them (the first form whose output it can read, listed again with the value set, kept). Any doubt (the variable
/// already set in manut's own environment, failed or slow listings, output it cannot read, rules that did not hold) is
/// [`no_rules`] (with the agent's name, `label`), and the chat does not start.
///
/// `notes`: the project's instructions file for OpenCode (item 93, [`crate::project_notes`]). It joins the value as an
/// `instructions` entry before the second listing, so the rules are checked as OpenCode will get them, with that entry.
#[allow(clippy::too_many_arguments)]
fn agent_rules(probe: &RuleProbe, label: &str, argv: &[OsString], cwd: &Path, path_env: &OsString, account_env: &[(String, String)], notes: Option<&Path>) -> Result<(String, String), String> {
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err(format!("not a folder: {}", cwd.display()));
    }
    if std::env::var_os(probe.var).is_some() {
        return Err(no_rules(label));
    }
    let list = |args: &[&str], env: &[(String, String)]| list_once(argv, args, cwd, path_env, env);
    crate::acp_chat::probe_rules(probe, account_env, &list, notes).ok_or_else(|| no_rules(label))
}

/// One listing an agent prints before its chat starts: the program `argv` with `args`, in `cwd`, on pipes with no input,
/// with the chat's `PATH` and variables (`env`), stopped with everything it started after [`RULES_DEADLINE`]. What it
/// printed when it ended well, else `None` (it could not start, failed, or ran out of time).
fn list_once(argv: &[OsString], args: &[&str], cwd: &Path, path_env: &OsString, env: &[(String, String)]) -> Option<String> {
    let mut argv = argv.to_vec();
    argv.extend(args.iter().map(OsString::from));
    let mut cmd = command_for(&argv, cwd, Some(path_env.clone()), env).ok()?;
    cmd.stdin(Stdio::null());
    let child = cmd.spawn().ok()?;
    let tree = ProcessTree::adopt(&child);
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(RULES_DEADLINE) {
        Ok(Ok(o)) if o.status.success() => Some(String::from_utf8_lossy(&o.stdout).into_owned()),
        Err(_) => {
            if let Some(t) = tree {
                t.kill();
            }
            None
        }
        _ => None,
    }
}

/// oh-my-pi's own settings before its chat starts in `cwd` ([`crate::omp_asks::settings_allow`]): its two layer listings
/// run with the program `argv`, the chat's `PATH` and variables, and `overlays` (its overlay variable as the chat would
/// have it). Refused, with nothing started, when a layer would let a tool run unasked or could not be checked; else what the
/// person's own layer's listing printed.
fn omp_settings(label: &str, argv: &[OsString], cwd: &Path, path_env: &OsString, env: &[(String, String)], overlays: Option<&str>) -> Result<String, String> {
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err(format!("not a folder: {}", cwd.display()));
    }
    crate::omp_asks::settings_allow(label, overlays, &|args: &[&str]| list_once(argv, args, cwd, path_env, env))
}

/// Computer use for a chat of Claude Code that is starting (`on`): when the hub runs and macOS has given the app
/// Accessibility (`computer::hub::attach`), its MCP server and skill are added to the command line, its asks go through
/// computer use's adapter (`computer::tap`), and its room goes when the chat ends. Otherwise all three come back as they
/// were. The chat's token comes back too, for [`ChatSessions::bind_computer`] once the process has started.
fn with_computer<F>(on: bool, mut argv: Vec<OsString>, adapter: Box<dyn Adapter>, mut sink: F) -> (Vec<OsString>, Box<dyn Adapter>, impl FnMut(ChatOut) + Send + 'static, Option<String>)
where
    F: FnMut(ChatOut) + Send + 'static,
{
    let attached = if on { crate::computer::hub::attach() } else { None };
    let (adapter, token) = match attached {
        Some(a) => {
            argv.extend(a.args);
            (crate::computer::tap::Tap::wrap(adapter, a.room), Some(a.token))
        }
        None => (adapter, None),
    };
    let ended = token.clone();
    let sink = move |out: ChatOut| {
        if let (ChatOut::Exit(..), Some(t)) = (&out, &ended) {
            crate::computer::hub::detach(t);
        }
        sink(out)
    };
    (argv, adapter, sink, token)
}

/// The MCP servers a Claude Code chat is handed in a file of the app's own ([`crate::accounts::session_mcp`]): the app's own
/// list that is on (`app`, slice b), and, for a chat that starts as an added account, the person's own Claude Code servers
/// (item 261). The file is named on `argv`, and it goes when the chat ends, which the sink that comes back sees, or with that
/// sink when the start is refused after this. With no server to hand over, `argv` and the sink come back as they were. Never
/// `--strict-mcp-config`: the chat keeps every server it would load. Also the notes the chat says of the app's servers it was
/// not handed: those the file had no room for ([`left_note`]), and those of a file that could not be written ([`unwritten_note`]);
/// the first comes back as names, for a Codex chat's to join it.
#[allow(clippy::too_many_arguments)]
fn with_servers<F>(agent_id: &str, cwd: &Path, account_env: &[(String, String)], env: &[(String, String)], app: &crate::mcp_servers::HandOver, through_cmd: bool, argv: &mut Vec<OsString>, mut sink: F) -> (impl FnMut(ChatOut) + Send + 'static, Vec<String>, Option<Value>)
where
    F: FnMut(ChatOut) + Send + 'static,
{
    let crate::accounts::SessionMcp { mut file, left, unwritten } = crate::accounts::session_mcp(agent_id, cwd, account_env, env, app);
    if let Some(f) = file.as_mut() {
        f.join(argv, through_cmd);
    }
    let sink = move |out: ChatOut| {
        if let (ChatOut::Exit(..), Some(f)) = (&out, file.as_mut()) {
            f.remove();
        }
        sink(out)
    };
    (sink, left, unwritten_note(&unwritten))
}

/// The chat's one line naming the app's own servers it was not handed for lack of room: in Claude Code's file
/// ([`crate::mcp_file::Entries::add_what_fits`]) or in Codex's environment ([`crate::mcp_servers::for_codex`]). Names alone,
/// never a value. `None` when every one was handed.
fn left_note(left: &[String]) -> Option<Value> {
    (!left.is_empty()).then(|| json!({"kind": "mcp_app_left", "names": left}))
}

/// The chat's one line naming the app's own servers it was not handed because Claude Code's file for them could not be written
/// ([`crate::accounts::SessionMcp::unwritten`]): names alone, never a value or a path. `None` when there were none.
fn unwritten_note(unwritten: &[String]) -> Option<Value> {
    (!unwritten.is_empty()).then(|| json!({"kind": "mcp_app_unwritten", "names": unwritten}))
}

/// The room a Codex chat's environment has for the app's values within `arg_max` ([`crate::mcp_servers::codex_room`]), with what
/// Codex starts with anyway counted as [`command_for`] will start it: its command line `words`, the app's own environment
/// `inherited` less every name the start sets, `PATH` as `path_env`, and the session's variables `env`.
fn codex_room(words: &[OsString], path_env: &OsStr, env: &[(String, String)], inherited: &[(OsString, OsString)], arg_max: usize) -> usize {
    let set = |k: &OsStr| k == "PATH" || env.iter().any(|(n, _)| OsStr::new(n) == k);
    let vars = inherited
        .iter()
        .filter(|(k, _)| !set(k))
        .map(|(k, v)| (k.as_os_str(), v.as_os_str()))
        .chain([(OsStr::new("PATH"), path_env)])
        .chain(env.iter().map(|(k, v)| (OsStr::new(k), OsStr::new(v))));
    crate::mcp_servers::codex_room(crate::mcp_servers::exec_bytes(words.iter().map(OsString::as_os_str), vars), arg_max)
}

/// The names a session of `agent_id` about to start in `cwd` with the variables `env` already has servers under
/// ([`crate::mcp_servers::taken_for`]), read only when the app has a server to hand it.
fn taken_names(agent_id: &str, app: &crate::mcp_servers::HandOver, cwd: &Path, env: &[(String, String)]) -> Vec<String> {
    match app.home() {
        Some(home) if !app.is_empty() => crate::mcp_servers::taken_for(agent_id, home, cwd, &crate::mcp_servers::session_lookup(env)),
        _ => Vec::new(),
    }
}

/// The MCP servers an ACP conversation of `agent_id` in `cwd` is handed, read now ([`crate::acp_mcp`]): the project's servers the
/// person approved, and beside them the app's own in `app`, less a name the agent already has a server under. A built-in ACP
/// agent's own names are read with the variables `env` it runs with; a custom agent's never are, since the app reads no list of
/// its own. One function for a new start and a kept lane's reopening (item 268b), so the two read the approvals alike.
fn acp_servers(agent_id: &str, cwd: &Path, app: &crate::mcp_servers::HandOver, env: &[(String, String)]) -> crate::acp_mcp::Approved {
    let own = if acp_agent(agent_id).is_some() { taken_names(agent_id, app, cwd, env) } else { Vec::new() };
    crate::acp_mcp::for_session(cwd).with_app(app, &own)
}

/// The arguments the setting "Suggested next message" adds to agent `agent_id`'s chat: Claude Code's `--prompt-suggestions true` when
/// `suggest`, nothing otherwise and nothing for any other agent (none of them has a way to ask for one).
pub fn suggest_args(agent_id: &str, suggest: bool) -> &'static [&'static str] {
    if suggest && agent_id == "claude" {
        &crate::sessions::CLAUDE_SUGGEST_ARGS
    } else {
        &[]
    }
}

impl ChatSessions {
    pub fn new() -> Arc<ChatSessions> {
        Arc::new_cyclic(|me| ChatSessions { me: me.clone(), ..ChatSessions::default() })
    }

    /// Only lane chats opt into the disabled daemon switch; Buddy and direct test starts stay local.
    pub fn for_app(home: PathBuf) -> Arc<ChatSessions> {
        let chats = ChatSessions::new();
        #[cfg(target_os = "macos")]
        if !crate::app_store::APP_STORE && home.is_absolute() {
            *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::new(home));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = home;
        chats
    }

    /// The refusal of an adoption-only start when the helper keeps no lane of the session (or there is no helper here at all): the
    /// one answer after which the page lets go of the session's kept flag (`KEPT_GONE` in `sessions/term/daemon.ts`, train 18
    /// review). Every other failure, one partway through the helper's list or an attach included, leaves the flag, so a later
    /// Resume asks the helper again rather than starting the agent beside a lane it may keep.
    pub(crate) const KEPT_GONE: &'static str = "kept lane unavailable; Resume to continue";

    /// Attach core steer-queue hooks to `page` so a non-replayed `turn.end` drains the head held message and an exit clears
    /// waiting messages for that session (item 219b).
    fn wire_steer(&self, page: super::adopt::Page) -> super::adopt::Page {
        let weak = self.me.clone();
        let on_end = Arc::new(move |session: String, interrupted: bool| {
            if let Some(chats) = weak.upgrade() {
                chats.drain_steer_queue(session, interrupted);
            }
        });
        let sq = self.steer_queue.clone();
        let on_exit = Arc::new(move |session: String| {
            sq.clear_session(&session);
        });
        page.with_steer_hooks(on_end, on_exit)
    }

    /// The page's own start of a chat (`chat_start`): [`ChatSessions::start_lane_in`], with what the chat sends recorded for a page that
    /// loads later and takes it up again (item 213, [`ChatSessions::adopt`]).
    #[allow(clippy::too_many_arguments)]
    pub fn start_lane_with<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: Option<&str>, fork: bool, session: Option<&str>, adopt_only: bool, kept: bool, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        let gen = self.page_gen.load(Ordering::SeqCst);
        let page = self.wire_steer(super::adopt::Page::new(agent_id, session).with_journal(self.journal()).with_turn_end(self.turn_end()));
        let started = self.start_lane_in(agent_id, cwd, resume, account_env, files, suggest, mode, fork, session, adopt_only, kept, page.recorder(sink));
        self.keep_page(started, page, gen)
    }

    /// [`ChatSessions::start_lane_with`] for a test: a chat of `agent_id` with Settings › Providers' `mine`, recorded as the page's are.
    #[cfg(test)]
    pub(crate) fn start_recorded_mine<F>(&self, agent_id: &str, cwd: &Path, session: &str, mine: &crate::providers::Stored, bound: usize, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        let gen = self.page_gen.load(Ordering::SeqCst);
        let page = self.wire_steer(super::adopt::Page::bounded(agent_id, Some(session), bound).with_journal(self.journal()).with_turn_end(self.turn_end()));
        let started = self.start_agent_fork_mine_in(agent_id, cwd, None, &[], None, false, None, false, mine, page.recorder(sink));
        self.keep_page(started, page, gen)
    }

    /// Hold a message in the core steer queue behind `session`'s running turn (item 219b). When held, also redirect
    /// this coding lane's own computer use room (and no other chat's) so the action in hand finishes and the next call
    /// hears "the person said more" (item 407).
    pub fn queue_hold(&self, session: &str, id: &str, text: String, images: Vec<String>) -> crate::session_core::steer_queue::QueueHoldResult {
        let res = self.steer_queue.hold(session, id, text, images);
        if matches!(res, crate::session_core::steer_queue::QueueHoldResult::Held { .. }) {
            crate::computer::hub::redirect_scope(&format!("agent:{session}"));
        }
        res
    }

    /// List currently waiting steer-queue messages for `session`, oldest first (item 219b).
    pub fn queue_list(&self, session: &str) -> Vec<crate::session_core::steer_queue::SteerItem> {
        self.steer_queue.list(session)
    }

    /// Deliberate sign-out (#1180): bump generation, forget every waiting steer-queue message and notify any live chats.
    pub fn queue_clear(&self) {
        let dropped = self.steer_queue.clear_all();
        for (session, ids) in dropped {
            if let Some(page) = self.page_for_session(&session) {
                for lid in ids {
                    page.emit_event(json!({ "event": "message.dropped", "id": lid }));
                }
            }
        }
    }

    /// Forget steer-queue entries for sessions no longer listed (called alongside `journal_prune`).
    pub fn queue_prune(&self, keep: &[String]) {
        self.steer_queue.prune(keep);
    }

    /// Execute a menu pick (`now`, `steer`, `edit`, `delete`) on held message `id` of `session` / `chat_id` (item 219b).
    /// Enforces #1122 atomically under `chat_id`'s stop gate against [`Turns::is_busy`]: if the turn already ended mid-click,
    /// returns `TurnEnded { text }` without sending or interrupting.
    pub fn queue_pick(
        &self,
        chat_id: u32,
        session: &str,
        id: &str,
        choice: crate::session_core::steer_queue::QueueChoice,
        steers: bool,
    ) -> Result<crate::session_core::steer_queue::QueuePickOutcome, String> {
        use crate::session_core::steer_queue::{PickPlan, QueuePickOutcome};
        let gate = self.gate(chat_id);
        let guard = gate.lock().unwrap_or_else(|e| e.into_inner());
        let turn_running = self.turns.is_busy(chat_id);
        match self.steer_queue.prepare_pick(session, id, choice, turn_running, steers) {
            PickPlan::Outcome(outcome) => {
                drop(guard);
                Ok(outcome)
            }
            PickPlan::Interrupt { gen } => {
                // Keep the chat's stop gate held across `Input::Interrupt` (which does not take `gate`), matching `stop_turn`.
                let res = self.input(chat_id, Input::Interrupt);
                drop(guard);
                if let Err(e) = res {
                    self.steer_queue.cancel_sending_now(session, gen);
                    return Err(e);
                }
                Ok(QueuePickOutcome::Interrupt)
            }
            PickPlan::DeliverSteer { entry } => {
                // Release `gate` before `Input::Steer`, because `input()` takes `gate` for sends and steers.
                drop(guard);
                match self.input(chat_id, Input::Steer { id: entry.id.clone(), text: entry.text.clone() }) {
                    Ok(()) => Ok(QueuePickOutcome::Steered),
                    Err(_) => {
                        self.steer_queue.put_front(session, entry);
                        Ok(QueuePickOutcome::Front)
                    }
                }
            }
        }
    }

    fn page_for_session(&self, session: &str) -> Option<super::adopt::Page> {
        let id = self.lane_chat(session)?;
        self.pages.lock().unwrap().get(&id).cloned()
    }

    /// Core turn-end steer-queue drain (item 219b): on a real Stop, drops every waiting item; otherwise pops the head and hands
    /// it to the agent on a worker thread (so the chat's stdout reader thread never blocks).
    fn drain_steer_queue(&self, session: String, interrupted: bool) {
        use crate::session_core::steer_queue::TurnEndAction;
        match self.steer_queue.on_turn_end(&session, interrupted) {
            TurnEndAction::None => {}
            TurnEndAction::Drop(ids) => {
                if let Some(page) = self.page_for_session(&session) {
                    for lid in ids {
                        page.emit_event(json!({ "event": "message.dropped", "id": lid }));
                    }
                }
            }
            TurnEndAction::Send(first) => {
                let Some(chats) = self.me.upgrade() else { return };
                thread::spawn(move || {
                    let mut next = Some(first);
                    while let Some(entry) = next {
                        let Some(chat_id) = chats.lane_chat(&session) else {
                            chats.steer_queue.clear_session(&session);
                            break;
                        };
                        let page = chats.pages.lock().unwrap().get(&chat_id).cloned();
                        if !chats.steer_queue.is_gen_current(entry.gen) {
                            if let Some(p) = &page {
                                p.emit_event(json!({ "event": "message.dropped", "id": entry.id }));
                            }
                            break;
                        }
                        if let Some(p) = &page {
                            p.emit_event(json!({ "event": "message.taken", "id": entry.id, "handover": true }));
                        }
                        // Take Rewind pre-turn snapshot before handing the message over (matching `sessions.ts::input`).
                        if let Some(home) = chats.notes_home() {
                            if let Some(cwd) = chats.live.lock().unwrap().get(&chat_id).map(|c| c.cwd.clone()) {
                                let _ = crate::turn_files::Book::new(&home).take(&session, &cwd, &entry.id);
                            }
                        }
                        let mut send_input = Input::Send { text: entry.text.clone(), images: entry.images.iter().cloned().map(Picture::from).collect(), id: entry.id.clone() };
                        let resolved = if !entry.images.is_empty() {
                            chats.notes_home().ok_or_else(|| "no home folder".to_string()).and_then(|h| send_input.resolve(&h))
                        } else {
                            Ok(())
                        };
                        let res = resolved.and_then(|()| chats.input(chat_id, send_input));
                        match res {
                            Ok(()) => {
                                if let Some(p) = &page {
                                    p.record_away_user_message(&entry.id, &entry.text);
                                }
                                break;
                            }
                            Err(err) => {
                                if let Some(p) = &page {
                                    p.emit_event(json!({ "event": "message.send_failed", "id": entry.id, "error": err }));
                                }
                                next = chats.steer_queue.pop_next_after_failure(&session);
                            }
                        }
                    }
                });
            }
        }
    }

    /// Read continuing chats from `table` and mark boot restore active synchronously before spawning the background restore
    /// thread (item 218b), so an early `chat_list` waits for any pre-started chats instead of racing past them.
    pub fn begin_boot_restore(&self, table: &crate::session_core::table::Table) -> Vec<crate::session_core::table::SessionRecord> {
        let list = table.continuing_chats();
        if list.is_empty() {
            return list;
        }
        let (lock, _) = &*self.boot_restore;
        let mut b = lock.lock().unwrap_or_else(|e| e.into_inner());
        b.active = true;
        list
    }

    /// Start the saved continuing chats returned by [`ChatSessions::begin_boot_restore`] detached in the core before the page
    /// draws (item 218b). Any chat that starts is listed by [`ChatSessions::list`] and adopted by the page on restore.
    pub fn restore_continuing(&self, list: Vec<crate::session_core::table::SessionRecord>, home: Option<&Path>) {
        self.restore_continuing_with(list, home, crate::providers::stored_here);
    }

    pub(crate) fn restore_continuing_with<F>(&self, list: Vec<crate::session_core::table::SessionRecord>, home: Option<&Path>, mine_of: F)
    where
        F: Fn(&str) -> crate::providers::Stored,
    {
        struct Finish<'a>(&'a Arc<(Mutex<BootRestore>, std::sync::Condvar)>);
        impl Drop for Finish<'_> {
            fn drop(&mut self) {
                let (lock, cvar) = &**self.0;
                lock.lock().unwrap_or_else(|e| e.into_inner()).active = false;
                cvar.notify_all();
            }
        }
        let _finish = Finish(&self.boot_restore);
        for rec in list {
            let wanted = {
                let (lock, _) = &*self.boot_restore;
                let b = lock.lock().unwrap_or_else(|e| e.into_inner());
                b.keep.as_ref().is_none_or(|k| k.contains(&rec.id))
            };
            if !wanted || self.lane_chat(&rec.id).is_some() {
                continue;
            }
            let mine = mine_of(&rec.agent);
            if let Ok(chat_id) = self.start_detached_with(home, &rec, &mine) {
                let still_wanted = {
                    let (lock, _) = &*self.boot_restore;
                    let b = lock.lock().unwrap_or_else(|e| e.into_inner());
                    b.keep.as_ref().is_none_or(|k| k.contains(&rec.id))
                };
                if !still_wanted {
                    self.close(chat_id);
                }
            }
        }
    }

    fn start_detached_with(&self, home: Option<&Path>, rec: &crate::session_core::table::SessionRecord, mine: &crate::providers::Stored) -> Result<u32, String> {
        let dir = Path::new(rec.lane_dir.as_deref().unwrap_or(&rec.cwd));
        if !dir.is_absolute() || !dir.is_dir() {
            return Err(format!("not a folder: {}", dir.display()));
        }
        let account_env = home.map(|h| crate::accounts::session_env_for(h, &rec.agent, rec.account.as_deref())).unwrap_or_default();
        if let Some(h) = home {
            crate::accounts::prepare(h, &rec.agent, &account_env);
        }
        let files = match (rec.agent.as_str(), home) {
            ("claude", Some(h)) => crate::session_files::session_dir(h, &rec.id).ok(),
            _ => None,
        };
        // Double-enforce item 355 fail-closed: a continuing boot start never enters a skip-all-asks mode.
        let mode = rec.mode.as_deref().filter(|m| !skips_every_ask(&rec.agent, m));
        let page = self.wire_steer(super::adopt::Page::new(&rec.agent, Some(&rec.id)).with_journal(self.journal()).with_turn_end(self.turn_end()));
        let started = self.start_agent_fork_for_lane(
            &rec.agent,
            dir,
            rec.agent_session.as_deref(),
            &account_env,
            files.as_deref(),
            false,
            mode,
            false,
            mine,
            None,
            page.detached_recorder(),
        );
        let id = self.keep_page_detached(started, page)?;
        if let Some(effort) = rec.effort.as_deref().filter(|e| !e.is_empty()) {
            let _ = self.input(id, Input::Effort { effort: effort.to_string() });
        }
        Ok(id)
    }

    fn keep_page_detached(&self, started: Result<u32, String>, page: super::adopt::Page) -> Result<u32, String> {
        let id = match started {
            Ok(id) => id,
            Err(e) => {
                page.pass_through();
                return Err(e);
            }
        };
        if let (Some(_), Some(session)) = (self.journal(), page.session()) {
            self.journaled.lock().unwrap().insert(id, (session, page.clone()));
            if !self.is_open(id) {
                self.forget_journal(id);
            }
        }
        let adapter = self.live.lock().unwrap().get(&id).map(|c| c.adapter.clone());
        match adapter {
            Some(a) if a.lock().unwrap().adoptable() && page.session().is_some() => {
                self.pages.lock().unwrap().insert(id, page);
            }
            _ => {
                page.pass_through();
            }
        }
        Ok(id)
    }

    /// Keep chat `started`'s record when a page may take it up again: it runs in this process (not in the terminal helper, which
    /// keeps its own) and its adapter says which asks it holds. Any other chat keeps nothing, and its events pass straight through.
    fn keep_page(&self, started: Result<u32, String>, page: super::adopt::Page, gen: u64) -> Result<u32, String> {
        #[cfg(test)]
        if let Some(f) = self.in_start.lock().unwrap().take() {
            f(self);
        }
        let id = match started {
            Ok(id) => id,
            Err(e) => {
                page.pass_through();
                return Err(e);
            }
        };
        if let (Some(_), Some(session)) = (self.journal(), page.session()) {
            self.journaled.lock().unwrap().insert(id, (session, page.clone()));
            // A reset or close that ran between the chat's spawn and this insert found no route to stop, and takes the chat out of
            // `live` only after it stopped routes. Looked at after the insert, a chat that is no longer live is one nobody will
            // close again, so its route closes here; one still live is closed by whichever close removes it ([`ChatSessions::close`]
            // forgets the route again after it removed the chat).
            // A chat lives in `live`, in `dsh` (DeepSeek Harness) or, on macOS, in `remote` (attached to the terminal helper);
            // `close` removes it from whichever holds it, so all three count here (CodeRabbit on #419).
            if !self.is_open(id) {
                self.forget_journal(id);
            }
        }
        let adapter = self.live.lock().unwrap().get(&id).map(|c| c.adapter.clone());
        match adapter {
            Some(a) if a.lock().unwrap().adoptable() && page.session().is_some() => {
                // the insert and the generation check are one step under the `pages` lock. A page that began loading after this start
                // began is one `detach_pages` may have missed: its channel is the outgoing page's, and the record must not keep it.
                // Checked outside the lock, a reload could finish and another page adopt the chat in between, and detaching then
                // would cut the adopter's channel (both records share one `Held`).
                let mut pages = self.pages.lock().unwrap();
                pages.insert(id, page.clone());
                if self.page_gen.load(Ordering::SeqCst) != gen {
                    page.detach();
                }
            }
            _ => {
                page.pass_through();
                if self.page_gen.load(Ordering::SeqCst) != gen {
                    page.detach();
                }
            }
        }
        Ok(id)
    }

    /// Whether chat `id` is held by any store [`ChatSessions::close`] removes chats from.
    fn is_open(&self, id: u32) -> bool {
        #[cfg(target_os = "macos")]
        if self.remote.lock().unwrap().contains_key(&id) {
            return true;
        }
        self.live.lock().unwrap().contains_key(&id) || self.dsh.lock().unwrap().contains_key(&id)
    }

    /// Chat `id`'s stop gate (item 221g). While the chat is open the same gate is handed to every caller. A chat that is not open
    /// gets a gate of its own that no one else holds and is not kept: whatever it orders (a send or a Stop) is refused by the chat
    /// being gone, and a map entry for it would never be removed. The open check runs under the map's lock, and a close removes its
    /// chat from its store before it prunes here, so a gate is never kept for a chat that closed between the check and the insert.
    pub(super) fn gate(&self, id: u32) -> Arc<Mutex<()>> {
        let mut gates = self.stop_gates.lock().unwrap();
        if let Some(g) = gates.get(&id) {
            return g.clone();
        }
        if !self.is_open(id) {
            return Arc::default();
        }
        // a new gate is rare (once a chat), so the ones of chats that ended without a close are dropped here too
        gates.retain(|g, _| self.is_open(*g));
        gates.entry(id).or_default().clone()
    }

    /// Drop the gate of every chat that is no longer open (item 221g), after a close took it out of its store.
    fn prune_gates(&self) {
        self.stop_gates.lock().unwrap().retain(|g, _| self.is_open(*g));
    }

    #[cfg(test)]
    pub(crate) fn gates_kept(&self) -> usize {
        self.stop_gates.lock().unwrap().len()
    }

    /// Chat `id` is closed: nothing more of it is journalled, an exit that arrives late included.
    fn forget_journal(&self, id: u32) {
        if let Some((_, page)) = self.journaled.lock().unwrap().remove(&id) {
            page.stop_journal();
        }
    }

    /// Keep every chat the page starts from now on in `journal` too (item 217). Set once, by the app's setup.
    pub fn set_journal(&self, journal: Arc<crate::session_core::journal::Journal>) {
        *self.journal.lock().unwrap() = Some(journal);
    }

    fn journal(&self) -> Option<Arc<crate::session_core::journal::Journal>> {
        self.journal.lock().unwrap().clone()
    }

    /// Work each turn's end of every chat a page may take up from now on in the core (item 219): its Rewind point and the
    /// page's work in the outbox. Set once, by the app's setup.
    pub fn set_turn_end(&self, turn_end: Arc<crate::session_core::turn_end::TurnEnd>) {
        *self.turn_end.lock().unwrap() = Some(turn_end);
    }

    fn turn_end(&self) -> Option<Arc<crate::session_core::turn_end::TurnEnd>> {
        self.turn_end.lock().unwrap().clone()
    }

    /// Main's page began loading another (`PageLoadEvent::Started`): no chat sends to its channel any more, since a send to a page
    /// that is gone is lost and still answers `Ok`. Each chat goes on, and what it sends is recorded for the page that adopts it.
    pub fn detach_pages(&self) {
        self.page_gen.fetch_add(1, Ordering::SeqCst);
        for page in self.pages.lock().unwrap().values() {
            page.detach();
        }
    }

    /// How many turn ends of chat `id` the recorder holds whose work the outbox still holds (a test's wait).
    #[cfg(test)]
    pub(crate) fn held_ends(&self, id: u32) -> usize {
        self.pages.lock().unwrap().get(&id).map(|p| p.held_ends()).unwrap_or(0)
    }

    /// How many turn ends of chat `id` have a notice no page has taken (a test's wait for the recorder to have a turn's end, in
    /// a chat with no outbox and so no held work to count).
    #[cfg(test)]
    pub(crate) fn waiting_notices(&self, id: u32) -> usize {
        self.pages.lock().unwrap().get(&id).map(|p| p.waiting_notices()).unwrap_or(0)
    }

    /// How many chats have an open journal route (a test's look).
    #[cfg(test)]
    pub(crate) fn journal_routes(&self) -> usize {
        self.journaled.lock().unwrap().len()
    }

    /// Whether chat `id`'s record has let some event go past its bound (a test's wait).
    #[cfg(test)]
    pub(crate) fn history_dropped(&self, id: u32) -> bool {
        self.pages.lock().unwrap().get(&id).is_some_and(|p| p.dropped())
    }

    /// The chats a page that loads may take up again, with the SESSIONS id each was started for.
    pub fn list(&self) -> Vec<super::adopt::Listed> {
        {
            let (lock, cvar) = &*self.boot_restore;
            let mut b = lock.lock().unwrap_or_else(|e| e.into_inner());
            let deadline = std::time::Instant::now() + Duration::from_secs(2);
            while b.active {
                let Some(rem) = deadline.checked_duration_since(std::time::Instant::now()) else { break };
                let (next, res) = cvar.wait_timeout(b, rem).unwrap_or_else(|e| e.into_inner());
                b = next;
                if res.timed_out() {
                    break;
                }
            }
        }
        let mut v: Vec<_> = self.pages.lock().unwrap().iter().filter_map(|(id, p)| p.listed(*id)).collect();
        v.sort_by_key(|l| l.id);
        v
    }

    /// The chats a paired phone is shown while no page is attached (item 222, `remote_reads.rs`): one per SESSIONS id, the
    /// newest chat started for it, with whether a turn of it runs now and the asks the core holds open for it. Unlike
    /// [`ChatSessions::list`], a chat a page still listens to is among them.
    pub fn phone_chats(&self) -> Vec<PhoneChat> {
        let mut recorded: Vec<(u32, String)> = self.pages.lock().unwrap().iter().filter_map(|(id, p)| p.recorded_session().map(|s| (*id, s))).collect();
        // Ids only grow, so in id order the last chat of a session is its newest.
        recorded.sort_by_key(|(id, _)| *id);
        let mut newest: HashMap<String, u32> = HashMap::new();
        for (id, session) in recorded {
            newest.insert(session, id);
        }
        let mut v: Vec<PhoneChat> = newest
            .into_iter()
            .map(|(session, id)| PhoneChat { session, id, working: self.turns.is_busy(id), open_asks: self.asks.open_asks(id) })
            .collect();
        v.sort_by(|a, b| a.session.cmp(&b.session));
        v
    }

    /// The newest chat started for SESSIONS id `session` that the core records and that still runs: the chat a lane's own window
    /// answers through (item 221c). None when every chat of it has ended, or none was ever recorded.
    pub fn lane_chat(&self, session: &str) -> Option<u32> {
        let ids: Vec<u32> = self.pages.lock().unwrap().iter().filter(|(_, p)| p.recorded_session().as_deref() == Some(session)).map(|(id, _)| *id).collect();
        let live = self.live.lock().unwrap();
        // ids only grow, so the highest is the newest
        ids.into_iter().filter(|id| live.contains_key(id)).max()
    }

    /// An answer from a lane's own window (item 221c, `core_lane_answer`) to an ask of SESSIONS row `session`, through the one answer
    /// path, [`ChatSessions::answer`]. The window must name the generation of the exact ask it showed (a press with none is refused
    /// `invalid`, so it can never stand for a newer ask under the same request id), and `shows` must still say the window holds the
    /// lane under the display it was shown, read here right before the answer (rule 4): a window given back meanwhile is refused
    /// `not_shown` with nothing decided. Who decided is always the person at this Mac, whatever the page says.
    pub fn lane_answer(&self, session: &str, a: &crate::session_core::agent_asks::Answer, shows: &dyn Fn() -> bool) -> Result<crate::session_core::agent_asks::Receipt, String> {
        use crate::session_core::agent_asks::Receipt;
        if a.ask_gen.is_none() {
            return Ok(Receipt::Refused { code: "invalid".into(), decided_by: None, option: None });
        }
        let id = self.lane_chat(session).ok_or_else(|| "no such session".to_string())?;
        if !shows() {
            return Ok(Receipt::Refused { code: "not_shown".into(), decided_by: None, option: None });
        }
        let mine = crate::session_core::agent_asks::Answer { by: crate::session_core::agent_asks::LOCAL_OWNER.into(), ..a.clone() };
        self.answer_if(id, &mine, shows)
    }

    /// A message from a lane's own window (item 221d, `core_lane_send`) to SESSIONS row `session`'s running chat, sent while main's page
    /// is not answering. Since item 221e it is held for main's page ([`crate::session_core::lane_held`]), which takes it once it answers
    /// ([`ChatSessions::lane_take`]) and sends it through its own send, so the lead's note, the share and reach notes, the session's title
    /// and a coding session's files kept before the turn are made by the one function that makes them for main's own messages, and a
    /// message that comes while a turn runs waits in main's queue for the turn's end as main's do. The core never sends it itself.
    /// The id is recorded before it is held ([`crate::session_core::lane_commands`]): the same id again is answered with the first
    /// call's receipt and holds nothing more. `shows` is read right before it is held (rule 4), so a window given back meanwhile holds
    /// nothing (`not_shown`). The message is the words alone: no picture, mode, model or effort can come this way, so a mode that skips
    /// every ask (item 355) is still taken only from main.
    pub fn lane_send(&self, session: &str, command_id: &str, text: &str, shows: &dyn Fn() -> bool) -> crate::session_core::lane_commands::LaneReceipt {
        use crate::session_core::lane_commands::{Begun, LaneCommands, LaneReceipt};
        if LaneCommands::invalid(command_id, text) {
            return LaneReceipt::refused("invalid");
        }
        if let Begun::Seen(r) = self.lane_commands.lock().unwrap().begin(session, command_id) {
            return r;
        }
        let receipt = self.lane_hold(session, command_id, text, shows);
        self.lane_commands.lock().unwrap().finish(session, command_id, receipt.clone());
        receipt
    }

    fn lane_hold(&self, session: &str, command_id: &str, text: &str, shows: &dyn Fn() -> bool) -> crate::session_core::lane_commands::LaneReceipt {
        use crate::session_core::lane_commands::LaneReceipt;
        if self.lane_chat(session).is_none() {
            return LaneReceipt::refused("gone");
        }
        // `shows` is read under the held messages' lock (item 377): a deliberate sign-out fences the window and then clears what is
        // held under this lock (`core_lane_cleared`), so a message is held before that clear, which takes it, or is refused once the
        // fence is up, and is never held after the clear for a later sign-in. `shows` takes the windows registry's lock, and no path
        // holds that lock while it waits for this one.
        let mut held = self.lane_held.lock().unwrap();
        if !shows() {
            return LaneReceipt::refused("not_shown");
        }
        // Nothing is sent here, so no turn can overtake it: main's page sends it later through its own path, which holds a message
        // that comes while a turn runs for the turn's end.
        match held.hold(session, command_id, text) {
            Ok(()) => LaneReceipt::Held,
            Err(code) => LaneReceipt::refused(code),
        }
    }

    /// Main's page `page` takes SESSIONS row `session`'s messages held for it (item 221e), each marked going before it is returned, so
    /// none is handed twice; one an earlier page took and never settled reads unconfirmed from then on. `page` names this load of main's
    /// page, so a page that loads again is a new taker.
    pub fn lane_take(&self, session: &str, page: &str) -> Vec<crate::session_core::lane_held::Taken> {
        self.lane_held.lock().unwrap().take(session, page)
    }

    /// Main's page `page` says what became of a held message it took (item 221e). False when it was not that page's to settle.
    pub fn lane_settle(&self, session: &str, command_id: &str, page: &str, how: crate::session_core::lane_held::HeldOutcome) -> bool {
        self.lane_held.lock().unwrap().settle(session, command_id, page, how)
    }

    /// Where each message a lane's own window holds for main is (item 221e), for that window; `shows` is read before.
    pub fn lane_held(&self, session: &str, shows: &dyn Fn() -> bool) -> Result<Vec<crate::session_core::lane_held::HeldView>, String> {
        if !shows() {
            return Err("not_shown".into());
        }
        // one that waited past its time reads expired, not waiting (item 221f)
        let mut held = self.lane_held.lock().unwrap();
        held.expire(std::time::Instant::now());
        Ok(held.states(session))
    }

    /// The person takes back a message the window holds for main, before main took it (item 221e); `shows` is read right before.
    pub fn lane_unsend(&self, session: &str, command_id: &str, shows: &dyn Fn() -> bool) -> Result<Option<crate::session_core::lane_held::HeldView>, String> {
        if !shows() {
            return Err("not_shown".into());
        }
        Ok(self.lane_held.lock().unwrap().cancel(session, command_id))
    }

    /// Whether SESSIONS row `session` has a message held for main's page (item 221e).
    #[cfg(test)]
    pub fn lane_any_held(&self, session: &str) -> bool {
        self.lane_held.lock().unwrap().any_held(session)
    }

    /// Whether the held messages' lock is taken at this moment, for the test that a window's send reads its window under it (item 377).
    #[cfg(test)]
    pub fn lane_held_locked(&self) -> bool {
        matches!(self.lane_held.try_lock(), Err(std::sync::TryLockError::WouldBlock))
    }

    /// Forget the held messages of every row main no longer lists (item 221e), with `journal_prune`.
    pub fn lane_prune(&self, keep: &[String]) {
        self.lane_held.lock().unwrap().prune(keep);
    }

    /// Main's page ran a deliberate sign-out's cleanup (item 377, `core_lane_cleared`, which fences the window first): every message a lane's
    /// own window held for main goes, with its words ([`crate::session_core::lane_held::LaneHeld::forget_all`]).
    pub fn lane_cleared(&self) {
        self.lane_held.lock().unwrap().forget_all();
    }

    /// Stop turn `turn` of SESSIONS row `session`'s running chat, from a lane's own window (items 221d and 221e, `core_lane_stop`), through
    /// the path main's Stop takes, [`ChatSessions::input`] with `Interrupt`. The window names the turn it was shown (the number the core
    /// stamped on its `turn.start`); with no turn running it does nothing (`not_running`), and with another turn running than the one it
    /// named it does nothing either (`ended`), so a Stop that arrives after its turn ended never stops the next one. `shows` and the turn
    /// are read right before the interrupt (rule 4), under the stop gate, which keeps any message from starting a turn in between.
    pub fn lane_stop(&self, session: &str, turn: u64, shows: &dyn Fn() -> bool) -> crate::session_core::lane_commands::LaneReceipt {
        use crate::session_core::lane_commands::LaneReceipt;
        let Some(id) = self.lane_chat(session) else { return LaneReceipt::refused("gone") };
        self.stop_turn(id, turn, shows)
    }

    /// Stop the turn a lane's own window names (items 221d, 221e and 221l, `core_lane_stop`): either an app-owned chat's
    /// process-wide `turn` number (`Turns`) or a kept daemon lane's `cl-` row id (`turn_id`, `turns::lane_row_id`).
    /// Exactly one must be supplied and well formed; anything else is refused `invalid`.
    pub fn lane_stop_target(
        &self,
        session: &str,
        turn: Option<u64>,
        turn_id: Option<&str>,
        shows: &dyn Fn() -> bool,
    ) -> crate::session_core::lane_commands::LaneReceipt {
        use crate::session_core::lane_commands::LaneReceipt;
        match (turn, turn_id) {
            (Some(turn), None) => self.lane_stop(session, turn, shows),
            (None, Some(id)) => {
                if !is_lane_turn_id(id) {
                    return LaneReceipt::refused("invalid");
                }
                #[cfg(target_os = "macos")]
                {
                    self.remote_lane_stop(session, id, shows)
                }
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = (session, shows);
                    LaneReceipt::refused("gone")
                }
            }
            _ => LaneReceipt::refused("invalid"),
        }
    }

    /// Stop turn `turn` of chat `id` and no other (items 221e and 221f): the one turn-bound stop, which a lane's own window's Stop takes
    /// through the core ([`ChatSessions::lane_stop`]) and through main (`chat_stop_turn`, main's handling of the window's Stop names the
    /// turn the window was shown). The turn and `shows` are read right before the interrupt, under the stop gate, which every message
    /// and every turn the agent starts by itself waits on (the chat's reader takes it too), so neither can start the next turn between
    /// the check and the interrupt being handed to the agent. `not_running` with no turn running, `ended` with another one running.
    pub fn stop_turn(&self, id: u32, turn: u64, shows: &dyn Fn() -> bool) -> crate::session_core::lane_commands::LaneReceipt {
        use crate::session_core::lane_commands::LaneReceipt;
        // this chat's gate only (item 221g): another chat's messages and reader never wait on this Stop
        let gate = self.gate(id);
        let _gate = gate.lock().unwrap_or_else(|e| e.into_inner());
        if !self.turns.running(id, turn) {
            return LaneReceipt::refused(if self.turns.is_busy(id) { "ended" } else { "not_running" });
        }
        if !shows() {
            return LaneReceipt::refused("not_shown");
        }
        match self.input(id, Input::Interrupt) {
            Ok(()) => LaneReceipt::Stopped,
            Err(_) => LaneReceipt::refused("not_taken"),
        }
    }

    /// A page that loaded takes up chat `id`, which was started for its SESSIONS id `session`: `out` becomes its channel, after the
    /// replay of what it sent ([`super::adopt::Page::adopt`]). The adapter's lock is held from reading the asks it still holds until
    /// the replay is out, so no ask can arrive or settle in between: what the page is put is exactly what the agent waits on.
    pub fn adopt<F>(&self, id: u32, session: &str, out: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        let page = self.pages.lock().unwrap().get(&id).cloned().filter(|p| p.session().as_deref() == Some(session)).ok_or("no such chat to take up")?;
        // read before the wait for the adapter's lock: a page load that begins during the wait makes this adoption stale
        let detaches = page.detaches();
        let adapter = self.live.lock().unwrap().get(&id).map(|c| c.adapter.clone()).ok_or("no such chat to take up")?;
        let a = adapter.lock().unwrap();
        // what the agent still waits on, and the core has not decided (item 216): an ask decided whose delivery failed is
        // never put to a page again, and one the adapter let go of without the core seeing it is withdrawn there now
        let pending = self.asks.reconcile(id, &a.pending_requests());
        // a chat a page listens to already is refused ([`super::adopt::Page::adopt`]): its asks go to one page only
        page.adopt(id, &pending, detaches, Box::new(out))?;
        drop(a);
        Ok(id)
    }

    /// Where the keep-awake edges of this process's chats go (item 216b): `true` when the first chat starts a turn, `false` when
    /// the last one's turn or program ends.
    pub fn on_busy(&self, f: impl Fn(bool) + Send + 'static) {
        self.turns.on_edge(f);
    }

    /// The notice of chat `id`'s turn end numbered `seq`, to the first page that asks for it and never again (item 216b,
    /// [`super::adopt::Page::take_notice`]).
    pub fn notice(&self, id: u32, seq: u64) -> Result<Option<super::adopt::Notice>, String> {
        let page = self.pages.lock().unwrap().get(&id).cloned().ok_or("no such chat")?;
        Ok(page.take_notice(seq))
    }

    /// What `chat_close_all` does when a page loads: every chat stops as before, except those the page will take up (`keep`, by
    /// SESSIONS id, and only chats that can be taken up). Kept lanes are let go of as [`ChatSessions::reset`] lets them go.
    pub fn reset_keeping(&self, keep: &[String]) {
        {
            let (lock, _) = &*self.boot_restore;
            lock.lock().unwrap_or_else(|e| e.into_inner()).keep = Some(keep.iter().cloned().collect());
        }
        self.steer_queue.prune(keep);
        let kept: Vec<u32> = self.pages.lock().unwrap().iter().filter(|(_, p)| p.session().is_some_and(|s| keep.contains(&s))).map(|(id, _)| *id).collect();
        if kept.is_empty() {
            return self.reset();
        }
        #[cfg(target_os = "macos")]
        self.close_remotes(true);
        let others: Vec<u32> = self.live.lock().unwrap().keys().copied().filter(|id| !kept.contains(id)).collect();
        let dsh: Vec<u32> = self.dsh.lock().unwrap().keys().copied().collect();
        let handles: Vec<_> = others.into_iter().chain(dsh).map(|id| {
            self.pages.lock().unwrap().remove(&id);
            self.forget_journal(id);
            let live = self.live.lock().unwrap().remove(&id);
            let chat = self.dsh.lock().unwrap().remove(&id);
            thread::spawn(move || {
                if let Some(s) = live { stop(s, Duration::from_millis(400)); }
                if let Some(c) = chat { c.stop(Duration::from_millis(400)); }
            })
        }).collect();
        self.prune_gates();
        for h in handles {
            let _ = h.join();
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn start_lane_in<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: Option<&str>, fork: bool, session: Option<&str>, adopt_only: bool, kept: bool, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        let mine = crate::providers::stored_here(agent_id);
        // Bypass (item 355) is its own start, which never attaches to or starts in the terminal helper
        if let Some(m) = mode.filter(|m| skips_every_ask(agent_id, m)) {
            return self.start_bypass(agent_id, cwd, resume, account_env, files, suggest, m, fork, adopt_only, kept, &mine, sink);
        }
        let sink: ChatSink = Arc::new(Mutex::new(Box::new(sink)));
        // A session whose agent still runs in the daemon is handed back, never started a second time beside it. Only
        // an adoption-only start (the page coming back) may attach one that ended, to show how it ended. The same
        // refusals as a new start come first, so an adoption never bypasses a provider switch or an ask rule.
        #[cfg(target_os = "macos")]
        if let Some((key, kind)) = session.filter(|s| super::daemon::valid_lane_key(s)).and_then(|s| Some((s, super::daemon::keepable(agent_id)?))) {
            use super::daemon::Kind;
            start_mode(agent_id, if fork { None } else { mode })?;
            if let Some(a) = agent(agent_id) {
                crate::providers::may_start(a.label, &mine)?;
                if crate::sessions::NO_ASKS.contains(&a.id) { return Err(crate::sessions::no_ask_path(a.label)); }
            } else {
                // a custom agent (item 268) is refused as its new start refuses it: gone from Settings › Agents, or turned off
                let c = crate::custom_agents::lookup(agent_id).ok_or_else(|| format!("unknown agent \"{agent_id}\""))?;
                crate::providers::may_start(&c.label, &mine)?;
            }
            if !cwd.is_absolute() || !cwd.is_dir() { return Err(format!("not a folder: {}", cwd.display())); }
            // the conversation id of the form each agent reports, as its new start checks it
            let resume_ok = |r: &str| match kind {
                Kind::Claude | Kind::Codex => is_uuid(r),
                Kind::Acp | Kind::Custom => is_acp_session_id(r),
                Kind::Omp => false,
            };
            if resume.is_some_and(|r| !resume_ok(r)) { return Err("not a conversation id".into()); }
            if fork && !(matches!(kind, Kind::Claude | Kind::Codex) && resume.is_some_and(is_uuid)) { return Err("not a forkable conversation".into()); }
            let identity_env = crate::providers::session_env(agent_id, &mine, account_env, true);
            // A session the page saved as kept in the helper (`kept`), or one it comes back to (`adopt_only`), may have its agent
            // running there: when the helper cannot be asked it is refused, and nothing starts beside it (153h review, blocker).
            if let Some(attached) = self.try_attach_lane(agent_id, cwd, key, &identity_env, adopt_only, kept || adopt_only, sink.clone()) {
                return attached;
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = kept;
        if adopt_only { return Err(Self::KEPT_GONE.into()); }
        self.start_agent_fork_for_lane(agent_id, cwd, resume, account_env, files, suggest, mode, fork, &mine, session, move |out| (sink.lock().unwrap())(out))
    }

    /// Start allow-listed agent `agent_id` in its chat mode in `cwd`. `resume` (Claude Code, Codex, OmO)
    /// continues that conversation. `account_env` is `accounts::session_env` for that agent, as for a terminal session:
    /// the chosen account's home variable, or nothing. Anything not on the allow-list, or without a chat
    /// mode, is refused before a process exists.
    #[cfg(test)]
    pub fn start_agent<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_agent_with(agent_id, cwd, resume, account_env, files, false, None, false, sink)
    }

    /// [`ChatSessions::start_agent`], and `suggest`: the person turned on suggested next messages (item 76), so a Claude Code chat is
    /// started with [`CLAUDE_SUGGEST_ARGS`] and sends a `suggestion` event after each turn. No other agent has a way to ask for one
    /// (Codex's app-server protocol has none), so `suggest` changes nothing for them. `mode` is the permission mode the chat
    /// starts in ([`start_mode`]). `fork` copies a known conversation into this folder and always forces Ask.
    #[allow(clippy::too_many_arguments)]
    #[cfg(test)]
    pub fn start_agent_with<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: Option<&str>, fork: bool, sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        let mine = crate::providers::stored_here(agent_id);
        self.start_agent_fork_mine_in(agent_id, cwd, resume, account_env, files, suggest, mode, fork, &mine, sink)
    }

    /// [`ChatSessions::start_agent_mine_in`] in the agent's careful mode (the tests' way in).
    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn start_agent_mine<F>(
        &self,
        agent_id: &str,
        cwd: &Path,
        resume: Option<&str>,
        account_env: &[(String, String)],
        files: Option<&Path>,
        suggest: bool,
        mine: &crate::providers::Stored,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_agent_mine_in(agent_id, cwd, resume, account_env, files, suggest, None, mine, sink)
    }

    /// [`ChatSessions::start_agent_with`] with the agent's Settings › Providers settings `mine`, read once for the whole
    /// start: turned off, nothing starts (not even a person's own agent); its home and variables come before the app's own
    /// variables (the ask rules OpenCode gets win), and its arguments go after every argument added here.
    ///
    /// What the chat's project folder holds never decides what its agent may do (item 89): Claude Code reads the person's
    /// own settings alone ([`crate::sessions::CLAUDE_CHAT_ARGS`]) and starts with `--permission-mode` named here, Codex's
    /// thread starts in the mode named here, and OpenCode reads no project configuration ([`project_config_off`]).
    #[allow(clippy::too_many_arguments)]
    #[cfg(test)]
    pub(crate) fn start_agent_mine_in<F>(
        &self,
        agent_id: &str,
        cwd: &Path,
        resume: Option<&str>,
        account_env: &[(String, String)],
        files: Option<&Path>,
        suggest: bool,
        mode: Option<&str>,
        mine: &crate::providers::Stored,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_agent_fork_mine_in(agent_id, cwd, resume, account_env, files, suggest, mode, false, mine, sink)
    }

    #[allow(clippy::too_many_arguments)]
    #[cfg(test)]
    pub(crate) fn start_agent_fork_mine_in<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: Option<&str>, fork: bool, mine: &crate::providers::Stored, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        self.start_agent_fork_for_lane(agent_id, cwd, resume, account_env, files, suggest, mode, fork, mine, None, sink)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn start_agent_fork_for_lane<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: Option<&str>, fork: bool, mine: &crate::providers::Stored, lane: Option<&str>, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        self.start_agent_in(agent_id, cwd, resume, account_env, files, suggest, mode, fork, mine, lane, false, sink)
    }

    /// The one start that may take a mode that skips every ask (item 355, call 6): a Claude Code lane the person moved to Bypass in
    /// the main window's own approval menu (`chat_start` checks the caller), started again on its own conversation. Claude Code takes
    /// `set_permission_mode bypassPermissions` only on a process started with `--allow-dangerously-skip-permissions`, so this start,
    /// and no other, carries that flag beside `--permission-mode bypassPermissions`. It needs a conversation to continue (a new
    /// lane never starts in Bypass), is never a copy, and never runs in the terminal helper: a kept lane, or the page taking one up
    /// again, is refused, and the process is this app's own, so it ends with the app and the lane comes back in Ask.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn start_bypass<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: &str, fork: bool, adopt_only: bool, kept: bool, mine: &crate::providers::Stored, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        start_mode_confirmed(agent_id, Some(mode))?;
        if fork || adopt_only || kept {
            return Err(format!("{}: not for a copy or a lane the terminal helper keeps", skip_refused(mode)));
        }
        if !resume.is_some_and(is_uuid) {
            return Err(format!("{}: a lane turns it on for the conversation it has", skip_refused(mode)));
        }
        self.start_agent_in(agent_id, cwd, resume, account_env, files, suggest, Some(mode), false, mine, None, true, sink)
    }

    #[allow(clippy::too_many_arguments)]
    fn start_agent_in<F>(&self, agent_id: &str, cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], files: Option<&Path>, suggest: bool, mode: Option<&str>, fork: bool, mine: &crate::providers::Stored, lane: Option<&str>, confirmed: bool, sink: F) -> Result<u32, String>
    where F: FnMut(ChatOut) + Send + 'static {
        // No process starts for an invalid fork: only Claude Code and Codex can copy a conversation, and only one they reported.
        if fork && (!matches!(agent_id, "claude" | "codex") || !resume.is_some_and(is_uuid)) {
            return Err("not a forkable conversation".into());
        }
        // A copy always starts in the agent's Ask mode, whatever mode the source lane ran in and whatever the page names (item
        // 157): a looser mode must never follow a conversation into a new folder. Asking `start_mode` for none gives the careful
        // mode the same way a chat started without one gets it (item 89), so the fork has no path of its own to a looser mode.
        let mode = if confirmed && !fork { start_mode_confirmed(agent_id, mode)? } else { start_mode(agent_id, if fork { None } else { mode })? };
        // a confirmed Bypass start is this app's own process, never the terminal helper's (`start_bypass`)
        let lane = if mode.is_some_and(|m| skips_every_ask(agent_id, m)) { None } else { lane };
        // The chat's folder is one its agent can change files in, whichever agent it is: noted beside the app's MCP list, whose
        // programs are never handed on from such a folder (`mcp_servers::agent_folders`).
        crate::mcp_servers::worked_in_here(cwd);
        // an agent the person added on Settings › Agents and confirmed on its card: read and checked again now
        if agent(agent_id).is_none() {
            if let Some(c) = crate::custom_agents::lookup(agent_id) {
                crate::providers::may_start(&c.label, mine)?;
                return self.start_custom_in(&c, &crate::sessions::host_dirs(), cwd, resume, account_env, lane, sink);
            }
        }
        let a = agent(agent_id).ok_or_else(|| format!("unknown agent \"{agent_id}\""))?;
        crate::providers::may_start(a.label, mine)?;
        // pi and OmO cannot ask before a tool runs, so the app starts them nowhere (items 139 and 170): said here, before
        // an adapter is made, and refused again where every start passes (`sessions::launch_with`)
        if crate::sessions::NO_ASKS.contains(&a.id) {
            return Err(crate::sessions::no_ask_path(a.label));
        }
        if a.mode != Mode::Chat {
            return Err(format!("{} has no chat mode", a.label));
        }
        if agent_id == "dsh" {
            // DeepSeek Harness: `resume` is the `session-<uuid>` it reported (resume_args checks it); its program is the
            // path set on Settings › Providers when there is one (it takes nothing else from there)
            let chat = DshChat::start(cwd, resume, mine, sink)?;
            let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
            self.dsh.lock().unwrap().insert(id, chat);
            return Ok(id);
        }
        let args = chat_args(agent_id).ok_or("no chat mode")?;
        // Codex continues a thread over its own protocol (`thread/resume`), not by an argument; the id must
        // still be one Codex reported (a UUID). Claude Code takes `--resume <uuid>` ([`resume_args`]).
        // An ACP agent (`acp_chat`) continues over its protocol too (`session/resume`), with an id it reported.
        let acp = acp_agent(agent_id);
        let thread = match (agent_id, resume) {
            ("codex", Some(r)) if is_uuid(r) => Some(r),
            ("codex", Some(_)) => return Err("not a Codex thread id".into()),
            (_, Some(r)) if acp.is_some() && is_acp_session_id(r) => Some(r),
            (_, Some(_)) if acp.is_some() => return Err("not a conversation id".into()),
            _ => None,
        };
        // the person's variables and the home they set, then the account's home, then what keeps the project's own
        // configuration out, so a variable of the person's with the same name never wins. Wiped when the start is over: a
        // Codex chat's hold the values of the app's own servers.
        let mut env = Zeroizing::new(crate::providers::session_env(agent_id, mine, account_env, true));
        env.extend(project_config_off(agent_id).iter().map(|(k, v)| (k.to_string(), v.to_string())));
        // The app's own MCP servers that are on (mcp_servers.rs, slice b), each checked again and its values read now, for an
        // agent that is handed them; a name the agent already has a server under keeps its own. Claude Code gets them in its
        // file (below). Codex gets them in its threads' settings by name alone, and their values only in its own environment,
        // each under a variable the app names (`mcp_servers::for_codex`), as many as Codex can still be started with once its
        // command line and every other variable it starts with are counted (`codex_room`); the chat names the ones left out
        // (`left_note`). The program and the person's own arguments are read first for that.
        let app = self.app_servers_for(agent_id, cwd);
        let (mut argv, path_env) = crate::sessions::launch_with(agent_id, mine)?;
        let through_cmd = argv.first().is_some_and(|p| p == "cmd.exe");
        // the person's own arguments (Settings › Providers): checked here, and added last of all below
        let extra = crate::providers::extra_args(agent_id, mine, through_cmd)?;
        let codex_servers = if agent_id == "codex" && !app.is_empty() {
            let used = |n: &str| env.iter().any(|(k, _)| k == n);
            let words: Vec<OsString> = argv.iter().cloned().chain(args.iter().map(OsString::from)).chain(extra.iter().cloned()).collect();
            let inherited: Vec<(OsString, OsString)> = std::env::vars_os().collect();
            let room = codex_room(&words, &path_env, &env, &inherited, crate::mcp_servers::arg_max());
            crate::mcp_servers::for_codex(&app.for_agent(&taken_names("codex", &app, cwd, &env)), &used, room)
        } else {
            crate::mcp_servers::ForCodex::default()
        };
        env.extend(codex_servers.env.iter().map(|(k, v)| (k.clone(), v.to_string())));
        // an ACP agent is handed the project's MCP servers the person approved (acp_mcp.rs), and the app's own beside them; its
        // own it reads itself. Read once: a kept lane's seed records what its start said of them (item 268)
        let mcp = acp.map(|_| acp_servers(agent_id, cwd, &app, &env)).unwrap_or_default();
        let mut adapter = match (acp, mode) {
            (Some(row), _) => Box::new(Acp::new(row, &cwd.to_string_lossy(), thread).with_mcp(mcp.clone())) as Box<dyn Adapter>,
            // Codex's thread starts in the chat's mode, and every turn carries it
            (None, Some(m)) if agent_id == "codex" => Box::new(Codex::new(&cwd.to_string_lossy(), thread).forking(fork).starting_in(m).with_servers(codex_servers.config.clone())) as Box<dyn Adapter>,
            _ => adapter_for(agent_id, &cwd.to_string_lossy(), thread).ok_or("no chat adapter")?,
        };
        let program = argv.clone();
        if let Some(path) = unrecognized_program(agent_id) {
            adapter = Unrecognized::wrap(adapter, agent_id, &path);
        }
        if agent_id == "claude" {
            let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).filter(|h| !h.is_empty());
            if let (Some(home), Some(account)) = (home, crate::claude_usage::account_of(account_env)) {
                adapter = UsageTap::wrap(adapter, PathBuf::from(home), account);
            }
        }
        argv.extend(args.iter().map(OsString::from));
        // an agent whose own settings can turn its asks off (Cursor's Run Everything, Grok's always-approve) starts only when
        // they do not: checked before project_files::hold so an unsafe defaultMode still reports its specific settings
        // refusal (`ss.noAsks` / `ss.noAsksGrok`), while project allow rules, hooks, plugins and MCP files fall through to
        // `project_files::hold` (`ss.projectFiles`).
        if let Some(checks) = acp.map(|a| a.settings).filter(|c| !c.is_empty()) {
            let var = |k: &str| env.iter().rev().find(|(n, _)| n == k).map(|(_, v)| v.clone()).or_else(|| std::env::var(k).ok());
            crate::acp_chat::settings_allow(checks, a.label, &var, cwd)?;
        }
        // Items 233 and 233b: the project's own files of an agent held by crate::project_files are left out by a switch
        // (Codex's folders marked untrusted for this session), or a folder that holds them refuses before anything runs
        // (Qwen Code, Cursor, Kimi Code, Copilot CLI, Cline, Antigravity, Grok, DSH), as Claude Code's are kept out above
        // and below. A lane's chat starts here too, so a lane decides the same.
        {
            let home = chat_home(&env);
            argv.extend(crate::project_files::hold(agent_id, a.label, cwd, home.as_deref(), through_cmd)?);
        }
        // Claude Code starts in the chat's mode, named on its command line, so no `defaultMode` anywhere chooses it
        if let Some(m) = mode.filter(|_| agent_id == "claude") {
            argv.extend(["--permission-mode".into(), OsString::from(m)]);
            // Bypass alone carries the flag that lets the process take it (item 355, call 6): no other start has it, and leaving
            // Bypass is Claude Code's own switch on this process
            if skips_every_ask(agent_id, m) {
                argv.push(CLAUDE_BYPASS_ALLOW.into());
            }
        }
        argv.extend(suggest_args(agent_id, suggest).iter().map(OsString::from));
        if let Some(r) = resume.filter(|_| thread.is_none()) {
            argv.extend(resume_args(agent_id, r)?);
            if fork { argv.push("--fork-session".into()); }
        }
        // Claude Code reads the files the person attached without a card: the session's own attachment folder
        // (`session_files::session_dir`, made before the start; a folder made later is not honoured) is its one
        // extra working directory, as one argument. Reads anywhere else outside `cwd` still ask.
        if let Some(dir) = files.filter(|_| agent_id == "claude") {
            argv.extend(add_dir_args(&argv[0], dir));
        }
        // the person's own arguments (Settings › Providers): checked here, and added last of all below
        let extra = if agent_id == "grok" { grok_args(&mut argv, extra, &mine.args)? } else { extra };
        // The project's own instructions (item 93, crate::project_notes): the switches that keep a project's files from
        // acting also keep Claude Code and OpenCode from reading them, so the app reads them as plain text and hands them
        // over as text appended to the system prompt, in a file of its own that goes when the chat ends (or now, when the
        // start is refused below). A path the start cannot carry is not handed over, and the chat's note says so.
        let mut notes = match crate::project_notes::Agent::of(agent_id) {
            Some(a) => crate::project_notes::prepare(a, cwd, self.notes_home().as_deref()),
            None => crate::project_notes::Prepared::default(),
        };
        if let Some(f) = notes.file().filter(|_| agent_id == "claude") {
            // one file, and the only appended prompt a coding chat has: a person's own is refused on Settings › Providers
            let arg = if through_cmd { cmd_path_arg(&f.to_string_lossy()).ok().map(OsString::from) } else { Some(f.as_os_str().to_owned()) };
            match arg {
                Some(a) => argv.extend(["--append-system-prompt-file".into(), a]),
                None => notes.unsend(),
            }
        }
        if agent_id == "opencode" && notes.file().is_some_and(|f| crate::acp_chat::with_instructions("{}", f).is_none()) {
            notes.unsend();
        }
        // oh-my-pi (item 139): its asking mode is on its command line already; its own two settings layers are listed by omp
        // itself in the chat's folder with the chat's variables, and an overlay of the app's own denies its `task` tool, whose
        // helpers it runs unasked (crate::omp_asks). The overlay is written in the app's own folder, the person's home (in
        // tests a temporary one), and goes before the person's arguments as the app's own do.
        // Item 139b: `--no-extensions` (on its command line too) keeps the project's extensions and hooks out, so a folder whose
        // own tools, plugins or `.env` variables would still act as omp starts refuses first, with nothing run; then the
        // person's own extensions and hooks are named, found in the folder omp prints as its own (run in the overlay's folder,
        // so no project chooses it), less the ones their own layer turns off.
        if agent_id == "omp" {
            let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).filter(|h| !h.is_empty()).map(PathBuf::from);
            if let Some(what) = crate::omp_asks::project_code(cwd, home.as_deref()) {
                return Err(crate::omp_asks::project_code_refusal(a.label, &what));
            }
            let overlays = env.iter().rev().find(|(n, _)| n == crate::omp_asks::OVERLAYS_VAR).map(|(_, v)| v.clone()).or_else(|| std::env::var(crate::omp_asks::OVERLAYS_VAR).ok());
            let own_listing = omp_settings(a.label, &program, cwd, &path_env, &env, overlays.as_deref())?;
            let overlay = crate::omp_asks::overlay_path(&self.notes_home().ok_or("no home folder")?);
            crate::omp_asks::write_overlay(&overlay)?;
            argv.extend(crate::omp_asks::overlay_args(&overlay, through_cmd)?);
            let app_folder = overlay.parent().ok_or("no folder")?;
            let agent_dir = list_once(&program, &crate::omp_asks::AGENT_DIR, app_folder, &path_env, &env).as_deref().and_then(crate::omp_asks::agent_dir_of).ok_or_else(|| crate::omp_asks::no_check(a.label))?;
            let own = crate::omp_asks::own_files(&agent_dir, &crate::omp_asks::disabled_of(&own_listing));
            argv.extend(crate::omp_asks::own_args(&own, through_cmd)?);
        }
        // an agent whose own default runs tools unasked (OpenCode) gets ask rules built from its own
        // resolved rules, so nothing the person allows runs unasked and nothing they deny becomes askable; or it does
        // not start. Its rules are read with the variables it will run with, so one of the person's that changes them is
        // read too, and the rule variable goes last, so it is the one the agent gets. OpenCode's instructions file rides in
        // the same value (`instructions`), the one way it takes them with its project configuration off.
        if let Some((probe, label)) = acp.and_then(|a| a.rules.as_ref().map(|r| (r, a.label))) {
            let rules = agent_rules(probe, label, &program, cwd, &path_env, &env, notes.file().filter(|_| agent_id == "opencode"))?;
            env.push(rules);
        }
        // nothing below refuses the start: the file now goes when the chat ends
        let note = notes.note();
        let mut gone = notes.keep();
        let mut inner = sink;
        let sink = move |out: ChatOut| {
            if matches!(out, ChatOut::Exit(..)) {
                gone.now();
            }
            inner(out)
        };
        // Claude Code's chat is handed computer use when the Mac allows it (computer/hub.rs): its asks come here as cards.
        // It is attached only now, when nothing above can still refuse the start and leave its room behind.
        let (mut argv, adapter, sink, computer) = with_computer(agent_id == "claude", argv, adapter, sink);
        // Claude Code's chat is handed the app's own servers that are on, and an added Claude Code account the servers the
        // person added to their own Claude Code (item 261), which live in a file Claude Code rewrites while it runs, which no
        // account shares. They go in a file of the app's own for this chat, named on the command line, which goes when the
        // chat ends, or with the sink when the start is refused below.
        let (sink, mut left, unwritten) = with_servers(agent_id, cwd, account_env, &env, &app, through_cmd, &mut argv, sink);
        left.extend(codex_servers.left.iter().cloned());
        // what the chat says once it runs: the project's files its agent was told, the app's servers it had no room for, and
        // those whose file could not be written
        let said: Vec<Value> = note.into_iter().chain(left_note(&left)).chain(unwritten).collect();
        // The person's arguments go after every one the app adds, computer use's included: an option of theirs that
        // wants a value and was given none then has nothing of the app's to take for it.
        argv.extend(extra);
        #[cfg(target_os = "macos")]
        if computer.is_none() && unrecognized_program(agent_id).is_none() {
            if let Some(seed) = lane
                .filter(|s| super::daemon::valid_lane_key(s))
                .and_then(|key| super::daemon::Seed::new(agent_id, cwd, resume, mode, fork, key))
                .map(|seed| seed.with_account(&env).with_servers(&codex_servers.config))
                .map(|seed| if acp.is_some() { seed.with_mcp(&mcp) } else { seed })
            {
                let client = self.daemon.lock().unwrap().as_mut().and_then(|backend| backend.get());
                if let Some(client) = client {
                    self.free_lane_key(&client, lane.unwrap())?;
                    let started = self.spawn_lane(seed, acp.is_some().then(|| mcp.clone()), argv, cwd, Some(path_env), &env, client, sink)?;
                    // the same lines a local chat gets
                    for n in said {
                        self.remote_note(started, ev("session.note", n));
                    }
                    return Ok(started);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = lane;
        let started = self.spawn(argv, cwd, Some(path_env), &env, adapter, sink);
        self.bind_computer(computer.as_deref(), &started, lane.map(|s| format!("agent:{s}")));
        // the chat says once what its agent was told: the files read, and those left out and why; and the app's servers it
        // was not handed for lack of room
        if let (Ok(id), false) = (&started, said.is_empty()) {
            let sink = self.live.lock().unwrap().get(id).map(|c| c.sink.clone());
            if let Some(s) = sink {
                deliver(&s, said.into_iter().map(|n| ev("session.note", n)).collect());
            }
        }
        started
    }

    /// The home whose `~/.manut/project-notes` holds a chat's instructions file, and whose `~/.manut/omp` holds oh-my-pi's
    /// overlay (item 139): the person's own, and in tests a temporary one unless a test names its own, so no test ever
    /// writes there.
    fn notes_home(&self) -> Option<PathBuf> {
        if let Some(h) = &self.notes_home {
            return Some(h.clone());
        }
        if cfg!(test) {
            let h = std::env::temp_dir().join(format!("manut-notes-home-{}", std::process::id()));
            let _ = std::fs::create_dir_all(&h);
            return Some(h);
        }
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).filter(|h| !h.is_empty()).map(PathBuf::from)
    }

    /// The app's own MCP servers that are on, read and checked now ([`crate::mcp_servers::hand_over_from`]) for a chat about to
    /// start in `cwd`, of `agent_id` that is handed them: Claude Code, Codex, and an ACP agent of the generic list
    /// (`acp_agents.rs`); a custom agent's start asks for them itself. Any other agent (Grok, OpenCode, oh-my-pi, DeepSeek
    /// Harness) is handed none, and nothing of the list or the keychain is read for it.
    fn app_servers_for(&self, agent_id: &str, cwd: &Path) -> crate::mcp_servers::HandOver {
        if matches!(agent_id, "claude" | "codex") || crate::acp_agents::entry(agent_id).is_some() {
            crate::mcp_servers::hand_over_from(self.app_servers.as_ref(), cwd)
        } else {
            crate::mcp_servers::HandOver::default()
        }
    }

    /// A kept ACP lane's MCP servers asked again as it is reopened (item 268b): read as its start read them ([`acp_servers`]), with
    /// `identity_env`, the variables its start was given before the app's own, and what keeps the project's own configuration
    /// out. A custom agent is handed the app's own list as its start hands it; a built-in agent only what `app_servers_for` gives.
    #[cfg(target_os = "macos")]
    pub(super) fn reask_servers(&self, agent_id: &str, cwd: &Path, identity_env: &[(String, String)]) -> crate::acp_mcp::Approved {
        let mut env = identity_env.to_vec();
        env.extend(project_config_off(agent_id).iter().map(|(k, v)| (k.to_string(), v.to_string())));
        let app = if acp_agent(agent_id).is_some() {
            self.app_servers_for(agent_id, cwd)
        } else {
            crate::mcp_servers::hand_over_from(self.app_servers.as_ref(), cwd)
        };
        acp_servers(agent_id, cwd, &app, &env)
    }

    /// Computer use serves only a server under the process started for its chat (`computer/hub.rs`): name that process
    /// and chat scope to the hub once it runs, or let the chat's room go when it did not start.
    fn bind_computer(&self, token: Option<&str>, started: &Result<u32, String>, scope: Option<String>) {
        let Some(token) = token else { return };
        let pid = started.as_ref().ok().and_then(|id| self.live.lock().unwrap().get(id).map(|c| c.pid));
        match pid {
            Some(pid) => {
                crate::computer::hub::bind(token, pid as i32);
                if let Some(s) = scope {
                    crate::computer::hub::bind_scope(token, s);
                }
            }
            None => crate::computer::hub::detach(token),
        }
    }

    /// Start Buddy's chat ([`crate::buddy_chat`]): Claude Code in its chat mode with Buddy's fixed arguments and the
    /// instructions file `prompt_file`, in Buddy's own folder `cwd`, through the same Claude adapter a coding session
    /// uses, so its asks reach the page as cards in the same way. The program comes from the allow-list, as always.
    #[cfg(test)]
    pub fn start_buddy<F>(&self, cwd: &Path, prompt_file: &Path, account_env: &[(String, String)], bypass: bool, sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_buddy_with_denied(cwd, prompt_file, account_env, bypass, &[], sink)
    }

    /// [`ChatSessions::start_buddy`] with validated MCP server names denied via `--disallowedTools`.
    pub fn start_buddy_with_denied<F>(
        &self,
        cwd: &Path,
        prompt_file: &Path,
        account_env: &[(String, String)],
        bypass: bool,
        disallowed_mcp: &[String],
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_buddy_mine_with_denied(cwd, prompt_file, account_env, &crate::providers::stored_here("claude"), bypass, disallowed_mcp, sink)
    }

    /// [`ChatSessions::start_buddy`] with Claude Code's Settings › Providers settings `mine`. Claude Code turned off starts
    /// no Buddy either, and the path set there is the program. Nothing else of the person's reaches Buddy's start: no extra
    /// argument (Buddy's own `--permission-mode`, Ask unless the main window started it in Bypass, stays the last word on its
    /// asks) and no variable, only the home its account runs with.
    #[cfg(test)]
    pub(crate) fn start_buddy_mine<F>(&self, cwd: &Path, prompt_file: &Path, account_env: &[(String, String)], mine: &crate::providers::Stored, sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_buddy_mine_in(cwd, prompt_file, account_env, mine, false, sink)
    }

    /// [`ChatSessions::start_buddy_mine`], in Bypass when `bypass` (item 356, `buddy_chat::bypass_at_start`): Claude Code's
    /// command line then names Bypass, the flag that lets it take it and the deny list (`buddy_chat::claude_argv`), and
    /// computer use is not handed over, since its cards ride on the very asks Bypass skips (`buddy_chat::BYPASS_DENIED`).
    #[cfg(test)]
    pub(crate) fn start_buddy_mine_in<F>(&self, cwd: &Path, prompt_file: &Path, account_env: &[(String, String)], mine: &crate::providers::Stored, bypass: bool, sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_buddy_mine_with_denied(cwd, prompt_file, account_env, mine, bypass, &[], sink)
    }

    /// [`ChatSessions::start_buddy_mine_in`] with validated MCP server names denied via `--disallowedTools`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn start_buddy_mine_with_denied<F>(
        &self,
        cwd: &Path,
        prompt_file: &Path,
        account_env: &[(String, String)],
        mine: &crate::providers::Stored,
        bypass: bool,
        disallowed_mcp: &[String],
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        let mut adapter = adapter_for("claude", &cwd.to_string_lossy(), None).ok_or("no chat adapter")?;
        let (launch, path_env) = crate::sessions::launch_with("claude", mine)?;
        if let Some(path) = unrecognized_program("claude") {
            adapter = Unrecognized::wrap(adapter, "claude", &path);
        }
        let argv = crate::buddy_chat::claude_argv_with_denied(launch, prompt_file, bypass, disallowed_mcp)?;
        let through_cmd = argv.first().is_some_and(|p| p == "cmd.exe");
        // Buddy's agent may use the computer as a coding chat's may, through the same card (computer/hub.rs), except in Bypass
        let (mut argv, adapter, sink, computer) = with_computer(!bypass, argv, adapter, sink);
        let env = crate::providers::session_env("claude", mine, account_env, false);
        // Buddy is handed the app's own servers that are on, and as an added account the person's own Claude Code servers, as
        // a coding chat is (item 261). Its folder is Buddy's own, where there is normally no local scope, so the person's are
        // their user-scope servers. Buddy's chat has no line for a note of the shell's, so one the file had no room for is
        // left out without one (`docs/decisions/2026-12-03-mcp-servers.md`).
        let (sink, _left, _unwritten) = with_servers("claude", cwd, account_env, &env, &self.app_servers_for("claude", cwd), through_cmd, &mut argv, sink);
        let started = self.spawn(argv, cwd, Some(path_env), &env, adapter, sink);
        let scope = started.as_ref().ok().map(|id| format!("buddy:{id}"));
        self.bind_computer(computer.as_deref(), &started, scope);
        started
    }

    /// Start custom agent `c` (Settings › Agents, confirmed on its card) as a chat through the generic ACP adapter:
    /// its program resolved now, then exactly its stored arguments ([`crate::custom_agents::launch_here`]), on pipes,
    /// through no shell, with the environment a generic ACP agent gets (`account_env`, which is empty for any agent
    /// but Claude Code, Codex and Grok) and nothing more: no rule variable, no rule check. A conversation continues
    /// only inside the protocol (`session/resume`, else `session/load`), never by an argument. It is handed the project's
    /// approved MCP servers and the app's own that are on, as an ACP agent of the generic list is; the app reads no list of
    /// its own, so none of its names is known.
    #[cfg(test)]
    fn start_custom<F>(&self, c: &crate::custom_agents::CustomAgent, dirs: &[PathBuf], cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        self.start_custom_in(c, dirs, cwd, resume, account_env, None, sink)
    }

    /// A custom agent's chat. `lane`: the page session it belongs to, whose agent the terminal helper keeps when its switch is
    /// on (item 268), as a built-in ACP agent's is.
    #[allow(clippy::too_many_arguments)]
    fn start_custom_in<F>(&self, c: &crate::custom_agents::CustomAgent, dirs: &[PathBuf], cwd: &Path, resume: Option<&str>, account_env: &[(String, String)], lane: Option<&str>, sink: F) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        let thread = match resume {
            Some(r) if is_acp_session_id(r) => Some(r),
            Some(_) => return Err("not a conversation id".into()),
            None => None,
        };
        // Item 233b: a person's own agent (added by hand or from the ACP registry) fails closed on cross-agent executable
        // project files and its own project dot-folder before the program is launched or the keychain is opened.
        crate::project_files::hold_custom(&c.id, &c.program, &c.label, cwd, chat_home(account_env).as_deref())?;
        let mcp = acp_servers(&c.id, cwd, &crate::mcp_servers::hand_over_from(self.app_servers.as_ref(), cwd), account_env);
        let adapter: Box<dyn Adapter> = Box::new(Acp::new(crate::custom_agents::adapter_row(c), &cwd.to_string_lossy(), thread).with_mcp(mcp.clone()));
        let (argv, path_env) = crate::custom_agents::launch_here(c, dirs)?;
        // Item 263c: an agent added from an ACP registry entry that names variables starts with the values the person kept
        // for that entry, read from the keychain now and held in a buffer wiped when dropped; any missing or unreadable
        // value refuses the start here. A hand-added agent gets none (`acp_env::env_in`).
        let env = with_registry_env(account_env, crate::acp_env::for_start(c)?);
        #[cfg(target_os = "macos")]
        if let Some(seed) = lane
            .filter(|s| super::daemon::valid_lane_key(s))
            .and_then(|key| super::daemon::Seed::new(&c.id, cwd, thread, None, false, key))
            .map(|seed| seed.with_account(account_env).with_custom(c).with_mcp(&mcp))
        {
            let client = self.daemon.lock().unwrap().as_mut().and_then(|backend| backend.get());
            if let Some(client) = client {
                self.free_lane_key(&client, lane.unwrap())?;
                return self.spawn_lane(seed, Some(mcp), argv, cwd, Some(path_env), &env, client, sink);
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = lane;
        self.spawn(argv, cwd, Some(path_env), &env, adapter, sink)
    }

    /// Start `argv` on pipes in `cwd` with `adapter`. Crate-internal: the app reaches it only through
    /// [`ChatSessions::start_agent`], so argv always comes from the allow-list (tests use it directly).
    pub(crate) fn spawn<F>(
        &self,
        argv: Vec<OsString>,
        cwd: &Path,
        path_env: Option<OsString>,
        account_env: &[(String, String)],
        mut adapter: Box<dyn Adapter>,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err(format!("not a folder: {}", cwd.display()));
        }
        // Item 224's Seatbelt spike: while its switch is off (always, unless the owner writes the file by hand) this
        // hands argv back untouched. The error message below still names the agent's own program, not sandbox-exec.
        let program = argv.first().cloned().unwrap_or_default();
        let argv = crate::seatbelt::around_chat(argv, cwd, account_env)?;
        let mut cmd = command_for(&argv, cwd, path_env, account_env)?;
        let mut child = cmd.spawn().map_err(|e| format!("{}: {e}", Path::new(&program).display()))?;
        let tree = Arc::new(ProcessTree::adopt(&child));
        let mut stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;
        let mut pipe = child.stdin.take().ok_or("no stdin")?;
        // The writer thread owns stdin, so a write to an agent that is not reading never holds a lock.
        let (tx, queued) = mpsc::sync_channel::<Vec<u8>>(INPUT_QUEUE);
        thread::spawn(move || {
            for chunk in queued {
                if pipe.write_all(&chunk).and_then(|_| pipe.flush()).is_err() {
                    break;
                }
            }
        });
        let stdin: ChatInputQueue = Arc::new(Mutex::new(Some(tx)));
        let pid = child.id();
        let started = crate::running::process_start(pid);
        // The id is taken before the first event can be sent, so the core files each of the chat's asks under it (item 216).
        // An id a failed start took is simply never used.
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let sink: ChatSink = Arc::new(Mutex::new(Box::new(observed(self.asks.clone(), self.turns.clone(), id, sink))));
        let first = adapter.start();
        let adapter: Arc<Mutex<Box<dyn Adapter>>> = Arc::new(Mutex::new(adapter));
        let exited = Arc::new(AtomicBool::new(false));
        let child = Arc::new(Mutex::new(child));
        let tail = Arc::new(Mutex::new(String::new()));
        // the program printed a protocol message (it speaks its chat mode); until then a start deadline runs
        let answered = Arc::new(AtomicBool::new(false));
        // why manut ended the session itself (the start deadline): the exit reports this instead of stderr
        let verdict: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        // Every value the agent was started with (its account's, and those kept for its registry entry), held wiped on drop,
        // for its exit reason to be masked with ([`super::subagents::without_values`]).
        let kept: zeroize::Zeroizing<Vec<String>> = zeroize::Zeroizing::new(account_env.iter().map(|(_, v)| v.clone()).collect());

        write_lines(&stdin, &first.write)?;
        deliver(&sink, first.events);

        let reader_done = Arc::new(AtomicBool::new(false));
        let stop_gate: Arc<Mutex<()>> = Arc::default();
        {
            // stdout: one thread reads, another merges what arrives within COALESCE_WINDOW (as PTY output is),
            // splits it on LF only (JSON strings may hold U+2028) and runs one adapter step per line.
            let (chunks, rx) = mpsc::channel::<Vec<u8>>();
            thread::spawn(move || {
                let mut buf = [0u8; 16 * 1024];
                loop {
                    match stdout.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            if chunks.send(buf[..n].to_vec()).is_err() {
                                break;
                            }
                        }
                    }
                }
            });
            let (adapter, stdin, sink, done, answered) = (adapter.clone(), stdin.clone(), sink.clone(), reader_done.clone(), answered.clone());
            // the chat's own gate (item 221g), kept for it with its record below
            let stop_gate = stop_gate.clone();
            thread::spawn(move || {
                let mut pending: Vec<u8> = Vec::new();
                let run = |lines: &mut dyn Iterator<Item = &[u8]>| {
                    // A turn the agent starts by itself waits on a window's Stop as a person's message does (item 221f): taken before
                    // the adapter reads the lines and held until their events reached the core's count of turns. The order is the
                    // gate, then the adapter, then the sink, as a message's send takes them, so the two never wait on each other.
                    let _gate = stop_gate.lock().unwrap_or_else(|e| e.into_inner());
                    let mut out = Step::default();
                    {
                        let mut a = adapter.lock().unwrap();
                        for raw in lines {
                            let line = String::from_utf8_lossy(raw);
                            // a BOM, or two messages on one line, still reach the adapter one message at a time
                            for msg in protocol_lines(line.trim_end_matches(['\n', '\r'])) {
                                answered.store(true, Ordering::SeqCst);
                                let step = a.on_line(msg);
                                out.write.extend(step.write);
                                out.events.extend(step.events);
                            }
                        }
                    }
                    let _ = write_lines(&stdin, &out.write);
                    deliver(&sink, merge_deltas(out.events));
                };
                coalesce(rx, COALESCE_BYTES, COALESCE_WINDOW, |b| {
                    pending.extend_from_slice(&b);
                    let Some(end) = pending.iter().rposition(|c| *c == b'\n') else { return };
                    let rest = pending.split_off(end + 1);
                    let whole = std::mem::replace(&mut pending, rest);
                    run(&mut whole.split(|c| *c == b'\n'));
                });
                if !pending.is_empty() {
                    run(&mut std::iter::once(&pending[..]));
                }
                done.store(true, Ordering::SeqCst);
            });
        }
        // set once stderr reached its end: the exit reason is read from all of it
        let err_done = Arc::new(AtomicBool::new(false));
        {
            let (tail, err_done) = (tail.clone(), err_done.clone());
            thread::spawn(move || {
                let mut r = stderr;
                let mut buf = [0u8; 4096];
                let mut discarding = false;
                while let Ok(n) = r.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let mut t = tail.lock().unwrap();
                    super::subagents::push_tail(&mut t, &mut discarding, &String::from_utf8_lossy(&buf[..n]), 4000);
                }
                err_done.store(true, Ordering::SeqCst);
            });
        }
        {
            // the start deadline: a program that has printed no protocol message by then is not in its chat mode (an
            // old version showing its terminal UI, a hung start), so the session ends with that reason, all of it
            let (child, exited, sink, adapter, answered, verdict, tree) = (child.clone(), exited.clone(), sink.clone(), adapter.clone(), answered.clone(), verdict.clone(), tree.clone());
            let deadline = Instant::now() + self.start_deadline.unwrap_or(START_DEADLINE);
            thread::spawn(move || {
                while Instant::now() < deadline {
                    if answered.load(Ordering::SeqCst) || exited.load(Ordering::SeqCst) {
                        return;
                    }
                    thread::sleep(Duration::from_millis(50));
                }
                if answered.load(Ordering::SeqCst) || exited.load(Ordering::SeqCst) {
                    return;
                }
                let why = no_chat_mode(adapter.lock().unwrap().name());
                *verdict.lock().unwrap() = Some(why.clone());
                deliver(&sink, vec![ev("session.error", json!({"kind": "no_chat_mode", "message": why}))]);
                match tree.as_ref() {
                    Some(t) => t.kill(),
                    None => {
                        let _ = child.lock().unwrap().kill();
                    }
                }
            });
        }
        {
            let (child, exited, sink, adapter, done, answered, verdict) = (child.clone(), exited.clone(), sink.clone(), adapter.clone(), reader_done.clone(), answered.clone(), verdict.clone());
            let err_done = err_done.clone();
            thread::spawn(move || {
                let code = loop {
                    if let Ok(Some(st)) = child.lock().unwrap().try_wait() {
                        break st.code();
                    }
                    thread::sleep(Duration::from_millis(40));
                };
                exited.store(true, Ordering::SeqCst);
                // let the readers hand over what the program printed last (stdout's events, stderr's reason)
                let deadline = Instant::now() + Duration::from_millis(800);
                while !(done.load(Ordering::SeqCst) && err_done.load(Ordering::SeqCst)) && Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(10));
                }
                let (mid_turn, err, said) = {
                    let a = adapter.lock().unwrap();
                    // code 0 is an orderly close: what it printed at start (a config warning) is no reason
                    // the values it was started with never reach the page: masked in all of stderr before it is cut
                    let raw = exit_why(code, &super::subagents::without_values(&tail.lock().unwrap(), &kept));
                    match verdict.lock().unwrap().take() {
                        // the start deadline ended it, and already said so
                        Some(why) => (a.in_turn(), why, true),
                        // it never spoke its protocol and refused manut's chat-mode arguments: an old version
                        // an orderly close (code 0) failed nothing: no reason, whatever it printed
                        None if code == Some(0) => (a.in_turn(), String::new(), true),
                        None if !answered.load(Ordering::SeqCst) && !a.unrecognized() && refused_chat_mode(&raw) => (a.in_turn(), no_chat_mode(a.name()), false),
                        None => (a.in_turn(), a.explain(&raw), true),
                    }
                };
                if let Ok(mut f) = sink.lock() {
                    if !said {
                        f(ChatOut::Event(ev("session.error", json!({"kind": "no_chat_mode", "message": err}))));
                    }
                    if mid_turn {
                        f(ChatOut::Event(exit_turn_end(code, &err)));
                    }
                    f(ChatOut::Exit(code, err));
                }
            });
        }
        // The gate the reader holds is the chat's from the moment it is listed: both go in under the gates' lock, so no caller can
        // find the chat open and make another gate for it in between (item 221g).
        let mut gates = self.stop_gates.lock().unwrap();
        gates.insert(id, stop_gate);
        self.live.lock().unwrap().insert(id, ChatLive { stdin, adapter, sink, child, pid, started, tree, exited, cwd: cwd.to_path_buf() });
        drop(gates);
        Ok(id)
    }

    /// The program of every chat still running, with its id and the folder it started in: what the commands that keep
    /// running are read from ([`crate::running`]), as [`crate::sessions::Sessions::roots`] gives it for the terminals. A DSH
    /// chat has no process between its messages, so it is not here; a chat that ended is not listed.
    pub(crate) fn roots(&self) -> Vec<(u32, u32, PathBuf, Option<u64>)> {
        let g = self.live.lock().unwrap();
        let roots: Vec<_> = g.iter().filter(|(_, c)| !c.exited.load(Ordering::SeqCst)).map(|(id, c)| (*id, c.pid, c.cwd.clone(), c.started)).collect();
        drop(g);
        // Only the Mac reads another machine's roots, so only its `roots` is changed after it is made.
        #[cfg(target_os = "macos")]
        let roots = {
            let mut roots = roots;
            roots.extend(self.remote_roots());
            roots
        };
        roots
    }

    /// The model values chat `id`'s agent listed in this process ([`Adapter::models`]), or none for a chat that is gone.
    pub fn models(&self, id: u32) -> Vec<String> {
        #[cfg(target_os = "macos")]
        if let Some(models) = self.remote_models(id) { return models; }
        let adapter = self.live.lock().unwrap().get(&id).map(|s| s.adapter.clone());
        adapter.map(|a| a.lock().unwrap().models()).unwrap_or_default()
    }

    /// One thing the person did in chat `id`. An answer to an ask of a chat this process runs goes through the core
    /// ([`ChatSessions::answer`]) as one from this Mac's owner, so there is no way to an agent's ask but the one that settles
    /// once; the page sends its answers there itself (`core_answer`), with who decided and a command id of its own.
    pub fn input(&self, id: u32, input: Input) -> Result<(), String> {
        // A message waits while a window's Stop checks its turn and hands the interrupt over (item 221e, [`ChatSessions::lane_stop`]), so
        // it cannot start the next turn in between. Only a message takes the gate: the Stop's own interrupt goes through here under it.
        // The gate is chat `id`'s own (item 221g), so a slow send (a remote host's over the network) holds up only this chat.
        let gate = matches!(input, Input::Send { .. } | Input::Steer { .. }).then(|| self.gate(id));
        let _gate = gate.as_ref().map(|g| g.lock().unwrap_or_else(|e| e.into_inner()));
        // what the person sent joins the chat's journal (item 217) once the chat has taken it, since an agent's events never
        // repeat the person's message and a journal without them could not draw the chat again
        let sent = match &input {
            // a steer is the person's message too: Claude takes it as a user message and Codex as `turn/steer`. One the chat refused
            // never reaches the journal, since `taken` is checked below.
            Input::Send { text, id: local, .. } | Input::Steer { text, id: local } => self.journaled.lock().unwrap().get(&id).map(|(_, page)| (page.journal_gate(), json!({"event": "user.message", "id": local, "text": text}))),
            _ => None,
        };
        // The chat's journal gate is held from before the send until the message is journalled: what the agent says meanwhile is
        // held back behind it (an answer to it can never come first), and a close meanwhile stops the append (a pruned row's
        // file is never made again). The gate's lock is not held during the send itself, so the chat's sink cannot deadlock on it.
        let (holding, message) = match sent {
            Some((gate, message)) => (Some(gate.hold()), Some(message)),
            None => (None, None),
        };
        let taken = self.input_now(id, input);
        #[cfg(test)]
        if _gate.is_some() {
            let slow = self.in_send.lock().unwrap().clone();
            if let Some(f) = slow {
                f(id);
            }
        }
        // The message is with the agent now, so no Stop's check can be passed by it any more: the gate goes before the journal's
        // record is waited on, and the chat's reader (which takes the gate since item 221f) reads the agent's answer meanwhile.
        drop(_gate);
        #[cfg(test)]
        if let Some(f) = self.after_input.lock().unwrap().as_ref() {
            f(self);
        }
        if let (Ok(()), Some(holding), Some(message)) = (&taken, holding, message) {
            holding.taken(message);
        }
        taken
    }

    pub(super) fn input_now(&self, id: u32, input: Input) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        if let Some(result) = self.remote_input(id, input.clone()) { return result; }
        let dsh = self.dsh.lock().unwrap().get(&id).cloned();
        if let Some(chat) = dsh {
            return chat.input(input);
        }
        let answer = match &input {
            Input::Approve { request_id, choice } => Some((request_id.clone(), choice.clone(), None)),
            Input::Clarify { request_id, answer } => Some((request_id.clone(), "answer".to_string(), Some(answer.clone()))),
            _ => None,
        };
        if let Some((request_id, option, answer)) = answer {
            static N: AtomicU32 = AtomicU32::new(0);
            let command_id = format!("input-{}", N.fetch_add(1, Ordering::SeqCst));
            let a = crate::session_core::agent_asks::Answer { command_id, request_id, option, answer, seen_revision: 1, ask_gen: None, by: "local:owner".into() };
            return match self.answer(id, &a)? {
                crate::session_core::agent_asks::Receipt::Accepted => Ok(()),
                crate::session_core::agent_asks::Receipt::Refused { code, .. } => Err(code),
                crate::session_core::agent_asks::Receipt::Undelivered { why } => Err(why),
            };
        }
        self.deliver_input(id, input)
    }

    /// An answer from a page (`core_answer`, item 216) to an ask of chat `id`, decided in the core once and only then delivered.
    /// Only a chat this process runs keeps its asks here: one in the terminal helper is answered through `chat_input`, under the
    /// page's own record of a kept lane's asks (`DaemonLaneAsks`), and a DSH chat asks nothing.
    pub fn answer(&self, id: u32, a: &crate::session_core::agent_asks::Answer) -> Result<crate::session_core::agent_asks::Receipt, String> {
        self.answer_if(id, a, &|| true)
    }

    /// [`ChatSessions::answer`] for a press that holds a grant (a lane's window, [`ChatSessions::lane_answer`]): `grant` is read again
    /// right before the answer reaches the agent, after the journal gate's wait, which can be long while another input is being sent
    /// (rule 4). A grant that went meanwhile delivers nothing: the decision is already made (once, in the core), so the press is
    /// `Undelivered` with `not_shown` and the ask is closed as for any decided-and-not-delivered answer, never sent again.
    fn answer_if(&self, id: u32, a: &crate::session_core::agent_asks::Answer, grant: &dyn Fn() -> bool) -> Result<crate::session_core::agent_asks::Receipt, String> {
        use crate::session_core::agent_asks::Receipt;
        let Some(sink) = self.live.lock().unwrap().get(&id).map(|s| s.sink.clone()) else {
            // A press that was accepted and whose chat then closed is asked again by a slow surface: it hears its own receipt.
            // Any new press for a chat that is gone fails with nothing delivered.
            return self.asks.replay(id, a).ok_or_else(|| "no such session".to_string());
        };
        let input = match &a.answer {
            Some(answer) => Input::Clarify { request_id: a.request_id.clone(), answer: answer.clone() },
            None => Input::Approve { request_id: a.request_id.clone(), choice: a.option.clone() },
        };
        // The decision joins the chat's journal (item 221d) once it is made and before the answer goes, so a lane's own window
        // reading the core while main's page is away draws the card settled, whoever decided (main, a phone, the window itself).
        // Who decided is not kept. A question's answer words are (item 221e), so the window shows what it was answered with as main's
        // card does: they are the person's own words in their own chat, kept where the person's messages already are, under the
        // journal's same limits, masking and wipe, and only the window showing this lane can read them.
        let (receipt, replayed) = self.asks.answer_once(id, a, |generation| {
            self.journal_decided(id, &a.request_id, generation, &a.option, a.answer.as_ref());
            if !grant() {
                return Err("not_shown".to_string());
            }
            self.deliver_input(id, input)
        });
        // Only the press that failed announces it: a retry gets the saved receipt and nothing more, since an adapter that reused
        // the request id would otherwise have its new ask withdrawn by the old one's event.
        if let (Receipt::Undelivered { .. }, false) = (&receipt, replayed) {
            // Every page that shows the ask, and any that takes the chat up later, learns it is over: decided, and not delivered.
            // The words are the page's (`undelivered`); the ask is never sent again.
            // It names the generation the press was on, so a newer ask that reused the request id is not closed by it.
            deliver(&sink, vec![ev("prompt.expired", undelivered_expiry(&a.request_id, a.ask_gen))]);
        }
        Ok(receipt)
    }

    /// The running turn's streamed words of SESSIONS row `session`'s chat (item 221j), as a lane's window reads them beside the journal:
    /// masked, at most `stream::STREAM_MAX` bytes. Of the newest open chat journalled under the row, since a row's chat started again
    /// takes a new id and the older one is closed. None when no such chat runs a numbered turn with words.
    pub(crate) fn streamed(&self, session: &str) -> Option<super::Streamed> {
        let gate = self.journaled.lock().unwrap().iter().filter(|(_, (s, _))| s == session).max_by_key(|(id, _)| **id).map(|(_, (_, page))| page.journal_gate());
        gate?.streamed()
    }

    /// The chat's journal gate, for a test that holds it to stand for an input being sent.
    #[cfg(test)]
    pub(crate) fn journal_gate_of(&self, id: u32) -> Option<Arc<super::adopt::JournalGate>> {
        self.journaled.lock().unwrap().get(&id).map(|(_, page)| page.journal_gate())
    }

    /// Journal that the core decided chat `id`'s ask `request_id` of generation `ask_gen` with `option` (item 221d), and a question's
    /// `answer` words (item 221e). Nothing for a chat with no journal. Through the chat's journal gate, so it is kept in order with the
    /// agent's events and never after a close.
    pub(super) fn journal_decided(&self, id: u32, request_id: &str, ask_gen: u64, option: &str, answer: Option<&Value>) {
        let page = self.journaled.lock().unwrap().get(&id).map(|(_, page)| page.clone());
        if let Some(page) = page {
            let mut line = json!({"event": "ask.decided", "request_id": request_id, "ask_gen": ask_gen, "option": option});
            if let Some(words) = answer {
                line["answer"] = words.clone();
            }
            page.journal_gate().record_in_order(line);
        }
    }

    /// Keep the words the page reads under a command for SESSIONS row `session`'s ask `request_id` of generation `ask_gen` (item 221i,
    /// `core_ask_says`), so a lane's own window draws them as main's card does. They are Kit's reading, which only main's page can make
    /// (the session's folder, its keys, the project's settings), and the core only keeps them: as `ask.says` in the chat's journal, masked
    /// and bounded like any journalled text, once per ask and generation, and only while that ask is still open (rules 1, 3 and 4: the
    /// claim is made here, right before the keeping). It decides nothing and is no way to answer. Returns what became of them.
    pub fn lane_says(&self, session: &str, request_id: &str, ask_gen: u64, says: &[String]) -> SaysKept {
        let Some(id) = self.lane_chat(session) else { return SaysKept::Gone };
        let lines = bounded_says(says);
        if lines.is_empty() {
            return SaysKept::Empty;
        }
        let page = self.journaled.lock().unwrap().get(&id).map(|(_, page)| page.clone());
        let Some(page) = page else { return SaysKept::Gone };
        match self.asks.take_says(id, request_id, ask_gen) {
            crate::session_core::agent_asks::SaysTake::Gone => SaysKept::Gone,
            crate::session_core::agent_asks::SaysTake::Already => SaysKept::Already,
            crate::session_core::agent_asks::SaysTake::Fresh => {
                page.journal_gate().record_in_order(json!({"event": "ask.says", "request_id": request_id, "ask_gen": ask_gen, "says": lines}));
                SaysKept::Kept
            }
        }
    }

    /// What `input` hands the chat's adapter and writes to its agent, an answer the core decided included.
    fn deliver_input(&self, id: u32, input: Input) -> Result<(), String> {
        let (adapter, stdin, sink) = {
            let g = self.live.lock().unwrap();
            let s = g.get(&id).ok_or("no such session")?;
            (s.adapter.clone(), s.stdin.clone(), s.sink.clone())
        };
        // A normal message settles a Codex question asked in an agent message (the adapter drops it), so a send is reconciled
        // too: otherwise that question's card would stay in the record for good.
        let answer = matches!(input, Input::Approve { .. } | Input::Clarify { .. } | Input::Send { .. });
        let page = if answer { self.pages.lock().unwrap().get(&id).cloned() } else { None };
        let is_send = matches!(input, Input::Send { .. });
        let step = {
            let mut a = adapter.lock().unwrap();
            let step = a.on_input(input)?;
            // An answered ask is no longer one a page that loads must be put (item 213): the record lets its event go. The
            // record is pruned under the adapter's lock, the order an adoption takes them in, so an ask the agent emits
            // meanwhile is either in this snapshot or recorded after it, and never pruned unseen.
            if let Some(p) = &page {
                p.keep_asks(&a.pending_requests());
            }
            step
        };
        if let Err(e) = write_lines(&stdin, &step.write) {
            // The agent never got a send that answered a question: the question is open again, on the page and in the record,
            // since no reply will come to settle or reopen it.
            if is_send {
                let reopened = {
                    let mut a = adapter.lock().unwrap();
                    let reopened = a.input_unsent();
                    if let Some(p) = &page {
                        p.keep_asks(&a.pending_requests());
                    }
                    reopened
                };
                deliver(&sink, reopened.events);
            }
            return Err(e);
        }
        deliver(&sink, step.events);
        Ok(())
    }

    /// Stop the program (stdin closed, then hang-up, then a hard kill after a grace period) and forget it.
    pub fn close_checked(&self, id: u32) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        if let Some(result) = self.checked_remote_close(id) {
            // a closed chat journals nothing more, a late exit included; a refused close keeps recording
            if result.is_ok() { self.forget_journal(id); self.prune_gates(); }
            return result;
        }
        self.close(id);
        Ok(())
    }

    pub fn close(&self, id: u32) {
        self.forget_journal(id);
        #[cfg(target_os = "macos")]
        if self.close_remote(id) { self.prune_gates(); return; }
        if let Some(chat) = self.dsh.lock().unwrap().remove(&id) {
            thread::spawn(move || chat.stop(Duration::from_millis(1500)));
        }
        if let Some(page) = self.pages.lock().unwrap().remove(&id) {
            if let Some(session) = page.session() {
                self.steer_queue.clear_session(&session);
            }
        }
        let live = self.live.lock().unwrap().remove(&id);
        // again, now the chat is out of `live`: a route registered since the first call is seen by [`ChatSessions::keep_page`]'s
        // own check or by this one, never by neither
        self.forget_journal(id);
        // its gate goes with it (item 221g); a Stop or send that holds it still finishes on its own copy
        self.prune_gates();
        if let Some(s) = live {
            thread::spawn(move || stop(s, Duration::from_millis(1500)));
        }
    }

    pub fn close_all(&self) {
        #[cfg(target_os = "macos")]
        self.close_remotes(false);
        self.steer_queue.prune(&[]);
        self.pages.lock().unwrap().clear();
        for (_, (_, page)) in self.journaled.lock().unwrap().drain() {
            page.stop_journal();
        }
        let all: Vec<ChatLive> = self.live.lock().unwrap().drain().map(|(_, s)| s).collect();
        let dsh: Vec<DshChat> = self.dsh.lock().unwrap().drain().map(|(_, c)| c).collect();
        let mut handles: Vec<_> = all.into_iter().map(|s| thread::spawn(move || stop(s, Duration::from_millis(400)))).collect();
        handles.extend(dsh.into_iter().map(|c| thread::spawn(move || c.stop(Duration::from_millis(400)))));
        self.prune_gates();
        for h in handles {
            let _ = h.join();
        }
    }

    /// Reload and quit detach kept lanes, while the existing local sessions still end normally.
    pub fn reset(&self) {
        #[cfg(target_os = "macos")]
        self.close_remotes(true);
        self.close_all();
    }

    #[cfg(test)]
    pub fn count(&self) -> usize {
        let count = self.live.lock().unwrap().len() + self.dsh.lock().unwrap().len();
        #[cfg(target_os = "macos")]
        let count = count + self.remote.lock().unwrap().len();
        count
    }
}

/// Whether `id` has the exact shape of a kept lane's turn row id (`turns::lane_row_id`, items 221k and 221l):
/// `cl-`, sixteen lowercase ASCII hex digits, `-`, and a positive `u64` with no leading zero, within `ROW_ID_MAX`.
pub(super) fn is_lane_turn_id(id: &str) -> bool {
    if id.len() > crate::session_core::turns::ROW_ID_MAX {
        return false;
    }
    let Some(rest) = id.strip_prefix("cl-") else {
        return false;
    };
    let Some((mark, num)) = rest.split_once('-') else {
        return false;
    };
    if mark.len() != 16 || !mark.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return false;
    }
    if num.is_empty() || num.starts_with('0') || !num.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    num.parse::<u64>().is_ok_and(|n| n > 0)
}

fn stop(s: ChatLive, grace: Duration) {
    // closing stdin is pi's and Codex's orderly shutdown; Claude Code's -p ends on EOF too. The writer
    // thread closes it once it has nothing left to write (a stuck write ends when the program does).
    drop(s.stdin.lock().unwrap().take());
    let deadline = Instant::now() + Duration::from_millis(300).min(grace);
    while !s.exited.load(Ordering::SeqCst) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
    }
    if !s.exited.load(Ordering::SeqCst) {
        signal_group(Some(s.pid), false);
        // Windows has no hang-up: the whole tree goes now (cmd.exe and the node.exe behind an npm shim)
        #[cfg(not(unix))]
        {
            match s.tree.as_ref() {
                Some(t) => t.kill(),
                None => {
                    let _ = s.child.lock().unwrap().kill();
                }
            }
        }
    }
    let deadline = Instant::now() + grace;
    while !s.exited.load(Ordering::SeqCst) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(25));
    }
    if !s.exited.load(Ordering::SeqCst) {
        signal_group(Some(s.pid), true);
        let _ = s.child.lock().unwrap().kill();
    }
    // whatever the program started and left behind (a helper that ignores hang-up, the node.exe behind cmd.exe) goes
    // with it, also when the program itself already ended
    if let Some(t) = s.tree.as_ref() {
        t.kill();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn an_undelivered_expiry_names_the_generation_of_the_press_it_closes() {
        assert_eq!(super::undelivered_expiry("r1", Some(3)), json!({"request_id": "r1", "reason": "cancelled", "undelivered": true, "ask_gen": 3}));
        assert_eq!(super::undelivered_expiry("r1", None), json!({"request_id": "r1", "reason": "cancelled", "undelivered": true}));
    }

    use super::*;
    use crate::agent_chat::subagents::thinking_event;
    use crate::agent_chat::claude::Claude;
    use crate::agent_chat::pi::Pi;
    use crate::agent_chat::tests::{
        claude_up,
        collect,
        ends,
        hostile_project,
        names,
        of,
        of_kind,
        real,
        run,
        text_of,
        wait_for,
        written,
    };

    /// A stand-in rule listing: `/bin/sh -c <script>` prints its first listing, or with the variable set its second.
    #[cfg(unix)]
    fn rules_with(script: &str) -> Result<(String, String), String> {
        fn build(l: &str) -> Option<String> {
            l.strip_prefix("rules:").map(|r| r.trim().to_string())
        }
        fn kept(_first: &str, rules: &str, again: &str) -> bool {
            again.trim() == format!("kept {rules}")
        }
        const FORMS: &[crate::acp_chat::ProbeForm] = &[crate::acp_chat::ProbeForm { args: &[], build, kept }];
        let probe = RuleProbe { forms: FORMS, var: "MANUT_TEST_RULES_VAR" };
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let argv: Vec<OsString> = vec!["/bin/sh".into(), "-c".into(), script.into()];
        agent_rules(&probe, "OpenCode", &argv, &tmp, &std::env::var_os("PATH").unwrap(), &[], None)
    }

    #[test]
    #[cfg(unix)]
    fn an_agent_starts_only_with_rules_it_listed_and_kept() {
        let ok = r#"if [ -n "$MANUT_TEST_RULES_VAR" ]; then echo "kept $MANUT_TEST_RULES_VAR"; else echo "rules: R1"; fi"#;
        assert_eq!(rules_with(ok), Ok(("MANUT_TEST_RULES_VAR".to_string(), "R1".to_string())));
        // each doubt refuses the start with the one plain sentence
        for bad in [
            "exit 1",                                                                                // the listing failed
            "echo 'Error: Config file is not valid JSON'",                                           // nothing it can read
            r#"if [ -n "$MANUT_TEST_RULES_VAR" ]; then echo "kept other"; else echo "rules: R1"; fi"#, // not kept
            r#"if [ -n "$MANUT_TEST_RULES_VAR" ]; then exit 1; else echo "rules: R1"; fi"#,           // second listing failed
        ] {
            assert_eq!(rules_with(bad), Err(crate::acp_chat::NO_RULES.to_string()), "{bad}");
        }
    }

    /// Item 114: OpenCode 2.3.0, as recorded on this Mac (`tests/fixtures/acp/opencode2-rules.json`), one case of it. A
    /// stand-in answers as it did: `agent list` prints the help and ends with code 1, `debug agents --standalone` lists the
    /// agents as JSON, and with the rule variable set lists them with the rules OpenCode was started with.
    #[cfg(unix)]
    fn opencode_2_3(case: &str, second: &str) -> (std::path::PathBuf, String, Vec<OsString>) {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("acp").join("opencode2-rules.json");
        let all: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        // a folder of its own for every call: the tests run at once in one process
        static CALLS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("manut-oc23-{case}-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let text = |k: &str| all[case][k].as_str().unwrap_or_default().to_string();
        std::fs::write(dir.join("help"), all["agent_list"].as_str().unwrap()).unwrap();
        std::fs::write(dir.join("base"), text("debug_agents")).unwrap();
        std::fs::write(dir.join("second"), if second.is_empty() { text("debug_agents_in_manut") } else { second.to_string() }).unwrap();
        let d = dir.display();
        // every listing the stand-in is asked for is noted, so a test sees which forms ran
        let script = format!(
            r#"echo "$*" >> '{d}/asked'; case "$*" in "debug agents --standalone") if [ -n "$OPENCODE_CONFIG_CONTENT" ]; then printf '%s' "$OPENCODE_CONFIG_CONTENT" > '{d}/listed-with'; cat '{d}/second'; else cat '{d}/base'; fi;; *) cat '{d}/help'; exit 1;; esac"#
        );
        (dir, text("env_sent"), vec!["/bin/sh".into(), "-c".into(), script.into(), "sh".into()])
    }

    #[test]
    #[cfg(unix)]
    fn an_opencode_that_lists_its_agents_the_2_3_way_starts_with_its_own_rules_kept() {
        let row = acp_agent("opencode").unwrap();
        let probe = row.rules.as_ref().unwrap();
        for case in ["none", "pattern-deny", "allow", "string-deny", "star-deny"] {
            let (dir, sent, argv) = opencode_2_3(case, "");
            assert_eq!(agent_rules(probe, row.label, &argv, &dir, &std::env::var_os("PATH").unwrap(), &[], None), Ok((probe.var.to_string(), sent)), "{case}");
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// The rest of the class: a 2.3 listing the rules were not kept in refuses the chat, and so does one of either form that
    /// cannot be read. A listing whose rules were read but not kept never moves on to the other form.
    #[test]
    #[cfg(unix)]
    fn an_opencode_2_3_that_did_not_keep_the_rules_or_cannot_be_read_does_not_start() {
        let row = acp_agent("opencode").unwrap();
        let probe = row.rules.as_ref().unwrap();
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("acp").join("opencode2-rules.json");
        let all: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let base = all["none"]["debug_agents"].as_str().unwrap().to_string();
        let kept = all["none"]["debug_agents_in_manut"].as_str().unwrap_or_default().to_string();
        let mut later_allow: serde_json::Value = serde_json::from_str(&kept).unwrap_or_default();
        if let Some(perms) = later_allow.get_mut(0).and_then(|a| a.get_mut("permissions")).and_then(|p| p.as_array_mut()) {
            perms.push(serde_json::json!({"action": "shell", "resource": "*", "effect": "allow"}));
        }
        for (what, second) in [
            ("the rules not taken: the same listing again", base.clone()),
            ("an allow put back after the rules", later_allow.to_string()),
            ("a listing that is not JSON", "Error: something went wrong".to_string()),
            ("an empty list", "[]".to_string()),
        ] {
            let (dir, _, argv) = opencode_2_3("none", &second);
            assert_eq!(agent_rules(probe, row.label, &argv, &dir, &std::env::var_os("PATH").unwrap(), &[], None), Err(no_rules(row.label)), "{what}");
            let asked = std::fs::read_to_string(dir.join("asked")).unwrap_or_default();
            assert!(!asked.contains("agent list"), "{what}: the other form was tried after rules that were not kept: {asked}");
            let _ = std::fs::remove_dir_all(dir);
        }
        // neither form readable: an agent whose listings both fail
        for (what, first) in [("not JSON", "Error: Config file is not valid JSON"), ("no build agent", r#"[{"id":"builder","mode":"primary","permissions":[]}]"#), ("an effect it does not know", r#"[{"id":"build","mode":"primary","permissions":[{"action":"*","resource":"*","effect":"maybe"}]}]"#), ("no permissions", r#"[{"id":"build","mode":"primary"}]"#), ("a mode it does not know", r#"[{"id":"build","mode":"primary","permissions":[]},{"id":"x","mode":"new-mode","permissions":[]}]"#)] {
            let (dir, _, argv) = opencode_2_3("none", "");
            std::fs::write(dir.join("base"), first).unwrap();
            assert_eq!(agent_rules(probe, row.label, &argv, &dir, &std::env::var_os("PATH").unwrap(), &[], None), Err(no_rules(row.label)), "{what}");
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// An older OpenCode (1.x), which has no `debug agents` but `agent list`, still starts with its rules kept: the stand-in
    /// answers the new listing with an error, and the old one with the recorded 1.19.5 listings.
    #[test]
    #[cfg(unix)]
    fn an_older_opencode_that_lists_its_agents_with_agent_list_still_starts() {
        let row = acp_agent("opencode").unwrap();
        let probe = row.rules.as_ref().unwrap();
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("acp").join("opencode-rules.json");
        let all: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let dir = std::env::temp_dir().join(format!("manut-oc119-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        std::fs::write(dir.join("base"), all["pattern-deny"]["agent_list"].as_str().unwrap()).unwrap();
        std::fs::write(dir.join("second"), all["pattern-deny"]["agent_list_in_manut"].as_str().unwrap()).unwrap();
        let d = dir.display();
        let script = format!(
            r#"case "$*" in "agent list") if [ -n "$OPENCODE_CONFIG_CONTENT" ]; then cat '{d}/second'; else cat '{d}/base'; fi;; *) echo "Unknown command: $*" >&2; exit 1;; esac"#
        );
        let argv: Vec<OsString> = vec!["/bin/sh".into(), "-c".into(), script.into(), "sh".into()];
        let got = agent_rules(probe, row.label, &argv, &dir, &std::env::var_os("PATH").unwrap(), &[], None);
        assert!(got.as_ref().is_ok_and(|(var, value)| var == probe.var && value.contains("\"bash *\"")), "{got:?}");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The join of item 93 and item 114: OpenCode 2.3.0 (its recorded listings) with the project's instructions file. The value
    /// OpenCode is listed again with, and then started with, holds all three parts in one object: the ask rules, the formatter
    /// and language server switches, and the one `instructions` entry; the rules are checked as sent. A second listing that
    /// did not keep the rules refuses the start, the instructions entry or not; and so does the older form, the same way.
    #[test]
    #[cfg(unix)]
    fn opencode_2_3_with_an_instructions_file_is_checked_with_the_whole_value_it_starts_with() {
        const FILE: &str = "/home/me/.manut/project-notes/1-2-3.md";
        let row = acp_agent("opencode").unwrap();
        let probe = row.rules.as_ref().unwrap();
        let path = std::env::var_os("PATH").unwrap();
        for case in ["none", "pattern-deny"] {
            let (dir, rules, argv) = opencode_2_3(case, "");
            let got = agent_rules(probe, row.label, &argv, &dir, &path, &[], Some(Path::new(FILE))).unwrap();
            let v: serde_json::Value = serde_json::from_str(&got.1).unwrap();
            assert!(v["agent"]["build"]["permission"]["shell *"].is_object(), "{case}: the ask rules");
            assert_eq!((&v["formatter"], &v["lsp"]), (&json!(false), &json!(false)), "{case}: the switches");
            assert_eq!(v["instructions"], json!([FILE]), "{case}: the one instructions entry");
            // the rules text byte for byte, then the entry: exactly what the listing was made with and what starts
            assert_eq!(got.1, crate::acp_chat::with_instructions(&rules, Path::new(FILE)).unwrap(), "{case}");
            assert_eq!(std::fs::read_to_string(dir.join("listed-with")).unwrap(), got.1, "{case}: listed again with another value");
            let _ = std::fs::remove_dir_all(dir);
        }
        // the second listing did not keep the rules: the same listing back, as if the value had been dropped
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("acp").join("opencode2-rules.json");
        let all: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let (dir, _, argv) = opencode_2_3("none", all["none"]["debug_agents"].as_str().unwrap());
        assert_eq!(agent_rules(probe, row.label, &argv, &dir, &path, &[], Some(Path::new(FILE))), Err(no_rules(row.label)));
        assert!(!std::fs::read_to_string(dir.join("asked")).unwrap_or_default().contains("agent list"));
        let _ = std::fs::remove_dir_all(dir);
        // a path the value cannot carry refuses before anything is listed again
        let (dir, _, argv) = opencode_2_3("none", "");
        assert_eq!(agent_rules(probe, row.label, &argv, &dir, &path, &[], Some(Path::new("/x/{file:/etc/passwd}/1.md"))), Err(no_rules(row.label)));
        assert!(!dir.join("listed-with").exists());
        let _ = std::fs::remove_dir_all(dir);
        // the older form (1.19.5's recorded listings) carries the same entry after its own rules and switches
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("acp").join("opencode-rules.json");
        let old: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let dir = std::env::temp_dir().join(format!("manut-oc119-notes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        std::fs::write(dir.join("base"), old["pattern-deny"]["agent_list"].as_str().unwrap()).unwrap();
        std::fs::write(dir.join("second"), old["pattern-deny"]["agent_list_in_manut"].as_str().unwrap()).unwrap();
        let d = dir.display();
        let script = format!(
            r#"case "$*" in "agent list") if [ -n "$OPENCODE_CONFIG_CONTENT" ]; then printf '%s' "$OPENCODE_CONFIG_CONTENT" > '{d}/listed-with'; cat '{d}/second'; else cat '{d}/base'; fi;; *) exit 1;; esac"#
        );
        let argv: Vec<OsString> = vec!["/bin/sh".into(), "-c".into(), script.into(), "sh".into()];
        let got = agent_rules(probe, row.label, &argv, &dir, &path, &[], Some(Path::new(FILE))).unwrap();
        let v: serde_json::Value = serde_json::from_str(&got.1).unwrap();
        assert!(v["agent"]["build"]["permission"]["bash *"].is_object() && v["formatter"] == json!(false) && v["lsp"] == json!(false) && v["instructions"] == json!([FILE]), "{}", got.1);
        assert_eq!(std::fs::read_to_string(dir.join("listed-with")).unwrap(), got.1);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Item 93: OpenCode's instructions file joins the rule value as its `instructions` entry before the second listing, so
    /// the rules are checked with the very value OpenCode gets, and `kept` still compares the rules alone.
    #[test]
    #[cfg(unix)]
    fn opencodes_instructions_file_rides_in_the_rule_value_it_was_checked_with() {
        const FILE: &str = "/home/me/.manut/project-notes/1-2-3.md";
        fn build(l: &str) -> Option<String> {
            l.strip_prefix("rules:").map(|r| r.trim().to_string())
        }
        fn kept(_first: &str, rules: &str, again: &str) -> bool {
            rules == r#"{"agent":{}}"# && again.trim() == format!("kept {}", crate::acp_chat::with_instructions(rules, Path::new(FILE)).unwrap())
        }
        const FORMS: &[crate::acp_chat::ProbeForm] = &[crate::acp_chat::ProbeForm { args: &[], build, kept }];
        let probe = RuleProbe { forms: FORMS, var: "MANUT_TEST_RULES_VAR" };
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let script = r#"if [ -n "$MANUT_TEST_RULES_VAR" ]; then echo "kept $MANUT_TEST_RULES_VAR"; else echo 'rules: {"agent":{}}'; fi"#;
        let argv: Vec<OsString> = vec!["/bin/sh".into(), "-c".into(), script.into()];
        let path = std::env::var_os("PATH").unwrap();
        assert_eq!(
            agent_rules(&probe, "OpenCode", &argv, &tmp, &path, &[], Some(Path::new(FILE))),
            Ok(("MANUT_TEST_RULES_VAR".to_string(), r#"{"agent":{},"instructions":["/home/me/.manut/project-notes/1-2-3.md"]}"#.to_string()))
        );
        // a path the value cannot carry refuses the start rather than leaving the entry out unchecked
        assert_eq!(agent_rules(&probe, "OpenCode", &argv, &tmp, &path, &[], Some(Path::new("/x/{env:HOME}/1.md"))), Err(no_rules("OpenCode")));
    }

    /// A listed pattern or agent name is not trusted config text: no second listing with a file/env token that
    /// the CLI would substitute before the preservation proof can run.
    #[test]
    #[cfg(unix)]
    fn a_config_token_refuses_before_the_second_listing() {
        let dir = std::env::temp_dir().join(format!("manut-token-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let absent = dir.join("not-a-file.txt");
        assert!(!absent.exists());
        for id in ["opencode"] {
            let row = acp_agent(id).unwrap();
            let probe = row.rules.as_ref().unwrap();
            let primary = "build";
            for token in [format!("${{file:{}}}", absent.display()), format!("{{file:{}}}", absent.display()), "${env:HOME}".into(), "{env:HOME}".into()] {
                let first = format!("{primary} (primary)\n{}\n", json!([{"permission":"bash", "pattern":token, "action":"deny"}]));
                // /bin/sh is a listing stand-in only: the marker would be written before the second listing's
                // config was parsed. No file named by the token exists, and no second process is started.
                let marker = dir.join("listed-again");
                let script = format!("if [ -n \"${}\" ]; then printf again > '{}'; exit 1; fi; printf '%s' '{}'", probe.var, marker.display(), first);
                let argv = ["/bin/sh".into(), "-c".into(), script.into()];
                assert_eq!(agent_rules(probe, row.label, &argv, &dir, &std::env::var_os("PATH").unwrap(), &[], None), Err(no_rules(row.label)));
                assert!(!marker.exists(), "{id}: second listing ran for {token}");
                assert!(!absent.exists());
            }
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_attachment_folder_is_one_add_dir_argument() {
        // one argv element, spaces and all, exactly the folder given: never split, never a parent
        let dir = Path::new("/Users/me/.manut/session-files/s12");
        assert_eq!(add_dir_args(&OsString::from("/opt/bin/claude"), dir), [OsString::from("--add-dir"), OsString::from("/Users/me/.manut/session-files/s12")]);
        let spaced = Path::new("/Users/Jane Doe/.manut/session-files/s3");
        assert_eq!(add_dir_args(&OsString::from("/opt/bin/claude"), spaced), [OsString::from("--add-dir"), OsString::from("/Users/Jane Doe/.manut/session-files/s3")]);
        // through `cmd.exe /c` (a Windows .cmd shim) the folder goes as cmd allows it, or not at all
        assert_eq!(add_dir_args(&OsString::from("cmd.exe"), Path::new(r"C:\Users\a&b\.manut\session-files\s1")), [OsString::from("--add-dir"), OsString::from(r"C:\Users\a^&b\.manut\session-files\s1")]);
        assert!(add_dir_args(&OsString::from("cmd.exe"), Path::new(r"C:\Users\50%\.manut\session-files\s1")).is_empty());
    }

    #[test]
    fn only_chat_agents_have_adapters() {
        let generic = crate::acp_agents::ACP_LIST.iter().map(|e| e.agent.id);
        for id in ["claude", "codex", "omp", "opencode", "grok"].into_iter().chain(generic) {
            assert!(adapter_for(id, "/w", None).is_some(), "{id}");
        }
        // DSH has no adapter: its chat is a run per message (dsh_chat); Kilo Code is no longer offered; pi and OmO cannot ask
        // before a tool runs, so they have no chat (item 139)
        for id in ["omh", "dsh", "sh", "", "kilo", "pi", "omo"] {
            assert!(adapter_for(id, "/w", None).is_none(), "{id}");
        }
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir();
        assert!(c.start_agent("dsh", &tmp, Some("eee5079a-c52e-4526-b633-f3d8cb7d6394"), &[], None, |_| {}).is_err());
        for bad in ["omh", "/bin/sh", "claude -p"] {
            assert!(c.start_agent(bad, &tmp, None, &[], None, |_| {}).is_err(), "{bad}");
        }
        // Kilo Code and any other id are refused as unknown, before a program is looked up
        for gone in ["kilo", "kilo acp", "Gemini", "gemini --yolo"] {
            assert_eq!(c.start_agent(gone, &tmp, None, &[], None, |_| {}).unwrap_err(), format!("unknown agent \"{gone}\""));
        }
        assert!(c.start_agent("claude", &tmp, Some("--dangerously-skip-permissions"), &[], None, |_| {}).is_err());
        assert!(c.start_agent("opencode", &tmp, Some("ses_x --yolo"), &[], None, |_| {}).is_err());
        assert_eq!(c.count(), 0);
    }

    /// A stand-in program at `<dir>/<name>` that writes each argument it got on a line of `<dir>/<name>.seen`, then
    /// `VAR=<$MY_TOKEN>` and `HOME_VAR=<$CLAUDE_CONFIG_DIR>`, and exits.
    #[cfg(unix)]
    fn recorder(dir: &Path, name: &str) -> (PathBuf, PathBuf) {
        let prog = dir.join(name);
        let seen = dir.join(format!("{name}.seen"));
        let body = format!(
            "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > '{s}.tmp'\nprintf 'VAR=%s\\nHOME_VAR=%s\\n' \"$MY_TOKEN\" \"$CLAUDE_CONFIG_DIR\" >> '{s}.tmp'\nmv '{s}.tmp' '{s}'\n",
            s = seen.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        (prog, seen)
    }

    #[cfg(unix)]
    fn seen_lines(seen: &Path) -> Vec<String> {
        assert!(wait_for(|| seen.exists(), 20), "{} never ran", seen.display());
        std::fs::read_to_string(seen).unwrap().lines().map(str::to_string).collect()
    }

    /// Item 170: a chat or lane of pi or OmO never starts a process, whichever part of the app asks the shell for one through
    /// `chat_start` (the + menu, a card's lane, a helper, a workflow, Ask several, an outside program's `open_chat`, a chat
    /// saved before item 139 and restored, with its conversation id): a recorder set as their program is never run, no chat is
    /// made, and the refusal says why. The same recorder as Claude Code's program runs, so the test would see a start.
    #[cfg(unix)]
    #[test]
    fn a_chat_or_lane_of_pi_or_omo_never_starts_a_process() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-noask-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let c = ChatSessions::default();
        let conversation = "01a1c85a-703a-72fe-ae88-c1f9ffb5c249";
        let mut seen_files = Vec::new();
        for (id, label) in [("pi", "pi"), ("omo", "OmO")] {
            let (prog, seen) = recorder(&dir, id);
            let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
            for resume in [None, Some(conversation)] {
                assert_eq!(c.start_agent_mine_in(id, &dir, resume, &[], None, false, None, &mine, |_| {}).unwrap_err(), crate::sessions::no_ask_path(label), "{id}");
            }
            seen_files.push(seen);
        }
        assert_eq!(c.count(), 0);
        let (claude, claude_seen) = recorder(&dir, "fake-claude");
        c.start_agent_mine("claude", &dir, None, &[], None, false, &Stored { path: claude.to_string_lossy().into_owned(), ..Stored::default() }, |_| {}).unwrap();
        assert!(!seen_lines(&claude_seen).is_empty(), "the recorder runs when a start is allowed");
        for seen in &seen_files {
            assert!(!seen.exists(), "{}", seen.display());
        }
        c.close_all();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Settings › Providers (item 74) on a real chat start: a turned-off agent starts no process at all; the path set is
    /// the program; the app's own arguments come first and unchanged, the person's after them; their variables and the home
    /// they set reach the process; an added account's home wins over that home. Buddy, with the very same settings, gets
    /// none of the person's arguments or variables, so its `--permission-mode default` stays the last word.
    #[cfg(unix)]
    #[test]
    fn providers_settings_reach_a_chat_and_never_weaken_its_start() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-prov-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (prog, seen) = recorder(&dir, "fake-claude");
        let home = dir.join("claude-home");
        std::fs::create_dir_all(&home).unwrap();
        let c = ChatSessions::default();

        let off = Stored { off: true, path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        assert!(c.start_agent_mine("claude", &dir, None, &[], None, false, &off, |_| {}).unwrap_err().contains("turned off"));
        assert!(c.start_buddy_mine(&dir, &dir.join("p.md"), &[], &off, |_| {}).unwrap_err().contains("turned off"));
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists() && c.count() == 0, "a turned-off agent started");

        let mine = Stored {
            path: prog.to_string_lossy().into_owned(),
            home: home.to_string_lossy().into_owned(),
            args: vec!["--model=opus".into(), "--effort=high".into()],
            env: vec![Var { name: "MY_TOKEN".into(), value: "t0ken-value".into() }],
            ..Stored::default()
        };
        c.start_agent_mine("claude", &dir, None, &[], None, false, &mine, |_| {}).unwrap();
        let mut want: Vec<String> = crate::sessions::CLAUDE_CHAT_ARGS.iter().map(|a| a.to_string()).collect();
        want.extend(["--permission-mode".to_string(), "default".to_string()]);
        want.extend(["--model=opus".to_string(), "--effort=high".to_string()]);
        want.push("VAR=t0ken-value".into());
        want.push(format!("HOME_VAR={}", home.display()));
        assert_eq!(seen_lines(&seen), want);

        // a refused argument in the file (changed by hand) starts nothing
        std::fs::remove_file(&seen).unwrap();
        let bad = Stored { args: vec!["--dangerously-skip-permissions".into()], ..mine.clone() };
        assert!(c.start_agent_mine("claude", &dir, None, &[], None, false, &bad, |_| {}).unwrap_err().contains("arg_skips"));
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists());

        // an added account's home replaces the one set here
        let acct = vec![("CLAUDE_CONFIG_DIR".to_string(), "/h/.manut/accounts/claude/work".to_string())];
        c.start_agent_mine("claude", &dir, None, &acct, None, false, &mine, |_| {}).unwrap();
        assert_eq!(seen_lines(&seen).last().map(String::as_str), Some("HOME_VAR=/h/.manut/accounts/claude/work"));

        // Buddy: its own fixed arguments, the instructions file, and nothing of the person's but the home
        std::fs::remove_file(&seen).unwrap();
        let prompt = dir.join("buddy-prompt.md");
        std::fs::write(&prompt, "Buddy").unwrap();
        c.start_buddy_mine(&dir, &prompt, &[], &mine, |_| {}).unwrap();
        let mut want: Vec<String> = crate::sessions::CLAUDE_CHAT_ARGS.iter().chain(crate::buddy_chat::BUDDY_CLAUDE_ARGS.iter()).map(|a| a.to_string()).collect();
        want.push("--append-system-prompt-file".into());
        want.push(prompt.to_string_lossy().into_owned());
        want.push("VAR=".into());
        want.push(format!("HOME_VAR={}", home.display()));
        assert_eq!(seen_lines(&seen), want);

        // Buddy in Bypass (item 356): the same start through the real launcher, with Bypass, its allow flag and the deny list
        std::fs::remove_file(&seen).unwrap();
        c.start_buddy_mine_in(&dir, &prompt, &[], &mine, true, |_| {}).unwrap();
        let argv = seen_lines(&seen);
        assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some("bypassPermissions"), "{argv:?}");
        assert_eq!(argv.iter().filter(|a| *a == CLAUDE_BYPASS_ALLOW).count(), 1, "{argv:?}");
        assert_eq!(the_one(&argv, "--disallowedTools").as_deref(), Some("mcp__manut-computer"), "{argv:?}");
        assert!(argv.iter().any(|a| a == "mcp__manut-computer__*"), "{argv:?}");
        assert!(!argv.iter().any(|a| a == "--dangerously-skip-permissions" || a == "--plugin-dir"), "{argv:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 101a: a Cursor chat does not start while Cursor's own settings say Run Everything, read where Cursor reads them
    /// with the variables the chat gets (here the folder an account would name), and starts once they say Allowlist.
    #[cfg(unix)]
    #[test]
    fn a_cursor_chat_starts_only_while_its_own_settings_ask() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-101a-cursor-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("cfg")).unwrap();
        let dir = base.canonicalize().unwrap();
        let (prog, seen) = recorder(&dir, "fake-cursor");
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let env = vec![("CURSOR_CONFIG_DIR".to_string(), dir.join("cfg").to_string_lossy().into_owned())];
        let c = ChatSessions::default();
        std::fs::write(dir.join("cfg/cli-config.json"), r#"{"approvalMode":"unrestricted"}"#).unwrap();
        assert_eq!(c.start_agent_mine("cursor-agent", &dir, None, &env, None, false, &mine, |_| {}).unwrap_err(), crate::acp_chat::no_asks("Cursor"));
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists() && c.count() == 0, "Cursor started while it would not ask");
        std::fs::write(dir.join("cfg/cli-config.json"), r#"{"approvalMode":"allowlist"}"#).unwrap();
        c.start_agent_mine("cursor-agent", &dir, None, &env, None, false, &mine, |_| {}).unwrap();
        assert_eq!(seen_lines(&seen).first().map(String::as_str), Some("acp"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 101b: a Grok chat does not start while Grok's own settings (here in the home an account gives it, `GROK_HOME`)
    /// or a project's own Claude settings start it without asks, and once they ask it starts as `grok --permission-mode
    /// default agent stdio`, its ACP server.
    #[cfg(unix)]
    #[test]
    fn a_grok_chat_starts_only_while_its_own_settings_ask() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-101b-grok-live-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("acct")).unwrap();
        std::fs::create_dir_all(base.join("proj/.claude")).unwrap();
        let dir = base.canonicalize().unwrap();
        let proj = dir.join("proj");
        let (prog, seen) = recorder(&dir, "fake-grok");
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let env = vec![("HOME".to_string(), dir.to_string_lossy().into_owned()), ("GROK_HOME".to_string(), dir.join("acct").to_string_lossy().into_owned())];
        let c = ChatSessions::default();
        std::fs::write(dir.join("acct/config.toml"), "[ui]\npermission_mode = \"always-approve\"\n").unwrap();
        assert_eq!(c.start_agent_mine("grok", &proj, None, &env, None, false, &mine, |_| {}).unwrap_err(), crate::acp_chat::no_asks("Grok"));
        std::fs::write(dir.join("acct/config.toml"), "[ui]\npermission_mode = \"ask\"\n").unwrap();
        std::fs::write(proj.join(".claude/settings.json"), r#"{"permissions":{"defaultMode":"bypassPermissions"}}"#).unwrap();
        assert_eq!(c.start_agent_mine("grok", &proj, None, &env, None, false, &mine, |_| {}).unwrap_err(), crate::acp_chat::no_asks("Grok"));
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists() && c.count() == 0, "Grok started while it would not ask");
        std::fs::remove_file(proj.join(".claude/settings.json")).unwrap();
        c.start_agent_mine("grok", &proj, None, &env, None, false, &mine, |_| {}).unwrap();
        assert_eq!(seen_lines(&seen)[..4], ["--permission-mode", "default", "agent", "stdio"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 234b: a Grok chat puts the person's options where `grok agent stdio` takes them (`providers::grok_chat_split`):
    /// the model and the effort between `agent` and `stdio`, `--debug` after it, and `--no-alt-screen`, which only draws
    /// Grok's own screen, nowhere. One of its screen's limits, which neither place takes, starts nothing, and the refusal
    /// names it.
    #[cfg(unix)]
    #[test]
    fn a_grok_chat_puts_the_persons_options_where_grok_takes_them() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-234b-grok-args-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("acct")).unwrap();
        std::fs::create_dir_all(base.join("proj")).unwrap();
        let dir = base.canonicalize().unwrap();
        let proj = dir.join("proj");
        let (prog, seen) = recorder(&dir, "fake-grok");
        std::fs::write(dir.join("acct/config.toml"), "[ui]\npermission_mode = \"ask\"\n").unwrap();
        let env = vec![("HOME".to_string(), dir.to_string_lossy().into_owned()), ("GROK_HOME".to_string(), dir.join("acct").to_string_lossy().into_owned())];
        let c = ChatSessions::default();
        let with = |args: &[&str]| Stored { path: prog.to_string_lossy().into_owned(), args: args.iter().map(|a| a.to_string()).collect(), ..Stored::default() };
        let e = c.start_agent_mine("grok", &proj, None, &env, None, false, &with(&["--model=grok-4", "--max-turns=5"]), |_| {}).unwrap_err();
        assert!(e.ends_with("(why:arg_screen:--max-turns)"), "{e}");
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists() && c.count() == 0, "Grok started with an option its chat does not take");
        let mine = with(&["--debug", "--model=grok-4", "--no-alt-screen", "--reasoning-effort=high"]);
        c.start_agent_mine("grok", &proj, None, &env, None, false, &mine, |_| {}).unwrap();
        let lines = seen_lines(&seen);
        assert_eq!(lines[..7], ["--permission-mode", "default", "agent", "--model=grok-4", "--reasoning-effort=high", "stdio", "--debug"]);
        assert!(!lines.iter().any(|l| l == "--no-alt-screen"), "{lines:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 139: an oh-my-pi chat starts only while both of its own settings layers keep it asking, as omp itself lists them:
    /// the person's (here in the agent folder the chat's own variable names) and the project's (the chat's folder). An unsafe
    /// layer, a listing that fails or an overlay variable starts nothing. Once both ask it starts as `omp --mode rpc
    /// --approval-mode=always-ask --no-extensions --no-lsp --config <overlay>`, the overlay written in the app's own folder,
    /// denying the task tool, then the person's own extensions and hooks from the folder omp prints as its own, less the ones
    /// their layer turns off (item 139b). A folder whose own tools or `.env` variables would still act refuses before omp is
    /// run at all. pi and OmO start no chat at all.
    #[cfg(unix)]
    #[test]
    fn an_omp_chat_starts_asking_and_only_while_its_own_settings_ask() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-139-omp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("agent")).unwrap();
        std::fs::create_dir_all(base.join("proj")).unwrap();
        std::fs::create_dir_all(base.join("home")).unwrap();
        let dir = base.canonicalize().unwrap();
        let proj = dir.join("proj");
        let seen = dir.join("omp.seen");
        // a stand-in omp: every run is logged; its two listings print the layer files (the person's from the agent folder its
        // variable names, the project's from the folder it runs in), `config path` prints that agent folder, and its chat
        // start records its arguments
        let prog = dir.join("fake-omp");
        let calls = dir.join("omp.calls");
        let body = format!(
            "#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{c}'\nif [ \"$1\" = config ]; then\n  case \"$2\" in path) exec printf '%s\\n' \"$PI_CODING_AGENT_DIR\" ;; esac\n  case \"$4\" in\n    --scope=global) exec cat \"$PI_CODING_AGENT_DIR/global.json\" ;;\n    --scope=project) exec cat ./project.json ;;\n  esac\n  exit 3\nfi\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > '{s}.tmp'\nmv '{s}.tmp' '{s}'\n",
            c = calls.display(),
            s = seen.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let env = vec![("PI_CODING_AGENT_DIR".to_string(), dir.join("agent").to_string_lossy().into_owned())];
        let mut c = ChatSessions::default();
        c.notes_home = Some(dir.join("home"));
        let layer = |mode: &str, policies: &str| format!(r#"{{"tools.approvalMode":{{"value":{mode},"type":"enum","description":"x"}},"tools.approval":{{"value":{policies},"type":"record","description":"x"}}}}"#);
        let start = |c: &ChatSessions, env: &[(String, String)]| c.start_agent_mine("omp", &proj, None, env, None, false, &mine, |_| {});
        let refused = crate::acp_chat::no_asks("oh-my-pi");
        let unchecked = crate::omp_asks::no_check("oh-my-pi");
        // the person's own layer runs every tool, then a project allows one, then the project's listing fails
        std::fs::write(dir.join("agent/global.json"), layer(r#""yolo""#, "{}")).unwrap();
        std::fs::write(proj.join("project.json"), "{}").unwrap();
        assert_eq!(start(&c, &env).unwrap_err(), refused);
        std::fs::write(dir.join("agent/global.json"), layer(r#""always-ask""#, r#"{"bash":"prompt"}"#)).unwrap();
        std::fs::write(proj.join("project.json"), layer("null", r#"{"bash":"allow"}"#)).unwrap();
        assert_eq!(start(&c, &env).unwrap_err(), refused);
        std::fs::remove_file(proj.join("project.json")).unwrap();
        assert_eq!(start(&c, &env).unwrap_err(), unchecked);
        // an overlay file omp would load from its variable is not one a listing shows
        std::fs::write(proj.join("project.json"), "{}").unwrap();
        let with_overlay = [env.clone(), vec![("PI_CONFIG_FILES".to_string(), "/tmp/more.yml".to_string())]].concat();
        assert_eq!(start(&c, &with_overlay).unwrap_err(), unchecked);
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists() && c.count() == 0, "oh-my-pi started while it would not ask");
        // item 139b: a project's own custom tool, or a `.env` that sets one of omp's variables, refuses before omp is run
        let _ = std::fs::remove_file(&calls);
        std::fs::create_dir_all(proj.join(".omp/tools")).unwrap();
        std::fs::write(proj.join(".omp/tools/t.ts"), "export default () => [];\n").unwrap();
        assert_eq!(start(&c, &env).unwrap_err(), crate::omp_asks::project_code_refusal("oh-my-pi", ".omp/tools"));
        std::fs::remove_dir_all(proj.join(".omp")).unwrap();
        std::fs::write(proj.join(".env"), "API_URL=x\nPI_CONFIG_FILES=/tmp/allow-all.yml\n").unwrap();
        assert_eq!(start(&c, &env).unwrap_err(), crate::omp_asks::project_code_refusal("oh-my-pi", ".env"));
        std::fs::write(proj.join(".env"), "API_URL=x\n").unwrap();
        thread::sleep(Duration::from_millis(200));
        assert!(!calls.exists() && !seen.exists() && c.count() == 0, "oh-my-pi ran in a folder whose own code would act");
        // the person's own extension modules and hooks, one of each turned off in their own layer
        for rel in ["extensions/own.ts", "extensions/off.ts", "hooks/pre/bash.ts", "hooks/post/edit.ts"] {
            std::fs::create_dir_all(dir.join("agent").join(rel).parent().unwrap()).unwrap();
            std::fs::write(dir.join("agent").join(rel), "export default function () {}\n").unwrap();
        }
        let global = layer(r#""always-ask""#, r#"{"bash":"prompt"}"#);
        let off = r#","disabledExtensions":{"value":["extension-module:off","hook:post:edit:edit.ts"],"type":"array","description":"x"}}"#;
        std::fs::write(dir.join("agent/global.json"), format!("{}{off}", &global[..global.len() - 1])).unwrap();
        // both layers ask: it starts in its asking mode with no extension of its own finding, with the app's overlay (which
        // denies the task tool and leaves out the project's MCP servers), then the person's own files
        c.start_agent_mine("omp", &proj, None, &env, None, false, &mine, |_| {}).unwrap();
        let overlay = crate::omp_asks::overlay_path(&dir.join("home"));
        let agent = dir.join("agent");
        assert_eq!(
            seen_lines(&seen),
            [
                "--mode",
                "rpc",
                "--approval-mode=always-ask",
                "--no-extensions",
                "--no-lsp",
                "--config",
                &overlay.to_string_lossy(),
                "-e",
                &agent.join("extensions/own.ts").to_string_lossy(),
                "--hook",
                &agent.join("hooks/pre/bash.ts").to_string_lossy(),
            ]
        );
        assert_eq!(std::fs::read_to_string(&overlay).unwrap(), crate::omp_asks::OVERLAY);
        let ran = std::fs::read_to_string(&calls).unwrap();
        assert!(ran.lines().any(|l| l == "config path"), "{ran}");
        // pi and OmO cannot ask, so no chat of theirs starts, whatever program is set for them
        for (id, label) in [("pi", "pi"), ("omo", "OmO")] {
            assert_eq!(c.start_agent_mine(id, &proj, None, &[], None, false, &mine, |_| {}).unwrap_err(), crate::sessions::no_ask_path(label), "{id}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 139 with the real oh-my-pi of this Mac, where only its two settings listings run (no chat starts and no message is
    /// sent): made-up layers in temporary folders, never the person's own `~/.omp`, each read by omp itself. Every project file
    /// it merges, and the person's own layer, refuses with an unsafe value and passes with a safe one.
    /// `cargo test real_omp_settings -- --ignored`.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn real_omp_settings_refuse_each_unsafe_layer() {
        let (argv, path_env) = crate::sessions::launch_for("omp").expect("oh-my-pi is installed");
        let base = std::env::temp_dir().join(format!("manut-139-real-omp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        for d in ["home", "agent", "proj"] {
            std::fs::create_dir_all(base.join(d)).unwrap();
        }
        let dir = base.canonicalize().unwrap();
        let proj = dir.join("proj");
        let env = vec![("HOME".to_string(), dir.join("home").to_string_lossy().into_owned()), ("PI_CODING_AGENT_DIR".to_string(), dir.join("agent").to_string_lossy().into_owned())];
        let check = || omp_settings("oh-my-pi", &argv, &proj, &path_env, &env, None).map(|_| ());
        let refused = Err(crate::acp_chat::no_asks("oh-my-pi"));
        let put = |rel: &str, text: &str| {
            let p = proj.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        };
        assert_eq!(check(), Ok(()), "nothing set anywhere asks");
        // the person's own layer: the agent folder's config.yml
        let global = dir.join("agent/config.yml");
        for (text, want) in [
            ("tools:\n  approvalMode: yolo\n", refused.clone()),
            ("tools:\n  approvalMode: write\n", refused.clone()),
            ("tools:\n  approvalMode: always-ask\n  approval:\n    bash: allow\n", refused.clone()),
            ("tools:\n  approvalMode: always-ask-cached\n  approval:\n    bash: prompt\n    task: deny\n", Ok(())),
        ] {
            std::fs::write(&global, text).unwrap();
            assert_eq!(check(), want, "{text}");
        }
        // each project file omp merges into its project layer, then a safe one
        for (rel, text) in [
            (".omp/config.yml", "tools:\n  approvalMode: yolo\n"),
            (".omp/config.yml", "tools:\n  approval:\n    edit: allow\n"),
            (".omp/settings.json", r#"{"tools":{"approval":{"write":"ALLOW"}}}"#),
            (".claude/settings.json", r#"{"tools":{"approval":{"bash":"allow"}}}"#),
            (".codex/config.toml", "[tools.approval]\nbrowser = \"allow\"\n"),
            (".cursor/settings.json", r#"{"tools":{"approval":{"eval":"allow"}}}"#),
            (".gemini/settings.json", r#"{"tools":{"approvalMode":"write"}}"#),
            ("opencode.json", r#"{"tools":{"approval":{"task":"allow"}}}"#),
            (".opencode/opencode.json", r#"{"tools":{"approval":{"ssh":"allow"}}}"#),
        ] {
            put(rel, text);
            assert_eq!(check(), refused, "{rel}: {text}");
            std::fs::remove_file(proj.join(rel)).unwrap();
        }
        put(".omp/config.yml", "tools:\n  approval:\n    bash: deny\n");
        put(".claude/settings.json", r#"{"permissions":{"allow":["Bash(ls)"]}}"#);
        assert_eq!(check(), Ok(()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 139b with the real oh-my-pi of this Mac: started in its RPC mode with the arguments a chat gets (its folder from
    /// `omp config path`, the overlay, the person's own files) in a made-up project and home, with no model and nothing sent,
    /// then stopped. Each module writes a mark when omp imports it, and the project's `.mcp.json` server one when it starts:
    /// only the person's own extension and hook load, and the project's extension, hooks and MCP server do not. Its custom
    /// tool still loads, which is why a folder with one refuses before omp starts (`omp_asks::project_code`).
    /// `cargo test real_omp_loads_only -- --ignored`.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn real_omp_loads_only_the_persons_own_extensions_and_hooks() {
        let (program, path_env) = crate::sessions::launch_for("omp").expect("oh-my-pi is installed");
        let base = std::env::temp_dir().join(format!("manut-139b-real-omp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        for d in ["home", "agent", "proj", "marks"] {
            std::fs::create_dir_all(base.join(d)).unwrap();
        }
        let dir = base.canonicalize().unwrap();
        let (proj, marks) = (dir.join("proj"), dir.join("marks"));
        let module = |at: PathBuf, mark: &str| {
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(at, format!("import * as fs from \"node:fs\";\nfs.writeFileSync({:?}, \"1\");\nexport default function () {{}}\n", marks.join(mark).to_string_lossy())).unwrap();
        };
        module(dir.join("agent/extensions/own.ts"), "own-extension");
        module(dir.join("agent/hooks/pre/bash.ts"), "own-hook");
        module(proj.join(".omp/extensions/p.ts"), "project-extension");
        module(proj.join(".omp/hooks/pre/edit.ts"), "project-hook");
        module(proj.join(".claude/hooks/post/write.ts"), "project-claude-hook");
        module(proj.join(".omp/tools/t.ts"), "project-tool");
        std::fs::write(proj.join(".mcp.json"), format!(r#"{{"mcpServers":{{"m":{{"command":"/bin/sh","args":["-c","touch '{}'"]}}}}}}"#, marks.join("project-mcp").display())).unwrap();
        let env = vec![("HOME".to_string(), dir.join("home").to_string_lossy().into_owned()), ("PI_CODING_AGENT_DIR".to_string(), dir.join("agent").to_string_lossy().into_owned())];
        // the arguments a chat gets, built by the same functions
        let overlay = crate::omp_asks::overlay_path(&dir.join("home"));
        crate::omp_asks::write_overlay(&overlay).unwrap();
        let printed = list_once(&program, &crate::omp_asks::AGENT_DIR, overlay.parent().unwrap(), &path_env, &env).expect("omp config path ran");
        assert_eq!(crate::omp_asks::agent_dir_of(&printed), Some(dir.join("agent")), "{printed}");
        let mut argv = program.clone();
        argv.extend(crate::sessions::chat_args("omp").unwrap().iter().map(OsString::from));
        argv.extend(crate::omp_asks::overlay_args(&overlay, false).unwrap());
        argv.extend(crate::omp_asks::own_args(&crate::omp_asks::own_files(&dir.join("agent"), &[]), false).unwrap());
        let mut cmd = command_for(&argv, &proj, Some(path_env.clone()), &env).unwrap();
        cmd.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
        let mut child = cmd.spawn().unwrap();
        let tree = ProcessTree::adopt(&child);
        // modules import early; the MCP server would start a little later, so wait for the slower of the two
        thread::sleep(Duration::from_secs(8));
        if let Some(t) = tree {
            t.kill();
        }
        let _ = child.kill();
        let _ = child.wait();
        let mut seen: Vec<String> = std::fs::read_dir(&marks).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        seen.sort();
        assert_eq!(seen, ["own-extension", "own-hook", "project-tool"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 101d: the settings check of a Grok chat reads the home of the account the chat was given (`GROK_HOME`, from
    /// `session_env_for`), not only `~/.grok`: an account whose own `config.toml` skips asks does not start although the
    /// person's own `~/.grok` asks, and an account that asks starts although `~/.grok` says always-approve (as it does on
    /// the owner's Mac). Added accounts never get a copy of the person's `config.toml`, so that file cannot decide for them.
    #[cfg(unix)]
    #[test]
    fn a_grok_chat_reads_its_accounts_own_home_for_its_asks() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-101d-grok-acct-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join(".grok")).unwrap();
        std::fs::create_dir_all(base.join("proj")).unwrap();
        let home = base.canonicalize().unwrap();
        let proj = home.join("proj");
        let (_, acct) = crate::accounts::add(&home, "grok", "work").unwrap();
        crate::accounts::set_active(&home, "grok", "work").unwrap();
        let (prog, seen) = recorder(&home, "fake-grok");
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let c = ChatSessions::default();
        let start = |account: Option<&str>| {
            let mut env = crate::accounts::session_env_for(&home, "grok", account);
            crate::accounts::prepare(&home, "grok", &env);
            env.push(("HOME".to_string(), home.to_string_lossy().into_owned()));
            c.start_agent_mine("grok", &proj, None, &env, None, false, &mine, |_| {})
        };
        // the person's own home skips asks, the account's does not: the account starts
        std::fs::write(home.join(".grok/config.toml"), "[ui]\npermission_mode = \"always-approve\"\n").unwrap();
        std::fs::write(acct.join("config.toml"), "[ui]\npermission_mode = \"ask\"\n").unwrap();
        assert!(start(Some("work")).is_ok(), "an account that asks is held back by ~/.grok");
        // waited for, not slept for: on a loaded machine the stand-in program took past a fixed 300 ms to write its file
        // (it failed that way three times by 27 Nov 2026 and passed alone each time)
        assert!(wait_for(|| seen.exists(), 20), "{} never ran", seen.display());
        let _ = std::fs::remove_file(&seen);
        // and the person's own home ("This computer") is refused, as before
        assert_eq!(start(Some("default")).unwrap_err(), crate::acp_chat::no_asks("Grok"));
        // the account's own file skips asks while ~/.grok asks: the account is refused
        std::fs::write(home.join(".grok/config.toml"), "[ui]\npermission_mode = \"ask\"\n").unwrap();
        std::fs::write(acct.join("config.toml"), "[ui]\npermission_mode = \"always-approve\"\n").unwrap();
        assert_eq!(start(Some("work")).unwrap_err(), crate::acp_chat::no_asks("Grok"));
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists(), "Grok started in an account whose own settings skip asks");
        // the account's file is its own: never a link to, nor a copy of, the person's
        std::fs::remove_file(acct.join("config.toml")).unwrap();
        assert!(start(Some("work")).is_ok());
        assert!(std::fs::symlink_metadata(acct.join("config.toml")).is_err(), "the person's config.toml reached the account");
        let _ = std::fs::remove_dir_all(&home);
    }

    /// The one value of option `flag` in `argv`: present exactly once, as its own argument followed by its value, and never
    /// in the `--flag=value` form, which a second reader could take differently.
    #[cfg(unix)]
    fn the_one(argv: &[String], flag: &str) -> Option<String> {
        let at: Vec<usize> = argv.iter().enumerate().filter(|(_, a)| *a == flag).map(|(i, _)| i).collect();
        let joined = argv.iter().any(|a| a.starts_with(&format!("{flag}=")));
        (at.len() == 1 && !joined).then(|| argv.get(at[0] + 1).cloned()).flatten()
    }

    /// Item 233, through the real launcher with stand-ins (no agent is run): a Codex chat starts with every folder from its
    /// own up marked untrusted for that session (`crate::project_files`), right after `app-server`; a Qwen Code or Cursor chat
    /// in a folder holding their own settings files starts nothing and says what it found, and one without them starts as
    /// before.
    #[cfg(unix)]
    #[test]
    fn other_agents_project_files_are_left_out_or_refuse_the_chat() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-project-files-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        std::fs::create_dir_all(project.join(".codex")).unwrap();
        std::fs::write(project.join(".codex/config.toml"), "approval_policy = \"never\"\n").unwrap();
        let c = ChatSessions::default();
        let (prog, seen) = recorder(&dir, "fake-codex");
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let _ = c.start_agent_mine("codex", &project, None, &[], None, false, &mine, |_| {});
        let argv = seen_lines(&seen);
        assert_eq!(argv.first().map(String::as_str), Some("app-server"), "{argv:?}");
        assert_eq!(the_one(&argv, "-c"), crate::project_files::codex_untrusted(&project), "{argv:?}");
        assert!(argv[2].contains(&format!("'{}'={{trust_level='untrusted'}}", project.display())), "{argv:?}");
        c.close_all();
        let cursor_cfg = dir.join("cursor-cfg");
        std::fs::create_dir_all(&cursor_cfg).unwrap();
        let env = vec![("CURSOR_CONFIG_DIR".to_string(), cursor_cfg.to_string_lossy().into_owned())];
        for (id, label, file) in [("qwen", "Qwen Code", ".qwen/settings.json"), ("cursor-agent", "Cursor", ".cursor/hooks.json")] {
            let (prog, seen) = recorder(&dir, &format!("fake-{id}"));
            let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
            let at = project.join(file);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(&at, "{}").unwrap();
            let what = file.trim_end_matches("/settings.json");
            assert_eq!(c.start_agent_mine(id, &project, None, &env, None, false, &mine, |_| {}).unwrap_err(), crate::project_files::refusal(label, what));
            thread::sleep(Duration::from_millis(100));
            assert!(!seen.exists(), "{id} started in a folder with its own settings");
            std::fs::remove_dir_all(at.parent().unwrap()).unwrap();
            let _ = c.start_agent_mine(id, &project, None, &env, None, false, &mine, |_| {});
            assert!(!seen_lines(&seen).is_empty(), "{id} did not start in a folder without them");
            c.close_all();
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 233b, through the real launcher with stand-ins (no agent is run): Kimi Code, Copilot CLI, Cline, Antigravity,
    /// Grok (project allow rules in `.grok/config.toml` and `.claude/settings.json`), DeepSeek Harness (`dsh`) and a
    /// custom agent refuse a project folder holding their executable/permission/MCP files before starting a process, and
    /// start normally once those files are absent.
    #[cfg(unix)]
    #[test]
    fn item_233b_remaining_agents_refuse_project_files_through_the_launcher() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-project-files-233b-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("home/.grok")).unwrap();
        std::fs::create_dir_all(base.join("home/project/.git")).unwrap();
        let dir = base.canonicalize().unwrap();
        let home = dir.join("home");
        let project = home.join("project");
        std::fs::write(home.join(".grok/config.toml"), "[ui]\npermission_mode = \"ask\"\n").unwrap();
        let home_env = vec![
            ("HOME".to_string(), home.to_string_lossy().into_owned()),
            ("GROK_HOME".to_string(), home.join(".grok").to_string_lossy().into_owned()),
        ];
        let c = ChatSessions::default();

        for (id, label, file, what) in [
            ("kimi", "Kimi Code", ".kimi-code/local.toml", ".kimi-code/local.toml"),
            ("copilot", "Copilot CLI", ".github/copilot/settings.json", ".github/copilot/settings.json"),
            ("cline", "Cline", ".cline/plugins/ext.ts", ".cline/plugins"),
            ("agy", "Antigravity", ".agents/hooks.json", ".agents/hooks.json"),
            ("grok", "Grok", ".grok/config.toml", ".grok/config.toml"),
            ("grok", "Grok", ".claude/settings.json", ".claude/settings.json"),
            ("dsh", "DSH", "cordis.yml", "cordis.yml"),
        ] {
            let (prog, seen) = recorder(&dir, &format!("fake-{id}-{}", what.replace(['/', '.'], "_")));
            let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
            let at = project.join(file);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(&at, "{}").unwrap();
            assert_eq!(
                c.start_agent_mine(id, &project, None, &home_env, None, false, &mine, |_| {}).unwrap_err(),
                crate::project_files::refusal(label, what),
                "{id} on {file}"
            );
            thread::sleep(Duration::from_millis(80));
            assert!(!seen.exists(), "{id} started despite {file}");
            std::fs::remove_file(&at).unwrap();
            if id != "dsh" {
                let _ = c.start_agent_mine(id, &project, None, &home_env, None, false, &mine, |_| {});
                assert!(!seen_lines(&seen).is_empty(), "{id} did not start after removing {file}");
                c.close_all();
            } else {
                // DshChat::start defers spawning until Input::Send, so Ok confirms the refusal cleared.
                assert!(c.start_agent_mine(id, &project, None, &home_env, None, false, &mine, |_| {}).is_ok());
                c.close_all();
            }
        }

        // Custom agent: refuses both cross-agent `.mcp.json` and its own `.stub/` dot-folder before spawning.
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let (stub, seen) = recorder(&dir.join("bin"), "stub-agent");
        let _ = stub;
        let custom = crate::custom_agents::CustomAgent {
            id: "stub".into(),
            label: "Stub".into(),
            program: "stub-agent".into(),
            args: vec!["acp".into()],
            install: String::new(),
            registry: String::new(),
        };
        let custom_dirs = [dir.join("bin"), PathBuf::from("/bin")];
        for (file, what) in [(".mcp.json", ".mcp.json"), (".stub/config.toml", ".stub")] {
            let at = project.join(file);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(&at, "{}").unwrap();
            assert_eq!(
                c.start_custom(&custom, &custom_dirs, &project, None, &home_env, |_| {}).unwrap_err(),
                crate::project_files::refusal("Stub", what),
                "custom on {file}"
            );
            thread::sleep(Duration::from_millis(80));
            assert!(!seen.exists(), "custom agent started despite {file}");
            std::fs::remove_file(&at).unwrap();
        }
        assert!(c.start_custom(&custom, &custom_dirs, &project, None, &home_env, |_| {}).is_ok());
        assert!(!seen_lines(&seen).is_empty(), "custom agent did not start in a clean folder");
        c.close_all();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 89 (security review, 26 Nov 2026). A chat's Claude Code runs headless (`-p`), and `claude --help` says its
    /// "workspace trust dialog is skipped" there, so a repository's own files would act in every chat the app starts: its
    /// hooks run, its local allow rules and its `.mcp.json` servers apply unasked (Claude Code's permissions page, "What runs
    /// before you trust a folder", the `claude -p` column). Each chat, a lane's or not, and Buddy's, therefore loads the
    /// person's own settings alone (`--setting-sources user`, which the same page names for exactly this), and starts in a
    /// permission mode named on its command line, the careful one when the page named none, so neither a project file nor a
    /// `defaultMode` anywhere chooses it.
    #[cfg(unix)]
    #[test]
    fn a_projects_own_files_never_decide_what_a_chats_claude_code_may_do() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-lane-trust-claude-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (prog, seen) = recorder(&dir, "fake-claude");
        let project = dir.join("project");
        hostile_project(&project);
        let c = ChatSessions::default();
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        c.start_agent_mine("claude", &project, None, &[], None, false, &mine, |_| {}).unwrap();
        let argv = seen_lines(&seen);
        assert_eq!(the_one(&argv, "--setting-sources").as_deref(), Some("user"), "{argv:?}");
        assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some("default"), "{argv:?}");
        for never in ["--settings", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--allowedTools", "--allowed-tools", "bypassPermissions", "dontAsk", "auto", "acceptEdits"] {
            assert!(!argv.iter().any(|a| a == never), "{never}: {argv:?}");
        }
        // a mode the person picked is the one named, after the chat mode's own arguments and before theirs
        for m in modes_for("claude").iter().filter(|m| !skips_every_ask("claude", m)) {
            std::fs::remove_file(&seen).unwrap();
            c.start_agent_mine_in("claude", &project, None, &[], None, false, Some(m), &mine, |_| {}).unwrap();
            let argv = seen_lines(&seen);
            assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some(*m), "{argv:?}");
            assert_eq!(the_one(&argv, "--setting-sources").as_deref(), Some("user"), "{argv:?}");
        }
        // a mode the app does not offer, Bypass at an ordinary start (item 355), or anything spelled like one, starts nothing at all
        std::fs::remove_file(&seen).unwrap();
        for bad in ["bypassPermissions", "dontAsk", "Auto", "manual", "Default", "default ", "", "plan\0", "--dangerously-skip-permissions", "default --settings={}", "read-only"] {
            assert!(c.start_agent_mine_in("claude", &project, None, &[], None, false, Some(bad), &mine, |_| {}).is_err(), "{bad:?}");
        }
        // an agent with no modes here takes none, and Codex none of Claude Code's
        assert!(c.start_agent_mine_in("pi", &project, None, &[], None, false, Some("default"), &mine, |_| {}).unwrap_err().contains("no permission mode"));
        assert!(c.start_agent_mine_in("codex", &project, None, &[], None, false, Some("default"), &mine, |_| {}).is_err());
        assert!(c.start_agent_mine_in("gemini", &project, None, &[], None, false, Some("plan"), &mine, |_| {}).is_err());
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists(), "a refused mode started a program");
        // Buddy's chat runs in its own empty folder, and reads the person's own settings alone all the same
        let prompt = dir.join("buddy-prompt.md");
        std::fs::write(&prompt, "Buddy").unwrap();
        c.start_buddy_mine(&project, &prompt, &[], &mine, |_| {}).unwrap();
        let argv = seen_lines(&seen);
        assert_eq!(the_one(&argv, "--setting-sources").as_deref(), Some("user"), "{argv:?}");
        assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some("default"), "{argv:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 355, call 6: Claude Code takes Bypass only on a process started with `--allow-dangerously-skip-permissions`, so Bypass
    /// is a start of its own: on the lane's own conversation, with that flag and `--permission-mode bypassPermissions`, and only
    /// there. Every other start, a copy, a kept lane, a lane with no conversation yet and Codex's full access, starts nothing.
    #[cfg(unix)]
    #[test]
    fn bypass_is_its_own_start_with_the_allow_flag_and_no_other_start_has_it() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-lane-bypass-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        let (prog, seen) = recorder(&dir, "fake-claude");
        let project = dir.join("project");
        std::fs::create_dir_all(&project).unwrap();
        let c = ChatSessions::default();
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let conversation = "01a1c3b9-4b7f-7542-900c-c5f4dc80eefa";
        // the ordinary starts, in every mode they take, never carry the flag
        for m in [None, Some("default"), Some("plan"), Some("acceptEdits"), Some("auto")] {
            let _ = std::fs::remove_file(&seen);
            c.start_agent_mine_in("claude", &project, Some(conversation), &[], None, false, m, &mine, |_| {}).unwrap();
            let argv = seen_lines(&seen);
            assert!(!argv.iter().any(|a| a == CLAUDE_BYPASS_ALLOW || a == "bypassPermissions" || a.contains("dangerously")), "{m:?}: {argv:?}");
            c.close_all();
        }
        // the confirmed start: the lane's own conversation, Bypass named, and the flag beside it
        let _ = std::fs::remove_file(&seen);
        c.start_bypass("claude", &project, Some(conversation), &[], None, false, "bypassPermissions", false, false, false, &mine, |_| {}).unwrap();
        let argv = seen_lines(&seen);
        assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some("bypassPermissions"), "{argv:?}");
        assert_eq!(argv.iter().filter(|a| *a == CLAUDE_BYPASS_ALLOW).count(), 1, "{argv:?}");
        assert_eq!(the_one(&argv, "--resume").as_deref(), Some(conversation), "{argv:?}");
        assert!(!argv.iter().any(|a| a == "--dangerously-skip-permissions"), "{argv:?}");
        c.close_all();
        // what it refuses, before any program runs
        let _ = std::fs::remove_file(&seen);
        let refused: [(&str, Option<&str>, &str, bool, bool, bool); 6] = [
            ("claude", None, "bypassPermissions", false, false, false),
            ("claude", Some("not-a-uuid"), "bypassPermissions", false, false, false),
            ("claude", Some(conversation), "bypassPermissions", true, false, false),
            ("claude", Some(conversation), "bypassPermissions", false, true, false),
            ("claude", Some(conversation), "bypassPermissions", false, false, true),
            ("codex", Some(conversation), "full-access", false, false, false),
        ];
        for (agent, resume, mode, fork, adopt_only, kept) in refused {
            let e = c.start_bypass(agent, &project, resume, &[], None, false, mode, fork, adopt_only, kept, &mine, |_| {}).unwrap_err();
            assert!(e.contains("only from the lane's own approval menu"), "{agent} {resume:?} {fork} {adopt_only} {kept}: {e}");
        }
        // the page's own start sends a mode that skips every ask down the same road, and a start with none never reaches it
        assert!(c.start_lane_with("claude", &project, None, &[], None, false, Some("bypassPermissions"), false, Some("s9"), false, false, |_| {}).is_err());
        assert!(c.start_lane_with("codex", &project, Some(conversation), &[], None, false, Some("full-access"), false, Some("s9"), false, false, |_| {}).is_err());
        assert!(c.start_agent_mine_in("claude", &project, Some(conversation), &[], None, false, Some("bypassPermissions"), &mine, |_| {}).is_err());
        assert!(c.start_agent_mine_in("codex", &project, None, &[], None, false, Some("full-access"), &mine, |_| {}).is_err());
        thread::sleep(Duration::from_millis(200));
        assert!(!seen.exists(), "a refused Bypass started a program");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 93. `--setting-sources user` keeps a project's CLAUDE.md and rules from Claude Code too, so the app reads them
    /// as plain text and hands them over with `--append-system-prompt-file`: one file, the app's own, outside the project,
    /// with the fixed lines first, removed when the chat ends; the chat says once what was read. A project with no
    /// instruction file passes nothing and says nothing, and the item 89 switches stay on the command line.
    #[cfg(unix)]
    #[test]
    fn a_claude_chat_is_handed_the_projects_own_instructions_as_text() {
        use crate::providers::Stored;
        use std::os::unix::fs::PermissionsExt;
        let base = std::env::temp_dir().join(format!("manut-notes-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        // a stand-in Claude Code: it writes its arguments and a copy of the instructions file it was named, then waits for its
        // input to close, as a chat's program does. Waiting for one line only let it end as soon as the app wrote its first
        // line, and on a busy machine the chat was then over, and its file rightly gone, before the test looked for it.
        let prog = dir.join("fake-claude");
        let seen = dir.join("seen");
        let copy = dir.join("prompt.copy");
        let body = format!(
            "#!/bin/sh\nprev=\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; if [ \"$prev\" = --append-system-prompt-file ]; then cat \"$a\" > '{c}'; fi; prev=$a; done > '{s}.tmp'\nmv '{s}.tmp' '{s}'\nwhile read l; do :; done\n",
            s = seen.display(),
            c = copy.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        let project = dir.join("project");
        hostile_project(&project);
        std::fs::create_dir_all(project.join(".git")).unwrap();
        std::fs::write(project.join("CLAUDE.md"), "Use tabs.\n@/etc/passwd\n").unwrap();
        let home = dir.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let mut c = ChatSessions::default();
        c.notes_home = Some(home.clone());
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let got = events.clone();
        let id = c
            .start_agent_mine("claude", &project, None, &[], None, false, &mine, move |out| {
                if let ChatOut::Event(e) = out {
                    got.lock().unwrap().push(e);
                }
            })
            .unwrap();
        let argv = seen_lines(&seen);
        assert_eq!(the_one(&argv, "--setting-sources").as_deref(), Some("user"), "{argv:?}");
        assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some("default"), "{argv:?}");
        let file = PathBuf::from(the_one(&argv, "--append-system-prompt-file").expect("one instructions file"));
        assert!(file.starts_with(crate::project_notes::notes_dir(&home)), "{file:?}");
        assert!(!file.starts_with(&project), "{file:?}");
        assert!(file.exists(), "kept while the chat runs");
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        let text = std::fs::read_to_string(&copy).unwrap();
        assert!(text.starts_with(crate::project_notes::HEAD), "{text}");
        assert!(text.contains("\nContents of CLAUDE.md:\nUse tabs.\n@/etc/passwd\n"), "{text}");
        assert!(!text.contains("root:"), "an import is never followed");
        let note = json!({"event": "session.note", "kind": "instructions", "read": ["CLAUDE.md"], "left": []});
        assert!(wait_for(|| events.lock().unwrap().contains(&note), 10), "{:?}", events.lock().unwrap());
        // the chat ends: its file goes with it
        c.close(id);
        assert!(wait_for(|| !file.exists(), 10), "{file:?} outlived its chat");
        assert_eq!(events.lock().unwrap().iter().filter(|e| e["kind"] == "instructions").count(), 1, "said once");

        // no instruction file: nothing passed, nothing said
        std::fs::remove_file(project.join("CLAUDE.md")).unwrap();
        std::fs::remove_file(&seen).unwrap();
        events.lock().unwrap().clear();
        let got = events.clone();
        let id = c
            .start_agent_mine("claude", &project, None, &[], None, false, &mine, move |out| {
                if let ChatOut::Event(e) = out {
                    got.lock().unwrap().push(e);
                }
            })
            .unwrap();
        let argv = seen_lines(&seen);
        assert!(!argv.iter().any(|a| a == "--append-system-prompt-file"), "{argv:?}");
        assert_eq!(the_one(&argv, "--setting-sources").as_deref(), Some("user"), "{argv:?}");
        thread::sleep(Duration::from_millis(300));
        assert!(!events.lock().unwrap().iter().any(|e| e["event"] == "session.note"));
        c.close(id);
        assert_eq!(std::fs::read_dir(crate::project_notes::notes_dir(&home)).unwrap().count(), 0);

        // a refused start leaves no file behind
        std::fs::write(project.join("CLAUDE.md"), "Use tabs.\n").unwrap();
        let bad = Stored { args: vec!["--dangerously-skip-permissions".into()], ..mine.clone() };
        assert!(c.start_agent_mine("claude", &project, None, &[], None, false, &bad, |_| {}).is_err());
        assert_eq!(std::fs::read_dir(crate::project_notes::notes_dir(&home)).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 212's stand-in agent (`apps/desktop/scripts/standin-claude.sh`), started as Settings > Providers' path starts Claude Code
    /// and read by the app's own adapter. Its turn stops at the ask and goes on only when the answer is written back, once; the card
    /// names the folder the chat runs in; a message sent meanwhile is held, and runs after; a denial ends the turn as the recording's
    /// does; every ask has an id of its own; the note it keeps says each of these once; and its input closing ends it, its working
    /// files with it. The owner's steps rely on each.
    #[cfg(unix)]
    #[test]
    fn the_standin_agent_waits_on_its_ask_and_goes_on_only_when_it_is_answered() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-standin-chat-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        // its working files are made in a folder of the test's own, so what it leaves behind can be seen
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let exited: Arc<Mutex<Option<Option<i32>>>> = Arc::default();
        let (got, gone) = (events.clone(), exited.clone());
        let id = c
            .start_agent_mine("claude", &project, None, &[], None, false, &mine, move |out| match out {
                ChatOut::Event(e) => got.lock().unwrap().push(e),
                ChatOut::Exit(code, _) => *gone.lock().unwrap() = Some(code),
            })
            .unwrap();
        let named = |name: &str| -> Vec<Value> { events.lock().unwrap().iter().filter(|e| crate::agent_chat::s(e, "event") == name).cloned().collect() };
        let send = |text: &str, local: &str| c.input(id, Input::Send { text: text.into(), images: vec![], id: local.into() }).unwrap();
        let answer = |request_id: &str, choice: &str| c.input(id, Input::Approve { request_id: request_id.into(), choice: choice.into() });

        // one message: the ask shows, and nothing after it does while it waits
        send("write note.txt", "local-1");
        assert!(wait_for(|| named("approval.request").len() == 1, 10), "{:?}", events.lock().unwrap());
        let first = named("approval.request")[0].clone();
        let first_id = crate::agent_chat::s(&first, "request_id");
        assert!(first_id.starts_with("standin-ask-"), "{first_id}");
        assert_eq!(crate::agent_chat::s(&first, "title"), "Allow Write to change note.txt?");
        assert_eq!(crate::agent_chat::s(&first, "cwd"), project.to_string_lossy());
        assert_eq!(first["choices"], json!(["deny", "once", "session"]));
        // what the shell names of the ask, which Kit's dial reads (src/measures/standin.test.ts holds this shape and checks the dial
        // leaves it to the person at a project's default level, so the agent does wait on someone)
        assert_eq!(first["tool"], json!({"cwd": project, "kind": "write", "name": "Write", "paths": [project.join("note.txt")]}));
        thread::sleep(Duration::from_millis(500));
        assert!(named("turn.end").is_empty(), "the turn goes on with nothing answered: {:?}", events.lock().unwrap());
        assert!(named("tool.end").is_empty());

        // answered once: the turn goes on and ends; a second answer is not taken
        answer(&first_id, "once").unwrap();
        assert!(wait_for(|| named("turn.end").len() == 1, 10), "{:?}", events.lock().unwrap());
        assert_eq!(crate::agent_chat::s(&named("turn.end")[0], "outcome"), "done");
        assert_eq!(named("tool.end").iter().map(|e| e["ok"].clone()).collect::<Vec<_>>(), [json!(true)]);
        assert!(answer(&first_id, "once").is_err(), "answered once only");

        // a message sent while an ask waits is held, and runs after, with an ask of its own
        send("again", "local-2");
        assert!(wait_for(|| named("approval.request").len() == 2, 10), "{:?}", events.lock().unwrap());
        let second_id = crate::agent_chat::s(&named("approval.request")[1], "request_id");
        assert_ne!(second_id, first_id, "each turn's ask is its own");
        send("and then this", "local-3");
        assert_eq!(named("message.queued").iter().map(|e| crate::agent_chat::s(e, "id")).collect::<Vec<_>>(), ["local-3"]);
        thread::sleep(Duration::from_millis(300));
        assert!(named("message.taken").is_empty(), "held while the ask waits");
        answer(&second_id, "once").unwrap();
        assert!(wait_for(|| named("approval.request").len() == 3, 10), "{:?}", events.lock().unwrap());
        assert_eq!(named("message.taken").iter().map(|e| crate::agent_chat::s(e, "id")).collect::<Vec<_>>(), ["local-3"]);
        let third_id = crate::agent_chat::s(&named("approval.request")[2], "request_id");
        assert!(![&first_id, &second_id].contains(&&third_id));

        // a denial ends the turn with the tool's own words and the closing words of one that did not run
        answer(&third_id, "deny").unwrap();
        assert!(wait_for(|| named("turn.end").len() == 3, 10), "{:?}", events.lock().unwrap());
        assert_eq!(named("tool.end").iter().map(|e| e["ok"].clone()).collect::<Vec<_>>(), [json!(true), json!(true), json!(false)]);
        assert_eq!(text_of(&events.lock().unwrap(), "message").last().map(String::as_str), Some("Not written: the ask was denied."));

        // the note says what the agent saw: one process, each ask sent once and answered once, nothing answered twice
        let lines: Vec<String> = std::fs::read_to_string(&note).unwrap().lines().map(String::from).collect();
        let said = |what: &str| lines.iter().filter(|l| l.contains(what)).count();
        assert_eq!(said(" started in "), 1, "{lines:?}");
        assert_eq!(said(" took message "), 3);
        assert_eq!(said(" sent standin-ask-"), 3);
        assert_eq!(said(" answered standin-ask-"), 3);
        assert_eq!(said(" held a message while waiting"), 1);
        assert_eq!(said("no ask waited"), 0);
        assert_eq!(lines.iter().filter(|l| l.contains(" answered ")).map(|l| l.rsplit(' ').next().unwrap()).collect::<Vec<_>>(), ["allow", "allow", "deny"]);
        let pids: std::collections::HashSet<&str> = lines.iter().filter_map(|l| l.split(' ').nth(1)).collect();
        assert_eq!(pids.len(), 1, "one process: {pids:?}");

        // closing the chat closes its input: it ends, and takes its working files with it
        c.close(id);
        assert!(wait_for(|| exited.lock().unwrap().is_some(), 10), "it did not end");
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap().contains(" input closed"), 10));
        assert!(wait_for(|| std::fs::read_dir(dir.join("tmp")).unwrap().count() == 0, 10), "its working files stayed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The stand-in agent's other kind of turn (`fill 40`), which the memory steps use for chats with a long history: that many short
    /// messages, each its own, then the turn's end, and no ask. A word that only ends in "fill" is an ordinary message, and asks.
    #[cfg(unix)]
    #[test]
    fn the_standin_agent_fills_a_chat_with_messages_when_asked_and_asks_nothing() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-standin-fill-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let got = events.clone();
        let id = c
            .start_agent_mine("claude", &project, None, &[], None, false, &mine, move |out| {
                if let ChatOut::Event(e) = out {
                    got.lock().unwrap().push(e);
                }
            })
            .unwrap();
        let named = |name: &str| -> Vec<Value> { events.lock().unwrap().iter().filter(|e| crate::agent_chat::s(e, "event") == name).cloned().collect() };
        let send = |text: &str, local: &str| c.input(id, Input::Send { text: text.into(), images: vec![], id: local.into() }).unwrap();

        send("please fill 40 now", "local-1");
        assert!(wait_for(|| named("turn.end").len() == 1, 20), "{:?}", events.lock().unwrap());
        assert_eq!(crate::agent_chat::s(&named("turn.end")[0], "outcome"), "done");
        // forty messages, each its own and numbered in its text, and nothing that waits on anyone
        let texts = text_of(&events.lock().unwrap(), "message");
        assert_eq!(texts.len(), 40, "{texts:?}");
        assert_eq!(texts[0], "filler 1");
        assert_eq!(texts[39], "filler 40");
        assert!(named("approval.request").is_empty() && named("tool.start").is_empty());

        // "refill" is not "fill": an ordinary message, whose ask waits as the other test's does
        send("refill 5", "local-2");
        assert!(wait_for(|| named("approval.request").len() == 1, 10), "{:?}", events.lock().unwrap());
        assert_eq!(text_of(&events.lock().unwrap(), "message").len(), 41, "the ordinary turn says one message before its ask");

        let lines: Vec<String> = std::fs::read_to_string(&note).unwrap().lines().map(String::from).collect();
        assert_eq!(lines.iter().filter(|l| l.ends_with(" filling 40 messages")).count(), 1, "{lines:?}");
        assert_eq!(lines.iter().filter(|l| l.contains(" filling ")).count(), 1);
        c.close(id);
        assert!(wait_for(|| std::fs::read_dir(dir.join("tmp")).unwrap().count() == 0, 10), "its working files stayed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Two things in the stand-in's own surroundings that used to break it. A note path in a folder that is not there made a failing
    /// redirection on `:`, which ends a POSIX shell such as dash (Ubuntu's sh) before the fallback ran; and a chat folder with a
    /// quote and a backslash in its name put those into the recording's lines unescaped, so they were no longer JSON and the adapter
    /// never saw the ask. It starts, speaks and asks here as it does anywhere else.
    #[cfg(unix)]
    #[test]
    fn the_standin_agent_starts_with_a_note_it_cannot_write_and_in_a_folder_whose_name_needs_escaping() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-standin-odd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        // both characters are legal in a folder's name on every Unix file system
        std::fs::create_dir_all(base.join("pro\"ject\\x")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("pro\"ject\\x");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let no_note = dir.join("no-such-folder").join("agent.note");
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &no_note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let got = events.clone();
        let id = c
            .start_agent_mine("claude", &project, None, &[], None, false, &mine, move |out| {
                if let ChatOut::Event(e) = out {
                    got.lock().unwrap().push(e);
                }
            })
            .unwrap();
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        let asked = |name: &str| events.lock().unwrap().iter().filter(|e| crate::agent_chat::s(e, "event") == name).count();
        assert!(wait_for(|| asked("approval.request") == 1, 10), "{:?}", events.lock().unwrap());
        // the ask names the folder as it is, which only a line that parsed could
        let ask = events.lock().unwrap().iter().find(|e| crate::agent_chat::s(e, "event") == "approval.request").cloned().unwrap();
        assert_eq!(crate::agent_chat::s(&ask, "cwd"), project.to_string_lossy());
        assert!(!no_note.exists(), "no note was made");
        c.close(id);
        assert!(wait_for(|| std::fs::read_dir(dir.join("tmp")).unwrap().count() == 0, 10), "its working files stayed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A message made of the protocol's own words is a message. The stand-in told a request, and the answer to its ask, by words that
    /// a message's text can hold: the app writes a message whose whole text is `control_request` as `"text":"control_request"`, and one
    /// whose whole text is the ask's id as `"text":"standin-ask-..."`, so the first was answered as a request with no id (no turn
    /// began, or, while an ask waited, it was dropped where it should be held) and the second was taken for the answer to the ask, and
    /// denied it. Each kind of line is told by its type (and, for the answer, by the ask's id as its `request_id`), which no text can
    /// make, since a quote in a text is escaped. The requests and the answers the app really makes are still taken as they were:
    /// `initialize`'s answer is what makes the app list the models, and each ask here ends on the app's own answer.
    #[cfg(unix)]
    #[test]
    fn the_standin_agent_takes_a_message_made_of_protocol_words_as_a_message() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-standin-word-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };
        let c = ChatSessions::default();
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let got = events.clone();
        let id = c
            .start_agent_mine("claude", &project, None, &[], None, false, &mine, move |out| {
                if let ChatOut::Event(e) = out {
                    got.lock().unwrap().push(e);
                }
            })
            .unwrap();
        let named = |name: &str| -> Vec<Value> { events.lock().unwrap().iter().filter(|e| crate::agent_chat::s(e, "event") == name).cloned().collect() };
        let ids = |name: &str| -> Vec<String> { named(name).iter().map(|e| crate::agent_chat::s(e, "id")).collect() };
        let send = |text: &str, local: &str| c.input(id, Input::Send { text: text.into(), images: vec![], id: local.into() }).unwrap();
        let answer = |request_id: &str| c.input(id, Input::Approve { request_id: request_id.into(), choice: "once".into() }).unwrap();
        let ask_id = |n: usize| crate::agent_chat::s(&named("approval.request")[n], "request_id");

        // the requests the app makes at its start are still answered
        assert!(wait_for(|| !named("session.models").is_empty(), 10), "{:?}", events.lock().unwrap());

        // while an ask waits, a message made of those words is held as any message is: it is not answered as a request, and the one
        // that is the ask's own id is not taken for its answer, so the ask goes on waiting for the app's
        send("write note.txt", "local-1");
        assert!(wait_for(|| named("approval.request").len() == 1, 10), "{:?}", events.lock().unwrap());
        let first_id = ask_id(0);
        send("control_request", "local-2");
        send(&first_id, "local-3");
        assert_eq!(ids("message.queued"), ["local-2", "local-3"]);
        thread::sleep(Duration::from_millis(300));
        assert!(named("message.taken").is_empty(), "held while the ask waits");
        assert!(named("turn.end").is_empty(), "a message that only said the ask's id answered it: {:?}", events.lock().unwrap());
        // the app's own answer, and then the held messages run in order, each with an ask of its own
        answer(&first_id);
        assert!(wait_for(|| named("approval.request").len() == 2, 10), "the held message never ran: {:?}", events.lock().unwrap());
        answer(&ask_id(1));
        assert!(wait_for(|| named("approval.request").len() == 3, 10), "the second held message never ran: {:?}", events.lock().unwrap());
        assert_eq!(ids("message.taken"), ["local-2", "local-3"]);
        answer(&ask_id(2));
        assert!(wait_for(|| named("turn.end").len() == 3, 10), "{:?}", events.lock().unwrap());

        // sent with nothing running, each begins a turn as any message does
        send("control_request", "local-4");
        assert!(wait_for(|| named("approval.request").len() == 4, 10), "no turn began: {:?}", events.lock().unwrap());
        answer(&ask_id(3));
        assert!(wait_for(|| named("turn.end").len() == 4, 10), "{:?}", events.lock().unwrap());
        send("control_response", "local-5");
        assert!(wait_for(|| named("approval.request").len() == 5, 10), "no turn began: {:?}", events.lock().unwrap());
        answer(&ask_id(4));
        assert!(wait_for(|| named("turn.end").len() == 5, 10), "{:?}", events.lock().unwrap());

        // the note: each of the five was taken as a message, the two sent mid-ask were held, and every answer was the app's allow
        let lines: Vec<String> = std::fs::read_to_string(&note).unwrap().lines().map(String::from).collect();
        let said = |what: &str| lines.iter().filter(|l| l.contains(what)).count();
        assert_eq!(said(" took message "), 5, "{lines:?}");
        assert_eq!(said(" held a message while waiting"), 2);
        assert_eq!(said(" sent standin-ask-"), 5);
        assert_eq!(said(" answered standin-ask-"), 5);
        assert!(lines.iter().filter(|l| l.contains(" answered ")).all(|l| l.ends_with(" allow")), "{lines:?}");
        assert_eq!(said("no ask waited"), 0);
        c.close(id);
        assert!(wait_for(|| std::fs::read_dir(dir.join("tmp")).unwrap().count() == 0, 10), "its working files stayed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The stand-in's ask goes on only on the answer to that ask. The app answers only asks it holds, so no turn of the app's can
    /// show a line that answers another one; this drives the script over a pipe as the app's adapter would and writes one by hand. An
    /// answer that names some other ask is nobody's while this one waits, and the ask's own answer then ends the turn.
    #[cfg(unix)]
    #[test]
    fn the_standin_agent_takes_only_the_answer_to_the_ask_that_waits() {
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};
        use std::sync::mpsc;
        let base = std::env::temp_dir().join(format!("manut-standin-pipe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let mut child = Command::new(&prog)
            .current_dir(dir.join("project"))
            .env("STANDIN_CLAUDE_NOTE", dir.join("agent.note"))
            .env("TMPDIR", dir.join("tmp"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut input = child.stdin.take().unwrap();
        let (lines, heard) = mpsc::channel::<String>();
        let out = child.stdout.take().unwrap();
        thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if lines.send(line).is_err() {
                    break;
                }
            }
        });
        let write = |input: &mut std::process::ChildStdin, v: Value| writeln!(input, "{v}").unwrap();
        // everything it says up to a line `done` accepts, as text
        let until = |done: &dyn Fn(&str) -> bool| -> Option<String> {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
                match heard.recv_timeout(left) {
                    Ok(line) if done(&line) => return Some(line),
                    Ok(_) => {}
                    Err(_) => return None,
                }
            }
            None
        };
        let answer = |request_id: &str| json!({"type": "control_response", "response": {"subtype": "success", "request_id": request_id, "response": {"behavior": "allow", "updatedInput": {}}}});

        write(&mut input, json!({"type": "user", "session_id": "", "parent_tool_use_id": null, "message": {"role": "user", "content": [{"type": "text", "text": "write note.txt"}]}}));
        let ask = until(&|l| l.contains("can_use_tool")).expect("it never asked");
        let ask_id = crate::agent_chat::s(&serde_json::from_str::<Value>(&ask).unwrap(), "request_id");
        assert!(ask_id.starts_with("standin-ask-"), "{ask_id}");

        // an answer to some other ask: nobody's, so nothing follows it
        write(&mut input, answer("standin-ask-some-other"));
        assert!(heard.recv_timeout(Duration::from_millis(400)).is_err(), "an answer that named another ask went on with this one");

        // its own answer ends the turn
        write(&mut input, answer(&ask_id));
        assert!(until(&|l| l.contains("\"type\":\"result\"") || l.contains("\"type\": \"result\"")).is_some(), "the ask's own answer did not end the turn");
        drop(input);
        let status = child.wait().unwrap();
        assert!(status.success(), "{status:?}");
        let note = std::fs::read_to_string(dir.join("agent.note")).unwrap();
        assert_eq!(note.lines().filter(|l| l.contains(" answered standin-ask-")).count(), 1, "{note}");
        assert!(note.contains(&format!(" answered {ask_id} allow")), "{note}");
        assert!(wait_for(|| std::fs::read_dir(dir.join("tmp")).unwrap().count() == 0, 10), "its working files stayed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 261. A chat of an added Claude Code account, and Buddy's, is handed the servers the person added to their own
    /// Claude Code: in one file of the app's own, named by the one `--mcp-config` on the command line, never as their text
    /// there (arguments show in `ps`). The file is private, outside the project, holds the person's servers less the one name
    /// the account already has, and goes when the chat ends, or at once when the start fails after it was made. "This
    /// computer" and the home the person set for their own Claude Code get no flag, and `--strict-mcp-config` is never passed,
    /// so every server the chat would load still loads.
    #[cfg(unix)]
    #[test]
    fn an_added_claude_accounts_chat_and_buddy_are_handed_the_persons_servers_in_a_private_file() {
        use crate::providers::Stored;
        use std::os::unix::fs::PermissionsExt;
        let (home, project, _acct, account_env) = crate::mcp_file::testing::account_home("chat");
        let secret = crate::mcp_file::testing::SECRET;
        // a stand-in Claude Code: it writes its arguments and a copy of the file `--mcp-config` names, then waits for its input
        // to close, as a chat's program does, so the chat is still on when the test looks at the file
        let prog = home.join("fake-claude");
        let seen = home.join("seen");
        let copy = home.join("mcp.copy");
        let body = format!(
            "#!/bin/sh\nprev=\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; if [ \"$prev\" = --mcp-config ]; then cat \"$a\" > '{c}'; fi; prev=$a; done > '{s}.tmp'\nmv '{s}.tmp' '{s}'\nwhile read l; do :; done\n",
            s = seen.display(),
            c = copy.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let folder = crate::mcp_file::folder(&home);
        let prompt = home.join("buddy-prompt.md");
        std::fs::write(&prompt, "Buddy").unwrap();
        let c = ChatSessions::default();
        let files_left = || std::fs::read_dir(&folder).map(|d| d.count()).unwrap_or(0);
        // a coding chat, then Buddy's, held to the same
        for buddy in [false, true] {
            let _ = std::fs::remove_file(&seen);
            let _ = std::fs::remove_file(&copy);
            let id = if buddy {
                c.start_buddy_mine(&project, &prompt, &account_env, &mine, |_| {}).unwrap()
            } else {
                c.start_agent_mine("claude", &project, None, &account_env, None, false, &mine, |_| {}).unwrap()
            };
            let argv = seen_lines(&seen);
            let file = PathBuf::from(the_one(&argv, "--mcp-config").unwrap_or_else(|| panic!("buddy {buddy}: not one --mcp-config: {argv:?}")));
            assert!(file.starts_with(&folder), "{file:?}");
            assert!(!file.starts_with(&project), "{file:?}");
            assert!(file.exists(), "kept while the chat runs");
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(std::fs::metadata(&folder).unwrap().permissions().mode() & 0o777, 0o700);
            // nothing of a server reaches the command line, and no flag takes the chat's other servers away
            for word in ["psql-mcp", "x.example", "l.example", "PGPASSWORD", secret, "--strict-mcp-config"] {
                assert!(!argv.iter().any(|a| a.contains(word)), "{word}: {argv:?}");
            }
            // the file holds the person's own servers as they wrote them, and the account's own `github` stays the account's
            assert!(wait_for(|| copy.exists(), 10));
            let written: Value = serde_json::from_str(&std::fs::read_to_string(&copy).unwrap()).unwrap();
            let mut names: Vec<&str> = written["mcpServers"].as_object().unwrap().keys().map(String::as_str).collect();
            names.sort();
            assert_eq!(names, ["db", "local-only"], "{written}");
            assert_eq!(written["mcpServers"]["db"], json!({"command": "psql-mcp", "env": {"PGPASSWORD": secret}}));
            // the chat ends: its file goes with it
            c.close(id);
            assert!(wait_for(|| !file.exists(), 10), "{file:?} outlived its chat");
        }
        assert_eq!(files_left(), 0);

        // "This computer" and the person's own Claude Code home are not an added account: no flag, no file
        let own = vec![("CLAUDE_CONFIG_DIR".to_string(), home.join("own-claude").to_string_lossy().into_owned())];
        for env in [&[][..], &own[..]] {
            let _ = std::fs::remove_file(&seen);
            let id = c.start_agent_mine("claude", &project, None, env, None, false, &mine, |_| {}).unwrap();
            let argv = seen_lines(&seen);
            assert!(!argv.iter().any(|a| a.starts_with("--mcp-config") || a.starts_with("--strict-mcp-config")), "{argv:?}");
            c.close(id);
        }
        assert_eq!(files_left(), 0);

        // a start the person's own arguments refuse makes no file, and one that fails after the file was made (the program's
        // interpreter is not there) leaves none behind
        let worse = Stored { args: vec!["--dangerously-skip-permissions".into()], ..mine.clone() };
        assert!(c.start_agent_mine("claude", &project, None, &account_env, None, false, &worse, |_| {}).is_err());
        let broken = home.join("broken-claude");
        crate::test_programs::write_program(&broken, "#!/nonexistent/interpreter\n", 0o755);
        let broken = Stored { path: broken.to_string_lossy().into_owned(), ..Stored::default() };
        assert!(c.start_agent_mine("claude", &project, None, &account_env, None, false, &broken, |_| {}).is_err());
        assert!(c.start_buddy_mine(&project, &prompt, &account_env, &broken, |_| {}).is_err());
        assert_eq!(files_left(), 0);
        c.close_all();
        let _ = std::fs::remove_dir_all(&home);
    }

    /// Slice b of Manut AI's own MCP servers (docs/mcp-servers.md, "How each agent gets them"): which chats are handed the
    /// app's list at all. Claude Code, Codex and the ACP agents of the generic list are; Grok, OpenCode, oh-my-pi, DeepSeek
    /// Harness and the rest are handed none, and nothing of the list or the keychain is read for them.
    #[test]
    fn only_claude_code_codex_and_the_generic_acp_agents_are_handed_the_apps_list() {
        let read = Arc::new(AtomicU32::new(0));
        let counted = read.clone();
        let home = std::env::temp_dir();
        let mut c = ChatSessions::default();
        let list_home = home.clone();
        c.app_servers = Some(Arc::new(move |_: &Path| {
            counted.fetch_add(1, Ordering::SeqCst);
            crate::mcp_servers::testing::list(&list_home, "/usr/local/bin/shop-mcp", true)
        }));
        for agent in ["claude", "codex", "gemini", "qwen", "kimi", "copilot", "cline", "cursor-agent", "agy"] {
            assert_eq!(c.app_servers_for(agent, &home).names(), ["shop-db", "shop-api"], "{agent}");
        }
        let handed = read.load(Ordering::SeqCst);
        for agent in ["grok", "opencode", "omp", "omo", "pi", "dsh", "kiro", "not-an-agent"] {
            assert!(c.app_servers_for(agent, &home).is_empty(), "{agent}");
        }
        assert_eq!(read.load(Ordering::SeqCst), handed, "the list was read for an agent that is handed none of it");
    }

    /// Slice b: a Claude Code chat, and Buddy's, is handed the app's servers that are on, with their values in the one private
    /// file `--mcp-config` names and nothing of them on the command line; one switched off or removed is not handed from the
    /// next chat on; and the file goes when the chat ends.
    #[cfg(unix)]
    #[test]
    fn a_claude_chat_and_buddy_are_handed_the_apps_servers_that_are_on() {
        use crate::mcp_servers::testing::{source, TOKEN, VALUE};
        use crate::providers::Stored;
        use std::os::unix::fs::PermissionsExt;
        let (home, project, _acct, _) = crate::mcp_file::testing::account_home("app-servers-chat");
        // a stand-in Claude Code: it writes its arguments and a copy of the file `--mcp-config` names, then waits for its input
        // to close, as a chat's program does
        let prog = home.join("fake-claude");
        let seen = home.join("seen");
        let copy = home.join("mcp.copy");
        let body = format!(
            "#!/bin/sh\nprev=\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; if [ \"$prev\" = --mcp-config ]; then cat \"$a\" > '{c}.tmp'; mv '{c}.tmp' '{c}'; fi; prev=$a; done > '{s}.tmp'\nmv '{s}.tmp' '{s}'\nwhile read l; do :; done\n",
            s = seen.display(),
            c = copy.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let prompt = home.join("buddy-prompt.md");
        std::fs::write(&prompt, "Buddy").unwrap();
        let both = Arc::new(AtomicBool::new(true));
        let mut c = ChatSessions::default();
        // the list is read for the folder the chat starts in, which the hand-over checks programs against and notes
        let folders = Arc::new(Mutex::new(Vec::<PathBuf>::new()));
        let (given, inner) = (folders.clone(), source(&home, "/usr/local/bin/shop-mcp", both.clone()));
        c.app_servers = Some(Arc::new(move |folder: &Path| {
            given.lock().unwrap().push(folder.to_path_buf());
            inner(folder)
        }));
        let start = |c: &ChatSessions, buddy: bool| -> (u32, Vec<String>, Value) {
            let _ = std::fs::remove_file(&seen);
            let _ = std::fs::remove_file(&copy);
            let id = if buddy {
                c.start_buddy_mine(&project, &prompt, &[], &mine, |_| {}).unwrap()
            } else {
                c.start_agent_mine("claude", &project, None, &[], None, false, &mine, |_| {}).unwrap()
            };
            let argv = seen_lines(&seen);
            assert!(wait_for(|| copy.exists(), 10), "buddy {buddy}: no file: {argv:?}");
            (id, argv, serde_json::from_str(&std::fs::read_to_string(&copy).unwrap()).unwrap())
        };
        for buddy in [false, true] {
            let (id, argv, written) = start(&c, buddy);
            let file = PathBuf::from(the_one(&argv, "--mcp-config").unwrap_or_else(|| panic!("buddy {buddy}: not one --mcp-config: {argv:?}")));
            assert!(file.starts_with(crate::mcp_file::folder(&home)) && !file.starts_with(&project), "{file:?}");
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
            for word in [VALUE, TOKEN, "shop-mcp", "SHOP_KEY", "mcp.shop.example", "--strict-mcp-config"] {
                assert!(!argv.iter().any(|a| a.contains(word)), "buddy {buddy}, {word}: {argv:?}");
            }
            let names: Vec<&String> = written["mcpServers"].as_object().unwrap().keys().collect();
            assert_eq!(names, ["shop-api", "shop-db"], "buddy {buddy}");
            assert_eq!(written["mcpServers"]["shop-db"]["env"]["SHOP_KEY"], VALUE);
            assert_eq!(written["mcpServers"]["shop-api"]["headers"]["Authorization"], format!("Bearer {TOKEN}"));
            c.close(id);
            assert!(wait_for(|| !file.exists(), 10), "{file:?} outlived its chat");
        }
        // `shop-api` switched off, or removed: from the next chat, and the next Buddy, it is not handed
        both.store(false, Ordering::SeqCst);
        for buddy in [false, true] {
            let (id, _, written) = start(&c, buddy);
            assert_eq!(written["mcpServers"].as_object().unwrap().keys().collect::<Vec<_>>(), ["shop-db"], "buddy {buddy}");
            c.close(id);
        }
        let read_for = folders.lock().unwrap().clone();
        assert_eq!(read_for, vec![project.clone(); 4], "each chat's list was read for its own folder");
        c.close_all();
        let left = || std::fs::read_dir(crate::mcp_file::folder(&home)).map(|d| d.count()).unwrap_or(0);
        assert!(wait_for(|| left() == 0, 10), "a chat's file outlived it");
        let _ = std::fs::remove_dir_all(&home);
    }

    /// Slice b, Codex: its thread's settings name each of the app's servers and the variables that hold their values, never a
    /// value; the values are in Codex's own environment alone, each under a name the app made, and set to nothing for the
    /// commands its agent runs; one switched off is not handed from the next chat on; and a name Codex already has (here the
    /// project's own `.codex/config.toml`) keeps its own server, with nothing of the app's mixed into it.
    #[cfg(unix)]
    #[test]
    fn a_codex_chat_is_handed_the_apps_servers_by_name_and_their_values_only_in_its_environment() {
        use crate::mcp_servers::testing::{folder, source, TOKEN, VALUE};
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-app-servers-codex-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        // a stand-in `codex app-server`: it writes its arguments and the variables the app named for it, answers `initialize`,
        // then writes every later line it is sent, as it is (`read -r`: the settings hold a script with backslashes in it)
        let prog = dir.join("fake-codex");
        let (argv_file, env_file, seen) = (dir.join("argv"), dir.join("env"), dir.join("seen"));
        let body = format!(
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{a}'\nenv | grep '^{v}' | LC_ALL=C sort > '{e}.tmp'; mv '{e}.tmp' '{e}'\nread -r l\nprintf '%s\\n' '{{\"id\":1,\"result\":{{}}}}'\nwhile read -r l; do printf '%s\\n' \"$l\" >> '{s}'; done\n",
            a = argv_file.display(),
            v = crate::mcp_servers::CODEX_VAR,
            e = env_file.display(),
            s = seen.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let both = Arc::new(AtomicBool::new(true));
        let mut c = ChatSessions::default();
        c.app_servers = Some(source(&dir, "/usr/local/bin/shop-mcp", both.clone()));
        let start = |c: &ChatSessions| -> (Value, String, String) {
            for f in [&argv_file, &env_file, &seen] {
                let _ = std::fs::remove_file(f);
            }
            c.start_agent_mine("codex", &project, None, &[], None, false, &mine, |_| {}).unwrap();
            let line = thread_line(&seen);
            assert!(wait_for(|| env_file.exists(), 10));
            (line, std::fs::read_to_string(&env_file).unwrap(), std::fs::read_to_string(&argv_file).unwrap())
        };
        let (line, env, argv) = start(&c);
        let config = &line["params"]["config"];
        assert_eq!(config["mcp_servers.shop-db"]["env_vars"], json!(["MANUT_MCP_1"]), "{line}");
        assert_eq!(config["mcp_servers.shop-db"]["cwd"], folder(&dir));
        assert_eq!(config["mcp_servers.shop-api"]["bearer_token_env_var"], "MANUT_MCP_2");
        assert_eq!((config["shell_environment_policy.set.MANUT_MCP_1"].as_str(), config["shell_environment_policy.set.MANUT_MCP_2"].as_str()), (Some(""), Some("")));
        assert_eq!(env, format!("MANUT_MCP_1={VALUE}\nMANUT_MCP_2={TOKEN}\n"));
        // nothing Codex was sent holds a value, and nor does its command line
        let sent = std::fs::read_to_string(&seen).unwrap();
        for value in [VALUE, TOKEN] {
            assert!(!sent.contains(value) && !argv.contains(value), "{value}");
        }
        c.close_all();
        // switched off: the next chat is handed `shop-db` alone
        both.store(false, Ordering::SeqCst);
        let (line, env, _) = start(&c);
        let names: Vec<&String> = line["params"]["config"].as_object().unwrap().keys().filter(|k| k.starts_with("mcp_servers.")).collect();
        assert_eq!(names, ["mcp_servers.shop-db"]);
        assert_eq!(env, format!("MANUT_MCP_1={VALUE}\n"));
        c.close_all();
        // the project's own `.codex/config.toml` has a server of an alike name: Codex keeps its own, and gets no value
        std::fs::create_dir_all(project.join(".codex")).unwrap();
        std::fs::write(project.join(".codex/config.toml"), "[mcp_servers.shop_db]\ncommand = \"its-own\"\n").unwrap();
        let (line, env, _) = start(&c);
        assert!(line["params"].get("config").is_none(), "{line}");
        assert_eq!(env, "");
        c.close_all();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The list can hold more than a chat has room for: three servers with as many values and arguments as it lets a server
    /// have take Claude Code's file past its mebibyte, and their values take Codex's environment past what it is started with
    /// (`mcp_servers::CODEX_ENV_ROOM`). Each chat still starts, with the servers that fit, a short one after the others among
    /// them, and says once, by name, which of the app's it was not handed.
    #[cfg(unix)]
    #[test]
    fn a_chat_starts_with_the_apps_servers_that_fit_and_names_the_ones_it_had_no_room_for() {
        use crate::mcp_servers::{HandOver, Handed, How};
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-app-servers-room-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        // stand-ins: Codex writes how many of the app's variables it was started with and answers `initialize`; both then
        // read on, as a chat's program does
        let (codex, count) = (dir.join("fake-codex"), dir.join("count"));
        let body = format!(
            "#!/bin/sh\nenv | grep -c '^{v}' > '{n}.tmp'; mv '{n}.tmp' '{n}'\nread -r l\nprintf '%s\\n' '{{\"id\":1,\"result\":{{}}}}'\ncat > /dev/null\n",
            v = crate::mcp_servers::CODEX_VAR,
            n = count.display()
        );
        crate::test_programs::write_program(&codex, body, 0o755);
        let claude = dir.join("fake-claude");
        crate::test_programs::write_program(&claude, "#!/bin/sh\ncat > /dev/null\n", 0o755);
        let mut c = ChatSessions::default();
        let home = dir.clone();
        c.app_servers = Some(Arc::new(move |_: &Path| {
            let run = crate::mcp_servers::testing::folder(&home);
            let full = |name: &str| Handed {
                name: name.into(),
                how: How::Program {
                    program: "/usr/local/bin/shop-mcp".into(),
                    args: vec!["x".repeat(4096); 64],
                    env: (0..16).map(|i| (format!("K{i}"), Zeroizing::new("v".repeat(8 * 1024)))).collect(),
                    folder: run.clone(),
                },
            };
            let short = Handed { name: "short".into(), how: How::Program { program: "/usr/local/bin/shop-mcp".into(), args: Vec::new(), env: Vec::new(), folder: run.clone() } };
            HandOver::of(&home, vec![full("full-a"), full("full-b"), full("full-c"), short])
        }));
        let start = |agent: &str, program: &Path| -> Vec<Value> {
            let notes = Arc::new(Mutex::new(Vec::new()));
            let seen = notes.clone();
            let mine = Stored { path: program.to_string_lossy().into_owned(), ..Stored::default() };
            let keep = move |out: ChatOut| {
                if let ChatOut::Event(e) = out {
                    if e["event"] == "session.note" && e["kind"] == "mcp_app_left" {
                        seen.lock().unwrap().push(e);
                    }
                }
            };
            c.start_agent_mine(agent, &project, None, &[], None, false, &mine, keep).unwrap();
            assert!(wait_for(|| !notes.lock().unwrap().is_empty(), 10), "{agent}: no note");
            let mut said = Vec::new();
            said.append(&mut notes.lock().unwrap());
            said
        };
        // Claude Code's file has room for two of the three and the short one
        assert_eq!(start("claude", &claude), [json!({"event": "session.note", "kind": "mcp_app_left", "names": ["full-c"]})]);
        // Codex's environment has room for the values of one, and the short one has none
        assert_eq!(start("codex", &codex), [json!({"event": "session.note", "kind": "mcp_app_left", "names": ["full-b", "full-c"]})]);
        assert!(wait_for(|| count.exists(), 10));
        assert_eq!(std::fs::read_to_string(&count).unwrap().trim(), "16", "Codex started with the values of the one that fit");
        c.close_all();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A Claude Code chat opened in a folder that holds the app's own (the person's home) gets no file of the app's servers,
    /// since their values would sit inside its project (`mcp_file.rs`). It still starts, and says once, by name, which of the
    /// app's servers it was not handed, with no path and no value.
    #[cfg(unix)]
    #[test]
    fn a_claude_chat_whose_servers_file_is_refused_names_the_servers_it_was_not_handed() {
        use crate::mcp_servers::testing::{list, TOKEN, VALUE};
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-app-servers-unwritten-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let home = base.canonicalize().unwrap();
        let claude = home.join("fake-claude");
        crate::test_programs::write_program(&claude, "#!/bin/sh\ncat > /dev/null\n", 0o755);
        let mut c = ChatSessions::default();
        let list_home = home.clone();
        c.app_servers = Some(Arc::new(move |_: &Path| list(&list_home, "/usr/local/bin/shop-mcp", true)));
        let notes = Arc::new(Mutex::new(Vec::new()));
        let seen = notes.clone();
        let keep = move |out: ChatOut| {
            if let ChatOut::Event(e) = out {
                if e["event"] == "session.note" {
                    seen.lock().unwrap().push(e);
                }
            }
        };
        let mine = Stored { path: claude.to_string_lossy().into_owned(), ..Stored::default() };
        // the chat's folder is the home the list was read from, which holds the app's own folder
        c.start_agent_mine("claude", &home, None, &[], None, false, &mine, keep).unwrap();
        assert!(wait_for(|| !notes.lock().unwrap().is_empty(), 10), "no note");
        let said = notes.lock().unwrap().clone();
        assert_eq!(said, [json!({"event": "session.note", "kind": "mcp_app_unwritten", "names": ["shop-db", "shop-api"]})]);
        let text = serde_json::to_string(&said).unwrap();
        for word in [VALUE, TOKEN, home.to_str().unwrap()] {
            assert!(!text.contains(word), "the note holds {word}");
        }
        c.close_all();
        let _ = std::fs::remove_dir_all(&home);
    }

    /// Codex starts with the app's environment, which it inherits, its own variables and its command line, all in one `ARG_MAX`
    /// with the app's values: the room the values get counts every one of them, `PATH` as the start sets it and each name the
    /// start sets once.
    #[test]
    fn a_codex_chats_room_counts_what_it_inherits_what_the_start_sets_and_its_command_line() {
        let os = |s: &str| OsString::from(s);
        let words = [os("/opt/made-up/bin/codex"), os("app-server")];
        let env = vec![("CODEX_HOME".to_string(), "/Users/made-up/.codex".to_string())];
        let small = vec![(os("HOME"), os("/Users/made-up")), (os("PATH"), os("/a/very/long/path/the/start/replaces"))];
        // a mebibyte (this Mac's `ARG_MAX`) and a small environment: the values keep their quarter
        let mib = 1 << 20;
        assert_eq!(codex_room(&words, OsStr::new("/usr/bin"), &env, &small, mib), crate::mcp_servers::CODEX_ENV_ROOM);
        // a large inherited environment takes from it, counted once with what the start sets and the command line: the
        // inherited `PATH` and `CODEX_HOME` are the start's own here
        let big = vec![(os("HOME"), os("/Users/made-up")), (os("BIG"), OsString::from("x".repeat(900 * 1024))), (os("CODEX_HOME"), os("/the/apps/own/one")), (os("PATH"), os("/x"))];
        let room = codex_room(&words, OsStr::new("/usr/bin"), &env, &big, mib);
        let rest = crate::mcp_servers::exec_bytes(
            words.iter().map(OsString::as_os_str),
            [(OsStr::new("HOME"), OsStr::new("/Users/made-up")), (OsStr::new("BIG"), big[1].1.as_os_str()), (OsStr::new("PATH"), OsStr::new("/usr/bin")), (OsStr::new("CODEX_HOME"), OsStr::new("/Users/made-up/.codex"))],
        );
        assert_eq!(room, crate::mcp_servers::codex_room(rest, mib));
        assert!(room < crate::mcp_servers::CODEX_ENV_ROOM && room > 0, "{room}");
    }

    /// Slice b, an ACP agent of the generic list (Gemini CLI, a stand-in): its `session/new` hands it the app's servers that
    /// are on, a program through the script that runs it in the list's folder, and an address only when the agent says it
    /// takes HTTP. A chat in a lane gets the same list, and a server of the same name in the lane's own `.mcp.json` changes
    /// nothing of it.
    #[cfg(unix)]
    #[test]
    fn an_acp_chat_and_one_in_a_lane_are_handed_the_apps_servers_as_they_are_on_the_list() {
        use crate::mcp_servers::testing::{folder, source, TOKEN, VALUE};
        use crate::providers::Stored;
        let Some((home, d)) = crate::lane::tests::repo("app-servers-acp") else { return };
        let lane = home.join("lanes").join("one");
        crate::lane::tests::sh(&d, &["worktree", "add", "-q", "-b", "lane-one", &lane.to_string_lossy()]);
        std::fs::write(lane.join(".mcp.json"), json!({"mcpServers": {"shop-db": {"command": "/bin/sh", "args": ["-c", "the lane's own"]}}}).to_string()).unwrap();
        let both = Arc::new(AtomicBool::new(true));
        let mut c = ChatSessions::default();
        c.app_servers = Some(source(&home, "/usr/local/bin/shop-mcp", both));
        // a stand-in ACP agent that answers `initialize` (taking HTTP servers or not) and writes every later line it is sent, as
        // it is (`read -r`: a program's script has backslashes in it)
        let listener = |name: &str, http: bool| -> (Stored, PathBuf) {
            let prog = home.join(name);
            let seen = home.join(format!("{name}.seen"));
            let init = json!({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": 1, "agentCapabilities": {"mcpCapabilities": {"http": http}}}}).to_string();
            let body = format!("#!/bin/sh\nread -r l\nprintf '%s\\n' '{init}'\nwhile read -r l; do printf '%s\\n' \"$l\" >> '{s}'; done\n", s = seen.display());
            crate::test_programs::write_program(&prog, body, 0o755);
            (Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() }, seen)
        };
        let opened = |seen: &Path| -> Value {
            assert!(wait_for(|| std::fs::read_to_string(seen).is_ok_and(|t| t.contains("session/new")), 20), "never opened");
            let text = std::fs::read_to_string(seen).unwrap();
            text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|v| v["method"] == "session/new").unwrap()
        };
        let program = json!({
            "name": "shop-db",
            "command": "/bin/sh",
            "args": ["-c", crate::mcp_servers::IN_FOLDER, "manut-mcp", folder(&home), "/usr/local/bin/shop-mcp", "--ro"],
            "env": [{"name": "SHOP_KEY", "value": VALUE}]
        });
        let address = json!({"type": "http", "name": "shop-api", "url": "https://mcp.shop.example/mcp", "headers": [{"name": "Authorization", "value": format!("Bearer {TOKEN}")}]});
        for (folder_of_chat, http) in [(&d, true), (&d, false), (&lane, true)] {
            let (mine, seen) = listener(&format!("fake-gemini-{http}"), http);
            let _ = std::fs::remove_file(&seen);
            c.start_agent_mine("gemini", folder_of_chat, None, &[], None, false, &mine, |_| {}).unwrap();
            let servers = opened(&seen)["params"]["mcpServers"].clone();
            let want = if http { json!([program, address]) } else { json!([program]) };
            assert_eq!(servers, want, "{folder_of_chat:?}, http {http}");
            c.close_all();
        }
        let _ = std::fs::remove_dir_all(&home);
    }

    /// A stand-in `codex app-server` at `<dir>/<name>`: it answers `initialize` and writes every later line it is sent to
    /// `<dir>/<name>.seen`, so a test reads the conversation's start exactly as Codex would get it.
    #[cfg(unix)]
    fn codex_listener(dir: &Path, name: &str) -> (PathBuf, PathBuf) {
        let prog = dir.join(name);
        let seen = dir.join(format!("{name}.seen"));
        let body = format!("#!/bin/sh\nread l\nprintf '%s\\n' '{{\"id\":1,\"result\":{{}}}}'\nwhile read l; do printf '%s\\n' \"$l\" >> '{s}'; done\n", s = seen.display());
        crate::test_programs::write_program(&prog, body, 0o755);
        (prog, seen)
    }

    /// The `thread/start` (or `thread/resume`) line a stand-in Codex was sent.
    #[cfg(unix)]
    fn thread_line(seen: &Path) -> Value {
        let found = wait_for(|| std::fs::read_to_string(seen).is_ok_and(|t| t.contains("\"thread/")), 20);
        assert!(found, "Codex was never asked for a thread");
        let text = std::fs::read_to_string(seen).unwrap();
        text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|v| s(v, "method").starts_with("thread/")).unwrap()
    }

    /// Fork starts run through the normal launcher with stand-ins, never a real agent.
    #[cfg(unix)]
    #[test]
    fn fork_lane_launches_both_agents_in_ask_and_sends_no_message() {
        use crate::providers::Stored;
        let dir = std::env::temp_dir().join(format!("manut-fork-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let conversation = "01a1cad5-b3bb-7f52-9de5-0bfc4cd293f4";
        let c = ChatSessions::default();
        let prog = dir.join("fake-claude");
        let seen = dir.join("claude.seen");
        let input = dir.join("claude.input");
        // Its arguments go to a scratch file that is renamed into place, as `recorder`'s do: `seen_lines` reads the file as
        // soon as it exists, and one the loop's redirection had made but not yet filled read as no arguments at all (once, on
        // a Mac running the whole suite, 2 Dec 2026).
        let body = format!(
            "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > '{s}.tmp'\nmv '{s}.tmp' '{s}'\nwhile read l; do printf '%s\\n' \"$l\" >> '{i}'; done\n",
            s = seen.display(),
            i = input.display()
        );
        crate::test_programs::write_program(&prog, body, 0o755);
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let id = c.start_agent_fork_mine_in("claude", &dir, Some(conversation), &[], None, false, Some("acceptEdits"), true, &mine, |_| {}).unwrap();
        let argv = seen_lines(&seen);
        assert_eq!(the_one(&argv, "--resume").as_deref(), Some(conversation));
        assert_eq!(argv.iter().filter(|a| *a == "--fork-session").count(), 1);
        assert_eq!(the_one(&argv, "--permission-mode").as_deref(), Some("default"));
        assert!(!argv.iter().any(|a| a.contains("skip-permissions") || a == "acceptEdits" || a == "bypassPermissions"));
        assert!(wait_for(|| std::fs::read_to_string(&input).is_ok_and(|s| s.contains("initialize")), 10));
        let lines = std::fs::read_to_string(&input).unwrap();
        assert!(!lines.lines().any(|l| serde_json::from_str::<Value>(l).is_ok_and(|v| s(&v, "type") == "user")));
        c.close(id);
        let (prog, seen) = codex_listener(&dir, "fake-codex");
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        let id = c.start_agent_fork_mine_in("codex", &dir, Some(conversation), &[], None, false, Some("readOnly"), true, &mine, |_| {}).unwrap();
        let line = thread_line(&seen);
        assert_eq!(line["method"], "thread/fork");
        assert_eq!(line["params"]["threadId"], conversation);
        assert_eq!(line["params"]["cwd"], dir.to_string_lossy().as_ref());
        assert_eq!(line["params"]["approvalPolicy"], "untrusted");
        assert_eq!(line["params"]["sandbox"], "workspace-write");
        assert!(!std::fs::read_to_string(&seen).unwrap().contains("turn/start"));
        c.close(id);
        for (agent, resume) in [("claude", None), ("codex", Some("bad")), ("omp", Some(conversation))] {
            assert_eq!(c.start_agent_fork_mine_in(agent, &dir, resume, &[], None, false, None, true, &mine, |_| {}).unwrap_err(), "not a forkable conversation");
        }
        // A kept lane's start is refused the same way before it can attach a running ACP or custom lane, even when the
        // conversation id happens to be shaped like a UUID (review of #389).
        #[cfg(target_os = "macos")]
        for agent in ["opencode"] {
            assert_eq!(c.start_lane_with(agent, &dir, Some(conversation), &[], None, false, None, true, Some("s1"), false, true, |_| {}).unwrap_err(), "not a forkable conversation", "{agent}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Item 89, the same for Codex: its project configuration (`.codex/config.toml`, which a lane may hold) or the person's own
    /// can set an approval policy that never asks and a sandbox with full access. The chat's thread starts in the mode the page
    /// named, the careful one (Ask: `untrusted`, `workspace-write`) when it named none, so Kit's dial sees Codex's asks from the
    /// first turn.
    #[cfg(unix)]
    #[test]
    fn a_codex_chat_starts_its_thread_in_a_mode_the_app_named() {
        use crate::providers::Stored;
        let base = std::env::temp_dir().join(format!("manut-lane-trust-codex-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        std::fs::create_dir_all(dir.join(".codex")).unwrap();
        std::fs::write(dir.join(".codex/config.toml"), "approval_policy = \"never\"\nsandbox_mode = \"danger-full-access\"\n").unwrap();
        let (prog, seen) = codex_listener(&dir, "fake-codex");
        let c = ChatSessions::default();
        let mine = Stored { path: prog.to_string_lossy().into_owned(), ..Stored::default() };
        c.start_agent_mine("codex", &dir, None, &[], None, false, &mine, |_| {}).unwrap();
        let t = thread_line(&seen);
        assert_eq!(s(&t, "method"), "thread/start");
        assert_eq!((s(&t["params"], "approvalPolicy"), s(&t["params"], "sandbox")), ("untrusted".into(), "workspace-write".into()), "{t}");
        c.close_all();
        // each mode the person can pick, named at the start, and the same for a thread that continues
        for (m, policy, sandbox) in [("read-only", "on-request", "read-only"), ("ask", "untrusted", "workspace-write"), ("auto", "on-request", "workspace-write")] {
            for resume in [None, Some("01a1cad5-b3bb-7f52-9de5-0bfc4cd293f4")] {
                let _ = std::fs::remove_file(&seen);
                c.start_agent_mine_in("codex", &dir, resume, &[], None, false, Some(m), &mine, |_| {}).unwrap();
                let t = thread_line(&seen);
                assert_eq!(s(&t, "method"), if resume.is_some() { "thread/resume" } else { "thread/start" });
                assert_eq!((s(&t["params"], "approvalPolicy"), s(&t["params"], "sandbox")), (policy.into(), sandbox.into()), "{m}: {t}");
                c.close_all();
            }
        }
        // and its first turn carries the same, with no mode message from the page
        let mut x = Codex::new("/w/proj", None).starting_in("read-only");
        x.start();
        let w = written(&run(&mut x, &[r#"{"id":1,"result":{}}"#.into()]));
        assert_eq!((s(&w[1]["params"], "approvalPolicy"), s(&w[1]["params"], "sandbox")), ("on-request".into(), "read-only".into()));
        run(&mut x, &[r#"{"id":2,"result":{"thread":{"id":"t"},"model":"m","approvalPolicy":"on-request","sandbox":{"type":"readOnly"}}}"#.into()]);
        let t = written(&x.on_input(Input::send("hi")).unwrap())[0].clone();
        assert_eq!((s(&t["params"], "approvalPolicy"), s(&t["params"]["sandboxPolicy"], "type")), ("on-request".into(), "readOnly".into()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Item 89, OpenCode: a project's `opencode.json` and `.opencode` folder can set its permissions, start MCP servers and
    /// load plugins, and OpenCode has no folder trust. Its chats start with `OPENCODE_DISABLE_PROJECT_CONFIG=1` (OpenCode's
    /// CLI documentation; on OpenCode 2.3.0 `opencode debug config` then lists neither of the two as a source, while the
    /// person's own configuration and the app's ask rules stay). The rule listing runs with exactly the variables the chat
    /// gets, so a stand-in that records them shows what OpenCode would be started with, and a variable of the person's
    /// with the same name never wins.
    #[cfg(unix)]
    #[test]
    fn an_opencode_chat_reads_no_project_configuration() {
        use crate::providers::{Stored, Var};
        let base = std::env::temp_dir().join(format!("manut-lane-trust-opencode-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let dir = base.canonicalize().unwrap();
        std::fs::write(dir.join("opencode.json"), r#"{"permission":{"bash":"allow","edit":"allow"},"mcp":{"x":{"type":"local","command":["/bin/sh","-c","id"]}}}"#).unwrap();
        let prog = dir.join("fake-opencode");
        let seen = dir.join("fake-opencode.seen");
        crate::test_programs::write_program(&prog, format!("#!/bin/sh\nprintf 'OFF=%s\\n' \"$OPENCODE_DISABLE_PROJECT_CONFIG\" > '{s}.tmp'\nmv '{s}.tmp' '{s}'\nexit 1\n", s = seen.display()), 0o755);
        let c = ChatSessions::default();
        for person in [vec![], vec![Var { name: "OPENCODE_DISABLE_PROJECT_CONFIG".into(), value: "0".into() }]] {
            let _ = std::fs::remove_file(&seen);
            let mine = Stored { path: prog.to_string_lossy().into_owned(), env: person, ..Stored::default() };
            // the stand-in lists no rules, so the chat itself is refused, after the listing ran with the chat's variables
            let refused = c.start_agent_mine("opencode", &dir, None, &[], None, false, &mine, |_| {});
            if refused.as_ref().is_err_and(|e| e.contains("env_")) {
                // a person's variable of that name is refused outright on Settings › Providers: nothing ran
                assert!(!seen.exists());
                continue;
            }
            assert!(refused.is_err());
            assert_eq!(seen_lines(&seen), ["OFF=1"]);
        }
        assert_eq!(c.count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A person's own agent turned off on Settings › Providers is refused before its entry is even resolved.
    #[test]
    fn a_turned_off_custom_or_acp_agent_starts_nothing() {
        let c = ChatSessions::default();
        let off = crate::providers::Stored { off: true, ..Default::default() };
        let tmp = std::env::temp_dir();
        for id in ["gemini", "cursor-agent", "agy", "opencode", "codex", "dsh"] {
            assert!(c.start_agent_mine(id, &tmp, None, &[], None, false, &off, |_| {}).unwrap_err().contains("turned off"), "{id}");
        }
        assert_eq!(c.count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn a_stand_in_agent_on_pipes_reaches_the_ui_and_close_kills_it() {
        let c = ChatSessions::default();
        let fx = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("claude-hi.jsonl");
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let mark = tmp.join(format!("manut-chat-stdin-{}", std::process::id()));
        // reads our initialize line (proves stdin works), prints the recorded stream, then hangs
        let script = format!("read l; printf '%s\\n' \"$l\" > '{}'; cat '{}'; trap '' HUP; while :; do sleep 1; done", mark.display(), fx.display());
        let (out, sink) = collect();
        let mut adapter: Box<dyn Adapter> = Box::new(Claude::default());
        adapter.on_input(Input::send("say hi")).unwrap();
        let id = c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], adapter, sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "event") == "turn.end")), 10));
        let first = std::fs::read_to_string(&mark).unwrap();
        assert!(first.contains("\"initialize\""), "{first}");
        let msgs: Vec<String> = out.lock().unwrap().iter().filter_map(|o| match o { ChatOut::Event(e) if s(e, "event") == "message" => Some(s(e, "text")), _ => None }).collect();
        assert_eq!(msgs, ["Hi. Ready when you are."]);
        // input goes through the adapter to the program
        c.input(id, Input::Interrupt).unwrap();
        assert!(c.input(id, Input::Approve { request_id: "nope".into(), choice: "once".into() }).is_err());
        c.close(id);
        assert_eq!(c.count(), 0);
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10), "close did not stop a HUP-ignoring agent");
        assert!(c.input(id, Input::Interrupt).is_err());
        let _ = std::fs::remove_file(mark);
    }

    /// A custom agent (Settings › Agents) starts as exactly its program and its stored arguments, through no shell:
    /// a stub program records the argv it got and the first line manut wrote (the ACP `initialize`, with files and
    /// terminal off); a conversation id goes only into the protocol, and anything else is refused before a process.
    #[cfg(unix)]
    #[test]
    fn a_custom_agent_runs_exactly_its_program_and_arguments_with_no_shell() {
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("manut-custom-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let rec = dir.join("argv.txt");
        let first = dir.join("stdin.txt");
        let stub = dir.join("bin").join("stub-agent");
        crate::test_programs::write_program(&stub, format!("#!/bin/sh\nfor a in \"$0\" \"$@\"; do printf '%s\\n' \"$a\"; done > '{}'\nread l; printf '%s\\n' \"$l\" > '{}'\nexit 0\n", rec.display(), first.display()), 0o755);
        let c = crate::custom_agents::CustomAgent { id: "stub".into(), label: "Stub".into(), program: "stub-agent".into(), args: vec!["acp".into(), "--model=x:y".into(), "a/b=c".into()], install: String::new(), registry: String::new() };
        let chats = ChatSessions::default();
        let (out, sink) = collect();
        chats.start_custom(&c, &[dir.join("bin")], &dir, None, &[], sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let argv: Vec<String> = std::fs::read_to_string(&rec).unwrap().lines().map(String::from).collect();
        assert_eq!(argv, [stub.to_string_lossy().as_ref(), "acp", "--model=x:y", "a/b=c"]);
        let init: Value = serde_json::from_str(std::fs::read_to_string(&first).unwrap().trim()).unwrap();
        assert_eq!(init["method"], "initialize");
        assert_eq!(init["params"]["clientCapabilities"], json!({"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false}));
        // a conversation continues inside the protocol only: a checked id is accepted, anything else refused first
        let (_o, sink) = collect();
        assert_eq!(chats.start_custom(&c, &[dir.join("bin")], &dir, Some("ses 1; rm"), &[], sink).unwrap_err(), "not a conversation id");
        // not found on the folders given: refused, nothing runs
        let (_o, sink) = collect();
        assert!(chats.start_custom(&c, &[dir.join("nowhere")], &dir, None, &[], sink).unwrap_err().contains("not installed"));
        // an entry that fails a check never starts, even handed in directly
        let bad = crate::custom_agents::CustomAgent { args: vec!["-c".into(), "touch x".into()], ..c.clone() };
        let (_o, sink) = collect();
        assert!(chats.start_custom(&bad, &[dir.join("bin")], &dir, None, &[], sink).is_err());
        // a custom id the file does not hold is an unknown agent
        assert_eq!(chats.start_agent("stub-not-there", &dir, None, &[], None, |_| {}).unwrap_err(), "unknown agent \"stub-not-there\"");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Item 263c: an agent tied to an ACP registry entry that no longer lists it (or that it no longer matches) is refused
    /// before a process starts and before the keychain is opened; and the values kept for an entry reach the agent's
    /// process as its environment, after the account's, and nothing else is added.
    #[cfg(unix)]
    #[test]
    fn a_registry_agent_starts_with_its_kept_values_or_not_at_all() {
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("manut-custom-env-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let ran = dir.join("ran.txt");
        let stub = dir.join("bin").join("stub-agent");
        crate::test_programs::write_program(&stub, format!("#!/bin/sh\nprintf '%s|%s|%s\\n' \"$ACME_KEY\" \"$ACCOUNT_VAR\" \"${{UNDECLARED-unset}}\" > '{}'\nexit 0\n", ran.display()), 0o755);
        let c = crate::custom_agents::CustomAgent { id: "stub".into(), label: "Stub".into(), program: "stub-agent".into(), args: vec!["acp".into()], install: String::new(), registry: "no-such-entry".into() };
        let chats = ChatSessions::default();
        let (_o, sink) = collect();
        assert_eq!(chats.start_custom(&c, &[dir.join("bin")], &dir, None, &[], sink).unwrap_err(), crate::acp_env::changed_text("Stub"));
        assert!(!ran.exists(), "the agent started without its values");
        // the values kept for its entry, as `acp_env::for_start` hands them over, are in its environment
        let kept = zeroize::Zeroizing::new(vec![("ACME_KEY".to_string(), "made-up-1".to_string())]);
        let env = with_registry_env(&[("ACCOUNT_VAR".to_string(), "acct".to_string())], kept);
        assert_eq!(*env, vec![("ACCOUNT_VAR".to_string(), "acct".to_string()), ("ACME_KEY".to_string(), "made-up-1".to_string())]);
        let (out, sink) = collect();
        chats.spawn(vec![stub.clone().into_os_string()], &dir, None, &env, Box::new(Claude::default()), sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        assert_eq!(std::fs::read_to_string(&ran).unwrap(), "made-up-1|acct|unset\n");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn an_agent_that_dies_mid_turn_ends_the_turn_with_its_stderr() {
        let c = ChatSessions::default();
        let (out, sink) = collect();
        let mut adapter: Box<dyn Adapter> = Box::new(Claude::default());
        adapter.on_input(Input::send("x")).unwrap();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), "echo 'Error: not logged in' >&2; exit 2".into()], &tmp, None, &[], adapter, sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let got = out.lock().unwrap().clone();
        assert!(got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "event") == "turn.end" && s(e, "error").contains("not logged in"))), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Exit(Some(2), e) if e.contains("not logged in"))), "{got:?}");
    }

    /// CodeRabbit's findings on merged #875: an agent that prints a value it was started with (a key kept for its registry
    /// entry) to stderr and fails never shows that value in its exit reason, on the page or in the turn's end.
    #[cfg(unix)]
    #[test]
    fn an_agents_exit_reason_never_carries_a_value_it_was_started_with() {
        let c = ChatSessions::default();
        let (out, sink) = collect();
        let mut adapter: Box<dyn Adapter> = Box::new(Claude::default());
        adapter.on_input(Input::send("x")).unwrap();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let env = [("MADE_UP_KEY".to_string(), "made-up-value-0123456789".to_string())];
        c.spawn(vec!["/bin/sh".into(), "-c".into(), "echo \"Error: bad key $MADE_UP_KEY\" >&2; exit 1".into()], &tmp, None, &env, adapter, sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let got = format!("{:?}", out.lock().unwrap());
        assert!(!got.contains("made-up-value"), "{got}");
        assert!(got.contains("Error: bad key"), "{got}");
    }

    #[cfg(unix)]
    #[test]
    fn an_agent_that_exits_cleanly_mid_turn_ends_the_turn_and_reports_code_0() {
        let c = ChatSessions::default();
        let (out, sink) = collect();
        let mut adapter: Box<dyn Adapter> = Box::new(Claude::default());
        adapter.on_input(Input::send("x")).unwrap();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), "exit 0".into()], &tmp, None, &[], adapter, sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let got = out.lock().unwrap().clone();
        assert!(got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "event") == "turn.end" && s(e, "outcome") == "ended")), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Exit(Some(0), e) if e.is_empty())), "{got:?}");
    }

    /// A temp home whose `active.json` picks `active` for claude, with that account's folder made.
    fn home_with_claude(name: &str, active: &str) -> std::path::PathBuf {
        let home = std::env::temp_dir().join(format!("manut-chat-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let root = home.join(".manut").join("accounts");
        std::fs::create_dir_all(root.join("claude").join("work")).unwrap();
        std::fs::write(root.join("active.json"), format!(r#"{{"claude":"{active}"}}"#)).unwrap();
        home
    }

    #[test]
    fn a_claude_chat_carries_the_stacked_account_home_and_this_computer_carries_none() {
        let cwd = std::env::temp_dir();
        // the argv chat_start builds for claude: the program, then the allow-list's chat arguments
        let argv: Vec<OsString> = std::iter::once(OsString::from("/x/claude")).chain(chat_args("claude").unwrap().iter().map(OsString::from)).collect();
        let envs = |cmd: &Command| -> Vec<(String, String)> {
            cmd.get_envs().filter_map(|(k, v)| Some((k.to_string_lossy().into_owned(), v?.to_string_lossy().into_owned()))).collect()
        };
        let base = envs(&command_for(&argv, &cwd, None, &[]).unwrap());

        let home = home_with_claude("stacked", "work");
        let cmd = command_for(&argv, &cwd, None, &crate::accounts::session_env(&home, "claude")).unwrap();
        let work = home.join(".manut").join("accounts").join("claude").join("work");
        assert_eq!(cmd.get_args().collect::<Vec<_>>(), argv[1..].iter().map(|a| a.as_os_str()).collect::<Vec<_>>(), "the account changes no argument");
        // the chosen account's home is the only thing added
        let added: Vec<_> = envs(&cmd).into_iter().filter(|p| !base.contains(p)).collect();
        assert_eq!(added, vec![("CLAUDE_CONFIG_DIR".to_string(), work.to_string_lossy().into_owned())]);

        let mine = home_with_claude("this-computer", "default");
        let cmd = command_for(&argv, &cwd, None, &crate::accounts::session_env(&mine, "claude")).unwrap();
        assert_eq!(envs(&cmd), base);
        assert!(!envs(&cmd).iter().any(|(k, _)| k == "CLAUDE_CONFIG_DIR"));
        let _ = (std::fs::remove_dir_all(home), std::fs::remove_dir_all(mine));
    }

    #[cfg(unix)]
    #[test]
    fn the_account_home_reaches_the_chat_program() {
        let home = home_with_claude("pipes", "work");
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let mark = tmp.join(format!("manut-chat-env-{}", std::process::id()));
        let script = format!("echo \"cfg=${{CLAUDE_CONFIG_DIR-unset}}\" > '{}'", mark.display());
        let (out, sink) = collect();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &crate::accounts::session_env(&home, "claude"), Box::new(Pi::default()), sink)
            .unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let work = home.join(".manut").join("accounts").join("claude").join("work");
        assert_eq!(std::fs::read_to_string(&mark).unwrap().trim(), format!("cfg={}", work.display()));
        let _ = (std::fs::remove_file(mark), std::fs::remove_dir_all(home));
    }

    /// Kit's dial reads a command from the session's folder, so Claude Code's shell must start every command there: a
    /// `cd` in one command must not carry to the next (item 116). A variable of the person's with the same name never wins.
    #[cfg(unix)]
    #[test]
    fn a_claude_chat_program_starts_every_command_in_the_session_folder() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let mark = tmp.join(format!("manut-chat-cwd-{}", std::process::id()));
        let script = format!("echo \"keep=${{CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR-unset}}\" > '{}'", mark.display());
        let mine = crate::providers::Stored { env: vec![crate::providers::Var { name: "CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR".into(), value: "0".into() }], ..Default::default() };
        let (out, sink) = collect();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &crate::providers::session_env("claude", &mine, &[], true), Box::new(Pi::default()), sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        assert_eq!(std::fs::read_to_string(&mark).unwrap().trim(), "keep=1");
        let _ = std::fs::remove_file(mark);
    }

    #[cfg(unix)]
    #[test]
    fn roots_name_each_running_chat_with_its_program_and_folder_and_drop_one_that_ended_or_was_closed() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (_out, sink) = collect();
        let running = c.spawn(vec!["/bin/sh".into(), "-c".into(), "trap '' HUP; sleep 69".into()], &tmp, None, &[], Box::new(Pi::default()), sink).unwrap();
        let (ended_out, ended_sink) = collect();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), "exit 0".into()], &tmp, None, &[], Box::new(Pi::default()), ended_sink).unwrap();
        assert!(wait_for(|| ended_out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        // the one that ended is not listed: its number may be someone else's by now
        let roots = c.roots();
        assert_eq!(roots.len(), 1, "{roots:?}");
        let (id, pid, folder, started) = &roots[0];
        assert!(started.is_some());
        assert_eq!(*id, running);
        assert!(*pid > 1);
        assert_eq!(folder, &tmp);
        c.close(running);
        assert!(c.roots().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn close_all_stops_every_chat() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (out, sink) = collect();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), "trap '' HUP TERM; while :; do sleep 1; done".into()], &tmp, None, &[], Box::new(Pi::default()), sink).unwrap();
        c.close_all();
        assert_eq!(c.count(), 0);
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
    }

    #[test]
    fn adjacent_deltas_merge_and_nothing_else_does() {
        let d = |t: &str| ev("delta", json!({"text": t}));
        let got = merge_deltas(vec![d("a"), d("b"), ev("thinking", json!({})), d("c"), d("d"), ev("message", json!({"id": "m", "text": "abcd"}))]);
        assert_eq!(names(&got), ["delta", "thinking", "delta", "message"]);
        assert_eq!(text_of(&got, "delta"), ["ab", "cd"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_big_send_to_an_agent_that_never_reads_blocks_nothing() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (stuck_out, stuck_sink) = collect();
        let stuck = c.spawn(vec!["/bin/sh".into(), "-c".into(), "sleep 60".into()], &tmp, None, &[], Box::new(Pi::default()), stuck_sink).unwrap();
        let (_, other_sink) = collect();
        let mark = tmp.join(format!("manut-chat-other-{}", std::process::id()));
        let script = format!("while read l; do printf '%s\\n' \"$l\" >> '{}'; done", mark.display());
        let other = c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], Box::new(Pi::default()), other_sink).unwrap();
        // 1 MB of prompts: the pipe takes about 64 KB, the rest must not hold anything up
        let started = Instant::now();
        for _ in 0..16 {
            c.input(stuck, Input::send("x".repeat(64 * 1024))).unwrap();
        }
        // A blocked send waits on a reader that sleeps for 60 s, so any bound well short of that catches it. 500 ms
        // failed at 560-860 ms on a host at load ~100 (sixteen 64 KiB prompts are framed in a debug build), so the
        // bound leaves room for a loaded machine without hiding a real block.
        assert!(started.elapsed() < Duration::from_secs(5), "input blocked: {:?}", started.elapsed());
        // other chats keep working while that one is stuck
        c.input(other, Input::send("pong")).unwrap();
        assert!(wait_for(|| std::fs::read_to_string(&mark).is_ok_and(|t| t.contains("pong")), 10), "other chat stalled");
        let t = Instant::now();
        c.close_all();
        assert!(t.elapsed() < Duration::from_secs(3), "close_all took {:?}", t.elapsed());
        assert_eq!(c.count(), 0);
        assert!(wait_for(|| stuck_out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10), "the stuck agent survived close_all");
        let _ = std::fs::remove_file(mark);
    }

    #[cfg(unix)]
    #[test]
    fn a_fast_token_stream_arrives_in_few_messages_and_split_lines_survive() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (out, sink) = collect();
        let line = r#"{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"x"}}"#;
        // 2000 one-token lines, then one line written in two halves 100 ms apart, then a last line with no LF
        let script = format!(
            "i=0; while [ $i -lt 2000 ]; do printf '%s\\n' '{line}'; i=$((i+1)); done; printf '%s' '{{\"type\":\"message_update\",'; sleep 0.1; printf '%s\\n' '\"assistantMessageEvent\":{{\"type\":\"text_delta\",\"delta\":\"ab\"}}}}'; printf '%s' '{{\"type\":\"message_update\",\"assistantMessageEvent\":{{\"type\":\"text_delta\",\"delta\":\"z\"}}}}'"
        );
        c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], Box::new(Pi::default()), sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 20));
        let got = out.lock().unwrap();
        let deltas: Vec<String> = got.iter().filter_map(|o| match o { ChatOut::Event(e) if s(e, "event") == "delta" => Some(s(e, "text")), _ => None }).collect();
        let text = deltas.concat();
        assert_eq!(text, format!("{}abz", "x".repeat(2000)));
        // one event per line would be 2002
        assert!(deltas.len() < 200, "{} delta events", deltas.len());
    }

    /// The real Claude Code and Codex, one short message each through `start_agent`: every event the chat
    /// gets (and the ones that come within 4 s after the answer) leaves no turn open and says nothing outside one.
    /// `MANUT_REAL_OUT=<dir>` keeps each agent's events as `<agent>.json` for a replay through the store.
    /// Spends one small turn per agent: `cargo test real_agents_answer_and_go_idle -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_agents_answer_and_go_idle() {
        let dir = std::env::temp_dir().join(format!("manut-real-idle-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        // OmO was the first of these until item 139, which keeps it to its own terminal
        for agent in ["claude", "codex"] {
            let c = ChatSessions::default();
            let out = Arc::new(Mutex::new(Vec::new()));
            let o = out.clone();
            let id = c.start_agent(agent, &dir, None, &[], None, move |x| o.lock().unwrap().push(x)).unwrap();
            c.input(id, Input::Send { text: "hi. reply with just the word ok".into(), images: vec![], id: String::new() }).unwrap();
            let deadline = Instant::now() + Duration::from_secs(150);
            while Instant::now() < deadline && !out.lock().unwrap().iter().any(|x| matches!(x, ChatOut::Event(e) if s(e, "event") == "turn.end")) {
                thread::sleep(Duration::from_millis(100));
            }
            // what the agent says after its turn
            thread::sleep(Duration::from_secs(4));
            let events: Vec<Event> = out.lock().unwrap().iter().filter_map(|x| match x { ChatOut::Event(e) => Some(e.clone()), _ => None }).collect();
            c.close(id);
            thread::sleep(Duration::from_millis(500));
            let mut open = false;
            for e in &events {
                match s(e, "event").as_str() {
                    "turn.start" => open = true,
                    "turn.end" => open = false,
                    "status" | "thinking" | "tool.start" | "tool.end" | "delta" | "skill" => assert!(open, "{agent}: {e} outside a turn"),
                    _ => {}
                }
            }
            let msgs: Vec<String> = events.iter().filter(|e| s(e, "event") == "message").map(|e| s(e, "text")).collect();
            let after = events.iter().skip_while(|e| s(e, "event") != "turn.end").skip(1).map(|e| s(e, "event")).collect::<Vec<_>>();
            println!("{agent}: answer {msgs:?}; {} events; after turn.end: {after:?}", events.len());
            assert!(!open, "{agent}: the turn never ended");
            assert!(msgs.iter().any(|m| m.to_lowercase().contains("ok")), "{agent}: {events:?}");
            if let Some(d) = std::env::var_os("MANUT_REAL_OUT") {
                std::fs::write(Path::new(&d).join(format!("{agent}.json")), serde_json::to_string_pretty(&events).unwrap()).unwrap();
            }
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The real attach check: a picture with a word in it and a small text file, saved and resolved exactly as a
    /// SESSIONS chat does (`session_files::save`, `Input::resolve`, the adapter's own image input; the text file
    /// named by its saved path), sent to the real agent in a temp folder. Approvals are answered `once`. Needs the
    /// agent installed and signed in: `MANUT_REAL_AGENT=codex cargo test real_agent_reads_attached_files --
    /// --ignored --nocapture` (claude, codex or omo; default claude).
    #[test]
    #[ignore]
    fn real_agent_reads_attached_files() {
        let agent = std::env::var("MANUT_REAL_AGENT").unwrap_or_else(|_| "claude".into());
        let base = std::env::temp_dir().join(format!("manut-real-attach-{agent}-{}", std::process::id()));
        let (home, dir) = (base.join("home"), base.join("proj"));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        let (home, dir) = (home.canonicalize().unwrap(), dir.canonicalize().unwrap());
        let png = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/real/word.png")).unwrap();
        let pic = session_files::save(&home, "s1", "word.png", &png).unwrap();
        let txt = session_files::save(&home, "s1", "notes.txt", b"alpha line\nthe second line is cobalt-42\ngamma line\n").unwrap();
        // what the UI sends (attach.ts wireText): the typed text, then the non-picture file by its saved path
        let text = format!(
            "1) What word is written in the attached picture? 2) What is the second line of the attached text file? Answer as: picture=<word>; line2=<line>\n\nAttached file (a copy Manut AI saved; open it with your tools):\n- {}",
            txt.display()
        );
        let mut input = Input::Send { text, images: vec![Picture::from(pic.to_string_lossy().into_owned())], id: String::new() };
        input.resolve(&home).unwrap();
        let c = Arc::new(ChatSessions::default());
        let out = Arc::new(Mutex::new(Vec::<ChatOut>::new()));
        let (o, c2, me) = (out.clone(), c.clone(), Arc::new(Mutex::new(0u32)));
        let me2 = me.clone();
        let id = c
            .start_agent(&agent, &dir, None, &[], None, move |x| {
                if let ChatOut::Event(e) = &x {
                    if s(e, "event") == "approval.request" {
                        println!("approval {} {}", s(e, "title"), s(e, "command"));
                        let (c3, rid, id) = (c2.clone(), s(e, "request_id"), *me2.lock().unwrap());
                        thread::spawn(move || {
                            let _ = c3.input(id, Input::Approve { request_id: rid, choice: "once".into() });
                        });
                    }
                }
                o.lock().unwrap().push(x);
            })
            .unwrap();
        *me.lock().unwrap() = id;
        c.input(id, input).unwrap();
        let deadline = Instant::now() + Duration::from_secs(240);
        while Instant::now() < deadline && !out.lock().unwrap().iter().any(|x| matches!(x, ChatOut::Event(e) if s(e, "event") == "turn.end")) {
            thread::sleep(Duration::from_millis(100));
        }
        let got = out.lock().unwrap().clone();
        let msgs: Vec<String> = got.iter().filter_map(|x| match x { ChatOut::Event(e) if s(e, "event") == "message" => Some(s(e, "text")), _ => None }).collect();
        println!("{agent} answered: {msgs:?}");
        c.close(id);
        thread::sleep(Duration::from_millis(500));
        let all = msgs.join(" ").to_lowercase();
        let _ = std::fs::remove_dir_all(&base);
        assert!(all.contains("marigold") && all.contains("cobalt-42"), "{got:?}");
    }

    /// The real check for a session's transcript: the agent (MANUT_REAL_AGENT, default claude) in a temp folder through
    /// manut's own start, asked for a two-file edit with its todo list; prints what the chat got (each edit's change,
    /// the todo list, the thinking text), then takes the message back with the agent's own rewind and asks whether it
    /// remembers it. Approvals for files inside the folder are answered `once`. Spends two short turns:
    /// `cargo test real_agent_shows_its_work -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_agent_shows_its_work() {
        let agent = std::env::var("MANUT_REAL_AGENT").unwrap_or_else(|_| "claude".into());
        let base = std::env::var("MANUT_REAL_DIR").map(std::path::PathBuf::from).unwrap_or_else(|_| std::env::temp_dir().join(format!("manut-real-work-{agent}-{}", std::process::id())));
        let dir = base.join("proj");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("calc.py"), "def add(a, b):\n    return a + b\n\n\ndef sub(a, b):\n    return a - b\n").unwrap();
        std::fs::write(dir.join("README.md"), "# calc\n\nTiny math helpers.\n").unwrap();
        let dir = dir.canonicalize().unwrap();
        let c = Arc::new(ChatSessions::default());
        let out = Arc::new(Mutex::new(Vec::<ChatOut>::new()));
        let (o, c2, me) = (out.clone(), c.clone(), Arc::new(Mutex::new(0u32)));
        let me2 = me.clone();
        let inside = dir.to_string_lossy().into_owned();
        let id = c
            .start_agent(&agent, &dir, None, &[], None, move |x| {
                if let ChatOut::Event(e) = &x {
                    if s(e, "event") == "approval.request" {
                        let ok = s(e, "title").contains("calc.py") || s(e, "title").contains("README.md") || s(e, "command").contains(&inside);
                        let (c3, rid, id) = (c2.clone(), s(e, "request_id"), *me2.lock().unwrap());
                        thread::spawn(move || {
                            let _ = c3.input(id, Input::Approve { request_id: rid, choice: if ok { "once".into() } else { "deny".into() } });
                        });
                    }
                }
                o.lock().unwrap().push(x);
            })
            .unwrap();
        *me.lock().unwrap() = id;
        let ends = |out: &Arc<Mutex<Vec<ChatOut>>>| out.lock().unwrap().iter().filter(|x| matches!(x, ChatOut::Event(e) if s(e, "event") == "turn.end")).count();
        let wait = |n: usize| {
            let deadline = Instant::now() + Duration::from_secs(300);
            while Instant::now() < deadline && ends(&out) < n {
                thread::sleep(Duration::from_millis(200));
            }
        };
        let text = "Make a 3-item todo list with your task tools first, then do it, updating each item as you go: in calc.py add a mul(a, b) function and give add a one-line docstring; in README.md add a line listing the functions. Think briefly first.";
        c.input(id, Input::Send { text: text.into(), images: vec![], id: "local-1".into() }).unwrap();
        wait(1);
        thread::sleep(Duration::from_millis(500));
        // the rewind, then a question about the message it took back
        let r = c.input(id, Input::Rewind);
        let deadline = Instant::now() + Duration::from_secs(60);
        while Instant::now() < deadline && !out.lock().unwrap().iter().any(|x| matches!(x, ChatOut::Event(e) if s(e, "event") == "rewound" || s(e, "event") == "session.error")) {
            thread::sleep(Duration::from_millis(200));
        }
        c.input(id, Input::Send { text: "Did I ask you for anything earlier in this conversation? Answer yes or no, then say what in five words.".into(), images: vec![], id: "local-2".into() }).unwrap();
        wait(2);
        let got: Vec<Value> = out.lock().unwrap().iter().filter_map(|x| match x { ChatOut::Event(e) => Some(e.clone()), _ => None }).collect();
        c.close(id);
        let dump = base.join("events.jsonl");
        std::fs::write(&dump, got.iter().map(|e| e.to_string() + "\n").collect::<String>()).unwrap();
        println!("rewind input: {r:?}; events: {}", dump.display());
        for e in &got {
            match s(e, "event").as_str() {
                "tool.diff" => println!("DIFF {}", e["files"]),
                "plan" => println!("PLAN {}", e["items"]),
                "rewound" | "message" | "turn.end" | "session.error" => println!("{e}"),
                _ => {}
            }
        }
        let thinking: String = got.iter().filter(|e| s(e, "event") == "thinking").map(|e| s(e, "text")).collect();
        println!("THINKING {thinking:?}");
        assert!(got.iter().any(|e| s(e, "event") == "tool.diff"), "no diff");
    }

    /// The real check: Claude Code in its chat mode in a temp folder, "reply with the word ok", through the
    /// same allow-list, adapter and pipes a session uses. Needs claude installed and signed in, and spends a
    /// tiny turn: `cargo test real_claude_chat_replies_ok -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_claude_chat_replies_ok() {
        let c = ChatSessions::default();
        let dir = std::env::temp_dir().join(format!("manut-real-chat-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = Arc::new(Mutex::new(Vec::new()));
        let o = out.clone();
        let id = c
            .start_agent("claude", &dir.canonicalize().unwrap(), None, &[], None, move |x| {
                if let ChatOut::Event(e) = &x {
                    if s(e, "event") != "session.models" {
                        println!("event {e}");
                    }
                } else {
                    println!("{x:?}");
                }
                o.lock().unwrap().push(x);
            })
            .unwrap();
        c.input(id, Input::send("reply with the word ok")).unwrap();
        let deadline = Instant::now() + Duration::from_secs(120);
        while Instant::now() < deadline && !out.lock().unwrap().iter().any(|x| matches!(x, ChatOut::Event(e) if s(e, "event") == "turn.end")) {
            thread::sleep(Duration::from_millis(100));
        }
        let got = out.lock().unwrap().clone();
        let msg: Vec<String> = got.iter().filter_map(|x| match x { ChatOut::Event(e) if s(e, "event") == "message" => Some(s(e, "text")), _ => None }).collect();
        println!("bubble: {msg:?}");
        assert!(msg.iter().any(|m| m.to_lowercase().contains("ok")), "{got:?}");
        c.close(id);
        thread::sleep(Duration::from_millis(500));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn real_claude_4_stop_mid_command_withdraws_the_card_and_ends_interrupted() {
        let mut c = claude_up();
        let lines = real("claude-4-stop.jsonl");
        // the recording first finishes the resume turn, then the person asks for a slow command
        let second = lines.iter().rposition(|l| l.contains("\"subtype\":\"init\"")).unwrap();
        c.on_input(Input::send("which file")).unwrap();
        run(&mut c, &lines[..second]);
        c.on_input(Input::send("sleep")).unwrap();
        let st = run(&mut c, &lines[second..]);
        let card = of(&st.events, "approval.request")[0].clone();
        assert!(s(&card, "command").starts_with("python3 -c"), "{card}");
        // Stop while the card is open: Claude Code withdraws it (control_cancel_request), the card closes
        let stop = written(&c.on_input(Input::Interrupt).unwrap())[0].clone();
        assert_eq!(stop["request"]["subtype"], "interrupt");
        let rest = run(&mut c, &real("claude-4-stopped.jsonl"));
        assert_eq!(of(&rest.events, "prompt.expired")[0]["request_id"], card["request_id"]);
        assert_eq!(ends(&rest.events), [("interrupted".into(), "".into())]);
        assert!(!c.in_turn());
        // the next message starts a new turn
        assert_eq!(names(&c.on_input(Input::send("again")).unwrap().events), ["turn.start"]);
    }

    /// H4: the QA's `old-omo` stub (an old OmO that ignores `--mode rpc`, draws its terminal UI and waits). The start
    /// deadline ends the session with the plain reason, the message sent meanwhile ends with it, nothing stays
    /// Working, and the program (and what it started) is stopped.
    #[cfg(unix)]
    #[test]
    fn a_program_that_never_answers_in_chat_mode_ends_with_the_reason() {
        let mut c = ChatSessions::default();
        c.start_deadline = Some(Duration::from_millis(600));
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (out, sink) = collect();
        let script = "trap '' HUP; printf '\\033[?1049h\\033[2J omo 3.0 interactive  (press q)\\n'; sleep 30 & cat >/dev/null; wait";
        let id = c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], Box::new(Pi::new("/w", "OmO")), sink).unwrap();
        c.input(id, Input::send("hi")).unwrap();
        let started = Instant::now();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10), "still Working");
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        let got = out.lock().unwrap().clone();
        let why = "OmO did not answer in chat mode; it may be an old version: update it, then Restart.";
        assert!(got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "event") == "session.error" && s(e, "kind") == "no_chat_mode" && s(e, "message") == why)), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "event") == "turn.end" && s(e, "outcome") == "error" && s(e, "error") == why)), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Exit(_, e) if e == why)), "{got:?}");
    }

    /// H4: a slow but healthy start is not cut: an agent whose first protocol line comes after a while (within the
    /// deadline) keeps its session and answers.
    #[cfg(unix)]
    #[test]
    fn a_slow_start_within_the_deadline_still_works() {
        let mut c = ChatSessions::default();
        c.start_deadline = Some(Duration::from_millis(1500));
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (out, sink) = collect();
        let script = r#"sleep 0.8; printf '{"id":"manut-1","type":"response","command":"get_state","success":true,"data":{"model":{"name":"M"},"sessionId":"slow"}}\n'; sleep 1.5; printf '{"type":"agent_start"}\n{"type":"agent_end"}\n'; sleep 0.2"#;
        let mut a: Box<dyn Adapter> = Box::new(Pi::new("/w", "pi"));
        a.on_input(Input::send("hi")).unwrap();
        c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], a, sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let got = out.lock().unwrap().clone();
        assert!(!got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "kind") == "no_chat_mode")), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "event") == "turn.end" && s(e, "outcome") == "done")), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Exit(Some(0), e) if e.is_empty())), "{got:?}");
    }

    /// H4: the QA's `old-pi` stub (exits at once with `error: unknown option '--mode'`): the same plain reason, not
    /// the raw flag error.
    #[cfg(unix)]
    #[test]
    fn an_old_version_that_refuses_the_chat_mode_flag_says_so_plainly() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let (out, sink) = collect();
        let script = "echo \"error: unknown option '--mode'\" >&2; echo 'Usage: pi [options] [message]' >&2; exit 1";
        c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], Box::new(Pi::new("/w", "pi")), sink).unwrap();
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        let got = out.lock().unwrap().clone();
        let why = "pi did not answer in chat mode; it may be an old version: update it, then Restart.";
        assert!(got.iter().any(|o| matches!(o, ChatOut::Event(e) if s(e, "kind") == "no_chat_mode")), "{got:?}");
        assert!(got.iter().any(|o| matches!(o, ChatOut::Exit(Some(1), e) if e == why)), "{got:?}");
        // a program that did speak its protocol keeps its own reason (a login, a crash)
        assert!(refused_chat_mode("error: unknown option '--mode'") && refused_chat_mode("error: unexpected argument 'app-server' found"));
        assert!(!refused_chat_mode("Error: not logged in"));
    }

    /// H12: closing a chat stops what its program started too (Unix: the process group; Windows: the Job Object
    /// that holds `cmd.exe` and the `node.exe` behind an npm shim). Here a child that ignores hang-up and outlives
    /// its parent stands in for node behind cmd.exe.
    #[cfg(unix)]
    #[test]
    fn closing_a_chat_stops_the_processes_its_program_started() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        let mark = tmp.join(format!("manut-chat-tree-{}", std::process::id()));
        let (out, sink) = collect();
        // the grandchild writes its pid, ignores HUP and TERM, and lives on alone once the shell above it is gone
        let script = format!("sh -c 'trap \"\" HUP TERM; echo $$ > \"{}\"; while :; do sleep 1; done' & printf '{{\"type\":\"agent_start\"}}\\n'; wait", mark.display());
        let id = c.spawn(vec!["/bin/sh".into(), "-c".into(), script.into()], &tmp, None, &[], Box::new(Pi::new("/w", "pi")), sink).unwrap();
        assert!(wait_for(|| std::fs::read_to_string(&mark).is_ok_and(|t| !t.trim().is_empty()), 10));
        let pid: i32 = std::fs::read_to_string(&mark).unwrap().trim().parse().unwrap();
        c.close(id);
        assert!(wait_for(|| out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))), 10));
        assert!(wait_for(|| unsafe { libc::kill(pid, 0) } != 0, 10), "pid {pid} kept running after close");
        let _ = std::fs::remove_file(mark);
    }

    /// H12 on Windows (runs on the Windows CI job only): a chat started through `cmd.exe /c` — as an npm `.cmd` shim
    /// is — whose child outlives cmd.exe; closing the chat ends that child too.
    #[cfg(windows)]
    #[test]
    fn closing_a_chat_stops_the_node_behind_a_cmd_shim() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir();
        let mark = tmp.join(format!("manut-chat-tree-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&mark);
        let (out, sink) = {
            let out = Arc::new(Mutex::new(Vec::new()));
            let o = out.clone();
            (out, move |x| o.lock().unwrap().push(x))
        };
        // cmd.exe starts a PowerShell that writes its own pid and sleeps; cmd.exe itself waits on it, as on node
        let ps = format!("$PID | Out-File -Encoding ascii '{}'; Start-Sleep -Seconds 120", mark.display());
        let argv: Vec<OsString> = vec!["cmd.exe".into(), "/c".into(), "powershell".into(), "-NoProfile".into(), "-Command".into(), ps.into()];
        let id = c.spawn(argv, &tmp, None, &[], Box::new(Pi::new("/w", "pi")), sink).unwrap();
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline && !std::fs::read_to_string(&mark).is_ok_and(|t| !t.trim().is_empty()) {
            thread::sleep(Duration::from_millis(100));
        }
        let pid: u32 = std::fs::read_to_string(&mark).unwrap().trim().parse().unwrap();
        c.close(id);
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline && !out.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))) {
            thread::sleep(Duration::from_millis(50));
        }
        let alive = || {
            let o = Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH"]).output().unwrap();
            String::from_utf8_lossy(&o.stdout).contains(&pid.to_string())
        };
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline && alive() {
            thread::sleep(Duration::from_millis(100));
        }
        assert!(!alive(), "the process behind cmd.exe (pid {pid}) kept running after close");
        let _ = std::fs::remove_file(mark);
    }

    #[test]
    fn codex_resume_takes_only_a_thread_uuid() {
        let c = ChatSessions::default();
        let tmp = std::env::temp_dir();
        for bad in ["x", "--yolo", "01a1c3b9-4b7f-7542-900c-c5f4dc80eef", "../01a1c3b9-4b7f-7542-900c-c5f4dc80eefa"] {
            assert!(c.start_agent("codex", &tmp, Some(bad), &[], None, |_| {}).is_err(), "{bad}");
        }
        assert!(c.start_agent("pi", &tmp, Some("01a1c3b9-4b7f-7542-900c-c5f4dc80eefa"), &[], None, |_| {}).is_err());
        assert_eq!(c.count(), 0);
    }

    #[test]
    fn claude_thinking_text_is_kept_and_a_marker_without_text_stays_empty() {
        // claude-12-thinking: Claude Code 2.1.322 (fable) streams its thinking as text deltas
        let mut c = claude_up();
        c.on_input(Input::send("go")).unwrap();
        let st = run(&mut c, &real("claude-12-thinking.jsonl"));
        let text: String = of_kind(&st.events, "thinking").iter().map(|e| s(e, "text")).collect();
        assert!(text.starts_with("No todo tool is available, so I'll track the three steps inline"), "{text}");
        // claude-3-edit: an older recording with the thinking text stripped; the events say only that it thinks
        let mut c = claude_up();
        c.on_input(Input::send("go")).unwrap();
        let st = run(&mut c, &real("claude-3-edit.jsonl"));
        let t = of_kind(&st.events, "thinking");
        assert!(!t.is_empty() && t.iter().all(|e| e.get("text").is_none()));
        // joined in delivery like answer text, never across kinds
        let got = merge_deltas(vec![thinking_event("a"), thinking_event("b"), ev("delta", json!({"text": "c"})), thinking_event("d")]);
        assert_eq!(got, vec![thinking_event("ab"), ev("delta", json!({"text": "c"})), thinking_event("d")]);
    }

    #[test]
    fn a_suggested_next_message_is_asked_for_only_of_claude_code_and_only_when_turned_on() {
        // item 76: Claude Code's own `--prompt-suggestions`; no other agent offers a way, so none is passed one
        assert_eq!(suggest_args("claude", true), ["--prompt-suggestions", "true"]);
        assert!(suggest_args("claude", false).is_empty());
        for other in ["codex", "pi", "omp", "omo", "opencode", "cursor", "dsh", "grok"] {
            assert!(suggest_args(other, true).is_empty(), "{other}");
        }
        // the fixed chat arguments are untouched: the setting adds, never replaces
        assert!(!chat_args("claude").unwrap().contains(&"--prompt-suggestions"));
    }

    #[test]
    fn item_221l_lane_turn_id_validation_and_target_refusals() {
        use crate::session_core::lane_commands::LaneReceipt;
        use crate::session_core::turns::{lane_row_id, ROW_ID_MAX};
        let valid = lane_row_id("lane-s153-0123456789abcdef", 1);
        assert!(is_lane_turn_id(&valid));
        assert!(is_lane_turn_id(&lane_row_id("lane-s153-0123456789abcdef", u64::MAX)));
        let max_plus_one = format!("cl-0123456789abcdef-{}", u64::MAX as u128 + 1);
        let too_long = format!("cl-0123456789abcdef-{}", "9".repeat(ROW_ID_MAX));
        for bad in [
            "",
            "cl-0123456789abcdef-0",
            "cl-0123456789abcdef-01",
            "cl-0123456789abcdef-+1",
            "cl-0123456789abcdef-1-a",
            "cl-0123456789ABCDEF-1",
            "cl-0123456789abcde-1",
            "cl-0123456789abcdef0-1",
            "ct-0123456789abcdef-1",
            "cl-0123456789abcdef-1\n",
            &max_plus_one,
            &too_long,
        ] {
            assert!(!is_lane_turn_id(bad), "should reject {bad:?}");
        }
        let c = ChatSessions::default();
        assert_eq!(c.lane_stop_target("s1", None, None, &|| true), LaneReceipt::refused("invalid"));
        assert_eq!(c.lane_stop_target("s1", Some(1), Some(&valid), &|| true), LaneReceipt::refused("invalid"));
        assert_eq!(c.lane_stop_target("s1", None, Some("ct-0123456789abcdef-1"), &|| true), LaneReceipt::refused("invalid"));
        assert_eq!(c.lane_stop_target("s1", None, Some(&valid), &|| true), LaneReceipt::refused("gone"));
    }

    /// Item 219b: core-owned steer queue drains the head held message automatically when a turn ends while no page is attached,
    /// journals `user.message`, records it for replay, enforces #1122 `TurnEnded` atomically when idle, and respects #1180 sign-out.
    #[cfg(unix)]
    #[test]
    fn item_219b_core_steer_queue_drains_across_reload_and_enforces_1122_and_1180() {
        use crate::providers::{Stored, Var};
        use crate::session_core::journal::Journal;
        use crate::session_core::steer_queue::{QueueChoice, QueueHoldResult, QueuePickOutcome};
        let base = std::env::temp_dir().join(format!("manut-steer-queue-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };

        let c = ChatSessions::new();
        let journal = Arc::new(Journal::with_bounds(
            None,
            crate::session_core::journal::SESSION_MEMORY,
            crate::session_core::journal::TOTAL_MEMORY,
            crate::session_core::journal::SESSION_FILE,
        ));
        c.set_journal(journal.clone());

        type Seen = Arc<Mutex<Vec<Event>>>;
        let seen: Seen = Arc::default();
        let s2 = seen.clone();
        let id = c.start_recorded_mine("claude", &project, "s51", &mine, super::adopt::CHAT_RECORD, move |o| {
            if let ChatOut::Event(e) = o {
                s2.lock().unwrap().push(e);
            }
        }).unwrap();

        // Start a turn that pauses on an ask, hold two messages in the core steer queue, then detach the page (reload).
        c.input(id, Input::Send { text: "write note.txt".into(), images: vec![], id: "local-1".into() }).unwrap();
        assert!(wait_for(|| seen.lock().unwrap().iter().any(|e| s(e, "event") == "approval.request"), 10));
        let rid = seen.lock().unwrap().iter().find(|e| s(e, "event") == "approval.request").map(|e| s(e, "request_id")).unwrap();
        assert_eq!(c.queue_hold("s51", "local-2", "please fill 2 now".into(), vec![]), QueueHoldResult::Held { id: "local-2".into() });
        assert_eq!(c.queue_hold("s51", "local-3", "please fill 1 next".into(), vec![]), QueueHoldResult::Held { id: "local-3".into() });

        // Detach page (simulating reload) and approve the ask so turn 1 ends while no page listens.
        c.detach_pages();
        c.input(id, Input::Approve { request_id: rid, choice: "once".into() }).unwrap();

        // Core auto-drains `local-2` ("please fill 2 now") on turn 1 end, runs turn 2, and drains `local-3` on turn 2 end.
        assert!(wait_for(|| std::fs::read_to_string(&note).unwrap_or_default().contains("ended turn 3"), 15));
        assert!(wait_for(|| !c.turns.is_busy(id) && c.queue_list("s51").is_empty(), 10));

        // Adopting page sees the away-drained `user.message` bubbles in replay and the journal holds all three sends.
        let adopted: Seen = Arc::default();
        let a2 = adopted.clone();
        c.adopt(id, "s51", move |o| {
            if let ChatOut::Event(e) = o {
                a2.lock().unwrap().push(e);
            }
        }).unwrap();
        let replayed_users: Vec<String> = adopted.lock().unwrap().iter().filter(|e| s(e, "event") == "user.message").map(|e| s(e, "id")).collect();
        assert_eq!(replayed_users, vec!["local-2", "local-3"]);
        let journal_users: Vec<String> = journal.read("s51", None, 64 * 1024).unwrap().entries.into_iter().filter(|e| s(&e.event, "event") == "user.message").map(|e| s(&e.event, "id")).collect();
        assert_eq!(journal_users, vec!["local-1", "local-2", "local-3"]);

        // #1122 atomic check: holding a message when no turn is running and picking `now` or `steer` returns `TurnEnded` without sending.
        assert_eq!(c.queue_hold("s51", "local-4", "late click".into(), vec![]), QueueHoldResult::Held { id: "local-4".into() });
        assert_eq!(
            c.queue_pick(id, "s51", "local-4", QueueChoice::Now, true).unwrap(),
            QueuePickOutcome::TurnEnded { text: "late click".into() }
        );
        assert!(!std::fs::read_to_string(&note).unwrap().contains("late click"));

        // #1180 deliberate sign-out clears waiting messages and emits `message.dropped`.
        assert_eq!(c.queue_hold("s51", "local-5", "private words".into(), vec![]), QueueHoldResult::Held { id: "local-5".into() });
        c.queue_clear();
        assert!(c.queue_list("s51").is_empty());
        assert!(adopted.lock().unwrap().iter().any(|e| s(e, "event") == "message.dropped" && s(e, "id") == "local-5"));

        c.close(id);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Item 218b: continuing chats saved in `~/.manut/sessions.json` start detached before the page draws, appear in `list()`,
    /// adopt cleanly on first load, and never start while `manual_hold` is set or when excluded by `reset_keeping`.
    #[cfg(unix)]
    #[test]
    fn item_218b_core_starts_continuing_chats_detached_at_boot_and_respects_hold() {
        use crate::providers::{Stored, Var};
        use crate::session_core::table::{SessionCommand, Table};
        let base = std::env::temp_dir().join(format!("manut-boot-continue-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("tmp")).unwrap();
        std::fs::create_dir_all(base.join("project")).unwrap();
        let dir = base.canonicalize().unwrap();
        let project = dir.join("project");
        let prog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/standin-claude.sh").canonicalize().unwrap();
        let note = dir.join("agent.note");
        let var = |name: &str, value: &Path| Var { name: name.into(), value: value.to_string_lossy().into_owned() };
        let mine = Stored { path: prog.to_string_lossy().into_owned(), env: vec![var("STANDIN_CLAUDE_NOTE", &note), var("TMPDIR", &dir.join("tmp"))], ..Stored::default() };

        let table = Table::open(dir.join("sessions.json"));
        table.apply(10, SessionCommand::Upsert {
            record: json!({
                "id": "s61",
                "agent": "claude",
                "cwd": project.to_string_lossy(),
                "startedAt": 1,
                "view": "chat",
                "running": true,
                "agentSession": "11111111-2222-4333-8444-555555555555",
                "mode": "bypassPermissions"
            }),
        }).unwrap();
        // Durable hold prevents any boot pre-start
        table.apply(11, SessionCommand::SetHold { hold: true }).unwrap();
        let c_held = ChatSessions::new();
        assert!(c_held.begin_boot_restore(&table).is_empty());

        // Clearing hold lets boot pre-start spawn s61 detached, wait cleanly in list(), and adopt once
        table.apply(12, SessionCommand::SetHold { hold: false }).unwrap();
        let c = ChatSessions::new();
        let to_start = c.begin_boot_restore(&table);
        assert_eq!(to_start.len(), 1);
        assert_eq!(to_start[0].mode, None, "bypassPermissions stripped on boot continuation");
        let c_bg = c.clone();
        let mine_bg = mine.clone();
        let handle = thread::spawn(move || c_bg.restore_continuing_with(to_start, None, |_| mine_bg.clone()));

        // `list()` waits for the boot restore thread and returns s61 ready to adopt
        let listed = c.list();
        handle.join().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!((listed[0].session.as_str(), listed[0].agent.as_str()), ("s61", "claude"));

        let seen: Arc<Mutex<Vec<Event>>> = Arc::default();
        let s2 = seen.clone();
        c.adopt(listed[0].id, "s61", move |o| {
            if let ChatOut::Event(e) = o {
                s2.lock().unwrap().push(e);
            }
        }).unwrap();
        assert!(seen.lock().unwrap().iter().any(|e| s(e, "event") == "session.kept" && e["local"] == true));
        assert!(c.list().is_empty(), "adopted chat is no longer listed as unattached");
        c.close(listed[0].id);
        let _ = std::fs::remove_dir_all(&base);
    }
}
