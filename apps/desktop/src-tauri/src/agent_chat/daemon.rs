//! Lane policy and protocol replay stay in the app. The daemon stores this tape as opaque bounded bytes.
use super::codex::Codex;
use super::subagents::protocol_lines;
use super::*;
use crate::term_daemon::{
    client::{Client, LaneOut},
    messages::{LaunchPlan, OpenRequest},
    records::*,
};
use std::collections::VecDeque;

#[cfg(test)]
mod tests;

type Sink = Arc<Mutex<Box<dyn FnMut(ChatOut) + Send>>>;

pub(super) fn valid_lane_key(key: &str) -> bool {
    key.len() > 1
        && key.len() <= 64
        && key.starts_with('s')
        && key[1..].bytes().all(|b| b.is_ascii_digit())
}

/// Which family of adapter a kept lane's agent speaks, and so how its replay is rebuilt (item 268). Claude Code and Codex
/// were audited in 153h; oh-my-pi (pi's RPC), the ACP agents and the custom agents (ACP too) were audited in item 268, each
/// replay proved in `daemon/tests.rs` before the agent was let into the helper. pi and OmO stay refused by the no-ask rule,
/// and DeepSeek Harness, which runs one process per turn, has nothing to keep.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Claude,
    Codex,
    Omp,
    Acp,
    Custom,
}

/// The kind of agent `agent` as a kept lane, or `None` when it stays local.
pub(super) fn keepable(agent: &str) -> Option<Kind> {
    match agent {
        "claude" => Some(Kind::Claude),
        "codex" => Some(Kind::Codex),
        "omp" => Some(Kind::Omp),
        _ if crate::sessions::NO_ASKS.contains(&agent) => None,
        _ if acp_agent(agent).is_some() => Some(Kind::Acp),
        // An id that names no built-in agent may be one the person added (Settings › Agents). The start itself looks it up
        // and refuses one that is not there; the adapter is then made from what the seed recorded of it.
        _ if crate::sessions::agent(agent).is_none() && crate::custom_agents::id_ok(agent) => Some(Kind::Custom),
        _ => None,
    }
}

/// What a custom agent's adapter is made from: its name and its program, which its adapter row names as its sign-in line
/// (`custom_agents::adapter_row`). The replay makes the row from these, never from the agent's entry as it is now, so an
/// entry the person edited or removed since the start cannot change how its running process is read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct CustomSeed {
    label: String,
    program: String,
}

/// The names an ACP lane's start said about its MCP servers (`acp_mcp::Approved`): those whose entry in the lane differs from
/// the approved one, and those that would run the lane's own files. Only the names, which its first events show: the servers'
/// commands, variables and headers, which may hold a key, only ever go into the agent's own write, which a replay discards.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct McpNotes {
    differs: Vec<String>,
    lane_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Seed {
    version: u16,
    agent: String,
    cwd: String,
    resume: Option<String>,
    mode: Option<String>,
    fork: bool,
    key: String,
    account_home: Option<String>,
    /// The app's own MCP servers for a Codex lane's threads ([`Codex::with_servers`]), names alone. Not kept in the lane's
    /// record: only the first start writes a thread's settings to Codex, a replay discards what its adapter writes, and a
    /// record an older or a newer app reads never has a field it does not know.
    #[serde(skip)]
    servers: serde_json::Map<String, Value>,
    /// Item 268's fields. Absent from a Claude Code or Codex seed, so a tape written before it still reads, and one written
    /// now reads the same as before for those two.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    custom: Option<CustomSeed>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    mcp: Option<McpNotes>,
}

impl Seed {
    pub(super) fn new(
        agent: &str,
        cwd: &Path,
        resume: Option<&str>,
        mode: Option<&str>,
        fork: bool,
        key: &str,
    ) -> Option<Self> {
        keepable(agent)?;
        if !valid_lane_key(key) {
            return None;
        }
        Some(Self {
            version: 1,
            agent: agent.into(),
            cwd: cwd.to_str()?.into(),
            resume: resume.map(str::to_owned),
            mode: mode.map(str::to_owned),
            fork,
            key: key.into(),
            account_home: None,
            servers: serde_json::Map::new(),
            custom: None,
            mcp: None,
        })
    }

    /// The app's own MCP servers for a Codex lane (`mcp_servers::for_codex`'s settings); a Claude Code lane's are in its
    /// file, named on its command line, so it takes none here.
    pub(super) fn with_servers(mut self, config: &serde_json::Map<String, Value>) -> Self {
        if self.agent == "codex" {
            self.servers = config.clone();
        }
        self
    }

    /// The account home the agent runs with, from the variable that agent reads for it (`accounts::home_var`); none for an
    /// agent without accounts. It is compared on every attach, so a lane is never handed to another account's chat.
    pub(super) fn with_account(mut self, env: &[(String, String)]) -> Self {
        self.account_home = crate::accounts::home_var(&self.agent).and_then(|name| {
            env.iter()
                .rev()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.clone())
                .or_else(|| std::env::var(name).ok())
                .filter(|value| !value.is_empty())
        });
        self
    }

    /// The custom agent this lane starts, as it is at the start.
    pub(super) fn with_custom(mut self, c: &crate::custom_agents::CustomAgent) -> Self {
        self.custom = Some(CustomSeed {
            label: c.label.clone(),
            program: c.program.clone(),
        });
        self
    }

    /// The names an ACP lane's start says about its MCP servers, so the replay's first events are the live ones.
    pub(super) fn with_mcp(mut self, mcp: &crate::acp_mcp::Approved) -> Self {
        self.mcp = Some(McpNotes {
            differs: mcp.differs().to_vec(),
            lane_files: mcp.lane_files().to_vec(),
        });
        self
    }

    fn mcp_notes(&self) -> crate::acp_mcp::Approved {
        let notes = self.mcp.clone().unwrap_or_default();
        crate::acp_mcp::Approved::notes_only(notes.differs, notes.lane_files)
    }

    /// A fresh adapter made exactly as the start made the live one, from the seed alone: the same agent row, folder,
    /// conversation, mode and first events. It reads no setting, file or entry as it is now.
    fn adapter(&self) -> Result<Box<dyn Adapter>, String> {
        let unavailable = || "lane reconstruction is unavailable".to_string();
        let kind = keepable(&self.agent).ok_or_else(|| "lane adapter has not been audited for replay".to_string())?;
        // A conversation id of the form that agent reports: a UUID for Claude Code and Codex, an ACP session id for the ACP
        // and custom agents, and none for oh-my-pi, which the app never resumes.
        let resume_ok = match (kind, self.resume.as_deref()) {
            (_, None) => true,
            (Kind::Claude | Kind::Codex, Some(r)) => is_uuid(r),
            (Kind::Acp | Kind::Custom, Some(r)) => is_acp_session_id(r),
            (Kind::Omp, Some(_)) => false,
        };
        if self.version != 1
            || !valid_lane_key(&self.key)
            || !Path::new(&self.cwd).is_absolute()
            || !resume_ok
            || (self.fork && !matches!(kind, Kind::Claude | Kind::Codex))
            || (self.custom.is_some() != (kind == Kind::Custom))
            || (self.mcp.is_some() && !matches!(kind, Kind::Acp | Kind::Custom))
        {
            return Err(unavailable());
        }
        let mode = start_mode(&self.agent, self.mode.as_deref())?;
        match kind {
            Kind::Claude => Ok(Box::new(Claude::new(&self.cwd))),
            Kind::Codex => Ok(Box::new(
                Codex::new(&self.cwd, self.resume.as_deref())
                    .forking(self.fork)
                    .starting_in(mode.unwrap_or("ask"))
                    .with_servers(self.servers.clone()),
            )),
            // as `adapter_for` makes it: pi's RPC under oh-my-pi's own name
            Kind::Omp => {
                let label = crate::sessions::agent("omp").map(|a| a.label).ok_or_else(unavailable)?;
                Ok(Box::new(Pi::new(&self.cwd, label)))
            }
            Kind::Acp => {
                let row = acp_agent(&self.agent).ok_or_else(unavailable)?;
                Ok(Box::new(Acp::new(row, &self.cwd, self.resume.as_deref()).with_mcp(self.mcp_notes())))
            }
            Kind::Custom => {
                let c = self.custom.as_ref().ok_or_else(unavailable)?;
                if !crate::custom_agents::label_ok(&c.label) {
                    return Err(unavailable());
                }
                let entry = crate::custom_agents::CustomAgent {
                    id: self.agent.clone(),
                    label: c.label.clone(),
                    program: c.program.clone(),
                    args: vec![],
                    install: String::new(),
                    registry: String::new(),
                };
                let row = crate::custom_agents::adapter_row(&entry);
                Ok(Box::new(Acp::new(row, &self.cwd, self.resume.as_deref()).with_mcp(self.mcp_notes())))
            }
        }
    }
}

/// A picture's bytes only ever reach the agent's own write, which a replay discards; its events never carry them.
/// So the tape keeps the path and type alone, and a replay never reads the file again or holds megabytes per input.
#[derive(Serialize, Deserialize)]
struct SavedPicture {
    path: String,
    mime: String,
}

#[derive(Serialize, Deserialize)]
struct SavedInput {
    input: Input,
    pictures: Vec<SavedPicture>,
}
impl SavedInput {
    fn new(input: Input) -> Self {
        let pictures = match &input {
            Input::Send { images, .. } => images
                .iter()
                .map(|p| SavedPicture {
                    path: p.path.clone(),
                    mime: p.mime.clone(),
                })
                .collect(),
            _ => vec![],
        };
        Self { input, pictures }
    }
    fn restore(mut self) -> Input {
        if let Input::Send { images, .. } = &mut self.input {
            *images = self
                .pictures
                .into_iter()
                .map(|p| Picture {
                    path: p.path,
                    mime: p.mime,
                    data: String::new(),
                })
                .collect();
        }
        self.input
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", deny_unknown_fields)]
enum Entry {
    Input {
        offset: u64,
        saved: SavedInput,
    },
    /// The offset proves a generated reply finished writing before detach; replay only discards that reply.
    Automatic {
        offset: u64,
    },
}
impl Entry {
    fn offset(&self) -> u64 {
        match self {
            Self::Input { offset, .. } | Self::Automatic { offset } => *offset,
        }
    }
}

struct Automatic {
    offset: u64,
    only_reads: bool,
}

/// Whether every line of an unsent automatic write is a read the agent never waits for: Claude Code's context and settings
/// queries, and oh-my-pi's reads on the side (`Pi::read`: its usage after a turn, its thinking levels and its commands), whose
/// answers only refresh the meter and the lists. An ACP agent's automatic writes all answer the agent or open its conversation,
/// so none is such a read.
fn only_reads(lines: &[String]) -> bool {
    lines.iter().all(|l| {
        serde_json::from_str::<Value>(l).ok().is_some_and(|v| {
            matches!(
                v["request"]["subtype"].as_str(),
                Some("get_context_usage" | "get_settings")
            ) || (matches!(
                v["type"].as_str(),
                Some("get_session_stats" | "get_available_thinking_levels" | "get_commands")
            ) && v["id"].as_str().is_some_and(|id| id.starts_with("manut-r")))
        })
    })
}

struct State {
    expected: Seed,
    adapter: Box<dyn Adapter>,
    pending: Vec<u8>,
    offset: u64,
    replaying: bool,
    history_missing: bool,
    tape: Vec<u8>,
    history: Vec<u8>,
    stderr: String,
    /// Set while the rest of a stderr line that was cut away is still arriving ([`super::subagents::push_tail`]).
    stderr_discarding: bool,
    exited: bool,
    /// Its connection to the helper ended under it, and the lanes' reconnect (item 267) has not taken it up again yet. Only such a
    /// lane is reattached: one the helper let go of alone (its queue full) stays as it is until the person's Stop or Resume.
    lost: bool,
    id: String,
    event_seq: u64,
    /// How many turns this lane's events have started, counted from the start of its history (item 221k): the number in each turn's row
    /// id ([`crate::session_core::turns::lane_row_id`]). A replay counts them again over the whole history it rebuilds, so after any
    /// reconnect or restart it is the count the live lane had, and the next turn takes the next number.
    turns: u64,
    /// Where a Claude Code lane's live `rate_limit_event`s are recorded (the person's home, the account), as a local chat's are
    /// through `UsageTap`, so the sidebar's meter goes on with the switch on (153h review).
    usage: Option<(PathBuf, String)>,
    /// An ACP lane's MCP servers as the app read them at its start or at its reopening (item 268b, [`State::hand_servers`]), held
    /// here in memory only: the seed and the tape never keep a server, whose command, variables and headers may hold a key.
    servers: Option<crate::acp_mcp::Approved>,
    /// The values the lane's agent was started with (its account's, and those kept for its registry entry, item 263c), in
    /// memory only and wiped on drop: its exit reason is masked with them ([`super::subagents::without_values`]).
    kept: zeroize::Zeroizing<Vec<String>>,
}

/// The person's home and the account a Claude Code lane's folder names, for its usage record; none for Codex.
fn usage_target(seed: &Seed) -> Option<(PathBuf, String)> {
    if seed.agent != "claude" {
        return None;
    }
    let home = std::env::var_os("HOME").filter(|h| !h.is_empty())?;
    let env: Vec<(String, String)> = seed.account_home.iter().map(|dir| ("CLAUDE_CONFIG_DIR".to_string(), dir.clone())).collect();
    Some((PathBuf::from(home), crate::claude_usage::account_of(&env)?))
}

impl State {
    fn new(seed: Seed, replaying: bool) -> Result<(Self, Step), String> {
        let mut adapter = seed.adapter()?;
        let first = adapter.start();
        let usage = usage_target(&seed);
        Ok((
            Self {
                expected: seed,
                adapter,
                pending: vec![],
                offset: 0,
                replaying,
                history_missing: false,
                tape: vec![],
                history: vec![],
                stderr: String::new(),
                stderr_discarding: false,
                exited: false,
                lost: false,
                id: String::new(),
                event_seq: 0,
                turns: 0,
                usage,
                servers: None,
                kept: zeroize::Zeroizing::new(Vec::new()),
            },
            first,
        ))
    }

    /// Hand the lane's adapter the MCP servers the app read now (item 268b): at a kept ACP lane's start, before the agent answers
    /// `initialize`, so its first `session/new` carries what the person approved; and at each reopening, before the replay, so a
    /// conversation the agent opens after it (its answer to `initialize` came while the app was away, or a resume it refused
    /// falls back to a new one) carries what is approved then, and never a server whose approval was taken back since. The
    /// replay itself discards every write, so the servers change none of its events.
    pub(super) fn hand_servers(&mut self, servers: crate::acp_mcp::Approved) {
        self.adapter.hand_servers(servers.clone());
        self.servers = Some(servers);
    }

    fn stamp(&mut self, events: Vec<Event>) -> Vec<Event> {
        events
            .into_iter()
            .map(|mut event| {
                self.event_seq += 1;
                event["daemon_event"] = json!(format!("{}:{}", self.id, self.event_seq));
                self.number(&mut event);
                event
            })
            .collect()
    }

    /// The row id of the lane's turns (item 221k), as the core gives the app's own chats theirs (`Turns::observe_stamp`): on each
    /// `turn.start` the next number, since a page reads every start as a new turn, and on a `turn.end` the latest one's. It goes on
    /// before any page or the journal hears the event, live and in a replay alike. An end before any start, or a lane with no record id
    /// (never one the helper holds), names none, and a `turn_id` the adapter itself put on either is not kept: only the core names a row.
    fn number(&mut self, event: &mut Event) {
        let kind = s(event, "event");
        if !matches!(kind.as_str(), "turn.start" | "turn.end") {
            return;
        }
        if kind == "turn.start" {
            self.turns += 1;
        }
        let Some(fields) = event.as_object_mut() else { return };
        if self.turns == 0 || self.id.is_empty() {
            fields.remove("turn_id");
        } else {
            fields.insert("turn_id".into(), json!(crate::session_core::turns::lane_row_id(&self.id, self.turns)));
        }
    }

    /// The whole lines in `bytes`, through the adapter. `live`: the agent printed them now, not in a replay of its history, so a
    /// Claude Code line of its usage is recorded (a replayed one is old, and would be recorded as if new).
    fn lines(&mut self, bytes: &[u8], live: bool) -> Vec<(u64, Step)> {
        self.pending.extend_from_slice(bytes);
        let mut out = Vec::new();
        let mut consumed = 0;
        for (index, b) in self.pending.iter().enumerate() {
            if *b != b'\n' {
                continue;
            }
            let line = String::from_utf8_lossy(&self.pending[consumed..index]);
            let mut step = Step::default();
            for message in protocol_lines(line.trim_end_matches('\r')) {
                if let (true, Some((home, account))) = (live, &self.usage) {
                    crate::claude_usage::record_chat_line(home, account, message);
                }
                let next = self.adapter.on_line(message);
                step.write.extend(next.write);
                step.events.extend(next.events);
            }
            self.offset += (index + 1 - consumed) as u64;
            consumed = index + 1;
            out.push((self.offset, step));
        }
        self.pending.drain(..consumed);
        out
    }

    fn replay(&mut self, complete: bool) -> Result<Vec<Event>, String> {
        let tape = std::mem::take(&mut self.tape);
        let history = std::mem::take(&mut self.history);
        let blobs = blobs(&tape)?;
        let seed: Seed = serde_json::from_slice(blobs.first().ok_or("missing lane seed")?)
            .map_err(|_| "invalid lane seed")?;
        if seed.agent != self.expected.agent
            || seed.cwd != self.expected.cwd
            || seed.key != self.expected.key
            || seed.account_home != self.expected.account_home
        {
            return Err("lane identity changed".into());
        }
        let (mut fresh, start) = Self::new(seed, false)?;
        fresh.id = self.id.clone();
        let mut automatic = VecDeque::new();
        if !start.write.is_empty() {
            automatic.push_back(Automatic {
                offset: 0,
                only_reads: only_reads(&start.write),
            });
        }
        let mut events = start.events;
        let mut position = 0;
        let mut last_offset = 0;
        for blob in blobs.into_iter().skip(1) {
            let entry: Entry =
                serde_json::from_slice(blob).map_err(|_| "invalid lane reconstruction")?;
            let offset = usize::try_from(entry.offset()).map_err(|_| "invalid lane offset")?;
            if offset < last_offset || offset > history.len() {
                return Err("lane reconstruction has a gap".into());
            }
            for (at, step) in fresh.lines(&history[position..offset], false) {
                if !step.write.is_empty() {
                    automatic.push_back(Automatic {
                        offset: at,
                        only_reads: only_reads(&step.write),
                    });
                }
                events.extend(step.events);
            }
            if fresh.offset != offset as u64 {
                return Err("lane reconstruction splits a protocol line".into());
            }
            position = offset;
            last_offset = offset;
            match entry {
                Entry::Input { saved, .. } => {
                    events.extend(fresh.adapter.on_input(saved.restore())?.events)
                }
                Entry::Automatic { offset } => {
                    // A read the helper never sent has no receipt, so it must not stand ahead of a later reply that has one.
                    while automatic.front().is_some_and(|a| a.only_reads && a.offset != offset) {
                        automatic.pop_front();
                    }
                    if automatic.pop_front().is_none_or(|a| a.offset != offset) {
                        return Err("lane reply reconstruction changed".into());
                    }
                }
            }
        }
        for (at, step) in fresh.lines(&history[position..], false) {
            if !step.write.is_empty() {
                automatic.push_back(Automatic {
                    offset: at,
                    only_reads: only_reads(&step.write),
                });
            }
            events.extend(step.events);
        }
        let pending = fresh.adapter.pending_requests();
        // An unsent read the app asks the agent (its context or settings) waits on nothing: the agent never blocks on
        // it, and its next live answer simply refreshes the meter. Any other unsent write may be a reply the agent
        // waits for, which a replay must never send (rule S3), so it leaves the lane without a live history.
        let missing = !complete || automatic.iter().any(|a| !a.only_reads);
        // An idle agent blocked only on such a reply loses nothing to ordinary Resume.
        let idle = complete && fresh.adapter.safe_idle();
        let mut last_ask = HashMap::new();
        for (index, event) in events.iter().enumerate() {
            if matches!(
                s(event, "event").as_str(),
                "approval.request" | "clarify.request"
            ) {
                last_ask.insert(s(event, "request_id"), index);
            }
        }
        fresh.event_seq = events.len() as u64;
        let mut emitted = Vec::new();
        for (index, mut event) in events.into_iter().enumerate() {
            // Every turn the history starts is counted, shown or not (item 221k), so each keeps the number the live lane gave it and the
            // count after the replay is the live one: the asks and a missing history are left out only below.
            fresh.number(&mut event);
            let kind = s(&event, "event");
            let ask = matches!(kind.as_str(), "approval.request" | "clarify.request");
            if ask
                && (missing
                    || !pending.contains(&s(&event, "request_id"))
                    || last_ask.get(&s(&event, "request_id")) != Some(&index))
            {
                // A question left out brings no card back, but live the running turn's words started again at it, so it still goes to
                // the chat's journal gate for its stream to count, marked for that alone (item 221k, `adopt::STREAM_ONLY`). An approval
                // starts no words again, and a lane without its whole history streams nothing.
                if !missing && kind == "clarify.request" {
                    event["replay"] = Value::Bool(true);
                    event["daemon_event"] = json!(format!("{}:{}", self.id, index + 1));
                    event[super::adopt::STREAM_ONLY] = Value::Bool(true);
                    emitted.push(event);
                }
                continue;
            }
            if missing && kind != "session.info" {
                continue;
            }
            event["replay"] = Value::Bool(true);
            event["daemon_event"] = json!(format!("{}:{}", self.id, index + 1));
            emitted.push(event);
        }
        fresh.history_missing = missing;
        fresh.stderr = std::mem::take(&mut self.stderr);
        // A stderr line still being dropped when the replay ends goes on being dropped (CodeRabbit on #934).
        fresh.stderr_discarding = self.stderr_discarding;
        // The adapter made from the tape's seed has no server: the ones this lane was handed go on to it, after its replay.
        if let Some(servers) = self.servers.take() {
            fresh.hand_servers(servers);
        }
        *self = fresh;
        emitted.insert(0, ev(
            "session.kept",
            json!({"history_missing": missing, "idle": missing && idle, "adopted": true}),
        ));
        if !missing {
            emitted.push(ev("session.live", json!({})));
        }
        Ok(emitted)
    }
}

fn blobs(bytes: &[u8]) -> Result<Vec<&[u8]>, String> {
    if bytes.len() > LANE_HISTORY {
        return Err("lane reconstruction too large".into());
    }
    let mut position = 0;
    let mut out = Vec::new();
    while position < bytes.len() {
        if out.len() >= 65_536 { return Err("too many lane reconstruction entries".into()); }
        let end = position
            .checked_add(4)
            .ok_or("invalid lane reconstruction")?;
        let header: [u8; 4] = bytes
            .get(position..end)
            .ok_or("truncated lane reconstruction")?
            .try_into()
            .unwrap();
        let length = u32::from_be_bytes(header) as usize;
        position = end;
        let end = position
            .checked_add(length)
            .ok_or("invalid lane reconstruction")?;
        out.push(
            bytes
                .get(position..end)
                .ok_or("truncated lane reconstruction")?,
        );
        position = end;
    }
    Ok(out)
}

#[derive(Clone)]
pub(super) struct Remote {
    key: String,
    record: SessionRecord,
    client: Arc<Client>,
    state: Arc<Mutex<State>>,
    sink: Sink,
}

fn bytes(lines: &[String]) -> Vec<u8> {
    let mut out = Vec::new();
    for line in lines {
        out.extend_from_slice(line.as_bytes());
        out.push(b'\n');
    }
    out
}
fn emit(sink: &Sink, events: Vec<Event>) {
    for event in events {
        (sink.lock().unwrap())(ChatOut::Event(event));
    }
}
fn automatic(client: &Client, id: &str, offset: u64, lines: &[String]) -> Result<(), String> {
    if lines.is_empty() {
        return Ok(());
    }
    let tape = serde_json::to_vec(&Entry::Automatic { offset }).map_err(|e| e.to_string())?;
    client.lane_input(id, &bytes(lines), &tape)
}

/// A sink that holds what it is given until it is opened, then hands the held events on in order and passes the rest straight
/// through (267b review): a reattach's replay reaches the page only once the lane it describes takes the page's input.
struct Gate {
    held: Arc<Mutex<Option<Vec<ChatOut>>>>,
    to: Sink,
}
impl Gate {
    fn new(to: Sink) -> Self {
        Self { held: Arc::new(Mutex::new(Some(vec![]))), to }
    }
    fn sink(&self) -> Sink {
        let (held, to) = (self.held.clone(), self.to.clone());
        // The held list stays locked while an event is handed on, so one the reading thread gives meanwhile waits behind it.
        Arc::new(Mutex::new(Box::new(move |out| match held.lock().unwrap().as_mut() {
            Some(waiting) => waiting.push(out),
            None => (to.lock().unwrap())(out),
        })))
    }
    fn open(self) {
        let mut held = self.held.lock().unwrap();
        // The destination stays locked for the whole drain, not per event: the page's own input replies go to it directly once
        // the new lane is listed, and one slipping in between two held events would reach the page ahead of a lower ordinal, which
        // the page then drops as stale.
        let mut to = self.to.lock().unwrap();
        for out in held.take().unwrap_or_default() {
            (*to)(out);
        }
    }
}

/// The page learns that this process can no longer be shown live, so it offers Stop and Resume. Nothing is stopped.
fn without_history(sink: &Sink) {
    emit(
        sink,
        vec![ev(
            "session.kept",
            json!({"history_missing": true, "idle": false, "adopted": true}),
        )],
    );
}

/// The page learns that this process's connection to the helper ended and is being made again (item 267): the row says so, with
/// no Stop or Resume yet, since the replay that follows makes it live again by itself. Nothing is stopped and nothing is sent.
fn reconnecting(sink: &Sink) {
    emit(
        sink,
        vec![ev(
            "session.kept",
            json!({"history_missing": true, "idle": false, "adopted": true, "reconnecting": true}),
        )],
    );
}

fn receive(state: &Arc<Mutex<State>>, sink: &Sink, client: &Client, id: &str, output: LaneOut) {
    let mut state = state.lock().unwrap();
    match output {
        LaneOut::Data(stream, data) => {
            let credit = data.len() as u64;
            match stream {
                Stream::Reconstruction if state.replaying => {
                    if state.tape.len().saturating_add(data.len()) <= LANE_HISTORY {
                        state.tape.extend(data);
                    } else {
                        state.history_missing = true;
                    }
                }
                Stream::Output if state.replaying => {
                    if state.history.len().saturating_add(data.len()) <= LANE_HISTORY {
                        state.history.extend(data);
                    } else {
                        state.history_missing = true;
                    }
                }
                Stream::Output if !state.history_missing => {
                    if state.pending.len().saturating_add(data.len()) > LANE_HISTORY {
                        state.pending.clear();
                        state.history_missing = true;
                        without_history(sink);
                        client.ack(id, credit);
                        return;
                    }
                    let mut events = vec![];
                    for (offset, step) in state.lines(&data, true) {
                        // A live reply that could not be sent leaves this adapter ahead of the agent: stop reading
                        // its lines as live, and never retry the reply on our own.
                        if !state.history_missing && automatic(client, id, offset, &step.write).is_err() {
                            state.history_missing = true;
                        }
                        events.extend(step.events);
                    }
                    let events = state.stamp(events);
                    emit(sink, events);
                    if state.history_missing {
                        without_history(sink);
                    }
                }
                Stream::Stderr => {
                    let st = &mut *state;
                    super::subagents::push_tail(&mut st.stderr, &mut st.stderr_discarding, &String::from_utf8_lossy(&data), STDERR_HISTORY);
                }
                _ => {}
            }
            client.ack(id, credit);
        }
        LaneOut::ReplayEnd { complete } => {
            let whole = complete && !state.history_missing;
            match state.replay(whole) {
                Ok(events) => emit(sink, events),
                Err(_) => {
                    state.replaying = false;
                    state.history_missing = true;
                    state.tape.clear();
                    state.history.clear();
                    without_history(sink);
                }
            }
        }
        LaneOut::Unavailable | LaneOut::Released => {
            state.replaying = false;
            state.history_missing = true;
            state.pending.clear();
            state.tape.clear();
            state.history.clear();
            // The whole connection ended, and the lanes' reconnect waits for that end (item 267): the row says it is reconnecting,
            // and takes no input meanwhile, as one without history takes none. The reconnect then replays it or, failing, says it
            // runs without history. A lane the helper let go of (`Released`) says so at once, whatever became of the connection
            // meanwhile: it is another attach's now, and taking it up again would be a second reader of one lane.
            if matches!(output, LaneOut::Unavailable) && !client.alive() && client.watched() {
                state.lost = true;
                reconnecting(sink);
            } else {
                without_history(sink);
            }
        }
        LaneOut::Exit(code) => {
            state.exited = true;
            let err = state.adapter.explain(&exit_why(code, &super::subagents::without_values(&state.stderr, &state.kept)));
            if state.adapter.in_turn() && !state.history_missing {
                // the end of the turn the agent left running names that turn's row, as its own end would have (item 221k)
                let mut end = exit_turn_end(code, &err);
                state.number(&mut end);
                emit(sink, vec![end]);
            }
            (sink.lock().unwrap())(ChatOut::Exit(code, err));
        }
    }
}

/// The most an input's write to agent `agent` can hold, known before the adapter takes the input: its text as JSON escapes it
/// and, for Claude Code and oh-my-pi, which send a picture inline, each picture's base64 (Codex reads the saved copy itself, by its path),
/// with room for the line around them and anything the adapter writes with it.
fn write_bound(agent: &str, input: &Input) -> usize {
    const ROOM: usize = 64 * 1024;
    let escaped = |text: &str| serde_json::to_string(text).map_or(usize::MAX, |s| s.len());
    let body = match input {
        Input::Send { text, images, .. } => images.iter().fold(escaped(text), |n, p| {
            // oh-my-pi takes a picture inline as Claude Code does (its rpc prompt's `images`); an ACP agent takes none here
            let inline = if matches!(agent, "claude" | "omp") { p.data.len().saturating_add(p.mime.len()) } else { 0 };
            n.saturating_add(escaped(&p.path)).saturating_add(inline)
        }),
        Input::Steer { text, .. } => escaped(text),
        Input::Clarify { answer, .. } => serde_json::to_string(answer).map_or(usize::MAX, |s| s.len()),
        _ => 0,
    };
    body.saturating_add(ROOM)
}

/// Write one input to a kept lane's adapter and daemon while holding its state lock (used by both `remote_input` and
/// `remote_lane_stop` so every kept-lane write obeys the exact same bounds, tape entry, and history-missing rules).
fn send_remote_input(remote: &Remote, state: &mut State, input: Input) -> Result<(), String> {
    if state.exited {
        return Err("the agent has ended".into());
    }
    if state.replaying {
        return Err("lane is still being handed back".into());
    }
    // Without a whole history this adapter's turn, asks and request numbers are unknown, so nothing is written
    // through it, a Stop included: only the page's own Stop and Resume buttons, which close the process, act here.
    if state.history_missing {
        return Err("lane is running without history; Stop or Resume first".into());
    }
    let saved = SavedInput::new(input.clone());
    let tape = serde_json::to_vec(&Entry::Input {
        offset: state.offset,
        saved,
    })
    .map_err(|e| e.to_string())?;
    // Refused before the adapter changes, so a message that cannot travel leaves the lane exactly as it was: its entry, and
    // what its write to the agent can hold at most (153h review), against the limits `lane_input` checks.
    if tape.len() > crate::term_daemon::client::LANE_TAPE_MAX
        || write_bound(&remote.record.label, &input).saturating_add(tape.len())
            > crate::term_daemon::client::LANE_INPUT_MAX
    {
        return Err("lane input is too large for the terminal helper".into());
    }
    let step = state.adapter.on_input(input)?;
    let result = remote
        .client
        .lane_input(&remote.record.id, &bytes(&step.write), &tape);
    if result.is_err() {
        // The adapter now expects a reply the agent may never have been sent. It stops being live, and nothing is
        // retried by itself: the page offers Stop and Resume, and a later attach rebuilds from the daemon's tape.
        state.history_missing = true;
        without_history(&remote.sink);
        return result;
    }
    let events = state.stamp(step.events);
    emit(&remote.sink, events);
    result
}

/// The refusal of a start for a session whose lane the helper may keep, when the helper cannot be asked: the page keeps the
/// row paused, with its flag, and says so (`daemon.kept.unreachable`).
pub(crate) const KEPT_UNREACHABLE: &str = "kept lane unreachable";

impl ChatSessions {
    /// The daemon's records of one page session, without those this app already closed: their hang-up and kill are
    /// under way, and they hold no work a new start could duplicate.
    fn lane_records(&self, client: &Client, key: &str) -> Result<Vec<SessionRecord>, String> {
        let prefix = format!("lane-{key}-");
        let closed = self.closed_lanes.lock().unwrap().clone();
        Ok(client
            .list()?
            .into_iter()
            .filter(|r| r.kind == SessionKind::Lane && r.id.starts_with(&prefix) && !closed.contains(&r.id))
            .collect())
    }

    /// Restart and Resume follow the lane's own end or an explicit Stop. A record of this session that ended holds
    /// no process, so it is cleared (closing a tombstone signals nothing); one this app closed is already being
    /// ended; one still running otherwise is someone's work, which a new start never replaces.
    pub(super) fn free_lane_key(&self, client: &Client, key: &str) -> Result<(), String> {
        let prefix = format!("lane-{key}-");
        let closed = self.closed_lanes.lock().unwrap().clone();
        for record in client
            .list()?
            .into_iter()
            .filter(|r| r.kind == SessionKind::Lane && r.id.starts_with(&prefix))
        {
            if matches!(record.status, SessionState::Running {}) {
                if closed.contains(&record.id) {
                    continue;
                }
                return Err("a kept lane already uses this session; open or stop that lane first".into());
            }
            client.close_checked(&record.id)?;
            self.closed_lanes.lock().unwrap().remove(&record.id);
            self.remote.lock().unwrap().retain(|_, remote| remote.record.id != record.id);
        }
        Ok(())
    }

    fn closed(&self, remote: &Remote) {
        self.closed_lanes.lock().unwrap().insert(remote.record.id.clone());
    }

    /// Asks for the lanes' reconnect when `client`'s connection ends (item 267), once a connection. Before this item a lane whose
    /// connection ended showed "Running without history" until the next launch (153e's rule). The hook holds this app's sessions
    /// weakly, so it keeps nothing alive, and a ChatSessions made without [`ChatSessions::new`] (a test's) asks for none.
    fn watch(&self, client: &Arc<Client>) {
        let me = self.me.clone();
        if me.strong_count() == 0 {
            return;
        }
        let dead = Arc::downgrade(client);
        client.on_end_once(move || {
            // its own thread: the hook runs on the thread that read the connection, and the reconnect waits on a new one
            thread::spawn(move || {
                if let (Some(chats), Some(dead)) = (me.upgrade(), dead.upgrade()) {
                    chats.reconnect_lanes(&dead);
                }
            });
        });
    }

    /// Puts a lane in the list under the page's id and asks for its connection's reconnect (item 267). The connection can end
    /// between the lane's attach and this insert: its end then marked the lane lost and ran the one hook before the lane was in
    /// the list, so that reconnect found nothing and the row would say "reconnecting" for good. Asking again once the lane is
    /// listed covers it; a reconnect that has nothing lost to take up returns at once, and they run one at a time.
    fn publish(&self, id: u32, remote: Remote) {
        let client = remote.client.clone();
        self.watch(&client);
        self.remote.lock().unwrap().insert(id, remote);
        if !client.alive() {
            let me = self.me.clone();
            thread::spawn(move || {
                if let Some(chats) = me.upgrade() {
                    chats.reconnect_lanes(&client);
                }
            });
        }
    }

    /// The lanes' reconnect (item 267): after the connection `dead` ended, reaches the same helper again ([`Backend::redial`],
    /// trying for [`REDIAL_FOR`], never starting one) and takes each lane that heard that end up again under the id the page
    /// already has, through the same attach and replay as a page that comes back ([`ChatSessions::try_attach_lane`]). It never
    /// starts an agent and never sends one a byte of input: an attach is a message to the helper, and the replay rebuilds the
    /// lane's adapter from the helper's record without writing anything (rule S3). A lane it cannot take up again says it runs
    /// without history, as every lane did before this item, and keeps its Stop and Resume.
    ///
    /// [`Backend::redial`]: crate::term_daemon::client::Backend::redial
    /// [`REDIAL_FOR`]: crate::term_daemon::client::REDIAL_FOR
    pub(super) fn reconnect_lanes(&self, dead: &Arc<Client>) {
        let _one = self.reconnecting.lock().unwrap();
        let lost = || -> Vec<(u32, Remote)> {
            self.remote
                .lock()
                .unwrap()
                .iter()
                .filter(|(_, r)| Arc::ptr_eq(&r.client, dead) && r.state.lock().unwrap().lost)
                .map(|(id, r)| (*id, r.clone()))
                .collect()
        };
        if lost().is_empty() {
            return;
        }
        let window = self.redial_for();
        let until = Instant::now() + window;
        let mut wait = Duration::from_millis(50);
        loop {
            let client = loop {
                let reached = self.daemon.lock().unwrap().as_mut().and_then(|b| b.redial(dead));
                if reached.is_some() || Instant::now() + wait > until {
                    break reached;
                }
                thread::sleep(wait);
                wait = (wait * 2).min(Duration::from_secs(2));
            };
            // Each lane taken up again is on the new connection, whose own end asks for the next reconnect: asked before any attach,
            // so a lane that hears that end in the middle of this one waits for it too.
            if let Some(client) = &client {
                self.watch(client);
            }
            let mut again = false;
            // read again: a person's Stop may have closed one while the helper was being reached
            for (id, old) in lost() {
                let back = client.as_ref().is_some_and(|client| self.reattach(id, &old, client));
                if back {
                    continue;
                }
                // A new connection that ended under the reattach (in its list or its replay) refused nothing: the lane was never
                // listed on it, so that connection's own reconnect cannot find it. It stays lost and the helper is reached again
                // while the window lasts (267b review). A refusal on a connection that still serves is the helper's answer.
                if client.as_ref().is_some_and(|client| !client.alive()) && Instant::now() < until {
                    again = true;
                    continue;
                }
                old.state.lock().unwrap().lost = false;
                without_history(&old.sink);
            }
            if !again {
                return;
            }
            // A replacement that ended under the reattach is retried with the same bounded backoff as a failed redial, so a helper
            // that keeps closing the new connection is not hammered (the first attempt above stays immediate). The sleep never
            // outlasts the window.
            thread::sleep(wait.min(until.saturating_duration_since(Instant::now())));
            wait = (wait * 2).min(Duration::from_secs(2));
        }
    }

    /// How long a reconnect tries to reach the helper: [`REDIAL_FOR`](crate::term_daemon::client::REDIAL_FOR), or a test's own.
    fn redial_for(&self) -> Duration {
        #[cfg(test)]
        if let Some(window) = *self.redial_window.lock().unwrap() {
            return window;
        }
        crate::term_daemon::client::REDIAL_FOR
    }

    /// One lost lane taken up again on `client`, under the page's id `id`, with the page's own sink: true when the helper handed it
    /// back. It must be the very process the lane ran (its record by the helper's id, its agent and folder) and not one this app
    /// closed; one that ended while the connection was down is attached all the same, so its replay and its exit reach the row.
    fn reattach(&self, id: u32, old: &Remote, client: &Arc<Client>) -> bool {
        if self.closed_lanes.lock().unwrap().contains(&old.record.id) {
            return false;
        }
        let Ok(records) = client.list() else { return false };
        let Some(record) = records.into_iter().find(|r| r.id == old.record.id && r.kind == SessionKind::Lane) else {
            return false;
        };
        if record.label != old.record.label || record.folder != old.record.folder {
            return false;
        }
        let (seed, servers, kept) = {
            let old = old.state.lock().unwrap();
            (old.expected.clone(), old.servers.clone(), old.kept.clone())
        };
        // The fresh adapter's own start (Claude Code's `initialize`) is never sent: the agent had it at its real start (rule S3).
        let Ok((mut state, _)) = State::new(seed, true) else { return false };
        state.kept = kept;
        // An ACP lane taken up again after its connection ended keeps the servers this app read at its start or reopening (item
        // 268b): the app never closed, so nothing was reopened, and the person's approvals are the ones read then.
        if let Some(servers) = servers {
            state.hand_servers(servers);
        }
        state.id = record.id.clone();
        let state = Arc::new(Mutex::new(state));
        // The helper's answer to the attach comes after the replay has run, so the replay's `session.live` would reach the page while
        // the list still routes this id to the old, dead lane: an answer pressed then is refused there after the page's ask record has
        // settled it, and could never be given again (267b review). What the attach says is held until the new lane is listed.
        let gate = Gate::new(old.sink.clone());
        let (st, output, connection, daemon_id) = (state.clone(), gate.sink(), client.clone(), record.id.clone());
        if client
            .attach_lane(&record.id, move |out| receive(&st, &output, &connection, &daemon_id, out))
            .is_err()
        {
            return false;
        }
        let mut remotes = self.remote.lock().unwrap();
        // A person's Stop that came while the helper replayed took the lane out of the list: it stays out, and this attach goes, with
        // what it held: a stopped row is never made live again.
        if !remotes.get(&id).is_some_and(|r| Arc::ptr_eq(&r.client, &old.client)) {
            drop(remotes);
            let _ = client.detach(&record.id);
            return true;
        }
        remotes.insert(
            id,
            Remote {
                key: old.key.clone(),
                record,
                client: client.clone(),
                state,
                // The page's input finds this lane in the list from here on, but the held replay is not delivered yet. Its events go
                // through the same gate, behind what is held, so a stamped event of an input can never reach the page ahead of a
                // lower ordinal of the replay, which the page would drop as stale (CodeRabbit on #600).
                sink: gate.sink(),
            },
        );
        drop(remotes);
        gate.open();
        true
    }

    /// The lane the helper keeps for session `key`, handed back. `must_reach`: the page knows the helper may keep it (it saved
    /// the session as kept, or it is coming back to it), so a helper that cannot be asked (the switch turned off, a refused
    /// hand-over, two failed starts, a dead connection) answers [`KEPT_UNREACHABLE`] and the caller starts nothing: never a
    /// second agent beside a kept one. A degraded helper (item 153i) is reached all the same, since it keeps what it holds.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn try_attach_lane(
        &self,
        agent: &str,
        cwd: &Path,
        key: &str,
        account_env: &[(String, String)],
        ended_too: bool,
        must_reach: bool,
        sink: Sink,
    ) -> Option<Result<u32, String>> {
        keepable(agent)?;
        let client = self
            .daemon
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|backend| backend.get_existing());
        let Some(client) = client else {
            return must_reach.then(|| Err(KEPT_UNREACHABLE.into()));
        };
        let records = match self.lane_records(&client, key) {
            Ok(v) => v,
            Err(e) => return Some(Err(e)),
        };
        let running: Vec<&SessionRecord> = records
            .iter()
            .filter(|r| matches!(r.status, SessionState::Running {}))
            .collect();
        // The running process is the one to hand back. With none, the newest that ended while the app was closed is
        // attached so the row can say how it ended; two running for one session is never guessed between.
        let record = match running.as_slice() {
            [one] => (*one).clone(),
            [] if ended_too => records.iter().max_by_key(|r| r.started_at_ms)?.clone(),
            [] => return None,
            _ => return Some(Err("kept lane identity differs".into())),
        };
        if record.label != agent || Path::new(&record.folder) != cwd {
            return Some(Err("kept lane identity differs".into()));
        }
        let mut seed = Seed::new(agent, cwd, None, None, false, key)?.with_account(account_env);
        // A custom agent's adapter until the replay makes the real one from the tape's seed: its entry as it is now, or its id
        // when the person has removed it since. Only an exit before a replay finishes reads it, for its words.
        if keepable(agent) == Some(Kind::Custom) {
            let entry = crate::custom_agents::lookup(agent).unwrap_or_else(|| crate::custom_agents::CustomAgent {
                id: agent.into(),
                label: agent.into(),
                program: agent.into(),
                args: vec![],
                install: String::new(),
                registry: String::new(),
            });
            seed = seed.with_custom(&entry);
        }
        let (state, _) = match State::new(seed, true) {
            Ok(s) => s,
            Err(e) => return Some(Err(e)),
        };
        let mut state = state;
        // A lane reopened after the app restarted masks its exit reason with what its start was given, read again now: the
        // account's variables, and the values kept for a custom agent's registry entry. A keychain that cannot be read leaves
        // those out of the masking rather than refusing the reopening, which is the one exception to that masking.
        state.kept = zeroize::Zeroizing::new(account_env.iter().map(|(_, v)| v.clone()).collect());
        #[cfg(not(test))]
        if keepable(agent) == Some(Kind::Custom) {
            if let Some(c) = crate::custom_agents::lookup(agent).filter(|c| !c.registry.is_empty()) {
                if let Ok(values) = crate::acp_env::for_start(&c) {
                    state.kept.extend(values.iter().map(|(_, v)| v.clone()));
                }
            }
        }
        // A running ACP lane reopened has its MCP servers asked again (item 268b, the owner's choice of 6 Dec 2026): the person's
        // approvals and the app's own list are read now, as a new start reads them, never seeded by name, so a server whose
        // approval was taken back while the app was away is not handed to a conversation the agent opens from here on. An ended
        // lane opens nothing, so nothing is read for it.
        if matches!(keepable(agent), Some(Kind::Acp | Kind::Custom)) && matches!(record.status, SessionState::Running {}) {
            state.hand_servers(self.reask_servers(agent, cwd, account_env));
        }
        state.id = record.id.clone();
        let state = Arc::new(Mutex::new(state));
        let (st, output, connection, daemon_id) = (
            state.clone(),
            sink.clone(),
            client.clone(),
            record.id.clone(),
        );
        if let Err(e) = client.attach_lane(&record.id, move |out| {
            receive(&st, &output, &connection, &daemon_id, out)
        }) {
            return Some(Err(e));
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        self.publish(id, Remote { key: key.to_string(), record, client, state, sink });
        Some(Ok(id))
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn spawn_lane<F>(
        &self,
        seed: Seed,
        servers: Option<crate::acp_mcp::Approved>,
        argv: Vec<OsString>,
        cwd: &Path,
        path_env: Option<OsString>,
        env: &[(String, String)],
        client: Arc<Client>,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(ChatOut) + Send + 'static,
    {
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err(format!("not a folder: {}", cwd.display()));
        }
        let command = command_for(&argv, cwd, path_env, env)?;
        let argv = command
            .get_program()
            .to_str()
            .into_iter()
            .chain(command.get_args().filter_map(|a| a.to_str()))
            .map(str::to_owned)
            .collect::<Vec<_>>();
        if argv.len() != command.get_args().count() + 1 {
            return Err("lane helper requires UTF-8".into());
        }
        // The daemon receives the same inherited and overriding environment as Command, consumed only by spawn.
        let mut environment: Environment = std::env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
            .collect();
        for (key, value) in command.get_envs() {
            let key = key.to_str().ok_or("lane helper requires UTF-8")?;
            match value {
                Some(v) => {
                    environment.insert(
                        key.into(),
                        v.to_str().ok_or("lane helper requires UTF-8")?.into(),
                    );
                }
                None => {
                    environment.remove(key);
                }
            }
        }
        let reconstruction = serde_json::to_vec(&seed).map_err(|e| e.to_string())?;
        let (state, first) = State::new(seed.clone(), false)?;
        let mut state = state;
        state.kept = zeroize::Zeroizing::new(env.iter().map(|(_, v)| v.clone()).collect());
        // An ACP lane's servers, read by its start, reach the agent's first `session/new` from memory (item 268b): the seed the
        // adapter is made from holds only their names.
        if let Some(servers) = servers {
            state.hand_servers(servers);
        }
        let sink: Sink = Arc::new(Mutex::new(Box::new(sink)));
        let suffix = crate::term_daemon::client::session_id(0)
            .rsplit_once('-')
            .unwrap()
            .1
            .to_owned();
        let key = seed.key.clone();
        let daemon_id = format!("lane-{key}-{suffix}");
        state.id = daemon_id.clone();
        let first_events = state.stamp(first.events);
        let state = Arc::new(Mutex::new(state));
        let (st, output, connection, output_id) = (
            state.clone(),
            sink.clone(),
            client.clone(),
            daemon_id.clone(),
        );
        emit(
            &sink,
            vec![ev(
                "session.kept",
                json!({"history_missing": false, "idle": false, "adopted": false}),
            )],
        );
        let record = client.open_lane(
            OpenRequest {
                id: daemon_id.clone(),
                kind: SessionKind::Lane,
                label: seed.agent,
                folder: seed.cwd,
                size: Size { rows: 24, cols: 80 },
                keep: true,
                meta: Metadata::default(),
                launch: LaunchPlan {
                    argv,
                    env: environment,
                },
                reconstruction,
            },
            move |out| receive(&st, &output, &connection, &output_id, out),
        )?;
        // A failed open or first write never retries locally, because the agent may already be running.
        if let Err(e) = automatic(&client, &daemon_id, 0, &first.write) {
            state.lock().unwrap().history_missing = true;
            return Err(e);
        }
        emit(&sink, first_events);
        emit(&sink, vec![ev("session.live", json!({}))]);
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        self.publish(id, Remote { key, record, client, state, sink });
        Ok(id)
    }

    pub(super) fn remote_input(&self, id: u32, input: Input) -> Option<Result<(), String>> {
        let remote = self.remote.lock().unwrap().get(&id).cloned()?;
        let mut state = remote.state.lock().unwrap();
        Some(send_remote_input(&remote, &mut state, input))
    }

    /// The newest kept lane open for SESSIONS row `session` (item 221l), or None when none is attached here.
    fn remote_lane_chat(&self, session: &str) -> Option<u32> {
        self.remote
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, remote)| remote.key == session)
            .map(|(id, _)| *id)
            .max()
    }

    /// Stop turn `turn_id` (`cl-<16hex>-<n>`, `turns::lane_row_id`) of SESSIONS row `session`'s kept lane and no other (item 221l).
    /// Takes the chat's stop gate so no concurrent send or steer can start a turn between the check and the interrupt, and keeps the
    /// lane's state locked from checking its adapter through writing `Input::Interrupt` so no output or exit from the helper can
    /// land in between either. Re-checks `shows` right before writing (rule 4). Refuses a lane that is replaying or missing its
    /// history without touching it (`not_taken`), an idle or exited lane (`not_running`), and a running turn whose row id differs
    /// (`ended`).
    pub(super) fn remote_lane_stop(
        &self,
        session: &str,
        turn_id: &str,
        shows: &dyn Fn() -> bool,
    ) -> crate::session_core::lane_commands::LaneReceipt {
        use crate::session_core::lane_commands::LaneReceipt;
        let Some(id) = self.remote_lane_chat(session) else {
            return LaneReceipt::refused("gone");
        };
        // Same lock order as `ChatSessions::input`: per-chat stop gate -> `self.remote` -> `remote.state`.
        let gate = self.gate(id);
        let _gate = gate.lock().unwrap_or_else(|e| e.into_inner());
        let Some(remote) = self.remote.lock().unwrap().get(&id).cloned() else {
            return LaneReceipt::refused("gone");
        };
        if remote.key != session {
            return LaneReceipt::refused("gone");
        }
        let mut state = remote.state.lock().unwrap();
        if state.exited {
            return LaneReceipt::refused("not_running");
        }
        if state.replaying || state.history_missing {
            return LaneReceipt::refused("not_taken");
        }
        if !state.adapter.in_turn() {
            return LaneReceipt::refused("not_running");
        }
        if state.turns == 0
            || state.id.is_empty()
            || crate::session_core::turns::lane_row_id(&state.id, state.turns) != turn_id
        {
            return LaneReceipt::refused("ended");
        }
        if !shows() {
            return LaneReceipt::refused("not_shown");
        }
        match send_remote_input(&remote, &mut state, Input::Interrupt) {
            Ok(()) => LaneReceipt::Stopped,
            Err(_) => LaneReceipt::refused("not_taken"),
        }
    }

    /// A note the app adds beside the agent's own events. It is no part of the agent's stream, so a replay never repeats it.
    pub(super) fn remote_note(&self, id: u32, event: Event) {
        let sink = self.remote.lock().unwrap().get(&id).map(|remote| remote.sink.clone());
        if let Some(sink) = sink {
            emit(&sink, vec![event]);
        }
    }

    pub(super) fn remote_models(&self, id: u32) -> Option<Vec<String>> {
        let remote = self.remote.lock().unwrap().get(&id).cloned()?;
        let models = remote.state.lock().unwrap().adapter.models();
        Some(models)
    }
    pub(super) fn close_remote(&self, id: u32) -> bool {
        let Some(remote) = self.remote.lock().unwrap().remove(&id) else {
            return false;
        };
        if remote.client.close_checked(&remote.record.id).is_ok() {
            self.closed(&remote);
        }
        true
    }
    /// A refused close keeps the lane listed, so a later start is refused rather than run beside it.
    pub(super) fn checked_remote_close(&self, id: u32) -> Option<Result<(), String>> {
        let remote = self.remote.lock().unwrap().get(&id).cloned()?;
        if let Err(error) = remote.client.close_checked(&remote.record.id) {
            return Some(Err(error));
        }
        self.closed(&remote);
        self.remote.lock().unwrap().remove(&id);
        Some(Ok(()))
    }
    pub(super) fn close_remotes(&self, keep: bool) {
        let remotes = std::mem::take(&mut *self.remote.lock().unwrap());
        for remote in remotes.into_values() {
            if keep {
                let _ = remote.client.detach(&remote.record.id);
            } else if remote.client.close_checked(&remote.record.id).is_ok() {
                self.closed(&remote);
            }
        }
    }
    pub(super) fn remote_roots(&self) -> Vec<(u32, u32, PathBuf, Option<u64>)> {
        let remote = self.remote.lock().unwrap().clone();
        let Some(client) = remote.values().next().map(|r| &r.client) else {
            return vec![];
        };
        let Ok(records) = client.list() else {
            return vec![];
        };
        records
            .into_iter()
            .filter(|r| matches!(r.status, SessionState::Running {}))
            .filter_map(|r| {
                let (id, _) = remote.iter().find(|(_, local)| local.record.id == r.id)?;
                Some((
                    *id,
                    r.process.pid,
                    PathBuf::from(r.folder),
                    Some(r.process.started),
                ))
            })
            .collect()
    }
}
