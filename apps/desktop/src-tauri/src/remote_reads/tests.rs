//! A paired phone's reads answered from the core while no page is attached (item 222): the list, a chat's view folded from its
//! journal with nothing lost or doubled, the same answer after a reload, every refusal the brief names (the switch off, a
//! phone the gate does not keep, an unknown chat, a closed stream, a journal that could not be read), each checked again after
//! the read, and each limit one past. The core is a stand-in holding made-up chats, so no agent runs.

use super::*;
use crate::remote_keys::{Device, Doc, Level};
use crate::remote_passkey::testing::{authenticator, rp};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;

const PHONE: &str = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";
const OTHER: &str = "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D";
/// How long a test waits for a signal before it fails.
const WAIT: Duration = Duration::from_secs(5);

type OnRead = Box<dyn Fn() + Send + Sync>;

#[derive(Default)]
struct FakeCore {
    on: AtomicBool,
    gate: Mutex<Option<Gate>>,
    chats: Mutex<Vec<CoreChat>>,
    entries: Mutex<HashMap<String, Result<Vec<Entry>, String>>>,
    newest: Mutex<HashMap<String, u64>>,
    /// Run inside each journal read, so a test can change the world while a read is under way.
    on_read: Mutex<Option<OnRead>>,
    /// Each journal read waits here when armed, and says it began.
    hold: Mutex<Option<(mpsc::Sender<()>, Arc<Mutex<mpsc::Receiver<()>>>)>>,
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
        self.chats.lock().unwrap().clone()
    }
    fn newest_at(&self, session: &str) -> Option<u64> {
        self.newest.lock().unwrap().get(session).copied()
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
        self.entries.lock().unwrap().get(session).cloned().unwrap_or_else(|| Ok(Vec::new()))
    }
    fn run(&self) -> String {
        "1700000000000-42".into()
    }
}

fn device(id: &str, level: Level) -> Device {
    let a = authenticator(0xc1, 0);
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

fn gate_keeping(devices: Vec<Device>) -> Gate {
    let mut gate = Gate::new();
    gate.learn(&Doc { v: 1, host: None, devices });
    gate.begin(rp());
    gate
}

/// The core with `PHONE` kept at Watch, the lowest level, and the switch on.
fn setup() -> (Arc<FakeCore>, Arc<Reads>) {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(PHONE, Level::Watch)]))), ..FakeCore::default() });
    let reads = Reads::new(core.clone());
    (core, reads)
}

fn entry(seq: u64, at: u64, event: Value) -> Entry {
    Entry { cursor: seq, session: "s1".into(), seq, at, event }
}

fn chat(core: &FakeCore, session: &str, title: &str, entries: Vec<Entry>) {
    core.chats.lock().unwrap().push(CoreChat { session: session.into(), title: title.into(), ..CoreChat::default() });
    if let Some(last) = entries.last() {
        core.newest.lock().unwrap().insert(session.into(), last.at);
    }
    core.entries.lock().unwrap().insert(session.into(), Ok(entries));
}

struct FakeReply {
    alive: AtomicBool,
    tx: Mutex<mpsc::Sender<Value>>,
}

impl Reply for FakeReply {
    fn send(&self, message: &[u8]) -> bool {
        self.tx.lock().unwrap().send(serde_json::from_slice(message).unwrap()).is_ok()
    }
    fn alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }
}

fn reply() -> (Arc<FakeReply>, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    (Arc::new(FakeReply { alive: AtomicBool::new(true), tx: Mutex::new(tx) }), rx)
}

fn ask_as(reads: &Arc<Reads>, device: &str, request: Value) -> Value {
    let (reply, rx) = reply();
    match reads.take(device, &request, reply) {
        Some(now) => serde_json::from_slice(&now).unwrap(),
        None => rx.recv_timeout(WAIT).expect("the phone heard nothing"),
    }
}

fn ask(reads: &Arc<Reads>, request: Value) -> Value {
    ask_as(reads, PHONE, request)
}

fn refusal(id: u64, request: &str, reason: &str) -> Value {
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
    core.chats.lock().unwrap()[1].open_asks = vec!["r1".into()];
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
        entry(15, 5_100, json!({"event": "turn.start", "helpers": true})),
        entry(16, 5_200, json!({"event": "message", "id": "m9", "text": "```helper\nsecret plan\n```"})),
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
    assert_eq!(answer["cursor"], json!({"journal": "core:1700000000000-42", "seq": 20}));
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
    let again = Reads::new(core.clone());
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
fn a_views_asks_are_the_open_ones_none_answerable_here_with_hidden_marks_and_a_long_command_cut() {
    let (core, reads) = setup();
    let long = "a".repeat(PHONE_COMMAND_CHARS + 1);
    let fits = "b".repeat(PHONE_COMMAND_CHARS);
    chat(
        &core,
        "s1",
        "Asks",
        vec![
            entry(1, 1_000, json!({"event": "approval.request", "request_id": "r1", "title": "Run", "command": "echo hi\u{202E}x", "cwd": "/tmp/p", "choices": ["once", "deny"]})),
            entry(2, 2_000, json!({"event": "approval.request", "request_id": "r2", "title": "Settled", "command": "ls"})),
            entry(3, 3_000, json!({"event": "approval.request", "request_id": "r3", "title": "Long", "command": long})),
            entry(4, 3_500, json!({"event": "approval.request", "request_id": "r5", "title": "Fits", "command": fits})),
            entry(5, 4_000, json!({"event": "clarify.request", "request_id": "r4", "question": "Which?", "questions": [{"qid": "q1", "question": "Colour?", "choices": ["red", "blue"], "multi_select": true}]})),
        ],
    );
    core.chats.lock().unwrap()[0].open_asks = vec!["r1".into(), "r3".into(), "r4".into(), "r5".into()];
    let view = ask(&reads, json!({"t": "open", "id": 1, "chat": "agent:s1"}))["view"].clone();
    assert_eq!(view["state"], "needs_you");
    let asks = view["asks"].as_array().unwrap();
    let ids: Vec<&str> = asks.iter().map(|a| a["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["r1", "r3", "r5", "r4"], "the settled ask is not shown");
    assert!(asks.iter().filter(|a| a["kind"] == "approval").all(|a| a["offers"] == json!([])), "nothing is answerable from the core's view");
    assert_eq!(asks[0]["hidden"], true);
    assert_eq!(asks[0]["command"], "echo hi⟨U+202E⟩x");
    assert_eq!(asks[0]["cwd"], "/tmp/p");
    assert_eq!(asks[1]["long"], true);
    assert_eq!(asks[1]["command"].as_str().unwrap().len(), PHONE_COMMAND_CHARS);
    assert_eq!(asks[2].get("long"), None, "a command of exactly the limit is whole");
    assert_eq!(asks[3]["kind"], "question");
    assert_eq!(asks[3]["questions"], json!([{"id": "q1", "question": "Colour?", "choices": ["red", "blue"], "multi": true}]));
}

#[test]
fn a_view_carries_the_newest_open_asks_up_to_its_limit() {
    let (core, reads) = setup();
    let entries = (1..=ASKS_MAX as u64 + 1).map(|n| entry(n, n * 1_000, json!({"event": "clarify.request", "request_id": format!("r{n}"), "question": "?"}))).collect();
    chat(&core, "s1", "Asks", entries);
    core.chats.lock().unwrap()[0].open_asks = (1..=ASKS_MAX + 1).map(|n| format!("r{n}")).collect();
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
    assert!(reads.take(PHONE, &json!({"t": "list", "id": 4}), closed).is_none());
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
    assert!(reads.take(PHONE, &json!({"t": "open", "id": 3, "chat": "agent:s1"}), reply).is_none());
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
        assert!(reads.take(PHONE, &json!({"t": "open", "id": n, "chat": "agent:s1"}), r).is_none());
        waiting.push(rx);
    }
    for _ in 0..READS_AT_ONCE {
        began.recv_timeout(WAIT).expect("each read began");
    }
    let (r, _) = reply();
    let past = reads.take(PHONE, &json!({"t": "open", "id": 99, "chat": "agent:s1"}), r).expect("answered at once");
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
fn only_the_three_reads_are_claimed() {
    for (message, claimed) in [
        (json!({"t": "list", "id": 1}), true),
        (json!({"t": "open", "id": 1, "chat": "agent:s1"}), true),
        (json!({"t": "catchup", "id": 1, "chat": "agent:s1"}), true),
        (json!({"t": "sim_list", "id": 1}), false),
        (json!({"t": "allow", "id": 1, "chat": "agent:s1", "ask": "open"}), false),
        (json!({"t": "reply", "id": 1, "chat": "list"}), false),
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
    Reads::new(core)
}

/// A session's reply for the stream table's tests, and what it hears.
pub(crate) fn road_reply() -> (Arc<dyn Reply>, mpsc::Receiver<Value>) {
    let (r, rx) = reply();
    (r, rx)
}
