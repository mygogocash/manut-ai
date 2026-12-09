//! Every row of a phone's list moving from the core while no page is attached (item 222c): a row that moves is sent as the
//! page's `state` event and nothing more, the chat in front left to its projection, a late list answer moving no row back,
//! the pushes stopping when the stream closes, the switch goes off, the phone is removed or a page attaches (each read again
//! before each send), and each limit one past. The ticks are run by hand, so no test sleeps.

use super::*;
use crate::remote_keys::Level;
use crate::remote_reads::tests::{chat, device, entry, gate_keeping, reply, FakeCore, FakeReply, PHONE, SESSION, WAIT};
use crate::remote_reads::CHATS_MAX;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Instant;

struct Setup {
    core: Arc<FakeCore>,
    reads: Arc<Reads>,
}

/// The core with `PHONE` at Watch, the lowest level, and two chats: `s2` said something last, so it is listed first.
fn setup() -> Setup {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(PHONE, Level::Watch)]))), ..FakeCore::default() });
    chat(&core, "s1", "Build", vec![entry(1, 1_000, json!({"event": "user.message", "id": "u1", "text": "Build it"}))]);
    chat(&core, "s2", "Deploy", vec![entry(1, 2_000, json!({"event": "user.message", "id": "u1", "text": "Ship it"}))]);
    let reads = Reads::made(core.clone(), false);
    Setup { core, reads }
}

/// Waits, up to `WAIT`, until `ready` holds: the list's thread registers the channel just after the answer it sent.
fn until(ready: impl Fn() -> bool) {
    let deadline = Instant::now() + WAIT;
    while !ready() {
        assert!(Instant::now() < deadline, "timed out");
        std::thread::yield_now();
    }
}

/// Lists on a channel of its own (session `session`), and hands back the channel's reply, what it hears after the list, and
/// the list.
fn listed(s: &Setup, session: u64) -> (Arc<FakeReply>, mpsc::Receiver<Value>, Value) {
    let (r, rx) = reply();
    assert!(s.reads.take(PHONE, session, &json!({"t": "list", "id": 1}), r.clone()).is_none());
    let list = rx.recv_timeout(WAIT).expect("the list");
    assert_eq!(list["t"], "chats");
    let channel = Channel { device: PHONE.into(), session };
    until(|| s.reads.live.lock().unwrap().rows.listers.contains_key(&channel));
    (r, rx, list)
}

fn heard(rx: &mpsc::Receiver<Value>) -> Vec<Value> {
    rx.try_iter().collect()
}

fn set(s: &Setup, session: &str, f: impl FnOnce(&mut crate::remote_reads::CoreChat)) {
    let mut chats = s.core.chats.lock().unwrap();
    f(chats.iter_mut().find(|c| c.session == session).unwrap());
}

#[test]
fn a_row_that_moves_is_sent_as_the_pages_state_event_and_nothing_more() {
    let s = setup();
    let (_r, rx, list) = listed(&s, SESSION);
    assert_eq!(list["chats"].as_array().unwrap().len(), 2);
    // Nothing moved: nothing is sent.
    s.reads.tick();
    assert!(heard(&rx).is_empty());
    set(&s, "s2", |c| c.working = true);
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "{events:?}");
    let journal = events[0]["cursor"]["journal"].as_str().unwrap().to_owned();
    assert!(journal.starts_with("core:"), "{journal}");
    assert_eq!(
        events[0],
        json!({"t": "event", "chat": "agent:s2", "event": {"k": "state", "state": "working", "step": null, "title": "Deploy"}, "cursor": {"journal": journal, "seq": 1}}),
        "the page's shape, and nothing the list does not show"
    );
    s.reads.tick();
    assert!(heard(&rx).is_empty(), "sent once");
    // A title that gains a key is sent masked, as the list masks it; the turn ending moves it to done.
    set(&s, "s1", |c| c.title = "Deploy with sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".into());
    set(&s, "s2", |c| c.working = false);
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 2, "{events:?}");
    let title = events.iter().find(|e| e["chat"] == "agent:s1").unwrap()["event"]["title"].as_str().unwrap().to_owned();
    assert!(title.starts_with("Deploy with ") && !title.contains("AAAAAAAAAAAA"), "masked: {title}");
    assert_eq!(events.iter().find(|e| e["chat"] == "agent:s2").unwrap()["event"]["state"], "done");
    let seqs: Vec<u64> = events.iter().map(|e| e["cursor"]["seq"].as_u64().unwrap()).collect();
    assert_eq!(seqs, vec![2, 3], "numbered one after the other");
}

#[test]
fn an_open_ask_moves_the_row_to_needs_you_without_its_words() {
    let s = setup();
    set(&s, "s2", |c| c.id = 42);
    let (_r, rx, _) = listed(&s, SESSION);
    let ask = json!({"event": "approval.request", "request_id": "r1", "title": "Run the secret script", "command": "make deploy", "choices": ["deny", "once"]});
    s.core.asks.observe(42, &ask);
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0]["event"]["state"], "needs_you");
    let text = events[0].to_string();
    assert!(!text.contains("secret") && !text.contains("make deploy") && !text.contains("r1"), "no ask's words: {text}");
}

#[test]
fn what_the_list_does_not_show_is_not_sent() {
    let s = setup();
    let (_r, rx, _) = listed(&s, SESSION);
    // A new message alone moves no row: the list shows no text.
    s.core.entries.lock().unwrap().get_mut("s1").unwrap().as_mut().unwrap().push(entry(2, 1_500, json!({"event": "message", "id": "m1", "text": "Private words"})));
    // A chat new since the list was sent is left to the next list read, which draws its row.
    chat(&s.core, "s3", "New", vec![entry(1, 500, json!({"event": "user.message", "id": "u1", "text": "x"}))]);
    set(&s, "s3", |c| c.working = true);
    // A chat that has said nothing is not listed, and so not sent.
    chat(&s.core, "s4", "Silent", vec![]);
    set(&s, "s4", |c| c.working = true);
    s.reads.tick();
    assert!(heard(&rx).is_empty());
}

#[test]
fn the_chat_in_front_is_left_to_its_projection_under_its_own_cursor() {
    let s = setup();
    let (r, rx, _) = listed(&s, SESSION);
    // The same channel opens s1: it is in front, pushed by its projection.
    assert!(s.reads.take(PHONE, SESSION, &json!({"t": "open", "id": 2, "chat": "agent:s1"}), r.clone()).is_none());
    let view = rx.recv_timeout(WAIT).unwrap();
    assert_eq!(view["t"], "chat");
    set(&s, "s1", |c| c.working = true);
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "one state event, not two: {events:?}");
    assert_eq!(events[0]["cursor"], json!({"journal": view["cursor"]["journal"], "seq": 1}), "the projection's cursor");
    // A second channel of the phone that only lists is sent the row.
    let (_r2, rx2, _) = listed(&s, SESSION + 1);
    set(&s, "s1", |c| c.working = false);
    s.reads.tick();
    let other = heard(&rx2);
    assert_eq!(other.len(), 1, "{other:?}");
    assert_eq!(other[0]["chat"], "agent:s1");
    assert_ne!(other[0]["cursor"]["journal"], view["cursor"]["journal"], "a lister's journal is its own");
}

#[test]
fn a_list_read_before_a_tick_and_sent_after_it_leaves_the_newer_state_to_be_sent_again() {
    let s = setup();
    let (r, rx, _) = listed(&s, SESSION);
    let channel = Channel { device: PHONE.into(), session: SESSION };
    // A list is read while s2 is done...
    let old = s.reads.listed();
    set(&s, "s2", |c| c.working = true);
    // ...a tick sends it working...
    s.reads.tick();
    assert_eq!(heard(&rx).len(), 1);
    // ...and the older list lands after it, so the phone shows s2 done again.
    s.reads.list_sent(&channel, old, r.clone());
    s.reads.tick();
    let again = heard(&rx);
    assert_eq!(again.len(), 1, "{again:?}");
    assert_eq!(again[0]["event"]["state"], "working", "the newer state is sent again");
}

#[test]
fn a_refused_list_lists_nothing() {
    let s = setup();
    s.core.on.store(false, Ordering::SeqCst);
    let (r, rx) = reply();
    assert!(s.reads.take(PHONE, SESSION, &json!({"t": "list", "id": 1}), r).is_none());
    assert_eq!(rx.recv_timeout(WAIT).unwrap()["t"], "refused");
    // The refusal is sent from the same thread after nothing is registered; a later list on another channel registers, so
    // the count is read once that one has.
    s.core.on.store(true, Ordering::SeqCst);
    listed(&s, SESSION + 1);
    assert_eq!(s.reads.listing(), 1);
}

#[test]
fn the_rows_stop_when_the_stream_closes_the_switch_goes_off_the_phone_goes_or_a_page_attaches() {
    let cases: [(&str, fn(&Setup, &FakeReply)); 4] = [
        ("the stream closes", |_, r| r.alive.store(false, Ordering::SeqCst)),
        ("the switch goes off", |s, _| s.core.on.store(false, Ordering::SeqCst)),
        ("the phone is removed", |s, _| *s.core.gate.lock().unwrap() = Some(gate_keeping(vec![]))),
        ("a page attaches", |_, r| r.page.store(true, Ordering::SeqCst)),
    ];
    for (n, (what, change)) in cases.into_iter().enumerate() {
        let s = setup();
        let (r, rx, _) = listed(&s, SESSION);
        change(&s, &r);
        set(&s, "s2", |c| c.working = true);
        s.reads.tick();
        assert!(heard(&rx).is_empty(), "case {n}: {what}");
        assert_eq!(s.reads.listing(), 0, "case {n}: {what}: the channel is let go");
    }
}

#[test]
fn what_changes_while_the_rows_are_read_is_checked_again_before_each_send() {
    let cases: [(&str, fn(&Setup, &FakeReply)); 4] = [
        ("the stream closes", |_, r| r.alive.store(false, Ordering::SeqCst)),
        ("the switch goes off", |s, _| s.core.on.store(false, Ordering::SeqCst)),
        ("the phone is removed", |s, _| *s.core.gate.lock().unwrap() = Some(gate_keeping(vec![]))),
        ("a page attaches", |_, r| r.page.store(true, Ordering::SeqCst)),
    ];
    for (n, (what, change)) in cases.into_iter().enumerate() {
        let s = Arc::new(setup());
        let (r, rx, _) = listed(&s, SESSION);
        set(&s, "s2", |c| c.working = true);
        // The change lands after the tick's first look and its read of the rows, before it sends.
        let (s2, r2) = (Arc::downgrade(&s), r.clone());
        *s.core.on_chats.lock().unwrap() = Some(Box::new(move || {
            if let Some(s) = s2.upgrade() {
                change(&s, &r2);
            }
        }));
        s.reads.tick();
        *s.core.on_chats.lock().unwrap() = None;
        assert!(heard(&rx).is_empty(), "case {n}: {what}");
    }
}

#[test]
fn listers_past_the_limit_let_go_of_the_oldest() {
    let s = setup();
    for n in 0..=WATCHES_MAX as u64 {
        let (r, _rx) = reply();
        s.reads.list_sent(&Channel { device: PHONE.into(), session: 100 + n }, s.reads.listed(), r);
    }
    assert_eq!(s.reads.listing(), WATCHES_MAX);
    assert!(!s.reads.live.lock().unwrap().rows.listers.contains_key(&Channel { device: PHONE.into(), session: 100 }), "the oldest went");
}

#[test]
fn only_the_rows_a_list_would_answer_are_looked_at() {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(PHONE, Level::Watch)]))), ..FakeCore::default() });
    for n in 0..=CHATS_MAX as u64 {
        chat(&core, &format!("s{}", 1 + n), "Chat", vec![entry(1, 1_000 + n, json!({"event": "user.message", "id": "u1", "text": "x"}))]);
    }
    let s = Setup { reads: Reads::made(core.clone(), false), core };
    let (_r, rx, list) = listed(&s, SESSION);
    assert_eq!(list["chats"].as_array().unwrap().len(), CHATS_MAX, "the oldest is left out");
    // The oldest listed row (s2) falls out of the newest `CHATS_MAX` when another chat speaks: its change is not sent.
    chat(&s.core, "s9999", "Newest", vec![entry(1, 9_000, json!({"event": "user.message", "id": "u1", "text": "x"}))]);
    set(&s, "s2", |c| c.working = true);
    set(&s, "s3", |c| c.working = true);
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0]["chat"], "agent:s3", "the oldest still listed is sent");
}

#[test]
fn row_changes_past_their_limit_in_one_tick_are_numbered_not_sent() {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(PHONE, Level::Watch)]))), ..FakeCore::default() });
    for n in 0..=ROW_CHANGES_MAX as u64 {
        chat(&core, &format!("s{}", 1 + n), "Chat", vec![entry(1, 1_000 + n, json!({"event": "user.message", "id": "u1", "text": "x"}))]);
    }
    let s = Setup { reads: Reads::made(core.clone(), false), core };
    let (_r, rx, _) = listed(&s, SESSION);
    for c in s.core.chats.lock().unwrap().iter_mut() {
        c.working = true;
    }
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), ROW_CHANGES_MAX);
    set(&s, "s1", |c| c.working = false);
    s.reads.tick();
    let next = heard(&rx);
    assert_eq!(next.len(), 1);
    assert_eq!(next[0]["cursor"]["seq"], ROW_CHANGES_MAX as u64 + 2, "the one not sent took its number: a gap");
}

#[test]
fn a_tick_whose_rows_were_read_before_a_newer_list_landed_sends_nothing_back() {
    let s = Arc::new(setup());
    let (r, rx, _) = listed(&s, SESSION);
    let channel = Channel { device: PHONE.into(), session: SESSION };
    // While the tick reads the rows (s2 done), s2 starts working and a newer list carrying that lands first.
    let fired = Arc::new(AtomicBool::new(false));
    let (weak, r2, once) = (Arc::downgrade(&s), r.clone(), fired.clone());
    *s.core.on_chats.lock().unwrap() = Some(Box::new(move || {
        if once.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(s) = weak.upgrade() {
            set(&s, "s2", |c| c.working = true);
            s.reads.list_sent(&channel, s.reads.listed(), r2.clone());
        }
    }));
    s.reads.tick();
    *s.core.on_chats.lock().unwrap() = None;
    assert!(fired.load(Ordering::SeqCst));
    assert!(heard(&rx).is_empty(), "the older rows never send s2 back to done");
}
