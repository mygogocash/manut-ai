//! A paired phone's Allow, No, answers and Stop taken in the shell while no page is attached (item 222b). The core here is the
//! reads' stand-in with the real `AgentAsks` behind it, so an ask is decided once under approval-core's rules exactly as in
//! the app, and the passkey is a real P-256 key the gate checks. Every refusal the page gives is given here, each check is
//! made again after the passkey's wait, a doubled or replayed press settles nothing twice, and a page attaching mid-answer,
//! or answering first, never lets both settle.

use super::*;
use crate::remote_keys::Level;
use crate::remote_passkey::testing::{assertion, authenticator, Authenticator, Shape};
use crate::remote_reads::tests::{ask_as, chat, device_with, entry, gate_keeping, refusal, reply, FakeCore, FakeReply, OTHER, PHONE, SESSION, WAIT};
use crate::remote_reads::{CoreChat, Reads};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};

/// The chat's id in the core.
const CHAT: u32 = 41;

struct Setup {
    core: Arc<FakeCore>,
    reads: Arc<Reads>,
    phone: Authenticator,
}

/// `PHONE` kept at `level` with a passkey, the switch on, and one recorded chat `agent:s1` (id `CHAT`) whose core holds an
/// approval `r1` (Allow once and No offered) and a question `q1` open, as the adapter emitted them.
fn setup(level: Level) -> Setup {
    let phone = authenticator(0xc1, 0);
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device_with(PHONE, level, &phone)]))), ..FakeCore::default() });
    let mut approval = json!({"event": "approval.request", "request_id": "r1", "title": "Run make", "command": "make", "choices": ["deny", "once", "session"]});
    let mut question = json!({"event": "clarify.request", "request_id": "q1", "question": "Which file?", "choices": ["a", "b"]});
    for e in [&mut approval, &mut question] {
        core.asks.observe(CHAT, e);
        core.asks.stamp(CHAT, e);
    }
    chat(&core, "s1", "Build", vec![entry(1, 1_000, json!({"event": "user.message", "id": "u1", "text": "Build"})), entry(2, 1_100, approval), entry(3, 1_200, question)]);
    core.chats.lock().unwrap()[0] = CoreChat { session: "s1".into(), id: CHAT, title: "Build".into(), working: true, open_asks: Vec::new() };
    let reads = Reads::made(core.clone(), false);
    Setup { core, reads, phone }
}

fn ask(s: &Setup, request: Value) -> Value {
    ask_as(&s.reads, PHONE, request)
}

/// The phone opens the chat, as it does before it shows an ask: the shell records what it was shown.
fn open(s: &Setup) -> Value {
    ask(s, json!({"t": "open", "id": 1, "chat": "agent:s1"}))["view"].clone()
}

/// The revision the phone was shown for ask `rid`.
fn revision(view: &Value, rid: &str) -> u64 {
    view["asks"].as_array().unwrap().iter().find(|a| a["id"] == rid).unwrap()["revision"].as_u64().unwrap()
}

/// The phone's signed answer to `challenge`, for the counter `count`.
fn sign(s: &Setup, challenge: &Value, count: u32) -> Value {
    let nonce: [u8; 32] = BASE64URL_NOPAD.decode(challenge["nonce"].as_str().unwrap().as_bytes()).unwrap().try_into().unwrap();
    let binding = Binding {
        device_id: PHONE.into(),
        request_id: ask_binding(challenge["chat"].as_str().unwrap(), challenge["ask"].as_str().unwrap()),
        revision: challenge["revision"].as_u64().unwrap() as u32,
        option_id: challenge["option"].as_str().unwrap().into(),
    };
    let bytes = crate::remote_passkey::decision_challenge(&nonce, &binding).unwrap();
    let signed = assertion(&s.phone, &bytes, &Shape { sign_count: Some(count), ..Shape::default() });
    let a = signed.answer(challenge["nonce"].as_str().unwrap(), &binding);
    json!({"challengeId": a.challenge_id, "credentialId": a.credential_id, "clientDataJSON": a.client_data_json, "authenticatorData": a.authenticator_data, "signature": a.signature})
}

fn allow(rev: u64) -> Value {
    json!({"t": "allow", "id": 2, "chat": "agent:s1", "ask": "r1", "revision": rev})
}

fn delivered(s: &Setup) -> Vec<(String, String)> {
    s.core.delivered.lock().unwrap().clone()
}

/// Draws a fresh 32-byte random nonce from the system CSPRNG so tests never pass a hard-coded nonce literal.
fn random_nonce() -> [u8; 32] {
    crate::remote_door::random32().expect("the system's random source")
}

#[test]
fn an_allow_takes_a_challenge_then_the_signed_answer_and_reaches_the_agent_once_through_the_core() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "r1");
    let challenge = ask(&s, allow(rev));
    assert_eq!(challenge["t"], "challenge");
    assert_eq!((challenge["chat"].as_str(), challenge["ask"].as_str(), challenge["option"].as_str()), (Some("agent:s1"), Some("r1"), Some("once")));
    assert_eq!(challenge["revision"], rev, "bound to the generation the phone was shown");
    assert!(delivered(&s).is_empty(), "nothing is done before the passkey");
    let mut two = allow(rev);
    two["option"] = json!("once");
    two["answer"] = sign(&s, &challenge, 1);
    assert_eq!(ask(&s, two.clone()), json!({"t": "done", "id": 2}));
    assert_eq!(delivered(&s), [("r1".to_string(), "once".to_string())]);
    assert_eq!(*s.core.counts.lock().unwrap(), [1], "the counter is stored before the act");
    assert!(s.core.asks.open_asks(CHAT).iter().all(|(r, _)| r != "r1"), "decided in the core");
    // The same step two again: its challenge is spent, so the gate refuses it and nothing more is sent.
    assert_eq!(ask(&s, two)["t"], "refused");
    assert_eq!(delivered(&s).len(), 1);
}

#[test]
fn an_allow_is_refused_as_the_page_refuses_it_before_any_challenge() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "r1");
    let mut session = allow(rev);
    session["option"] = json!("session");
    assert_eq!(ask(&s, session), refusal(2, "allow", "stays_on_mac"));
    let mut odd = allow(rev);
    odd["option"] = json!("forever");
    assert_eq!(ask(&s, odd), refusal(2, "allow", "not_offered"));
    assert_eq!(ask(&s, json!({"t": "allow", "id": 2, "chat": "agent:s1", "ask": "r1"})), refusal(2, "allow", "malformed"));
    assert_eq!(ask(&s, json!({"t": "allow", "id": 2, "chat": "agent:s9", "ask": "r1", "revision": rev})), refusal(2, "allow", "no_chat"));
    assert_eq!(ask(&s, json!({"t": "allow", "id": 2, "chat": "agent:s1", "ask": "zz", "revision": rev})), refusal(2, "allow", "no_ask"));
    assert_eq!(ask(&s, json!({"t": "allow", "id": 2, "chat": "agent:s1", "ask": "q1", "revision": rev})), refusal(2, "allow", "no_ask"));
    // Another revision than the one shown: the ask may have changed under the phone.
    assert_eq!(ask(&s, allow(rev + 1)), refusal(2, "allow", "changed"));
    // A phone at Watch may not Allow; one not kept (unpaired, or still pending) may do nothing.
    let watch = setup(Level::Watch);
    let rev = revision(&open(&watch), "r1");
    assert_eq!(ask(&watch, allow(rev)), refusal(2, "allow", "level"));
    assert_eq!(ask_as(&s.reads, OTHER, allow(rev)), refusal(2, "allow", "unknown_device"));
    s.core.on.store(false, Ordering::SeqCst);
    assert_eq!(ask(&s, allow(rev)), refusal(2, "allow", "not_offered"));
    assert!(delivered(&s).is_empty());
}

#[test]
fn an_ask_the_phone_was_never_shown_is_refused_changed() {
    let s = setup(Level::Answer);
    // The phone never opened the chat here: it knows the generation only by guessing.
    let rev = s.core.asks.open_asks(CHAT).into_iter().find(|(r, _)| r == "r1").unwrap().1;
    assert_eq!(ask(&s, allow(rev)), refusal(2, "allow", "changed"));
    assert_eq!(ask(&s, json!({"t": "reply", "id": 3, "chat": "agent:s1", "ask": "r1", "revision": rev, "no": true})), refusal(3, "reply", "changed"));
    assert!(delivered(&s).is_empty());
}

#[test]
fn a_step_two_whose_challenge_the_page_issued_is_not_taken_for_an_ask_the_shell_never_showed() {
    let s = setup(Level::Answer);
    // The page, before it went, showed the ask and had the shared gate issue this phone a challenge for it.
    let rev = s.core.asks.open_asks(CHAT).into_iter().find(|(r, _)| r == "r1").unwrap().1;
    let binding = Binding { device_id: PHONE.into(), request_id: ask_binding("agent:s1", "r1"), revision: rev as u32, option_id: "once".into() };
    let nonce = random_nonce();
    assert_ne!(nonce, random_nonce(), "fresh random nonces must differ");
    let issued = s.core.gate.lock().unwrap().as_mut().unwrap().issue(binding, nonce, Instant::now(), 0).unwrap();
    let challenge = json!({"chat": "agent:s1", "ask": "r1", "revision": rev, "option": "once", "nonce": issued.id});
    let mut two = allow(rev);
    two["answer"] = sign(&s, &challenge, 1);
    assert_eq!(ask(&s, two), refusal(2, "allow", "changed"), "the shell answers only for what it showed");
    assert!(delivered(&s).is_empty());
}

#[test]
fn an_ask_reopened_under_the_same_id_is_never_settled_by_a_press_on_the_earlier_one() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "r1");
    let challenge = ask(&s, allow(rev));
    // The agent takes the ask back and asks again under the same request id: a new record, a new generation.
    s.core.asks.observe(CHAT, &json!({"event": "approval.resolved", "request_id": "r1"}));
    let mut again = json!({"event": "approval.request", "request_id": "r1", "title": "Run rm", "command": "rm -rf build", "choices": ["deny", "once"]});
    s.core.asks.observe(CHAT, &again);
    s.core.asks.stamp(CHAT, &mut again);
    s.core.entries.lock().unwrap().get_mut("s1").unwrap().as_mut().unwrap().push(entry(4, 2_000, again));
    // The phone is shown the new ask too, then sends the step two it signed for the earlier one.
    assert_ne!(revision(&open(&s), "r1"), rev);
    let mut two = allow(rev);
    two["answer"] = sign(&s, &challenge, 1);
    assert_eq!(ask(&s, two), refusal(2, "allow", "changed"));
    assert!(delivered(&s).is_empty(), "the press was for the earlier ask");
}

#[test]
fn a_no_needs_no_passkey_is_taken_at_watch_and_a_doubled_no_sends_nothing_twice() {
    let s = setup(Level::Watch);
    let rev = revision(&open(&s), "r1");
    let no = json!({"t": "reply", "id": 3, "chat": "agent:s1", "ask": "r1", "revision": rev, "no": true});
    assert_eq!(ask(&s, no.clone()), json!({"t": "done", "id": 3}));
    // The same No again, as a phone that never heard the answer sends it: the ask is closed now, as the page says too, and
    // nothing is sent again. (A doubled No that passes every check at once is one press to the core, by its command id.)
    assert_eq!(ask(&s, no.clone()), refusal(3, "reply", "ask_closed"));
    assert_eq!(delivered(&s), [("r1".to_string(), "deny".to_string())]);
    // A No that is not exactly No is not one.
    assert_eq!(ask(&s, json!({"t": "reply", "id": 4, "chat": "agent:s1", "ask": "r1", "revision": rev})), refusal(4, "reply", "level"));
}

#[test]
fn two_of_the_same_no_past_every_check_at_once_are_one_press_to_the_core() {
    let s = setup(Level::Watch);
    let rev = revision(&open(&s), "r1");
    let no = json!({"t": "reply", "id": 3, "chat": "agent:s1", "ask": "r1", "revision": rev, "no": true});
    // The first is held inside the core's answer path, after every check of the shell.
    let (release, began) = s.core.answer_hold.arm();
    let (r, rx) = reply();
    assert!(s.reads.take(PHONE, SESSION, &no, r).is_none());
    began.recv_timeout(WAIT).expect("the first reached the core");
    // The second, its double, passes every check too and is decided.
    assert_eq!(ask(&s, no), json!({"t": "done", "id": 3}));
    let _ = release.send(());
    // The first is the same press by its command id: the core's receipt for it, and nothing sent again.
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), json!({"t": "done", "id": 3}));
    assert_eq!(delivered(&s), [("r1".to_string(), "deny".to_string())]);
}

#[test]
fn an_ask_decided_elsewhere_refuses_the_late_answer_and_says_so() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "r1");
    // The Mac's card decides first.
    let card = crate::session_core::agent_asks::Answer { command_id: "card-1".into(), request_id: "r1".into(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: None, by: "local:owner".into() };
    let _ = s.core.asks.answer(CHAT, &card, || Ok(()));
    assert_eq!(ask(&s, json!({"t": "reply", "id": 3, "chat": "agent:s1", "ask": "r1", "revision": rev, "no": true})), refusal(3, "reply", "ask_closed"));
    assert_eq!(ask(&s, allow(rev)), refusal(2, "allow", "ask_closed"));
    assert!(delivered(&s).is_empty());
}

#[test]
fn an_answer_takes_a_challenge_bound_to_the_exact_words_and_other_words_are_refused() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "q1");
    let request = json!({"t": "reply", "id": 5, "chat": "agent:s1", "ask": "q1", "revision": rev, "answer": "b"});
    let challenge = ask(&s, request.clone());
    assert_eq!(challenge["t"], "challenge");
    assert_eq!(challenge["option"], crate::remote_sim_acts::option_of_json(r#"["text","b"]"#), "answerOption of the words");
    // Signed for "b", sent with "a": the binding differs, so the gate refuses it.
    let mut other = request.clone();
    other["answer"] = json!("a");
    other["passkey"] = sign(&s, &challenge, 1);
    assert_eq!(ask(&s, other)["t"], "refused");
    assert!(delivered(&s).is_empty());
    let challenge = ask(&s, request.clone());
    let mut two = request;
    two["passkey"] = sign(&s, &challenge, 2);
    assert_eq!(ask(&s, two), json!({"t": "done", "id": 5}));
    assert_eq!(delivered(&s), [("q1".to_string(), "answer".to_string())]);
}

#[test]
fn an_interviews_answers_are_read_in_the_asks_order_and_any_other_shape_is_malformed() {
    let ask_event = json!({"questions": [{"qid": "b"}, {"qid": "a"}]});
    let (value, option) = read_answer(&ask_event, &json!({"answers": {"a": "x", "b": null}})).unwrap();
    assert_eq!(value, json!({"a": "x", "b": null}));
    assert_eq!(option, crate::remote_sim_acts::option_of_json(r#"["answers",[["b",null],["a","x"]]]"#));
    for bad in [json!({"answers": {"a": "x"}}), json!({"answers": {"a": "x", "b": null, "c": "y"}}), json!({"answers": {"a": "", "b": null}}), json!({"answers": ["x"]}), json!({"answer": "x"})] {
        assert!(read_answer(&ask_event, &bad).is_none(), "{bad}");
    }
    let one = json!({});
    assert!(read_answer(&one, &json!({"answer": "x".repeat(ANSWER_CHARS_MAX)})).is_some());
    assert!(read_answer(&one, &json!({"answer": "x".repeat(ANSWER_CHARS_MAX + 1)})).is_none(), "one past the limit");
    assert!(read_answer(&one, &json!({"answer": ""})).is_none());
}

#[test]
fn stop_stops_only_that_chats_running_turn_through_the_core() {
    let s = setup(Level::Watch);
    assert_eq!(ask(&s, json!({"t": "stop", "id": 6, "chat": "agent:s1"})), json!({"t": "done", "id": 6}));
    assert_eq!(*s.core.stopped.lock().unwrap(), [CHAT]);
    assert_eq!(ask(&s, json!({"t": "stop", "id": 7, "chat": "agent:s9"})), refusal(7, "stop", "no_chat"));
    assert_eq!(ask(&s, json!({"t": "stop", "id": 8})), refusal(8, "stop", "no_chat"));
    s.core.chats.lock().unwrap()[0].working = false;
    assert_eq!(ask(&s, json!({"t": "stop", "id": 9, "chat": "agent:s1"})), refusal(9, "stop", "no_turn"));
    assert_eq!(*s.core.stopped.lock().unwrap(), [CHAT], "nothing else was stopped");
}

/// Starts step two of an Allow on its own thread, held where the counter is stored (after the gate checked the passkey), and
/// returns what the phone will hear.
fn allow_held(s: &Setup) -> (Arc<FakeReply>, mpsc::Receiver<Value>, mpsc::Sender<()>) {
    let rev = revision(&open(s), "r1");
    let challenge = ask(s, allow(rev));
    let mut two = allow(rev);
    two["answer"] = sign(s, &challenge, 1);
    let (release, began) = s.core.store_hold.arm();
    let (r, rx) = reply();
    assert!(s.reads.take(PHONE, SESSION, &two, r.clone()).is_none());
    began.recv_timeout(WAIT).expect("the passkey was checked");
    (r, rx, release)
}

#[test]
fn a_page_attaching_while_the_shell_waits_takes_over_and_the_shell_settles_nothing() {
    let s = setup(Level::Answer);
    let (r, rx, release) = allow_held(&s);
    // The page attaches while the counter is stored; then the page answers the ask itself.
    r.page.store(true, Ordering::SeqCst);
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), refusal(2, "allow", "changed"));
    assert!(delivered(&s).is_empty(), "the shell stood down");
    let page = crate::session_core::agent_asks::Answer { command_id: "page-1".into(), request_id: "r1".into(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: None, by: PHONE.into() };
    let _ = s.core.answer(CHAT, &page);
    assert_eq!(delivered(&s).len(), 1, "the page's answer is the one");
}

#[test]
fn a_page_answering_first_while_the_shell_waits_leaves_the_shells_answer_refused() {
    let s = setup(Level::Answer);
    let (_r, rx, release) = allow_held(&s);
    let page = crate::session_core::agent_asks::Answer { command_id: "page-1".into(), request_id: "r1".into(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: None, by: PHONE.into() };
    let _ = s.core.answer(CHAT, &page);
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), refusal(2, "allow", "ask_closed"));
    assert_eq!(delivered(&s).len(), 1);
}

#[test]
fn a_page_answering_between_the_shells_last_check_and_the_core_is_still_settled_once() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "r1");
    let challenge = ask(&s, allow(rev));
    let mut two = allow(rev);
    two["answer"] = sign(&s, &challenge, 1);
    // Held inside the core's answer path, after every check of the shell: the page's answer is decided first.
    let (release, began) = s.core.answer_hold.arm();
    let (r, rx) = reply();
    assert!(s.reads.take(PHONE, SESSION, &two, r).is_none());
    began.recv_timeout(WAIT).expect("the shell reached the core");
    let page = crate::session_core::agent_asks::Answer { command_id: "page-1".into(), request_id: "r1".into(), option: "deny".into(), answer: None, seen_revision: 1, ask_gen: None, by: "local:owner".into() };
    let _ = s.core.asks.answer(CHAT, &page, || {
        s.core.delivered.lock().unwrap().push(("r1".into(), "deny".into()));
        Ok(())
    });
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), refusal(2, "allow", "ask_closed"));
    assert_eq!(delivered(&s), [("r1".to_string(), "deny".to_string())], "one decision reached the agent");
}

#[test]
fn what_changes_during_the_passkeys_wait_is_checked_again_before_the_act() {
    // The phone is unpaired while its counter is stored.
    let s = setup(Level::Answer);
    let (_r, rx, release) = allow_held(&s);
    *s.core.gate.lock().unwrap() = Some(gate_keeping(vec![]));
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT).unwrap()["t"], "refused");
    assert!(delivered(&s).is_empty());
    // The switch goes off.
    let s = setup(Level::Answer);
    let (_r, rx, release) = allow_held(&s);
    s.core.on.store(false, Ordering::SeqCst);
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), refusal(2, "allow", "not_offered"));
    assert!(delivered(&s).is_empty());
    // The phone is narrowed to Watch.
    let s = setup(Level::Answer);
    let (_r, rx, release) = allow_held(&s);
    *s.core.gate.lock().unwrap() = Some(gate_keeping(vec![device_with(PHONE, Level::Watch, &s.phone)]));
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT).unwrap()["t"], "refused");
    assert!(delivered(&s).is_empty());
    // The session closes: the act is not done and nothing is sent to it.
    let s = setup(Level::Answer);
    let (r, rx, release) = allow_held(&s);
    r.alive.store(false, Ordering::SeqCst);
    // The worker holds the only other sender, so the channel disconnects exactly when it has finished: a signal, not a wait
    // that a worker yet to resume could outlast.
    drop(r);
    let _ = release.send(());
    assert_eq!(rx.recv_timeout(WAIT), Err(mpsc::RecvTimeoutError::Disconnected), "the worker ended having sent nothing");
    assert!(delivered(&s).is_empty());
}

#[test]
fn a_refused_act_spends_the_challenge_it_names() {
    let s = setup(Level::Answer);
    let rev = revision(&open(&s), "r1");
    let challenge = ask(&s, allow(rev));
    // Step two with no revision: refused before any check of the passkey, and its challenge is spent all the same, so the
    // right one sent after it fails too.
    let wrong = json!({"t": "allow", "id": 2, "chat": "agent:s1", "ask": "r1", "answer": sign(&s, &challenge, 1)});
    assert_eq!(ask(&s, wrong.clone()), refusal(2, "allow", "malformed"));
    let mut right = allow(rev);
    right["answer"] = wrong["answer"].clone();
    assert_eq!(ask(&s, right)["t"], "refused", "the challenge was spent");
    assert!(delivered(&s).is_empty());
}

#[test]
fn a_command_id_names_the_press_alone() {
    assert_eq!(command_id(&["deny", PHONE, "s1", "r1", "3"]), command_id(&["deny", PHONE, "s1", "r1", "3"]));
    assert_ne!(command_id(&["deny", PHONE, "s1", "r1", "3"]), command_id(&["deny", PHONE, "s1", "r1", "4"]));
    assert!(command_id(&["once", PHONE, &"x".repeat(64)]).len() <= 128, "within the core's limit");
}
