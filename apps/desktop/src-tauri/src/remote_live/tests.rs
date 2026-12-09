//! A phone's chat kept up to date from the core while no page is attached (item 222b): each change pushed once and in order
//! under the core's cursor, an ask that left sent closed, a late read moving nothing back, and the pushes stopping when the
//! stream closes, the switch goes off, the phone is removed or a page attaches. The ticks are run by hand, so no test sleeps.

use super::*;
use crate::remote_keys::Level;
use crate::remote_reads::tests::{chat, device, entry, gate_keeping, reply, FakeCore, FakeReply, PHONE, SESSION, WAIT};
use crate::remote_reads::{CoreChat, Reads};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};

struct Setup {
    core: Arc<FakeCore>,
    reads: Arc<Reads>,
}

fn setup() -> Setup {
    let core = Arc::new(FakeCore { on: AtomicBool::new(true), gate: Mutex::new(Some(gate_keeping(vec![device(PHONE, Level::Watch)]))), ..FakeCore::default() });
    chat(&core, "s1", "Build", vec![entry(1, 1_000, json!({"event": "user.message", "id": "u1", "text": "Build it"}))]);
    let reads = Reads::made(core.clone(), false);
    Setup { core, reads }
}

/// Opens `agent:s1` on a channel of its own (session `session`), and hands back the channel's reply and what it hears after
/// the view.
fn opened(s: &Setup, session: u64) -> (Arc<FakeReply>, mpsc::Receiver<Value>, Value) {
    let (r, rx) = reply();
    assert!(s.reads.take(PHONE, session, &json!({"t": "open", "id": 1, "chat": "agent:s1"}), r.clone()).is_none());
    let view = rx.recv_timeout(WAIT).expect("the view");
    assert_eq!(view["t"], "chat");
    // The channel is watched before its view is sent, so the view's arrival is the signal that it is.
    assert!(s.reads.live.lock().unwrap().watches.contains_key(&Channel { device: PHONE.into(), session }));
    (r, rx, view)
}

fn say(s: &Setup, seq: u64, event: Value) {
    s.core.entries.lock().unwrap().get_mut("s1").unwrap().as_mut().unwrap().push(entry(seq, seq * 1_000, event));
}

fn heard(rx: &mpsc::Receiver<Value>) -> Vec<Value> {
    rx.try_iter().collect()
}

#[test]
fn each_change_is_pushed_once_in_order_under_the_cursor_the_view_was_answered_at() {
    let s = setup();
    let (_r, rx, view) = opened(&s, SESSION);
    let journal = view["cursor"]["journal"].as_str().unwrap().to_owned();
    assert_eq!(view["cursor"]["seq"], 0);
    // Nothing changed: nothing is pushed, and the journal is not read again.
    s.reads.tick();
    assert!(heard(&rx).is_empty());
    say(&s, 2, json!({"event": "message", "id": "m1", "text": "On it"}));
    s.core.chats.lock().unwrap()[0].working = true;
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 2, "{events:?}");
    assert_eq!(events[0]["event"], json!({"k": "state", "state": "working", "step": null, "title": "Build"}));
    assert_eq!(events[1]["event"]["k"], "message");
    assert_eq!(events[1]["event"]["message"]["text"], "On it");
    for (n, e) in events.iter().enumerate() {
        assert_eq!(e["t"], "event");
        assert_eq!(e["chat"], "agent:s1");
        assert_eq!(e["cursor"], json!({"journal": journal, "seq": n + 1}), "numbered one after the other from the view's cursor");
    }
    // A tick with nothing new pushes nothing again.
    s.reads.tick();
    assert!(heard(&rx).is_empty());
    // A catch-up now is answered at the projection's cursor, so the next change follows it.
    let (r2, rx2) = reply();
    assert!(s.reads.take(PHONE, SESSION, &json!({"t": "catchup", "id": 3, "chat": "agent:s1"}), r2).is_none());
    assert_eq!(rx2.recv_timeout(WAIT).unwrap()["cursor"], json!({"journal": journal, "seq": 2}));
}

#[test]
fn an_ask_is_pushed_answerable_and_recorded_as_shown_and_sent_closed_once_it_is_settled() {
    let s = setup();
    s.core.chats.lock().unwrap()[0] = CoreChat { session: "s1".into(), id: 41, title: "Build".into(), working: true, open_asks: Vec::new() };
    let (_r, rx, _) = opened(&s, SESSION);
    let mut ask = json!({"event": "approval.request", "request_id": "r1", "title": "Run make", "command": "make", "choices": ["deny", "once"]});
    s.core.asks.observe(41, &ask);
    s.core.asks.stamp(41, &mut ask);
    let generation = ask["ask_gen"].as_u64().unwrap();
    say(&s, 2, ask);
    s.reads.tick();
    let events = heard(&rx);
    let pushed = events.iter().find(|e| e["event"]["k"] == "ask").expect("the ask was pushed");
    assert_eq!(pushed["event"]["ask"]["offers"], json!(["once", "deny"]));
    assert_eq!(pushed["event"]["ask"]["revision"], generation);
    assert!(s.reads.was_shown(PHONE, "s1", "r1", generation), "a pushed ask is one the phone may answer");
    // The Mac decides it: the phone is told the ask is closed and offers nothing.
    let card = crate::session_core::agent_asks::Answer { command_id: "c".into(), request_id: "r1".into(), option: "once".into(), answer: None, seen_revision: 1, ask_gen: None, by: "local:owner".into() };
    let _ = s.core.asks.answer(41, &card, || Ok(()));
    s.reads.tick();
    let closed = heard(&rx).into_iter().find(|e| e["event"]["k"] == "ask").expect("the ask was sent closed");
    assert_eq!(closed["event"]["ask"]["open"], false);
    assert_eq!(closed["event"]["ask"]["offers"], json!([]));
}

#[test]
fn a_read_that_began_before_the_projection_moved_moves_it_nothing() {
    let s = setup();
    let (_r, rx, _) = opened(&s, SESSION);
    let chat = crate::remote_reads::Core::chats(s.core.as_ref())[0].clone();
    // An old read, ticketed before the newer one, finishes last.
    let (old, old_ticket) = s.reads.view_of(&chat).unwrap();
    say(&s, 2, json!({"event": "message", "id": "m1", "text": "Newer"}));
    s.reads.tick();
    assert_eq!(heard(&rx).len(), 1);
    let (answered, cursor) = s.reads.project("s1", old, change_key(s.core.as_ref(), &chat), old_ticket);
    assert!(heard(&rx).is_empty(), "nothing is pushed for a read older than the projection");
    assert_eq!(answered.messages.len(), 2, "the newer view is answered");
    assert_eq!(cursor["seq"], 1);
}

#[test]
fn the_pushes_stop_when_the_stream_closes_the_switch_goes_off_the_phone_goes_or_a_page_attaches() {
    let cases: [(&str, fn(&Setup, &FakeReply)); 4] = [
        ("the stream closes", |_, r| r.alive.store(false, Ordering::SeqCst)),
        ("the switch goes off", |s, _| s.core.on.store(false, Ordering::SeqCst)),
        ("the phone is removed", |s, _| *s.core.gate.lock().unwrap() = Some(gate_keeping(vec![]))),
        ("a page attaches", |_, r| r.page.store(true, Ordering::SeqCst)),
    ];
    for (n, (what, change)) in cases.into_iter().enumerate() {
        let s = setup();
        let (r, rx, _) = opened(&s, SESSION);
        change(&s, &r);
        say(&s, 2, json!({"event": "message", "id": "m1", "text": "Unseen"}));
        s.reads.tick();
        assert!(heard(&rx).is_empty(), "case {n}: {what}");
        assert_eq!(s.reads.watching(), 0, "case {n}: {what}: the channel is let go");
    }
}

#[test]
fn what_changes_during_the_read_is_checked_again_before_each_send() {
    let s = setup();
    let (r, rx, _) = opened(&s, SESSION);
    say(&s, 2, json!({"event": "message", "id": "m1", "text": "Unseen"}));
    // A page attaches while the tick reads the journal.
    let page = r.clone();
    *s.core.on_read.lock().unwrap() = Some(Box::new(move || page.page.store(true, Ordering::SeqCst)));
    s.reads.tick();
    assert!(heard(&rx).is_empty());
}

#[test]
fn channels_past_the_limit_let_go_of_the_oldest() {
    let s = setup();
    for n in 0..=WATCHES_MAX as u64 {
        let (r, _rx) = reply();
        s.reads.watch(&Channel { device: PHONE.into(), session: 100 + n }, "s1".into(), r);
    }
    assert_eq!(s.reads.watching(), WATCHES_MAX);
    assert!(!s.reads.live.lock().unwrap().watches.contains_key(&Channel { device: PHONE.into(), session: 100 }), "the oldest went");
}

#[test]
fn changes_past_their_limit_in_one_tick_are_numbered_not_sent_so_the_phone_catches_up() {
    let s = setup();
    let (_r, rx, _) = opened(&s, SESSION);
    for n in 0..=EVENTS_MAX as u64 {
        say(&s, 2 + n, json!({"event": "user.message", "id": format!("x{n}"), "text": "x"}));
    }
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), EVENTS_MAX);
    let (r2, rx2) = reply();
    assert!(s.reads.take(PHONE, SESSION, &json!({"t": "catchup", "id": 3, "chat": "agent:s1"}), r2).is_none());
    assert_eq!(rx2.recv_timeout(WAIT).unwrap()["cursor"]["seq"], EVENTS_MAX as u64 + 1, "the one not sent took its number: a gap");
}
