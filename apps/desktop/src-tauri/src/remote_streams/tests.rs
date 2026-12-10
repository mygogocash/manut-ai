//! The shared stream table on a stand-in road, for what neither real road can be made to do on demand: a road with no room,
//! one that refuses a frame halfway through a message, and the limits one past. The relay's tests (`remote_relay/tests.rs`)
//! and the doors' (`remote_door_link/tests.rs`) run the same table over their own roads.

use super::*;
use crate::remote_channel::tests::{test_doc, TestPhone};
use std::sync::Arc;

const DEVICE: &str = "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6";

/// A road that records what it was handed, with room for `room` frames and a refusal after `takes` frames.
#[derive(Default)]
struct FakeRoad {
    frames: Vec<(u32, Vec<u8>)>,
    closed: Vec<u32>,
    room: Option<usize>,
    takes: Option<usize>,
}

impl Road for FakeRoad {
    fn frame(&mut self, stream: u32, payload: &[u8]) -> bool {
        if self.takes.is_some_and(|n| self.frames.len() >= n) {
            return false;
        }
        self.frames.push((stream, payload.to_vec()));
        true
    }
    fn room(&self, frames: &[Vec<u8>]) -> bool {
        self.room.is_none_or(|n| frames.len() <= n)
    }
    fn close(&mut self, stream: u32) {
        self.closed.push(stream);
    }
    fn up(&self) -> bool {
        true
    }
}

fn sessions() -> Mutex<Sessions> {
    let mut s = Sessions::default();
    s.learn(&test_doc(&[(DEVICE, 1)]));
    s.begin(true);
    Mutex::new(s)
}

fn page() -> (Sink, Arc<Mutex<Vec<Value>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let kept = events.clone();
    (Box::new(move |e| {
        kept.lock().unwrap().push(e.clone());
        true
    }), events)
}

/// A kept phone's session open on `stream`: the phone and the session's id.
fn open(streams: &mut Streams, road: &mut FakeRoad, table: &Mutex<Sessions>, stream: u32) -> (TestPhone, u64) {
    let on = || true;
    let mut phone = TestPhone::new(DEVICE, 1);
    streams.on_open(stream, DEVICE.into(), true, road, table);
    streams.on_frame(stream, &phone.hello(), &on, road, table);
    let welcome = road.frames.pop().unwrap().1;
    streams.on_frame(stream, &phone.finish(&welcome).unwrap(), &on, road, table);
    (phone, streams.session_of(stream).expect("open"))
}

#[test]
fn a_message_the_road_has_no_room_for_is_busy_sends_nothing_and_ends_the_stream() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (_phone, session) = open(&mut streams, &mut road, &table, 7);
    // Room for one frame, and a message of two.
    road.room = Some(1);
    let two_frames = vec![0u8; crate::remote_channel::MAX_CHUNK_BYTES + 1];
    assert_eq!(streams.page_message(7, session, &two_frames, &mut road, &table), Err("busy"));
    assert!(road.frames.is_empty(), "nothing of it was sent");
    assert_eq!(road.closed, vec![7]);
    assert_eq!(streams.session_of(7), None);
}

#[test]
fn a_road_that_refuses_a_frame_halfway_ends_the_stream_rather_than_leave_a_broken_message() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (_phone, session) = open(&mut streams, &mut road, &table, 7);
    road.takes = Some(1);
    let two_frames = vec![0u8; crate::remote_channel::MAX_CHUNK_BYTES + 1];
    assert_eq!(streams.page_message(7, session, &two_frames, &mut road, &table), Err("busy"));
    assert_eq!(road.closed, vec![7]);
    assert_eq!(table.lock().unwrap().len(), 0, "its session ended too");
}

#[test]
fn a_message_of_the_cores_goes_only_while_no_page_is_attached_and_its_stream_stays_open() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (_phone, session) = open(&mut streams, &mut road, &table, 7);
    streams.core_message(7, session, b"{\"t\":\"chats\"}", &mut road, &table).unwrap();
    assert_eq!(road.frames.len(), 1, "sent while no page is attached");
    let (sink, _events) = page();
    streams.attach(sink, &|_| false, &mut road, &table);
    assert_eq!(streams.core_message(7, session, b"{\"t\":\"chats\"}", &mut road, &table), Err(PAGE));
    assert_eq!(road.frames.len(), 1, "nothing sent beside the page");
    assert_eq!(streams.session_of(7), Some(session), "the stream is the page's now, and stays open");
    streams.page_message(7, session, b"{\"t\":\"ok\"}", &mut road, &table).unwrap();
}

#[test]
fn the_page_closes_only_what_it_was_handed_and_the_switch_going_off_ends_every_stream() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (sink, events) = page();
    streams.attach(sink, &|_| false, &mut road, &table);
    open(&mut streams, &mut road, &table, 7);
    assert!(!streams.page_close(8, &mut road, &table));
    assert!(road.closed.is_empty(), "a number the road does not hold is never closed at the road");
    streams.end_all("closed", &mut road, &table);
    assert_eq!(road.closed, vec![7]);
    assert_eq!(events.lock().unwrap().last().unwrap(), &json!({"t": "close", "stream": 7, "reason": "closed"}));
    assert_eq!(table.lock().unwrap().len(), 0);
}

#[test]
fn streams_past_their_limit_are_closed_at_once() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    for stream in 0..STREAMS_MAX as u32 {
        streams.on_open(stream, DEVICE.into(), true, &mut road, &table);
    }
    assert!(road.closed.is_empty());
    streams.on_open(STREAMS_MAX as u32, DEVICE.into(), true, &mut road, &table);
    assert_eq!(road.closed, vec![STREAMS_MAX as u32]);
    assert_eq!(streams.len(), STREAMS_MAX);
}

#[test]
fn the_reload_queue_holds_its_limit_and_one_past_ends_that_phones_stream() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (mut phone, session) = open(&mut streams, &mut road, &table, 7);
    let on = || true;
    // No page attached: every message waits, after the session's own `session` event, which takes one place too.
    assert_eq!(streams.queued(), 1);
    for _ in 1..PAGE_QUEUE_MAX {
        for f in phone.seal(b"m") {
            streams.on_frame(7, &f, &on, &mut road, &table);
        }
    }
    assert_eq!(streams.queued(), PAGE_QUEUE_MAX);
    assert!(road.closed.is_empty());
    for f in phone.seal(b"one past") {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    assert_eq!(road.closed, vec![7], "the one past is dropped, and its stream ends, so the phone redials");
    // What waited for the ended session gives its room back; the `session` event itself is no session's message, and the
    // attach below hands it to no page.
    assert_eq!(streams.queued(), 1, "what waited for the ended session gives its room back");
    // Its session is gone, so the next page is handed none of what waited for it.
    let (sink, _) = page();
    let snapshot = streams.attach(sink, &|_| false, &mut road, &table);
    assert!(snapshot.sessions.is_empty() && snapshot.queued.is_empty());
    assert_eq!(table.lock().unwrap().len(), 0);
    assert!(!table.lock().unwrap().is_shells(session));
}

/// Item 206h: a stream for the open pairing's door is bound to the pairing and never reaches the page; the page can neither
/// close it nor send on it, a wire for an older binding reaches nothing, and a stream for any other unknown device is
/// closed at once.
#[test]
fn the_pairings_stream_is_the_shells_and_any_other_unknown_device_is_closed() {
    use crate::remote_pairing::tests::{page as pairing_page, FakePair, PairPhone};
    use crate::remote_pairing::{PairWire, Pairing};
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let pairing = Arc::new(Pairing::new(FakePair::new()));
    struct NoWire;
    impl PairWire for NoWire {
        fn send(&self, _: Vec<Vec<u8>>) -> bool {
            false
        }
        fn close(&self) {}
    }
    streams.set_pairing(PairingHook { pairing: pairing.clone(), wire: Box::new(|_, _| Arc::new(NoWire)) });
    let (sink, events) = page();
    streams.attach(sink, &|_| false, &mut road, &table);
    let started = pairing.start(None, pairing_page().0, Instant::now()).unwrap();
    let mut phone = PairPhone::scan(&started.link);
    streams.on_open(5, "0A0B0C0D-0E0F-4A1B-8C2D-3E4F5A6B7C8D".into(), true, &mut road, &table);
    assert_eq!(road.closed, vec![5], "a device neither kept nor the pairing's door");
    streams.on_open(6, phone.door_id.clone(), true, &mut road, &table);
    assert!(streams.is_pairing(6));
    let on = || true;
    streams.on_frame(6, &phone.commit(), &on, &mut road, &table);
    assert_eq!(road.frames.len(), 1, "the Mac's key went back on the road");
    assert!(events.lock().unwrap().is_empty(), "the page was told nothing");
    assert!(!streams.page_close(6, &mut road, &table), "the page cannot close a stream it was never handed");
    assert_eq!(streams.page_message(6, 0, b"x", &mut road, &table), Err("closed"));
    assert!(!streams.pairing_send(6, 999, &[vec![1]], &mut road, &table), "a wire for another binding reaches nothing");
    assert!(streams.is_pairing(6));
    // The road ending the stream tells the pairing, which was waiting for the phone's proof.
    streams.closed_by_road(6, "closed", &table);
    assert_eq!(pairing.open_generation(), None);
}

const OTHER: &str = "0F1E2D3C-4B5A-4978-8695-A4B3C2D1E0F9";

/// `open` for `device`, whose K is `k` in `test_doc`.
fn open_as(streams: &mut Streams, road: &mut FakeRoad, table: &Mutex<Sessions>, stream: u32, device: &str, k: u8) -> TestPhone {
    let on = || true;
    let mut phone = TestPhone::new(device, k);
    streams.on_open(stream, device.into(), true, road, table);
    streams.on_frame(stream, &phone.hello(), &on, road, table);
    let welcome = road.frames.pop().unwrap().1;
    streams.on_frame(stream, &phone.finish(&welcome).unwrap(), &on, road, table);
    assert!(streams.session_of(stream).is_some());
    phone
}

#[test]
fn a_closed_phones_queued_message_gives_its_room_back_to_the_others() {
    let mut s = Sessions::default();
    s.learn(&test_doc(&[(DEVICE, 1), (OTHER, 2)]));
    s.begin(true);
    let table = Mutex::new(s);
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let on = || true;
    let mut a = open_as(&mut streams, &mut road, &table, 7, DEVICE, 1);
    let mut b = open_as(&mut streams, &mut road, &table, 8, OTHER, 2);
    // No page is attached: phone A's largest message waits, then A leaves.
    let whole = vec![0u8; crate::remote_channel::MAX_MESSAGE_BYTES];
    let before = streams.queued();
    for f in a.seal(&whole) {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    assert_eq!(streams.queued(), before + 1);
    streams.closed_by_road(7, "closed", &table);
    // B's largest message fits on its own, and A's can never be handed to a page, so B's stream goes on.
    for f in b.seal(&whole) {
        streams.on_frame(8, &f, &on, &mut road, &table);
    }
    assert!(!road.closed.contains(&8), "B's stream was ended for room A's gone message held");
    assert!(streams.session_of(8).is_some());
    let (sink, _) = page();
    let snapshot = streams.attach(sink, &|_| false, &mut road, &table);
    assert_eq!(snapshot.queued.iter().filter(|e| e["t"] == "message").count(), 1, "B's message waited for the page");
}

#[test]
fn a_session_the_table_lost_is_not_handed_to_the_next_page_and_its_stream_ends() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (mut phone, session) = open(&mut streams, &mut road, &table, 7);
    let on = || true;
    for f in phone.seal(b"waited") {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    // A keychain read failed meanwhile and the table let go of every session; the stream does not know.
    table.lock().unwrap().close(session);
    let (sink, _) = page();
    let snapshot = streams.attach(sink, &|_| false, &mut road, &table);
    assert!(snapshot.sessions.is_empty(), "a dead session is never handed as open");
    assert!(snapshot.queued.is_empty());
    assert_eq!(road.closed, vec![7], "its stream ends, so the phone redials");
    assert_eq!(streams.session_of(7), None);
}

/// Item 222: while no page is attached, a phone's `list`, `open` and `catchup` are answered by the core's reads rather than
/// waiting in the reload queue; once a page is attached they reach the page as before, and with no reads (a road made before
/// its owner set them) they wait for the page as before.
#[test]
fn a_read_with_no_page_attached_is_the_cores_and_with_a_page_it_is_the_pages() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (reply, heard) = crate::remote_reads::tests::road_reply();
    streams.set_acts(ActsHook {
        acts: crate::remote_sim_acts::tests::road_acts(DEVICE),
        reads: Some(crate::remote_reads::tests::road_reads(DEVICE)),
        reply: Box::new(move |_, _| reply.clone()),
    });
    let (mut phone, _) = open(&mut streams, &mut road, &table, 7);
    let on = || true;
    assert_eq!(streams.queued(), 1, "the session's own event waits for the page");
    for f in phone.seal(br#"{"t":"list","id":1}"#) {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    let answer = heard.recv_timeout(std::time::Duration::from_secs(5)).expect("the core answered");
    assert_eq!(answer["t"], "chats");
    assert_eq!(answer["chats"][0]["chat"], "agent:s1");
    assert_eq!(streams.queued(), 1, "nothing of the read waits for a page");
    // Since item 222b an Allow is the core's too: this phone is at Watch, and the core refuses it as the page would.
    for f in phone.seal(br#"{"t":"allow","id":2,"chat":"agent:s1","ask":"r1","revision":1}"#) {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    let answer = heard.recv_timeout(std::time::Duration::from_secs(5)).expect("the core answered");
    assert_eq!((answer["t"].as_str(), answer["reason"].as_str()), (Some("refused"), Some("level")));
    assert_eq!(streams.queued(), 1);
    // Anything else still waits for the page.
    for f in phone.seal(br#"{"t":"send","id":4,"chat":"agent:s1","message":"go"}"#) {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    assert_eq!(streams.queued(), 2);
    // A page attaches: the next read is the page's, and the core says nothing.
    let (sink, events) = page();
    streams.attach(sink, &|_| false, &mut road, &table);
    for f in phone.seal(br#"{"t":"open","id":3,"chat":"agent:s1"}"#) {
        streams.on_frame(7, &f, &on, &mut road, &table);
    }
    assert_eq!(events.lock().unwrap().last().unwrap()["t"], "message");
    assert!(heard.recv_timeout(std::time::Duration::from_millis(300)).is_err());
}

#[test]
fn with_no_reads_a_read_waits_for_the_page_as_before() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (reply, heard) = crate::remote_reads::tests::road_reply();
    streams.set_acts(ActsHook { acts: crate::remote_sim_acts::tests::road_acts(DEVICE), reads: None, reply: Box::new(move |_, _| reply.clone()) });
    let (mut phone, _) = open(&mut streams, &mut road, &table, 7);
    for f in phone.seal(br#"{"t":"list","id":1}"#) {
        streams.on_frame(7, &f, &|| true, &mut road, &table);
    }
    assert_eq!(streams.queued(), 2);
    assert!(heard.recv_timeout(std::time::Duration::from_millis(300)).is_err());
}

/// A page whose sink went stale (main began loading another while the door could not reach this hub, so `detach_page`
/// skipped it) is still held until a send to it fails. The first chat read after that is the core's, answered at once, and
/// never waits in the reload queue for another page.
#[test]
fn the_first_read_after_the_pages_sink_went_stale_is_the_cores() {
    let table = sessions();
    let mut road = FakeRoad::default();
    let mut streams = Streams::new();
    let (reply, heard) = crate::remote_reads::tests::road_reply();
    streams.set_acts(ActsHook {
        acts: crate::remote_sim_acts::tests::road_acts(DEVICE),
        reads: Some(crate::remote_reads::tests::road_reads(DEVICE)),
        reply: Box::new(move |_, _| reply.clone()),
    });
    let (mut phone, _) = open(&mut streams, &mut road, &table, 7);
    let stale = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let fence = stale.clone();
    let sink: Sink = Box::new(move |_| !fence.load(std::sync::atomic::Ordering::SeqCst));
    streams.attach(sink, &|_| false, &mut road, &table);
    stale.store(true, std::sync::atomic::Ordering::SeqCst);
    assert!(streams.page_attached(), "nothing told the streams yet");
    let before = streams.queued();
    for f in phone.seal(br#"{"t":"list","id":1}"#) {
        streams.on_frame(7, &f, &|| true, &mut road, &table);
    }
    let answer = heard.recv_timeout(std::time::Duration::from_secs(5)).expect("the core answered the first read");
    assert_eq!(answer["t"], "chats");
    assert_eq!(streams.queued(), before, "nothing waits for another page");
    assert!(!streams.page_attached());
}
