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
    let (answered, cursor, _) = s.reads.project("s1", old, change_key(s.core.as_ref(), &chat), old_ticket, None);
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
        s.reads.live.lock().unwrap().add_watch(&Channel { device: PHONE.into(), session: 100 + n }, "s1", r);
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
    let seqs: Vec<u64> = events.iter().map(|e| e["cursor"]["seq"].as_u64().unwrap()).collect();
    let sent: Vec<u64> = (1..EVENTS_MAX as u64).collect();
    assert_eq!(seqs[..EVENTS_MAX - 1], sent[..], "the first are sent one after the other");
    // The chat then goes quiet. The last one sent is the chat's state past a number never sent: the gap the phone sees now,
    // not only when a later change comes (CodeRabbit on #949).
    let last = events.last().unwrap();
    assert_eq!(last["event"], json!({"k": "state", "state": "done", "step": null, "title": "Build"}));
    assert_eq!(last["cursor"]["seq"], EVENTS_MAX as u64 + 3, "{} changes took their numbers, then one never sent, then this", EVENTS_MAX + 1);
    let (r2, rx2) = reply();
    assert!(s.reads.take(PHONE, SESSION, &json!({"t": "catchup", "id": 3, "chat": "agent:s1"}), r2).is_none());
    assert_eq!(rx2.recv_timeout(WAIT).unwrap()["cursor"]["seq"], EVENTS_MAX as u64 + 3, "the catch-up is answered where the marker left the chat");
}

#[test]
fn a_last_change_past_the_answers_limit_ends_at_a_gap_the_phone_sees_at_once() {
    let s = setup();
    let (_r, rx, _) = opened(&s, SESSION);
    say(&s, 2, json!({"event": "user.message", "id": "big", "text": "x".repeat(ANSWER_BYTES_MAX + 1)}));
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "the change too big to send is not sent, and the marker is");
    assert_eq!(events[0]["event"]["k"], "state");
    assert_eq!(events[0]["cursor"]["seq"], 3, "the change took 1, a number never sent 2: the phone at 0 sees a gap");
}

#[test]
fn a_rewind_that_only_takes_messages_away_shows_the_phone_a_gap() {
    let s = setup();
    let (_r, rx, _) = opened(&s, SESSION);
    say(&s, 2, json!({"event": "user.message", "id": "u2", "text": "Oops"}));
    s.reads.tick();
    let added = heard(&rx);
    assert_eq!(added.len(), 1);
    assert_eq!(added[0]["cursor"]["seq"], 1);
    // The rewind takes `u2` away; no change can say that, so the phone is shown a gap and asks for the whole chat.
    say(&s, 3, json!({"event": "rewound", "id": "u2"}));
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0]["event"]["k"], "state");
    assert_eq!(events[0]["cursor"]["seq"], 3, "past the number 2, never sent");
    // A view that only grows past its limit loses its oldest, which is no rewind: changes go one after the other.
    say(&s, 4, json!({"event": "user.message", "id": "u3", "text": "Again"}));
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1);
    assert_eq!((events[0]["event"]["k"].as_str(), events[0]["cursor"]["seq"].as_u64()), (Some("message"), Some(4)));
}

#[test]
fn a_queued_follow_up_dropped_from_the_middle_shows_the_phone_a_gap() {
    let s = setup();
    let (_r, rx, _) = opened(&s, SESSION);
    // A follow-up is queued before the agent's answer arrives, so the view reads [u1, u2, m1] with the newest an answer.
    say(&s, 2, json!({"event": "user.message", "id": "u2", "text": "Also this"}));
    say(&s, 3, json!({"event": "message", "id": "pi-m1", "text": "On it"}));
    s.reads.tick();
    assert_eq!(heard(&rx).len(), 2);
    // Stop drops `u2` and keeps `pi-m1`: the newest message is still there, but the phone only adds or replaces messages, so it
    // must be shown a gap and ask for the whole chat.
    say(&s, 4, json!({"event": "message.dropped", "id": "u2"}));
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0]["event"]["k"], "state");
    assert_eq!(events[0]["cursor"]["seq"], 4, "past the number 3, never sent");
}

#[test]
fn a_page_that_attaches_between_the_check_and_the_send_is_sent_nothing() {
    let s = setup();
    let (r, rx, _) = opened(&s, SESSION);
    say(&s, 2, json!({"event": "message", "id": "m1", "text": "Unseen"}));
    // The tick's checks find no page (one as it begins, one right before the send); the page attaches right after the second,
    // before the send, which the road's lock decides.
    r.page_after_looks.store(2, Ordering::SeqCst);
    s.reads.tick();
    assert!(heard(&rx).is_empty(), "the change went to no phone the page now answers");
}

#[test]
fn a_view_read_while_a_page_attached_is_not_sent_and_the_phone_is_told_it_was_not_taken() {
    let s = setup();
    let (r, rx) = reply();
    // The page attaches while the open's journal is read; the second check of the read's rights does not look at the page,
    // the send does.
    let page = r.clone();
    *s.core.on_read.lock().unwrap() = Some(Box::new(move || page.page.store(true, Ordering::SeqCst)));
    assert!(s.reads.take(PHONE, SESSION, &json!({"t": "open", "id": 5, "chat": "agent:s1"}), r.clone()).is_none());
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), json!({"t": "refused", "id": 5, "request": "open", "reason": "not_taken"}));
    assert_eq!(s.reads.watching(), 0, "the watch the view was answered under is let go");
    // A list read meanwhile is not sent beside the page either.
    let (r2, rx2) = reply();
    let page = r2.clone();
    *s.core.on_chats.lock().unwrap() = Some(Box::new(move || page.page.store(true, Ordering::SeqCst)));
    assert!(s.reads.take(PHONE, SESSION + 1, &json!({"t": "list", "id": 6}), r2).is_none());
    assert_eq!(rx2.recv_timeout(WAIT).unwrap(), json!({"t": "refused", "id": 6, "request": "list", "reason": "not_taken"}));
}

#[test]
fn a_projection_made_for_an_open_keeps_its_watch_through_a_tick_before_the_view_is_sent() {
    let s = setup();
    chat(&s.core, "s2", "Other", vec![entry(1, 1_000, json!({"event": "user.message", "id": "v1", "text": "Hi"}))]);
    // Another channel keeps `s1` in front, so the ticks run.
    let (_r1, _rx1, _) = opened(&s, SESSION);
    // A second channel's open of `s2`, as its read thread runs it: the view numbered, then a tick, then the view's send.
    let (r2, rx2) = reply();
    let ch2 = Channel { device: PHONE.into(), session: SESSION + 1 };
    let chat2 = s.reads.find("s2").unwrap();
    let key = change_key(s.core.as_ref(), &chat2);
    let (view, ticket) = s.reads.view_of(&chat2).unwrap();
    let (_, cursor, order) = s.reads.project("s2", view, key, ticket, Some((&ch2, r2.clone() as Arc<dyn crate::remote_sim_acts::Reply>)));
    let order = order.expect("watched with its projection");
    s.reads.tick();
    assert!(s.reads.live.lock().unwrap().projections.contains_key("s2"), "the tick kept the projection the view was numbered under");
    // A change numbered before the view is sent is held, not sent ahead of it.
    s.core.entries.lock().unwrap().get_mut("s2").unwrap().as_mut().unwrap().push(entry(2, 2_000, json!({"event": "message", "id": "m1", "text": "Held"})));
    s.reads.tick();
    assert!(heard(&rx2).is_empty(), "nothing reaches the phone before its view");
    // The view goes, and the change held for it right after, numbered one past the view's cursor.
    {
        let _sending = s.reads.sending.lock().unwrap();
        assert!(r2.send_unpaged(&crate::remote_reads::bytes(&json!({"t": "chat", "cursor": cursor}))));
        s.reads.sent_view(&ch2, order, true);
    }
    let after = heard(&rx2);
    assert_eq!(after.len(), 2, "{after:?}");
    assert_eq!(after[0]["t"], "chat");
    assert_eq!(after[1]["event"]["message"]["text"], "Held");
    assert_eq!(after[1]["cursor"]["seq"], cursor["seq"].as_u64().unwrap() + 1);
    // And the next change is sent as it happens.
    s.core.entries.lock().unwrap().get_mut("s2").unwrap().as_mut().unwrap().push(entry(3, 3_000, json!({"event": "message", "id": "m2", "text": "Live"})));
    s.reads.tick();
    assert_eq!(heard(&rx2).len(), 1);
}

#[test]
fn an_entry_kept_during_an_opens_read_is_pushed_at_the_next_tick() {
    let s = setup();
    // The entry lands just after the open's read took the journal: the view lacks it, so the next tick must read it.
    let core = s.core.clone();
    *s.core.after_read.lock().unwrap() =
        Some(Box::new(move || core.entries.lock().unwrap().get_mut("s1").unwrap().as_mut().unwrap().push(entry(2, 2_000, json!({"event": "message", "id": "m1", "text": "Late"})))));
    let (_r, rx, view) = opened(&s, SESSION);
    assert_eq!(view["view"]["messages"].as_array().unwrap().len(), 1, "the view was read before the entry");
    s.reads.tick();
    let events = heard(&rx);
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0]["event"]["message"]["text"], "Late");
}
