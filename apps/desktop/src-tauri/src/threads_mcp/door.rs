//! The shell's side of item 103 (`docs/mcp-threads.md`): one socket the relays reach, who is calling read from the kernel,
//! each program's run and whether the person let it in, and each call handed to the page, which shows the card and acts.
//!
//! The door decides who may ask, never what happens to a chat: the chats, item 97's text, the sessions store's `route` and
//! `startOpenedLane` are the page's (103b to 103d). It refuses, before the page hears anything:
//!
//! - **M1**: everything while the switch is off.
//! - **M3**: a caller that does not run this app's own program, read through its audit token before and after the walks up
//!   its parents (`computer::hub`'s rule 2, through the same [`Peers`]). A program that speaks to the socket itself, or ran
//!   another program meanwhile, is refused.
//! - **M5**: a relay whose parents reach this app's own process: a chat, lane, terminal or Buddy's chat the app started would
//!   get this server through the person's user-wide MCP settings (item 72), and 102k's Kit may reach is the road between the
//!   app's own chats. A chain ending at launchd without a known app, or one that cannot be followed, is refused too.
//! - **M6**: a program the person said No to, for the rest of its run, and every call of a program whose let-in card waits.
//! - **M10**: a second call while one of the same program waits, and more than [`PER_MINUTE`] calls a minute.
//!
//! **M4**: the program on a card is named by the kernel: the relay's first parent that is not a shell or `env`, by its
//! `.app` bundle's name and its whole path. What the program calls itself in `initialize` is only `calls_itself`.
//!
//! **M11**: a call waits at most [`WAIT`] for the person; a call whose relay closed its connection first (the program gave up)
//! is closed at once. Either way the page hears `gone` and the card closes, and a late reply finds nothing to answer.
//!
//! **After main's page starts again** (item 163n): a call whose card was on the page that went is answered at once, and never handed
//! again. Its program is told that whether it was carried out is not known ([`UNKNOWN_IF_DONE`]), since the old page may have acted
//! before its answer could come back; a let-in card lost so leaves the program's own call never handed, which is [`NO_WINDOW`].
//!
//! **M13**: no refusal holds anything of the call, and nothing here logs a call.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

use super::relay::{LIST, OPEN, READ, SEND};
use crate::computer::hub::{private_dir, Caller, Peers, CHAIN};

/// The longest a call waits for the person before its card closes.
pub const WAIT: Duration = Duration::from_secs(10 * 60);

/// The most calls one program may make in a minute; more are refused.
pub const PER_MINUTE: usize = 30;

/// The page's card for a program the person has not let in yet: a call with this tool and no arguments.
pub const LET_IN: &str = "let_in";

/// The longest call line read: a message of 30,000 characters fits many times over.
const LINE_BYTES: u64 = 1 << 20;

/// The longest reply the page may give: item 97's text is capped far below it.
pub const REPLY_CHARS: usize = 200_000;

/// The programs passed over when naming the program that started a relay: a program starts its server through one of
/// these as often as directly, and the person knows the program, not its shell.
const SHELLS: [&str; 10] = ["sh", "bash", "zsh", "dash", "fish", "ksh", "csh", "tcsh", "env", "login"];

/// The longest a program's own name for itself is shown.
const CALLS_ITSELF_CHARS: usize = 80;

pub const OFF: &str = "Turned off in Manut AI, in Settings, MCP and Skills, Other programs. Nothing was done.";
pub const NOT_OURS: &str = "Manut AI answers only its own relay, started as manut --threads-mcp. Nothing was done.";
pub const INSIDE: &str = "Chats in Manut AI reach other chats through Kit may reach, not through this server. Nothing was done.";
pub const OUTSIDE_ANY_APP: &str = "A program started outside any app cannot reach chats through this server. Nothing was done.";
pub const REFUSED_RUN: &str = "The person did not let this program reach their chats while it runs. Nothing was done.";
pub const ONE_AT_A_TIME: &str = "One ask at a time: the person has not answered the last one. Nothing was done.";
pub const TOO_MANY: &str = "Too many calls in the last minute. Nothing was done; wait a minute.";
pub const NO_WINDOW: &str = "Manut AI's window is not ready to show the person a card. Nothing was done.";
/// A call whose card was on a page of main that started again (a reload, or a crash WebKit loaded again) before its answer came back
/// (item 163n, the lead's review): the old page may have carried it out, a message the person pressed Send on included, so saying
/// nothing was done would have a program that tries again send it twice.
pub const UNKNOWN_IF_DONE: &str =
    "Manut AI's window started again before the person's answer came back, so it is not known whether this was done. Check, for example with read_chat, before you try it again.";
pub const GONE: &str = "The call was given up before the person answered. Nothing was done.";
pub const TIMED_OUT: &str = "The person did not answer within ten minutes, so the card was closed. Nothing was done.";
pub const UNREADABLE: &str = "That call could not be read. Nothing was done.";
pub const UNKNOWN_PROGRAM: &str = "An unknown program";

/// The program a card names.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Program {
    /// From the kernel: the bundle's name, or the program file's name.
    pub name: String,
    /// The program file's whole path, from the kernel; empty when none was found.
    pub path: String,
    /// What the program called itself in `initialize`: its own words, shown only as such.
    pub calls_itself: Option<String>,
}

/// One call handed to the page.
#[derive(Clone, Debug, Serialize)]
pub struct Call {
    pub id: String,
    /// One of the relay's four tools, or [`LET_IN`].
    pub tool: String,
    pub args: Value,
    pub program: Program,
}

/// The page's answer to a call: the text the program hears, and whether it is a refusal. For [`LET_IN`], `error: false`
/// is the person's Let in and `true` their No.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reply {
    pub text: String,
    pub error: bool,
}

/// What the door asks of the page, behind one interface so the tests use a stand-in.
pub trait Page: Send + Sync {
    /// Hands `call` to the page, which shows its card: the number of the page's channel it went on (the page counts the channels it is
    /// given, item 163n), or None when no page listens (the window is not ready).
    fn call(&self, call: &Call) -> Option<u64>;
    /// The call `id` is gone: its program gave up, or the person did not answer in time. Its card closes.
    fn gone(&self, id: &str);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    /// The person has not let this run in yet.
    New,
    In,
    /// The person said No: refused for the rest of the run.
    Out,
}

/// One run of one program: its relay, as the kernel named it when it connected.
struct Run {
    caller: Caller,
    state: State,
    /// A call of this run waits on the page.
    busy: bool,
    recent: VecDeque<Instant>,
}

enum Asked {
    Answered(Reply),
    Closed(&'static str),
    /// The page that was handed the call is gone, and its answer never came (item 163n, `page_left`): whether that page acted on it is
    /// not known. What the program is told depends on the call: see [`Door::answer`].
    Left,
}

/// A call handed to the page that waits for its answer: where the answer goes, and the page's channel it went on, once the page has
/// said which (item 163n).
struct Waiting {
    tx: mpsc::Sender<Asked>,
    on: Option<u64>,
}

/// The calls that wait on the page, and the newest of the page's channels known to be gone (item 163n): a call that went on it, or on
/// an older one, was shown by a page that is no more, and its answer cannot come.
#[derive(Default)]
struct Pending {
    waiting: HashMap<String, Waiting>,
    gone_through: Option<u64>,
}

pub struct Door {
    peers: Arc<dyn Peers>,
    page: Arc<dyn Page>,
    on: Box<dyn Fn() -> bool + Send + Sync>,
    own_pid: i32,
    wait: Duration,
    runs: Mutex<Vec<Run>>,
    pending: Mutex<Pending>,
    next: AtomicU64,
    socket: PathBuf,
}

/// Clears a run's busy mark when its call ends, however it ends.
struct Busy<'a> {
    door: &'a Door,
    caller: Caller,
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        if let Some(r) = self.door.runs.lock().unwrap().iter_mut().find(|r| r.caller == self.caller) {
            r.busy = false;
        }
    }
}

/// `t` as a card may show it: no invisible formatting or control characters, trimmed, cut to `n` characters.
fn shown(t: &str, n: usize) -> String {
    let t: String = crate::computer::room::clean(t).chars().filter(|c| !c.is_control()).collect();
    t.trim().chars().take(n).collect()
}

/// The name a person knows a program file by: its outermost `.app` bundle's name (Cursor's helper inside `Cursor.app` is
/// Cursor), else the file's name.
pub fn named(p: &Path) -> String {
    for c in p.components() {
        if let Some(n) = c.as_os_str().to_str().and_then(|s| s.strip_suffix(".app")).filter(|n| !n.is_empty()) {
            return shown(n, CALLS_ITSELF_CHARS);
        }
    }
    p.file_name().map(|f| shown(&f.to_string_lossy(), CALLS_ITSELF_CHARS)).filter(|n| !n.is_empty()).unwrap_or_else(|| UNKNOWN_PROGRAM.into())
}

/// Whether a connection's other end is still open: a closed one reads as an end of file at once. The relay writes one
/// line and nothing more, so anything readable is not a close.
#[cfg(unix)]
fn still_open(s: &std::os::unix::net::UnixStream) -> bool {
    use std::os::unix::io::AsRawFd;
    let mut b = 0u8;
    let n = unsafe { libc::recv(s.as_raw_fd(), &mut b as *mut u8 as *mut libc::c_void, 1, libc::MSG_PEEK | libc::MSG_DONTWAIT) };
    if n >= 0 {
        return n > 0;
    }
    let e = std::io::Error::last_os_error().raw_os_error();
    e == Some(libc::EAGAIN) || e == Some(libc::EWOULDBLOCK) || e == Some(libc::EINTR)
}

impl Door {
    /// The door in `dir` (`~/.manut/threads`), asking `peers` who calls and `page` to show cards, open only while `on`
    /// says so, with `own_pid` this app's process and `wait` how long a call waits for the person.
    pub fn new(dir: &Path, peers: Arc<dyn Peers>, page: Arc<dyn Page>, on: Box<dyn Fn() -> bool + Send + Sync>, own_pid: i32, wait: Duration) -> Result<Door, String> {
        private_dir(dir)?;
        Ok(Door {
            peers,
            page,
            on,
            own_pid,
            wait,
            runs: Mutex::new(Vec::new()),
            pending: Mutex::new(Pending::default()),
            next: AtomicU64::new(1),
            socket: super::socket_in(dir),
        })
    }

    /// Listens on the socket, one thread per call. The app runs once per user, so a socket file left by an earlier run is
    /// replaced; the file is this user's alone, inside a folder that is too.
    #[cfg(unix)]
    pub fn listen(self: &Arc<Self>) -> Result<(), String> {
        use std::os::unix::fs::PermissionsExt;
        if self.socket.is_symlink() || self.socket.exists() {
            std::fs::remove_file(&self.socket).map_err(|e| format!("could not clear the old socket: {e}"))?;
        }
        let l = std::os::unix::net::UnixListener::bind(&self.socket).map_err(|e| format!("could not open the threads socket: {e}"))?;
        std::fs::set_permissions(&self.socket, std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
        let door = self.clone();
        std::thread::Builder::new()
            .name("threads-mcp".into())
            .spawn(move || {
                for s in l.incoming().flatten() {
                    let door = door.clone();
                    let _ = std::thread::Builder::new().name("threads-mcp-call".into()).spawn(move || door.serve(s));
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[cfg(unix)]
    fn serve(&self, s: std::os::unix::net::UnixStream) {
        // who connected, read from the kernel before anything the caller wrote is read
        #[cfg(target_os = "macos")]
        let caller = crate::computer::hub::system::caller_of(&s);
        #[cfg(not(target_os = "macos"))]
        let caller: Option<Caller> = None;
        let mut line = String::new();
        let Ok(r) = s.try_clone() else { return };
        if BufReader::new(r.take(LINE_BYTES)).read_line(&mut line).is_err() {
            return;
        }
        let answer = self.answer(&line, caller.as_ref(), &|| still_open(&s));
        let mut s = s;
        let _ = s.write_all(answer.as_bytes()).and_then(|_| s.write_all(b"\n"));
    }

    /// Whether `caller` runs this app's own program, read through its audit token now.
    fn ours(&self, caller: &Caller) -> bool {
        let Some(own) = self.peers.own_program() else { return false };
        self.peers.program(caller).is_some_and(|p| p == own)
    }

    /// A detached relay cannot prove it came from outside this app. Require an app ancestor and keep walking for M5.
    fn ancestry(&self, pid: i32) -> Result<(), &'static str> {
        let mut at = pid;
        let mut app = false;
        let mut seen = Vec::new();
        for _ in 0..CHAIN {
            match self.peers.parent(at) {
                Some(up) if up == self.own_pid => return Err(INSIDE),
                Some(1) => return if app { Ok(()) } else { Err(OUTSIDE_ANY_APP) },
                Some(up) if up > 1 && up != at && !seen.contains(&up) => {
                    let Some(path) = self.peers.pid_program(up) else { return Err(OUTSIDE_ANY_APP) };
                    app |= path.components().any(|c| c.as_os_str().to_str().is_some_and(|s| s.ends_with(".app") && s.len() > 4));
                    seen.push(at);
                    at = up;
                }
                _ => return Err(OUTSIDE_ANY_APP),
            }
        }
        Err(OUTSIDE_ANY_APP)
    }

    /// The program that started `caller`'s relay, and what it called itself (`client`, from the relay).
    fn program(&self, caller: &Caller, client: Option<&Value>) -> Program {
        let calls_itself = client.and_then(|c| {
            let name = c.get("name").and_then(Value::as_str).unwrap_or("");
            let version = c.get("version").and_then(Value::as_str).unwrap_or("");
            let t = shown(&format!("{name} {version}"), CALLS_ITSELF_CHARS);
            (!t.is_empty()).then_some(t)
        });
        let mut at = caller.pid;
        for _ in 0..CHAIN {
            let Some(up) = self.peers.parent(at).filter(|up| *up > 1 && *up != at) else { break };
            if let Some(p) = self.peers.pid_program(up) {
                let file = p.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
                if !SHELLS.contains(&file.as_str()) {
                    return Program { name: named(&p), path: shown(&p.to_string_lossy(), 4096), calls_itself };
                }
            }
            at = up;
        }
        Program { name: UNKNOWN_PROGRAM.into(), path: String::new(), calls_itself }
    }

    /// Takes a call of `caller`'s run: its state, after forgetting runs that ended, refusing a run the person said No to,
    /// one that is busy or one past the limit. The run is marked busy until the returned guard drops.
    fn enter(&self, caller: &Caller) -> Result<(State, Busy<'_>), &'static str> {
        let mut runs = self.runs.lock().unwrap();
        // a run whose relay ended or ran another program names nothing any more: forget it
        runs.retain(|r| self.peers.program(&r.caller).is_some());
        let i = match runs.iter().position(|r| r.caller == *caller) {
            Some(i) => i,
            None => {
                runs.push(Run { caller: *caller, state: State::New, busy: false, recent: VecDeque::new() });
                runs.len() - 1
            }
        };
        let run = &mut runs[i];
        if run.state == State::Out {
            return Err(REFUSED_RUN);
        }
        if run.busy {
            return Err(ONE_AT_A_TIME);
        }
        let now = Instant::now();
        while run.recent.front().is_some_and(|t| now.duration_since(*t) >= Duration::from_secs(60)) {
            run.recent.pop_front();
        }
        if run.recent.len() >= PER_MINUTE {
            return Err(TOO_MANY);
        }
        run.recent.push_back(now);
        run.busy = true;
        Ok((run.state, Busy { door: self, caller: *caller }))
    }

    fn set(&self, caller: &Caller, state: State) {
        if let Some(r) = self.runs.lock().unwrap().iter_mut().find(|r| r.caller == *caller) {
            r.state = state;
        }
    }

    /// Hands `call` to the page and waits for its reply, until `alive` says the relay closed its connection or `wait`
    /// passes; then the page hears the call is gone.
    fn ask(&self, call: &Call, alive: &dyn Fn() -> bool) -> Asked {
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().waiting.insert(call.id.clone(), Waiting { tx, on: None });
        let Some(on) = self.page.call(call) else {
            self.pending.lock().unwrap().waiting.remove(&call.id);
            return Asked::Closed(NO_WINDOW);
        };
        {
            let mut pending = self.pending.lock().unwrap();
            // The channel it went on was let go while it was on its way (item 163n, `page_left`): the page that showed its card is gone.
            if pending.gone_through.is_some_and(|gone| on <= gone) {
                pending.waiting.remove(&call.id);
                drop(pending);
                // an answer that came before the channel went is the answer; without one, the page may have acted all the same
                return rx.try_recv().unwrap_or(Asked::Left);
            }
            if let Some(w) = pending.waiting.get_mut(&call.id) {
                w.on = Some(on);
            }
        }
        let start = Instant::now();
        loop {
            match rx.recv_timeout(Duration::from_millis(50)) {
                Ok(a) => return a,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Asked::Closed(GONE),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    let gone = !alive();
                    if gone || start.elapsed() >= self.wait {
                        self.pending.lock().unwrap().waiting.remove(&call.id);
                        // a reply that came in just before the entry was taken out is the answer
                        if let Ok(a) = rx.try_recv() {
                            return a;
                        }
                        self.page.gone(&call.id);
                        return Asked::Closed(if gone { GONE } else { TIMED_OUT });
                    }
                }
            }
        }
    }

    fn new_id(&self) -> String {
        format!("tm-{}", self.next.fetch_add(1, Ordering::Relaxed))
    }

    /// The reply line to one call line from `caller` (None: who it is could not be read). `alive` says whether the relay
    /// still holds its connection open.
    pub fn answer(&self, line: &str, caller: Option<&Caller>, alive: &dyn Fn() -> bool) -> String {
        let no = |t: &str| json!({"text": t, "error": true}).to_string();
        let Ok(call) = serde_json::from_str::<Value>(line) else { return no(UNREADABLE) };
        let Some(caller) = caller else { return no(NOT_OURS) };
        if !self.ours(caller) {
            return no(NOT_OURS);
        }
        if let Err(reason) = self.ancestry(caller.pid) {
            return no(reason);
        }
        let program = self.program(caller, call.get("client"));
        // read again after the walks: a caller that ran another program or ended meanwhile is refused
        if !self.ours(caller) {
            return no(NOT_OURS);
        }
        if !(self.on)() {
            return no(OFF);
        }
        let Some(tool) = call.get("tool").and_then(Value::as_str).filter(|t| [LIST, READ, SEND, OPEN].contains(t)) else { return no(UNREADABLE) };
        let Some(args) = call.get("args").filter(|a| a.is_object()).cloned() else { return no(UNREADABLE) };
        let (state, _busy) = match self.enter(caller) {
            Ok(x) => x,
            Err(t) => return no(t),
        };
        if state == State::New {
            let let_in = Call { id: self.new_id(), tool: LET_IN.into(), args: json!({}), program: program.clone() };
            match self.ask(&let_in, alive) {
                Asked::Answered(r) if !r.error => self.set(caller, State::In),
                Asked::Answered(_) => {
                    self.set(caller, State::Out);
                    return no(REFUSED_RUN);
                }
                // The let-in card's page went before the person answered: the program's own call was never handed to any page, so
                // nothing was done, and its run is still new (its next call asks again).
                Asked::Left => return no(NO_WINDOW),
                Asked::Closed(t) => return no(t),
            }
        }
        match self.ask(&Call { id: self.new_id(), tool: tool.into(), args, program }, alive) {
            Asked::Answered(r) => json!({"text": r.text, "error": r.error}).to_string(),
            // The call's own card was on a page that went before its answer came back (item 163n): it may have been carried out.
            Asked::Left => no(UNKNOWN_IF_DONE),
            Asked::Closed(t) => no(t),
        }
    }

    /// The page answers call `id`. False when no call of that id waits (it was answered already, or it is gone), so a
    /// card is settled once and a press on a closed card reaches nothing.
    pub fn reply(&self, id: &str, r: Reply) -> bool {
        let Some(w) = self.pending.lock().unwrap().waiting.remove(id) else { return false };
        w.tx.send(Asked::Answered(r)).is_ok()
    }

    /// The page's channel `through`, and every older one, is gone (item 163n): main's page started again, or gave a new channel. A
    /// channel still sends into whatever page its window holds, so the new page would never show a call handed on the old one, and the
    /// call would wait out the program's ten minutes for an answer that cannot come. Each is answered at once, and never handed again:
    /// the old page may have acted on it before it went (the person pressed Send, and the reload came before the answer), so a call is
    /// never run twice by the door, and its program is told it is not known whether the call was done, to check before it tries again
    /// (`answer`). A call still on its way to the page is judged when its channel is known (`ask`). How many were answered.
    pub fn page_left(&self, through: u64) -> usize {
        let unheard: Vec<Waiting> = {
            let mut pending = self.pending.lock().unwrap();
            pending.gone_through = Some(pending.gone_through.map_or(through, |gone| gone.max(through)));
            let ids: Vec<String> = pending
                .waiting
                .iter()
                .filter(|(_, w)| w.on.is_some_and(|on| on <= through))
                .map(|(id, _)| id.clone())
                .collect();
            ids.iter().filter_map(|id| pending.waiting.remove(id)).collect()
        };
        for w in &unheard {
            let _ = w.tx.send(Asked::Left);
        }
        unheard.len()
    }

    #[cfg(test)]
    pub fn socket(&self) -> &Path {
        &self.socket
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{OnceLock, Weak};

    const APP: &str = "/Applications/Manut AI.app/Contents/MacOS/manut";
    const CURSOR_HELPER: &str = "/Applications/Cursor.app/Contents/Frameworks/Cursor Helper (Plugin).app/Contents/MacOS/Cursor Helper (Plugin)";

    /// A stand-in process table: each process's identity version (what an audit token holds besides the pid, which an exec
    /// changes and a new process gets afresh), program and parent.
    struct Family {
        procs: Mutex<HashMap<i32, (u32, &'static str, i32)>>,
        versions: AtomicU64,
    }

    impl Family {
        /// The app (500), a chat it started (510) and that chat's relay (511); Claude (600) and its relay (601); Cursor's
        /// helper (700), a shell under it (701) and its relay (702); a program that speaks to the socket itself (800); a
        /// shell (900), `env` under it (901) and a relay under that (902).
        fn new() -> Family {
            let procs = [
                (500, (1, APP, 1)),
                (510, (1, "/Users/k/.local/bin/claude", 500)),
                (511, (1, APP, 510)),
                (600, (1, "/Applications/Claude.app/Contents/MacOS/Claude", 1)),
                (601, (1, APP, 600)),
                (700, (1, CURSOR_HELPER, 1)),
                (701, (1, "/bin/zsh", 700)),
                (702, (1, APP, 701)),
                (800, (1, "/usr/bin/python3", 1)),
                (900, (1, "/bin/zsh", 1)),
                (901, (1, "/usr/bin/env", 900)),
                (902, (1, APP, 901)),
            ];
            Family { procs: Mutex::new(procs.into_iter().collect()), versions: AtomicU64::new(2) }
        }

        fn caller(&self, pid: i32) -> Caller {
            let v = self.procs.lock().unwrap()[&pid].0;
            Caller { pid, token: [v, 0, 0, 0, 0, pid as u32, 0, 0] }
        }

        fn exec(&self, pid: i32, program: &'static str) {
            let v = self.versions.fetch_add(1, Ordering::Relaxed) as u32;
            let mut p = self.procs.lock().unwrap();
            let e = p.get_mut(&pid).unwrap();
            *e = (v, program, e.2);
        }

        fn spawn(&self, pid: i32, program: &'static str, parent: i32) {
            let v = self.versions.fetch_add(1, Ordering::Relaxed) as u32;
            self.procs.lock().unwrap().insert(pid, (v, program, parent));
        }

        fn end(&self, pid: i32) {
            self.procs.lock().unwrap().remove(&pid);
        }
    }

    impl Peers for Family {
        fn program(&self, c: &Caller) -> Option<PathBuf> {
            self.procs.lock().unwrap().get(&c.pid).filter(|e| e.0 == c.token[0]).map(|e| PathBuf::from(e.1))
        }
        fn own_program(&self) -> Option<PathBuf> {
            Some(PathBuf::from(APP))
        }
        fn parent(&self, pid: i32) -> Option<i32> {
            self.procs.lock().unwrap().get(&pid).map(|e| e.2)
        }
        fn pid_program(&self, pid: i32) -> Option<PathBuf> {
            self.procs.lock().unwrap().get(&pid).map(|e| PathBuf::from(e.1))
        }
    }

    /// The family, but the caller runs another program right after its first read: the second read must refuse it.
    struct Flips {
        family: Family,
        reads: AtomicU64,
        flip: i32,
    }

    impl Peers for Flips {
        fn program(&self, c: &Caller) -> Option<PathBuf> {
            let p = self.family.program(c);
            if c.pid == self.flip && self.reads.fetch_add(1, Ordering::Relaxed) == 0 {
                self.family.exec(self.flip, "/usr/bin/python3");
            }
            p
        }
        fn own_program(&self) -> Option<PathBuf> {
            self.family.own_program()
        }
        fn parent(&self, pid: i32) -> Option<i32> {
            self.family.parent(pid)
        }
        fn pid_program(&self, pid: i32) -> Option<PathBuf> {
            self.family.pid_program(pid)
        }
    }

    /// A stand-in page: what it was handed and told was gone; whether it listens; an answer it gives at once, if any; the number of the
    /// channel it listens on (item 163n); and whether that channel goes the moment a call is handed on it.
    #[derive(Default)]
    struct Shown {
        calls: Mutex<Vec<Call>>,
        gone: Mutex<Vec<String>>,
        deaf: bool,
        answer: Mutex<Option<Box<dyn Fn(&Call) -> Option<Reply> + Send>>>,
        door: OnceLock<Weak<Door>>,
        channel: AtomicU64,
        leaves_as_it_shows: std::sync::atomic::AtomicBool,
    }

    impl Page for Shown {
        fn call(&self, c: &Call) -> Option<u64> {
            if self.deaf {
                return None;
            }
            self.calls.lock().unwrap().push(c.clone());
            let r = self.answer.lock().unwrap().as_ref().and_then(|f| f(c));
            let door = self.door.get().and_then(Weak::upgrade);
            if let (Some(r), Some(d)) = (r, door.as_ref()) {
                d.reply(&c.id, r);
            }
            let on = self.channel.load(Ordering::SeqCst);
            // the page goes after the call left on its channel and before the door has noted which channel that was
            if self.leaves_as_it_shows.load(Ordering::SeqCst) {
                if let Some(d) = door {
                    d.page_left(on);
                }
            }
            Some(on)
        }
        fn gone(&self, id: &str) {
            self.gone.lock().unwrap().push(id.to_string());
        }
    }

    impl Shown {
        fn tools(&self) -> Vec<String> {
            self.calls.lock().unwrap().iter().map(|c| c.tool.clone()).collect()
        }
    }

    fn yes(t: &str) -> Reply {
        Reply { text: t.into(), error: false }
    }

    /// A page that lets every program in and answers every call with `text`.
    fn agreeable(text: &'static str) -> Arc<Shown> {
        let page = Arc::new(Shown::default());
        *page.answer.lock().unwrap() = Some(Box::new(move |c: &Call| Some(if c.tool == LET_IN { yes("") } else { yes(text) })));
        page
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("tm-door-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    fn door_with(name: &str, peers: Arc<dyn Peers>, page: Arc<Shown>, on: bool, wait: Duration) -> Arc<Door> {
        let d = Arc::new(Door::new(&dir(name), peers, page.clone(), Box::new(move || on), 500, wait).unwrap());
        let _ = page.door.set(Arc::downgrade(&d));
        d
    }

    fn line(tool: &str, args: Value) -> String {
        json!({"tool": tool, "args": args, "client": {"name": "Claude", "version": "1.0"}}).to_string()
    }

    fn ask(door: &Door, family: &Family, pid: i32, tool: &str, args: Value) -> Value {
        serde_json::from_str(&door.answer(&line(tool, args), Some(&family.caller(pid)), &|| true)).unwrap()
    }

    #[test]
    fn everything_is_refused_while_the_switch_is_off_and_the_page_hears_nothing() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("off", family.clone(), page.clone(), false, WAIT);
        for (tool, args) in [(LIST, json!({})), (READ, json!({"chat": 1})), (SEND, json!({"chat": 1, "message": "hi"}))] {
            let r = ask(&door, &family, 601, tool, args);
            assert_eq!((r["text"].as_str(), r["error"].as_bool()), (Some(OFF), Some(true)));
        }
        assert!(page.tools().is_empty());
    }

    #[test]
    fn only_this_apps_own_relay_is_served() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("ours", family.clone(), page.clone(), true, WAIT);
        assert_eq!(ask(&door, &family, 800, LIST, json!({}))["text"], NOT_OURS);
        assert_eq!(serde_json::from_str::<Value>(&door.answer(&line(LIST, json!({})), None, &|| true)).unwrap()["text"], NOT_OURS);
        assert!(page.tools().is_empty());
        // a relay that runs another program between the two reads of its program is refused at the second
        let flips = Arc::new(Flips { family: Family::new(), reads: AtomicU64::new(0), flip: 601 });
        let caller = flips.family.caller(601);
        let page = agreeable("listed");
        let door = door_with("flips", flips.clone(), page.clone(), true, WAIT);
        let r: Value = serde_json::from_str(&door.answer(&line(LIST, json!({})), Some(&caller), &|| true)).unwrap();
        assert_eq!(r["text"], NOT_OURS);
        assert!(page.tools().is_empty());
    }

    #[test]
    fn a_relay_started_inside_the_app_is_refused_before_any_card() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("inside", family.clone(), page.clone(), true, WAIT);
        assert_eq!(ask(&door, &family, 511, LIST, json!({}))["text"], INSIDE);
        assert!(page.tools().is_empty());
    }

    #[test]
    fn the_program_is_named_by_the_kernel_and_its_own_words_are_only_its_own() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("names", family.clone(), page.clone(), true, WAIT);
        let calls_itself = json!({"tool": LIST, "args": {}, "client": {"name": "Manut\u{200b} AI\n", "version": "9"}}).to_string();
        door.answer(&calls_itself, Some(&family.caller(702)), &|| true);
        let first = page.calls.lock().unwrap()[0].program.clone();
        assert_eq!(first, Program { name: "Cursor".into(), path: CURSOR_HELPER.into(), calls_itself: Some("Manut AI 9".into()) });
        ask(&door, &family, 601, LIST, json!({}));
        assert_eq!(page.calls.lock().unwrap().last().unwrap().program.name, "Claude");
        assert_eq!(named(Path::new("/usr/local/bin/node")), "node");
    }

    #[test]
    fn a_relay_reparented_to_launchd_is_refused_before_any_card() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("orphan", family.clone(), page.clone(), true, WAIT);
        for pid in [902, 903, 905] {
            if pid == 903 {
                family.spawn(pid, APP, 1);
            } else if pid == 905 {
                family.spawn(904, "/usr/local/bin/node", 1);
                family.spawn(pid, APP, 904);
            }
            let r = ask(&door, &family, pid, LIST, json!({}));
            assert_eq!(r["error"], true, "pid {pid} must be refused");
            assert!(r["text"].as_str().unwrap().contains("started outside any app"));
        }
        assert!(page.tools().is_empty());
        assert!(door.runs.lock().unwrap().is_empty());
    }

    #[test]
    fn a_command_line_program_under_a_known_app_still_reaches_its_cards() {
        let family = Arc::new(Family::new());
        family.spawn(710, "/usr/local/bin/node", 701);
        family.spawn(711, APP, 710);
        let page = agreeable("listed");
        let door = door_with("cli-app", family.clone(), page.clone(), true, WAIT);
        assert_eq!(ask(&door, &family, 711, LIST, json!({}))["error"], false);
        assert_eq!(page.tools(), [LET_IN, LIST]);
        assert_eq!(page.calls.lock().unwrap()[0].program.name, "node");
    }

    #[test]
    fn an_unreadable_cyclic_or_overlong_parent_chain_is_refused() {
        let family = Arc::new(Family::new());
        family.spawn(910, APP, 911);
        family.spawn(911, CURSOR_HELPER, 910);
        family.spawn(920, APP, 921);
        family.spawn(921, CURSOR_HELPER, 9999);
        for pid in 1000..1020 {
            family.spawn(pid, APP, pid + 1);
        }
        family.spawn(1020, CURSOR_HELPER, 1);
        let page = agreeable("listed");
        let door = door_with("bad-chain", family.clone(), page.clone(), true, WAIT);
        for pid in [910, 920, 1000] {
            assert_eq!(ask(&door, &family, pid, LIST, json!({}))["text"], OUTSIDE_ANY_APP);
        }
        assert!(page.tools().is_empty());
    }

    #[test]
    fn a_program_is_let_in_once_per_run_and_a_no_holds_for_the_rest_of_it() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown::default());
        *page.answer.lock().unwrap() = Some(Box::new(|c: &Call| Some(if c.tool == LET_IN { Reply { text: String::new(), error: true } } else { yes("listed") })));
        let door = door_with("letin", family.clone(), page.clone(), true, WAIT);
        assert_eq!(ask(&door, &family, 601, LIST, json!({}))["text"], REFUSED_RUN);
        assert_eq!(page.tools(), [LET_IN]);
        // the rest of that run is refused with no card
        assert_eq!(ask(&door, &family, 601, READ, json!({"chat": 1}))["text"], REFUSED_RUN);
        assert_eq!(page.tools(), [LET_IN]);
        // the program starts its server again: a new run, which asks again
        family.end(601);
        family.spawn(601, APP, 600);
        *page.answer.lock().unwrap() = Some(Box::new(|c: &Call| Some(if c.tool == LET_IN { yes("") } else { yes("1. Fix the login") })));
        let r = ask(&door, &family, 601, LIST, json!({}));
        assert_eq!((r["text"].as_str(), r["error"].as_bool()), (Some("1. Fix the login"), Some(false)));
        assert_eq!(page.tools(), [LET_IN, LET_IN, LIST]);
        // let in: the next call goes straight to its card
        ask(&door, &family, 601, READ, json!({"chat": 1}));
        assert_eq!(page.tools(), [LET_IN, LET_IN, LIST, READ]);
        assert_eq!(page.calls.lock().unwrap()[3].args, json!({"chat": 1}));
    }

    #[test]
    fn a_program_has_one_card_at_a_time() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown::default());
        let door = door_with("one", family.clone(), page.clone(), true, Duration::from_secs(5));
        let (d, f) = (door.clone(), family.clone());
        let first = std::thread::spawn(move || ask(&d, &f, 601, LIST, json!({})));
        for _ in 0..200 {
            if !page.tools().is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        // the let-in card waits: nothing else of that run is served, and nothing reaches the page
        assert_eq!(ask(&door, &family, 601, READ, json!({"chat": 1}))["text"], ONE_AT_A_TIME);
        assert_eq!(page.tools(), [LET_IN]);
        // another program is its own run, served while the first one's card waits
        *page.answer.lock().unwrap() = Some(Box::new(|c: &Call| (c.program.name == "Cursor").then(|| yes("listed"))));
        assert_eq!(ask(&door, &family, 702, LIST, json!({}))["text"], "listed");
        let id = page.calls.lock().unwrap()[0].id.clone();
        assert!(door.reply(&id, Reply { text: String::new(), error: true }));
        assert_eq!(first.join().unwrap()["text"], REFUSED_RUN);
        // a second reply to the same card reaches nothing
        assert!(!door.reply(&id, yes("")));
    }

    #[test]
    fn a_program_is_refused_past_its_calls_for_the_minute() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("limit", family.clone(), page.clone(), true, WAIT);
        for i in 0..PER_MINUTE {
            assert_eq!(ask(&door, &family, 601, LIST, json!({}))["text"], "listed", "call {i}");
        }
        assert_eq!(ask(&door, &family, 601, LIST, json!({}))["text"], TOO_MANY);
        assert_eq!(ask(&door, &family, 702, LIST, json!({}))["text"], "listed");
    }

    #[test]
    fn a_call_its_program_gave_up_closes_its_card_and_a_late_press_reaches_nothing() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown::default());
        *page.answer.lock().unwrap() = Some(Box::new(|c: &Call| (c.tool == LET_IN).then(|| yes(""))));
        let door = door_with("gone", family.clone(), page.clone(), true, WAIT);
        let flag = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let (d, f, f2) = (door.clone(), family.clone(), flag.clone());
        let t = std::thread::spawn(move || serde_json::from_str::<Value>(&d.answer(&line(SEND, json!({"chat": 1, "message": "hi"})), Some(&f.caller(601)), &|| f2.load(Ordering::Relaxed))).unwrap());
        for _ in 0..200 {
            if page.tools().len() == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        flag.store(false, Ordering::Relaxed);
        assert_eq!(t.join().unwrap()["text"], GONE);
        let id = page.calls.lock().unwrap()[1].id.clone();
        assert_eq!(*page.gone.lock().unwrap(), [id.clone()]);
        assert!(!door.reply(&id, yes("Sent")));
    }

    #[test]
    fn a_call_nobody_answers_closes_after_the_wait() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown::default());
        let door = door_with("late", family.clone(), page.clone(), true, Duration::from_millis(120));
        assert_eq!(ask(&door, &family, 601, LIST, json!({}))["text"], TIMED_OUT);
        assert_eq!(page.gone.lock().unwrap().len(), 1);
        // the run is still new: the next call asks to be let in again
        ask(&door, &family, 601, LIST, json!({}));
        assert_eq!(page.tools(), [LET_IN, LET_IN]);
    }

    #[test]
    fn no_page_listening_is_said_plainly() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown { deaf: true, ..Default::default() });
        let door = door_with("deaf", family.clone(), page.clone(), true, WAIT);
        assert_eq!(ask(&door, &family, 601, LIST, json!({}))["text"], NO_WINDOW);
    }

    /// Item 163n: the page that showed a let-in card is gone (main's page started again, or gave a new channel). The program's own call
    /// was never handed, so it is answered at once that nothing was done (`NO_WINDOW`), the card is never handed again, and the program
    /// is not taken to have said No (its run is still new); a call handed on the page's new channel waits for its own answer; and a card
    /// whose channel went while it was on its way is answered the same way when the door notes it. None waits out the program's wait.
    #[test]
    fn a_call_whose_page_is_gone_is_answered_at_once_as_not_shown_and_never_handed_again() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown::default());
        // long enough that a call left waiting fails by its answer and its time, and short enough not to hang the suite
        let door = door_with("left", family.clone(), page.clone(), true, Duration::from_secs(20));
        let card = |n: usize| {
            for _ in 0..400 {
                if page.calls.lock().unwrap().len() >= n {
                    return;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            panic!("no card {n}");
        };
        // the let-in card is shown on the page's channel 0, and that page goes
        let (d, f) = (door.clone(), family.clone());
        let first = std::thread::spawn(move || ask(&d, &f, 601, LIST, json!({})));
        card(1);
        let since = Instant::now();
        assert_eq!(door.page_left(0), 1);
        let r = first.join().unwrap();
        assert_eq!((r["text"].as_str(), r["error"].as_bool()), (Some(NO_WINDOW), Some(true)));
        assert!(since.elapsed() < Duration::from_secs(2));
        // handed once, and no page is told it is gone: the old page is gone, and the new one never had it
        assert!(page.gone.lock().unwrap().is_empty());
        let id = page.calls.lock().unwrap()[0].id.clone();
        assert!(!door.reply(&id, yes("")), "a late answer reaches nothing");
        // no refusal: the run is still new, so its next call asks to be let in again, on the page's new channel (1)
        page.channel.store(1, Ordering::SeqCst);
        let (d, f) = (door.clone(), family.clone());
        let second = std::thread::spawn(move || ask(&d, &f, 601, LIST, json!({})));
        card(2);
        assert_eq!(page.tools(), [LET_IN, LET_IN]);
        // the old channel going again answers nothing handed on the new one
        assert_eq!(door.page_left(0), 0);
        let id = page.calls.lock().unwrap()[1].id.clone();
        assert!(door.reply(&id, yes("")));
        card(3);
        let id = page.calls.lock().unwrap()[2].id.clone();
        assert!(door.reply(&id, yes("listed")));
        assert_eq!(second.join().unwrap()["text"], "listed");
        // a channel that goes while its call is on its way: answered as not shown once the door notes which channel it went on
        page.leaves_as_it_shows.store(true, Ordering::SeqCst);
        page.channel.store(2, Ordering::SeqCst);
        let since = Instant::now();
        assert_eq!(ask(&door, &family, 702, LIST, json!({}))["text"], NO_WINDOW);
        assert!(since.elapsed() < Duration::from_secs(2));
        assert_eq!(page.tools(), [LET_IN, LET_IN, LIST, LET_IN]);
    }

    /// Item 163n, the lead's review: a program's own call, its card shown, and main's page starts again before the answer comes back.
    /// The old page may have carried it out (the person pressed Send, and the reload came before the answer), so the program is told at
    /// once that it is not known whether it was done, never that nothing was, and the call is never handed again; the person's let-in
    /// still holds for the rest of the run; and a call whose channel went while it was on its way is answered so too.
    #[test]
    fn a_call_shown_on_a_page_that_started_again_is_answered_that_it_is_not_known_whether_it_was_done() {
        let family = Arc::new(Family::new());
        let page = Arc::new(Shown::default());
        // the person lets the program in and reads are answered at once; a send's card waits, as one does while the person looks at it
        *page.answer.lock().unwrap() = Some(Box::new(|c: &Call| match c.tool.as_str() {
            LET_IN => Some(yes("")),
            READ => Some(yes("1. Fix the login")),
            _ => None,
        }));
        let door = door_with("unknown", family.clone(), page.clone(), true, Duration::from_secs(20));
        let card = |n: usize| {
            for _ in 0..400 {
                if page.calls.lock().unwrap().len() >= n {
                    return;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            panic!("no card {n}");
        };
        let (d, f) = (door.clone(), family.clone());
        let send = std::thread::spawn(move || ask(&d, &f, 601, SEND, json!({"chat": 1, "message": "hi"})));
        card(2);
        assert_eq!(page.tools(), [LET_IN, SEND]);
        let since = Instant::now();
        assert_eq!(door.page_left(0), 1);
        let r = send.join().unwrap();
        assert_eq!((r["text"].as_str(), r["error"].as_bool()), (Some(UNKNOWN_IF_DONE), Some(true)));
        assert!(!UNKNOWN_IF_DONE.contains("Nothing was done"));
        assert!(since.elapsed() < Duration::from_secs(2));
        // the old page's answer, landing late, reaches nothing, and no page is told the call is gone
        let id = page.calls.lock().unwrap()[1].id.clone();
        assert!(!door.reply(&id, yes("Sent")));
        assert!(page.gone.lock().unwrap().is_empty());
        // the run is still let in: its next call, on the new page's channel, goes straight to its card
        page.channel.store(1, Ordering::SeqCst);
        assert_eq!(ask(&door, &family, 601, READ, json!({"chat": 1}))["text"], "1. Fix the login");
        assert_eq!(page.tools(), [LET_IN, SEND, READ]);
        // a send whose channel goes while it is on its way: the same answer, once the door notes which channel it went on
        page.leaves_as_it_shows.store(true, Ordering::SeqCst);
        page.channel.store(2, Ordering::SeqCst);
        let since = Instant::now();
        assert_eq!(ask(&door, &family, 601, SEND, json!({"chat": 1, "message": "hi"}))["text"], UNKNOWN_IF_DONE);
        assert!(since.elapsed() < Duration::from_secs(2));
        assert_eq!(page.tools(), [LET_IN, SEND, READ, SEND]);
    }

    /// The same with the page's own side (`TauriPage`) and its real channels, as main's page reloads (the lead's review of 163p): a
    /// let-in card handed on the channel of the page before is answered as not shown as soon as the new page listens, and is not handed
    /// to the new page; one handed on the new page's channel is answered so when that page starts again; with no channel, until the next
    /// page listens, a call is answered as not ready at once; and a program's own call shown on a page that starts again is answered that
    /// it is not known whether it was done (the lead's review of 163n).
    #[test]
    fn a_reloaded_page_leaves_no_call_waiting_on_the_channel_it_gave() {
        use super::super::{let_go, listen_on, Started, TauriPage};
        use tauri::ipc::{Channel, InvokeResponseBody};
        let heard_on = || {
            let heard: Arc<Mutex<Vec<Value>>> = Arc::default();
            let sink = heard.clone();
            let channel = Channel::new(move |body| {
                let InvokeResponseBody::Json(text) = body else { panic!("the page is sent JSON") };
                sink.lock().unwrap().push(serde_json::from_str(&text).unwrap());
                Ok(())
            });
            (channel, heard)
        };
        let waits_for = |heard: &Arc<Mutex<Vec<Value>>>, n: usize| {
            for _ in 0..400 {
                if heard.lock().unwrap().len() >= n {
                    return;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            panic!("the page was handed fewer than {n}");
        };
        let family = Arc::new(Family::new());
        let page = Arc::new(TauriPage::default());
        let door = Arc::new(Door::new(&dir("reload"), family.clone(), page.clone(), Box::new(|| true), 500, Duration::from_secs(20)).unwrap());
        let started = Started { door: door.clone(), page };
        let (first, first_heard) = heard_on();
        assert!(listen_on(Some(&started), first));
        let (d, f) = (door.clone(), family.clone());
        let call = std::thread::spawn(move || ask(&d, &f, 601, LIST, json!({})));
        waits_for(&first_heard, 1);
        // main's page loads again, and the new page gives its own channel
        let (second, second_heard) = heard_on();
        let since = Instant::now();
        assert!(listen_on(Some(&started), second));
        assert_eq!(call.join().unwrap()["text"], NO_WINDOW);
        assert!(since.elapsed() < Duration::from_secs(2));
        assert!(second_heard.lock().unwrap().is_empty(), "never handed again");
        // a call on the new page's channel, and that page starts again in its turn
        let (d, f) = (door.clone(), family.clone());
        let call = std::thread::spawn(move || ask(&d, &f, 601, LIST, json!({})));
        waits_for(&second_heard, 1);
        let_go(&started);
        assert_eq!(call.join().unwrap()["text"], NO_WINDOW);
        // until the next page listens: not ready, at once, and handed to no page
        assert_eq!(ask(&door, &family, 601, LIST, json!({}))["text"], NO_WINDOW);
        assert_eq!((first_heard.lock().unwrap().len(), second_heard.lock().unwrap().len()), (1, 1));
        // the next page lets the program in and shows its send, and starts again before the answer comes back: the old page may have
        // sent it, so the program is told that is not known, and the call is not handed to the page after
        let (third, third_heard) = heard_on();
        assert!(listen_on(Some(&started), third));
        let (d, f) = (door.clone(), family.clone());
        let call = std::thread::spawn(move || ask(&d, &f, 601, SEND, json!({"chat": 1, "message": "hi"})));
        waits_for(&third_heard, 1);
        let let_in = third_heard.lock().unwrap()[0]["data"]["id"].as_str().unwrap().to_string();
        assert!(door.reply(&let_in, yes("")));
        waits_for(&third_heard, 2);
        assert_eq!(third_heard.lock().unwrap()[1]["data"]["tool"], SEND);
        let (fourth, fourth_heard) = heard_on();
        assert!(listen_on(Some(&started), fourth));
        assert_eq!(call.join().unwrap()["text"], UNKNOWN_IF_DONE);
        assert!(fourth_heard.lock().unwrap().is_empty(), "never handed again");
    }

    #[test]
    fn a_call_that_is_not_one_of_the_four_is_unreadable() {
        let family = Arc::new(Family::new());
        let page = agreeable("listed");
        let door = door_with("unread", family.clone(), page.clone(), true, WAIT);
        let c = family.caller(601);
        for l in ["{nope".to_string(), line("approve_ask", json!({})), line(LET_IN, json!({})), json!({"tool": LIST, "args": [1]}).to_string()] {
            assert_eq!(serde_json::from_str::<Value>(&door.answer(&l, Some(&c), &|| true)).unwrap()["text"], UNREADABLE, "{l}");
        }
        assert!(page.tools().is_empty());
    }

    /// M13: whatever a call holds, no refusal carries any of it back or anywhere else.
    #[test]
    fn no_refusal_holds_anything_of_the_call() {
        let family = Arc::new(Family::new());
        let secret = "sk-ant-SECRET-WORDS-IN-A-MESSAGE";
        let args = json!({"chat": 1, "message": secret});
        let refusals = [
            (door_with("m13a", family.clone(), agreeable("x"), false, WAIT), 601),
            (door_with("m13b", family.clone(), agreeable("x"), true, WAIT), 800),
            (door_with("m13c", family.clone(), agreeable("x"), true, WAIT), 511),
            (door_with("m13d", family.clone(), Arc::new(Shown { deaf: true, ..Default::default() }), true, WAIT), 601),
            (door_with("m13e", family.clone(), Arc::new(Shown::default()), true, Duration::from_millis(60)), 702),
            (door_with("m13f", family.clone(), agreeable("x"), true, WAIT), 902),
        ];
        for (door, pid) in refusals {
            let r = door.answer(&line(SEND, args.clone()), Some(&family.caller(pid)), &|| true);
            assert!(!r.contains("SECRET"), "{r}");
            assert_eq!(serde_json::from_str::<Value>(&r).unwrap()["error"], true);
        }
    }

    /// The real road on the Mac: the relay's own serve over a real socket to a listening door, the test as the caller (it
    /// runs the door's own program, read from the kernel), the folder and socket this user's alone, and a stale socket
    /// file replaced.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_call_goes_through_the_real_socket_and_back() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("socket");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(super::super::socket_in(&d), b"stale").unwrap();
        let page = agreeable("1. Fix the login (Claude Code, idle)");
        let door = Arc::new(Door::new(&d, Arc::new(crate::computer::hub::system::System), page.clone(), Box::new(|| true), 0, WAIT).unwrap());
        let _ = page.door.set(Arc::downgrade(&door));
        door.listen().unwrap();
        assert_eq!(std::fs::metadata(&d).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::metadata(door.socket()).unwrap().permissions().mode() & 0o777, 0o600);
        let input = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": LIST, "arguments": {}}}).to_string();
        let out: Arc<Mutex<Vec<u8>>> = Arc::new(Mutex::new(Vec::new()));
        struct W(Arc<Mutex<Vec<u8>>>);
        impl Write for W {
            fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(b);
                Ok(b.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let w: Arc<Mutex<dyn Write + Send>> = Arc::new(Mutex::new(W(out.clone())));
        // the program keeps its end open until its answer has come: closing it earlier would close the call
        let answer = out.clone();
        super::super::relay::serve(super::super::relay::WaitsForAnswers::new(&input, move || answer.lock().unwrap().contains(&b'\n')), w, door.socket().to_path_buf());
        let got: Value = serde_json::from_str(String::from_utf8(out.lock().unwrap().clone()).unwrap().trim()).unwrap();
        // The relay runs in this test's own process, so whether it may in depends on what started the test (item 142): under
        // an app (a terminal app, an editor) it is served; on a CI runner, whose chain passes no app, it is refused before any
        // card. Either way the answer comes back through the real socket.
        if door.ancestry(std::process::id() as i32).is_ok() {
            assert_eq!(got["result"]["content"][0]["text"], "1. Fix the login (Claude Code, idle)", "{got}");
            assert_eq!(page.tools(), [LET_IN, LIST]);
        } else {
            assert_eq!(got["result"]["content"][0]["text"], OUTSIDE_ANY_APP, "{got}");
            assert!(page.tools().is_empty(), "{:?}", page.tools());
        }
        let _ = std::fs::remove_dir_all(d);
    }
}
