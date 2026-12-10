//! A paired phone's reads answered from the core while no page is attached (item 222): the list, a chat's view folded from its
//! journal with nothing lost or doubled, the same answer after a reload, every refusal the brief names (the switch off, a
//! phone the gate does not keep, an unknown chat, a closed stream, a journal that could not be read), each checked again after
//! the read, and each limit one past. The core is a stand-in holding made-up chats, so no agent runs.

use super::*;
use crate::remote_keys::{Device, Doc, Level};
use crate::remote_passkey::testing::{authenticator, rp, Authenticator};
use crate::session_core::agent_asks::AgentAsks;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;

pub(crate) const PHONE: &str = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
pub(crate) const OTHER: &str = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";
/// How long a test waits for a signal before it fails.
pub(crate) const WAIT: Duration = Duration::from_secs(5);

type OnRead = Box<dyn Fn() + Send + Sync>;

/// A point a call waits at when armed, saying first that it got there: how a test holds one side of a race while it runs
/// the other.
#[derive(Default)]
pub(crate) struct Hold {
    held: Mutex<Option<mpsc::Receiver<()>>>,
    entered: Mutex<Option<mpsc::Sender<()>>>,
}

impl Hold {
    pub(crate) fn arm(&self) -> (mpsc::Sender<()>, mpsc::Receiver<()>) {
        let (release, held) = mpsc::channel();
        let (entered, began) = mpsc::channel();
        *self.held.lock().unwrap() = Some(held);
        *self.entered.lock().unwrap() = Some(entered);
        (release, began)
    }

    fn pass(&self) {
        let held = self.held.lock().unwrap().take();
        if let Some(entered) = self.entered.lock().unwrap().take() {
            let _ = entered.send(());
        }
        if let Some(held) = held {
            let _ = held.recv_timeout(WAIT);
        }
    }
}

#[derive(Default)]
pub(crate) struct FakeCore {
    pub on: AtomicBool,
    pub gate: Mutex<Option<Gate>>,
    pub chats: Mutex<Vec<CoreChat>>,
    pub entries: Mutex<HashMap<String, Result<Vec<Entry>, String>>>,
    pub newest: Mutex<HashMap<String, u64>>,
    /// Run inside each journal read, so a test can change the world while a read is under way.
    pub on_read: Mutex<Option<OnRead>>,
    /// Run once, after the next journal read has taken its entries: an entry kept just after a read.
    pub after_read: Mutex<Option<OnRead>>,
    /// Run once, after the next read of the chats' list, so a test can change the world between a tick's rows and its sends.
    pub on_chats: Mutex<Option<OnRead>>,
    /// Each journal read waits here when armed, and says it began.
    pub hold: Mutex<Option<(mpsc::Sender<()>, Arc<Mutex<mpsc::Receiver<()>>>)>>,
    /// The core's real asks: a chat with an id is answered through them, under approval-core's rules.
    pub asks: AgentAsks,
    /// What reached the agent: each delivered answer's request id and option.
    pub delivered: Mutex<Vec<(String, String)>>,
    /// The chats a Stop reached.
    pub stopped: Mutex<Vec<u32>>,
    /// The counters stored, and a point each store waits at.
    pub counts: Mutex<Vec<u32>>,
    pub store_hold: Hold,
    /// A point each answer waits at before the core decides it.
    pub answer_hold: Hold,
}

impl Core for FakeCore {
    fn switch_on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }
    fn gate(&self) -> &Mutex<Option<Gate>> {
        &self.gate
    }
    fn ready(&self) -> bool {
        true
    }
    fn chats(&self) -> Vec<CoreChat> {
        // A chat with an id holds the asks the real core holds open for it.
        let chats = self.chats.lock().unwrap().iter().cloned().map(|mut c| {
            if c.id != 0 {
                c.open_asks = self.asks.open_asks(c.id);
            }
            c
        }).collect();
        // Taken before it runs, so a hook that reads the chats again does not wait on itself.
        let hook = self.on_chats.lock().unwrap().take();
        if let Some(f) = hook {
            f();
        }
        chats
    }
    fn newest_at(&self, session: &str) -> Option<u64> {
        self.newest.lock().unwrap().get(session).copied()
    }
    fn newest_seq(&self, session: &str) -> Option<u64> {
        match self.entries.lock().unwrap().get(session) {
            Some(Ok(entries)) => entries.last().map(|e| e.seq),
            _ => None,
        }
    }
    fn entries(&self, session: &str, _max: usize) -> Result<Vec<Entry>, String> {
        let hold = self.hold.lock().unwrap().clone();
        if let Some((began, release)) = hold {
            let _ = began.send(());
            let _ = release.lock().unwrap().recv_timeout(WAIT);
        }
        if let Some(f) = self.on_read.lock().unwrap().as_ref() {
            f();
        }
        let read = self.entries.lock().unwrap().get(session).cloned().unwrap_or_else(|| Ok(Vec::new()));
        // Taken before it runs, so a hook that changes the entries does not wait on itself.
        let after = self.after_read.lock().unwrap().take();
        if let Some(f) = after {
            f();
        }
        read
    }
    fn run(&self) -> String {
        "1700000000000-42".into()
    }
    fn answer(&self, chat: u32, answer: &crate::session_core::agent_asks::Answer) -> Result<crate::session_core::agent_asks::Receipt, String> {
        self.answer_hold.pass();
        let (receipt, _) = self.asks.answer_once(chat, answer, |_| {
            self.delivered.lock().unwrap().push((answer.request_id.clone(), answer.option.clone()));
            Ok(())
        });
        Ok(receipt)
    }
    fn stop(&self, chat: u32) -> Result<(), String> {
        self.stopped.lock().unwrap().push(chat);
        Ok(())
    }
    fn store_count(&self, _device: &str, count: u32) -> Result<(), String> {
        self.store_hold.pass();
        self.counts.lock().unwrap().push(count);
        Ok(())
    }
}

pub(crate) fn device(id: &str, level: Level) -> Device {
    device_with(id, level, &authenticator(0xc1, 0))
}

pub(crate) fn device_with(id: &str, level: Level, a: &Authenticator) -> Device {
    Device {
        id: id.into(),
        name: "Phone".into(),
        paired_at: 1,
        last_seen: None,
        k: "0".repeat(64),
        token_hash: "A".repeat(43),
        credential_id: crate::remote_keys::b64url(&a.passkey.credential_id),
        public_key: crate::remote_keys::b64url(&a.passkey.public_key),
        sign_count: a.passkey.sign_count,
        level,
        terminal: false,
        manage: false,
    }
}

pub(crate) fn gate_keeping(devices: Vec<Device>) -> Gate {
    let mut gate = Gate::new();
    gate.learn(&Doc { v: 1, host: None, devices });
    gate.begin(rp());
    gate
}

/// The core with `PHONE` kept at Watch, the lowest level, and the switch on.
fn setup() -> (Arc<FakeCore>, Arc<Reads>) {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(PHONE, Level::Watch)]))), ..FakeCore::default() });
    let reads = Reads::made(core.clone(), false);
    (core, reads)
}

pub(crate) fn entry(seq: u64, at: u64, event: Value) -> Entry {
    Entry { cursor: seq, session: "s1".into(), seq, at, event }
}

pub(crate) fn chat(core: &FakeCore, session: &str, title: &str, entries: Vec<Entry>) {
    core.chats.lock().unwrap().push(CoreChat { session: session.into(), title: title.into(), ..CoreChat::default() });
    if let Some(last) = entries.last() {
        core.newest.lock().unwrap().insert(session.into(), last.at);
    }
    core.entries.lock().unwrap().insert(session.into(), Ok(entries));
}

pub(crate) struct FakeReply {
    pub alive: AtomicBool,
    /// A page attached to the road.
    pub page: AtomicBool,
    /// When not 0, the number of looks at `page` after which a page attaches (the last of them still answers none): one
    /// attaching between the shell's last check and its send.
    pub page_after_looks: std::sync::atomic::AtomicUsize,
    tx: Mutex<mpsc::Sender<Value>>,
}

impl Reply for FakeReply {
    fn send(&self, message: &[u8]) -> bool {
        self.tx.lock().unwrap().send(serde_json::from_slice(message).unwrap()).is_ok()
    }
    fn alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }
    fn page_attached(&self) -> bool {
        let attached = self.page.load(Ordering::SeqCst);
        let looks = self.page_after_looks.load(Ordering::SeqCst);
        if looks > 0 {
            self.page_after_looks.store(looks - 1, Ordering::SeqCst);
            if looks == 1 {
                self.page.store(true, Ordering::SeqCst);
            }
        }
        attached
    }
    fn send_unpaged(&self, message: &[u8]) -> bool {
        // The road's lock is the test's one thread: the page read here is the one the send goes out under.
        !self.page.load(Ordering::SeqCst) && self.send(message)
    }
}

pub(crate) fn reply() -> (Arc<FakeReply>, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    (Arc::new(FakeReply { alive: AtomicBool::new(true), page: AtomicBool::new(false), page_after_looks: std::sync::atomic::AtomicUsize::new(0), tx: Mutex::new(tx) }), rx)
}

/// The session id every test's channel has, unless it names another.
pub(crate) const SESSION: u64 = 7;

pub(crate) fn ask_as(reads: &Arc<Reads>, device: &str, request: Value) -> Value {
    let (reply, rx) = reply();
    match reads.take(device, SESSION, &request, reply) {
        Some(now) => serde_json::from_slice(&now).unwrap(),
        None => rx.recv_timeout(WAIT).expect("the phone heard nothing"),
    }
}

pub(crate) fn ask(reads: &Arc<Reads>, request: Value) -> Value {
    ask_as(reads, PHONE, request)
}

pub(crate) fn refusal(id: u64, request: &str, reason: &str) -> Value {
    json!({"t": "refused", "id": id, "request": request, "reason": reason})
}

#[test]
fn the_list_is_the_recorded_chats_newest_first_each_with_its_state_and_a_masked_title() {
    let (core, reads) = setup();
    chat(&core, "s1", "Fix the build", vec![entry(1, 1_000, json!({"event": "user.message", "id": "u1", "text": "hi"}))]);
    chat(&core, "s2", "Deploy with sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", vec![entry(1, 3_000, json!({"event": "user.message", "id": "u1", "text": "go"}))]);
    chat(&core, "s3", "Quiet", vec![entry(1, 2_000, json!({"event": "user.message", "id": "u1", "text": "go"}))]);
    // A chat that has said nothing is not listed, as the page lists none.
    chat(&core, "s4", "Empty", vec![]);
    core.chats.lock().unwrap()[1].open_asks = vec![("r1".into(), 1)];
    core.chats.lock().unwrap()[2].working = true;
    let answer = ask(&reads, json!({"t": "list", "id": 3}));
    assert_eq!(answer["t"], "chats");
    assert_eq!(answer["id"], 3);
    let rows = answer["chats"].as_array().unwrap();
    let names: Vec<&str> = rows.iter().map(|r| r["chat"].as_str().unwrap()).collect();
    assert_eq!(names, ["agent:s2", "agent:s3", "agent:s1"]);
    let states: Vec<&str> = rows.iter().map(|r| r["state"].as_str().unwrap()).collect();
    assert_eq!(states, ["needs_you", "working", "done"]);
    assert_eq!(rows[0]["updatedAt"], json!(3.0));
    let title = rows[0]["title"].as_str().unwrap();
    assert!(title.starts_with("Deploy with ") && !title.contains("AAAAAAAAAAAA"), "the key in a title is masked: {title}");
}

#[test]
fn a_list_holds_at_most_its_limit_and_one_past_leaves_out_the_oldest() {
    let (core, reads) = setup();
    for n in 1..=CHATS_MAX + 1 {
        chat(&core, &format!("s{n}"), "Chat", vec![entry(1, n as u64 * 1_000, json!({"event": "user.message", "id": "u", "text": "x"}))]);
    }
    let rows = ask(&reads, json!({"t": "list", "id": 1}))["chats"].as_array().unwrap().clone();
    assert_eq!(rows.len(), CHATS_MAX);
    assert_eq!(rows[0]["chat"], format!("agent:s{}", CHATS_MAX + 1));
    assert!(rows.iter().all(|r| r["chat"] != "agent:s1"), "the oldest is the one left out");
}

/// A turn's run, as the journal keeps it: the person's message, an answer streamed as two updates of one id, a send the agent
/// dropped, the next turn's answer reusing an id, a rewind, a turn whose answers hold blocks the app reads, and a queued message.
fn a_session() -> Vec<Entry> {
    vec![
        entry(1, 1_000, json!({"event": "user.message", "id": "u1", "text": "Build it"})),
        entry(2, 1_100, json!({"event": "turn.start"})),
        entry(3, 1_200, json!({"event": "message", "id": "m1", "text": "Build"})),
        entry(4, 1_300, json!({"event": "message", "id": "m1", "text": "Building now"})),
        entry(5, 1_400, json!({"event": "turn.end"})),
        entry(6, 2_000, json!({"event": "user.message", "id": "u2", "text": "Never mind"})),
        entry(7, 2_010, json!({"event": "message.dropped", "id": "u2"})),
        entry(8, 3_000, json!({"event": "user.message", "id": "u3", "text": "Test it"})),
        entry(9, 3_100, json!({"event": "turn.start"})),
        entry(10, 3_200, json!({"event": "message", "id": "m1", "text": "Tests pass"})),
        entry(11, 3_300, json!({"event": "turn.end"})),
        entry(12, 4_000, json!({"event": "user.message", "id": "u4", "text": "Oops"})),
        entry(13, 4_100, json!({"event": "rewound", "id": "u4"})),
        entry(14, 5_000, json!({"event": "user.message", "id": "u5", "text": "Ask the helpers"})),
        // As the core journals it: the page adds the turn's `helpers` mark after (sessions.ts `leads.before`), so only the
        // block in the answer tells.
        entry(15, 5_100, json!({"event": "turn.start"})),
        entry(16, 5_200, json!({"event": "message", "id": "m9", "text": "Starting two.\n```manut-helpers\n{\"helpers\": []}\n```"})),
        entry(17, 5_300, json!({"event": "turn.end"})),
        entry(18, 6_000, json!({"event": "user.message", "id": "u6", "text": "Later"})),
        entry(19, 6_010, json!({"event": "message.queued", "id": "u6"})),
        entry(20, 6_020, json!({"event": "approval.request", "request_id": "r1", "title": "Run a command", "command": "make"})),
    ]
}

#[test]
fn open_folds_the_journal_into_the_chats_messages_with_nothing_lost_or_doubled() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    let answer = ask(&reads, json!({"t": "open", "id": 4, "chat": "agent:s1"}));
    assert_eq!(answer["t"], "chat");
    assert_eq!(answer["id"], 4);
    // The core's own cursor: this run's journal and the chat's projection, at its start.
    assert_eq!(answer["cursor"], json!({"journal": "core:1700000000000-42:1", "seq": 0}));
    let view = &answer["view"];
    assert_eq!(view["chat"], "agent:s1");
    assert_eq!(view["state"], "done");
    assert_eq!(view["step"], Value::Null);
    let said: Vec<(String, String)> = view["messages"].as_array().unwrap().iter().map(|m| (m["id"].as_str().unwrap().into(), m["text"].as_str().unwrap().into())).collect();
    let want: Vec<(String, String)> = [("u1", "Build it"), ("m1#0", "Building now"), ("u3", "Test it"), ("m1", "Tests pass"), ("u5", "Ask the helpers"), ("u6", "Later")]
        .iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect();
    assert_eq!(said, want, "a dropped send, a rewound message and a turn's own blocks are left out, and one id across two turns is two rows");
    assert_eq!(view["messages"][5]["queued"], true);
    assert_eq!(view["messages"][0]["ts"], json!(1.0));
    // The ask is not open in the core, so it is not shown.
    assert_eq!(view["asks"], json!([]));
}

#[test]
fn a_catchup_sends_the_whole_chat_and_the_same_again_after_a_reload() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    let opened = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}));
    // A catch-up from the page's cursor, or from the core's own, is the whole chat: the phone replaces what it holds with it.
    let page_cursor = ask(&reads, json!({"t": "catchup", "id": 2, "chat": "agent:s1", "cursor": {"journal": "page-1", "seq": 3}, "compact": true}));
    let own_cursor = ask(&reads, json!({"t": "catchup", "id": 3, "chat": "agent:s1", "cursor": opened["cursor"]}));
    for caught in [&page_cursor, &own_cursor] {
        assert_eq!(caught["t"], "chat");
        assert_eq!(caught["view"], opened["view"]);
        assert_eq!(caught["cursor"], opened["cursor"]);
    }
    // A reload of the page changes nothing the core holds: a new set of reads (as after the page's reset) answers the same.
    let again = Reads::made(core.clone(), false);
    assert_eq!(ask(&again, json!({"t": "catchup", "id": 5, "chat": "agent:s1"}))["view"], opened["view"]);
}

#[test]
fn a_view_carries_the_newest_messages_up_to_its_limit() {
    let (core, reads) = setup();
    let entries = (1..=MESSAGES_MAX as u64 + 1).map(|n| entry(n, n * 1_000, json!({"event": "user.message", "id": format!("u{n}"), "text": "x"}))).collect();
    chat(&core, "s1", "Long", entries);
    let messages = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}))["view"]["messages"].as_array().unwrap().clone();
    assert_eq!(messages.len(), MESSAGES_MAX);
    assert_eq!(messages[0]["id"], "u2", "the one past is the oldest, left out");
    assert_eq!(messages[MESSAGES_MAX - 1]["id"], format!("u{}", MESSAGES_MAX + 1));
}

#[test]
fn a_views_asks_are_the_open_ones_at_their_generation_with_hidden_marks_a_long_command_cut_and_offers_as_the_page_gives() {
    let (core, reads) = setup();
    let long = "a".repeat(PHONE_COMMAND_CHARS + 1);
    let fits = "b".repeat(PHONE_COMMAND_CHARS);
    chat(
        &core,
        "s1",
        "Asks",
        vec![
            entry(1, 1_000, json!({"event": "approval.request", "request_id": "r1", "title": "Run", "command": "echo hi\u{202E}x", "cwd": "/tmp/p", "choices": ["once", "deny", "session"], "ask_gen": 3})),
            entry(2, 2_000, json!({"event": "approval.request", "request_id": "r2", "title": "Settled", "command": "ls", "ask_gen": 4})),
            entry(3, 3_000, json!({"event": "approval.request", "request_id": "r3", "title": "Long", "command": long, "choices": ["once", "deny"], "ask_gen": 5})),
            entry(4, 3_500, json!({"event": "approval.request", "request_id": "r5", "title": "Fits", "command": fits, "choices": ["once", "deny"], "ask_gen": 6})),
            entry(5, 4_000, json!({"event": "clarify.request", "request_id": "r4", "question": "Which?", "questions": [{"qid": "q1", "question": "Colour?", "choices": ["red", "blue"], "multi_select": true}], "ask_gen": 7})),
            // The journal masked a key in this command: what it holds is not what runs, so it is not sent and offers only No.
            entry(6, 5_000, json!({"event": "approval.request", "request_id": "r6", "title": "Keyed", "command": format!("deploy {}", crate::mask::mask_mark()), "cwd": "/srv", "choices": ["once", "deny"], "ask_gen": 8})),
            // An ask the core opened again under a reused id: the journal's event is of the old one, so it is not shown.
            entry(7, 6_000, json!({"event": "approval.request", "request_id": "r7", "title": "Old", "command": "rm x", "choices": ["once", "deny"], "ask_gen": 9})),
        ],
    );
    core.chats.lock().unwrap()[0].open_asks = vec![("r1".into(), 3), ("r3".into(), 5), ("r4".into(), 7), ("r5".into(), 6), ("r6".into(), 8), ("r7".into(), 10)];
    let view = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}))["view"].clone();
    assert_eq!(view["state"], "needs_you");
    let asks = view["asks"].as_array().unwrap();
    let ids: Vec<&str> = asks.iter().map(|a| a["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["r1", "r3", "r5", "r4", "r6"], "the settled ask, and one whose journal event is of an earlier generation, are not shown");
    let revisions: Vec<u64> = asks.iter().map(|a| a["revision"].as_u64().unwrap()).collect();
    assert_eq!(revisions, [3, 5, 6, 7, 8], "each at its record's generation");
    assert_eq!(asks[0]["offers"], json!(["once", "deny"]), "Allow for the session stays on the Mac");
    assert_eq!(asks[0]["hidden"], true);
    assert_eq!(asks[0]["command"], "echo hi⟨U+202E⟩x");
    assert_eq!(asks[0]["cwd"], "/tmp/p");
    assert_eq!(asks[1]["long"], true);
    assert_eq!(asks[1]["offers"], json!(["deny"]), "a command cut short is not allowed from a phone");
    assert_eq!(asks[1]["command"].as_str().unwrap().len(), PHONE_COMMAND_CHARS);
    assert_eq!(asks[2].get("long"), None, "a command of exactly the limit is whole");
    assert_eq!(asks[2]["offers"], json!(["once", "deny"]));
    assert_eq!(asks[3]["kind"], "question");
    assert_eq!(asks[3]["questions"], json!([{"id": "q1", "question": "Colour?", "choices": ["red", "blue"], "multi": true}]));
    assert_eq!(asks[4]["keyed"], true);
    assert_eq!(asks[4]["command"], "");
    assert_eq!(asks[4].get("cwd"), None);
    assert_eq!(asks[4]["offers"], json!(["deny"]));
}

#[test]
fn a_view_carries_the_newest_open_asks_up_to_its_limit() {
    let (core, reads) = setup();
    let entries = (1..=ASKS_MAX as u64 + 1).map(|n| entry(n, n * 1_000, json!({"event": "clarify.request", "request_id": format!("r{n}"), "question": "?", "ask_gen": n}))).collect();
    chat(&core, "s1", "Asks", entries);
    core.chats.lock().unwrap()[0].open_asks = (1..=ASKS_MAX as u64 + 1).map(|n| (format!("r{n}"), n)).collect();
    let asks = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}))["view"]["asks"].as_array().unwrap().clone();
    assert_eq!(asks.len(), ASKS_MAX);
    assert_eq!(asks[0]["id"], "r2");
}

#[test]
fn an_answer_past_its_bytes_leaves_out_the_oldest_messages_until_it_fits() {
    let (core, reads) = setup();
    let big = "y".repeat(200 * 1024);
    let entries = (1..=6u64).map(|n| entry(n, n * 1_000, json!({"event": "user.message", "id": format!("u{n}"), "text": big}))).collect();
    chat(&core, "s1", "Big", entries);
    let answer = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}));
    assert!(serde_json::to_vec(&answer).unwrap().len() <= ANSWER_BYTES_MAX);
    let ids: Vec<&str> = answer["view"]["messages"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
    // Six of 200 KiB are one past what fits; five fit.
    assert_eq!(ids, ["u2", "u3", "u4", "u5", "u6"]);
}

#[test]
fn an_unknown_chat_a_chat_the_core_does_not_record_and_a_malformed_request_are_refused() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    assert_eq!(ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s9"})), refusal(1, "open", "no_chat"));
    assert_eq!(ask(&reads, json!({"t": "catchup", "id": 2, "chat": "folder:hermes:abc"})), refusal(2, "catchup", "no_chat"));
    assert_eq!(ask(&reads, json!({"t": "open", "id": 3, "chat": "agent:../s1"})), refusal(3, "open", "no_chat"));
    assert_eq!(ask(&reads, json!({"t": "open", "id": 4})), refusal(4, "open", "no_chat"));
    let too_long = format!("agent:s{}", "1".repeat(CHAT_ID_MAX));
    assert_eq!(ask(&reads, json!({"t": "open", "id": 5, "chat": too_long})), refusal(5, "open", "no_chat"));
    assert_eq!(ask(&reads, json!({"t": "list", "id": -1})), json!({"t": "refused", "id": null, "request": "list", "reason": "malformed"}));
    assert_eq!(ask(&reads, json!({"t": "list"})), json!({"t": "refused", "id": null, "request": "list", "reason": "malformed"}));
}

#[test]
fn the_switch_off_and_a_phone_the_gate_does_not_keep_are_refused_and_a_closed_stream_is_sent_nothing() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    core.on.store(false, Ordering::SeqCst);
    assert_eq!(ask(&reads, json!({"t": "list", "id": 1})), refusal(1, "list", "not_offered"));
    core.on.store(true, Ordering::SeqCst);
    // Not paired here, or still pending (no kept record): refused everything.
    assert_eq!(ask_as(&reads, OTHER, json!({"t": "list", "id": 2})), refusal(2, "list", "unknown_device"));
    // Before the shell has read the keychain: no grants, refused.
    *core.gate.lock().unwrap() = Some(Gate::new());
    assert_eq!(ask(&reads, json!({"t": "open", "id": 3, "chat": "agent:s1"})), refusal(3, "open", "unknown_device"));
    *core.gate.lock().unwrap() = Some(gate_keeping(vec![device(PHONE, Level::Watch)]));
    // A session that closed before its read began is sent nothing.
    let (closed, rx) = reply();
    closed.alive.store(false, Ordering::SeqCst);
    assert!(reads.take(PHONE, SESSION, &json!({"t": "list", "id": 4}), closed).is_none());
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
}

#[test]
fn what_changes_during_the_read_is_checked_again_before_the_answer_goes() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    // The switch goes off while the journal is read.
    let off = core.clone();
    *core.on_read.lock().unwrap() = Some(Box::new(move || off.on.store(false, Ordering::SeqCst)));
    assert_eq!(ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"})), refusal(1, "open", "not_offered"));
    core.on.store(true, Ordering::SeqCst);
    // The phone is unpaired while the journal is read.
    let unpair = core.clone();
    *core.on_read.lock().unwrap() = Some(Box::new(move || *unpair.gate.lock().unwrap() = Some(gate_keeping(vec![]))));
    assert_eq!(ask(&reads, json!({"t": "catchup", "id": 2, "chat": "agent:s1"})), refusal(2, "catchup", "unknown_device"));
    *core.gate.lock().unwrap() = Some(gate_keeping(vec![device(PHONE, Level::Watch)]));
    // The session closes while the journal is read: nothing is sent to it.
    let (reply, rx) = reply();
    let closing = reply.clone();
    *core.on_read.lock().unwrap() = Some(Box::new(move || closing.alive.store(false, Ordering::SeqCst)));
    assert!(reads.take(PHONE, SESSION, &json!({"t": "open", "id": 3, "chat": "agent:s1"}), reply).is_none());
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "a closed session hears nothing");
}

#[test]
fn a_journal_that_could_not_be_read_is_refused_and_not_shown_as_an_empty_chat() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    core.entries.lock().unwrap().insert("s1".into(), Err("the journal of s1 could not be read".into()));
    let answer = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}));
    assert_eq!(answer, refusal(1, "open", "not_taken"), "a fixed word, never the reason's text");
}

#[test]
fn reads_past_their_limit_are_refused_busy_at_once() {
    let (core, reads) = setup();
    chat(&core, "s1", "Build", a_session());
    let (began_tx, began) = mpsc::channel();
    let (release, held) = mpsc::channel::<()>();
    *core.hold.lock().unwrap() = Some((began_tx, Arc::new(Mutex::new(held))));
    let mut waiting = Vec::new();
    for n in 0..READS_AT_ONCE {
        let (r, rx) = reply();
        assert!(reads.take(PHONE, SESSION, &json!({"t": "open", "id": n, "chat": "agent:s1"}), r).is_none());
        waiting.push(rx);
    }
    for _ in 0..READS_AT_ONCE {
        began.recv_timeout(WAIT).expect("each read began");
    }
    let (r, _) = reply();
    let past = reads.take(PHONE, SESSION, &json!({"t": "open", "id": 99, "chat": "agent:s1"}), r).expect("answered at once");
    assert_eq!(serde_json::from_slice::<Value>(&past).unwrap(), refusal(99, "open", "busy"));
    *core.hold.lock().unwrap() = None;
    for _ in 0..READS_AT_ONCE {
        let _ = release.send(());
    }
    for rx in waiting {
        assert_eq!(rx.recv_timeout(WAIT).expect("answered")["t"], "chat");
    }
    // Every place is given back: the next read is taken.
    assert_eq!(ask(&reads, json!({"t": "list", "id": 100}))["t"], "chats");
}

#[test]
fn only_the_chat_requests_are_claimed() {
    for (message, claimed) in [
        (json!({"t": "list", "id": 1}), true),
        (json!({"t": "open", "id": 1, "chat": "agent:s1"}), true),
        (json!({"t": "catchup", "id": 1, "chat": "agent:s1"}), true),
        (json!({"t": "sim_list", "id": 1}), false),
        (json!({"t": "allow", "id": 1, "chat": "agent:s1", "ask": "open"}), true),
        (json!({"t": "reply", "id": 1, "chat": "agent:s1"}), true),
        (json!({"t": "stop", "id": 1, "chat": "agent:s1"}), true),
        (json!({"t": "search", "id": 1, "words": "list"}), false),
        (json!({"t": "send", "id": 1, "chat": "agent:s1", "message": "stop"}), false),
        (json!({"t": "status", "id": 1}), false),
    ] {
        assert_eq!(claim(&serde_json::to_vec(&message).unwrap()).is_some(), claimed, "{message}");
    }
    assert!(claim(b"list").is_none(), "not an object");
    assert!(claim(br#"{"t":"\u006cist","id":1}"#).is_some(), "an escaped spelling decodes to the same name");
}

/// Reads for the stream table's tests (`remote_streams/tests.rs`): `device` kept at Watch, and one recorded chat, `agent:s1`.
pub(crate) fn road_reads(device_id: &str) -> Arc<Reads> {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(device_id, Level::Watch)]))), ..FakeCore::default() });
    chat(&core, "s1", "Build", a_session());
    Reads::made(core, false)
}

/// A session's reply for the stream table's tests, and what it hears.
pub(crate) fn road_reply() -> (Arc<dyn Reply>, mpsc::Receiver<Value>) {
    let (r, rx) = reply();
    (r, rx)
}

/// Every block of the app's own is told by its fence, whatever its turn's marks: each word, a backtick or a tilde fence, a
/// longer fence, an inline block, the JSON on the opening line, and a later update of a hidden answer. An answer that only
/// says a word, or shows ordinary code, stays.
#[test]
fn an_answer_opening_a_block_of_the_apps_own_is_left_out_without_its_turns_mark() {
    for word in super::APP_BLOCK_WORDS {
        for said in [format!("```{word}\n{{}}\n```"), format!("~~~{word}\n{{}}\n~~~"), format!("Here.\n  ````{word} {{\"a\": 1}}\n````"), format!("```{word} {{}}```"), format!("> ```{word}\n> {{}}")] {
            assert!(super::holds_app_block(&said), "{said}");
        }
    }
    for said in ["The helpers are done.", "```rust\nfn helpers() {}\n```", "``helpers``", "```helpersx\n```", "```manut-sharer\n```"] {
        assert!(!super::holds_app_block(said), "{said}");
    }
    let (core, reads) = setup();
    chat(
        &core,
        "s1",
        "Build",
        vec![
            entry(1, 1_000, json!({"event": "user.message", "id": "u1", "text": "Share it"})),
            entry(2, 1_100, json!({"event": "turn.start"})),
            entry(3, 1_200, json!({"event": "message", "id": "m1", "text": "Sharing.\n```manut-share\n{}"})),
            entry(4, 1_300, json!({"event": "message", "id": "m1", "text": "Sharing."})),
            entry(5, 1_400, json!({"event": "message", "id": "m2", "text": "Done."})),
            entry(6, 1_500, json!({"event": "turn.end"})),
        ],
    );
    let answer = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}));
    let said: Vec<&str> = answer["view"]["messages"].as_array().unwrap().iter().map(|m| m["text"].as_str().unwrap()).collect();
    assert_eq!(said, vec!["Share it", "Done."]);
}
