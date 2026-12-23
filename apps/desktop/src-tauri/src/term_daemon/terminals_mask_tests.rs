//! Item 205c: the stream masker in the daemon's terminals. Only masked bytes reach the ring, a replay, an ack count or a
//! handover, and a key split across two reads is masked in all of them. No test holds a real key: each is built here
//! from made-up pieces, and the test first checks that the shared patterns do find it, so a changed pattern cannot make
//! a test pass by hiding nothing.
use super::super::mask_stream::HOLD_TIME;
use super::super::scanner::{ScannerSnapshot, State};
use super::*;

/// Made-up keys, one from each of three families. None is a real credential.
fn keys() -> Vec<String> {
    vec![
        format!("ghp_{}", "a1B2".repeat(9)),
        format!("AKIA{}", "Q7W2E9R4T6Y1U3I5"),
        format!("sk-proj-{}", "Zx9Kq3Lm7Np2Rt5Vw8Yb4Cd6Fg1Hj0".repeat(2)),
    ]
}

fn identity() -> ProcessIdentity {
    ProcessIdentity {
        pid: 1,
        started: 1,
    }
}

/// A terminal with no program behind it, attached to peer 1, so a test hands it output as the daemon's reader would and
/// reads back what it kept and delivered.
fn bare(kind: SessionKind) -> Terminal {
    Terminal {
        record: SessionRecord {
            version: Version,
            id: "s1-0123456789abcdef".into(),
            kind,
            label: "shell".into(),
            folder: "/private/tmp".into(),
            size: Size { rows: 24, cols: 80 },
            process: identity(),
            started_at_ms: 0,
            attached: true,
            keep: true,
            meta: Metadata::default(),
            status: SessionState::Running {},
        },
        pty: None,
        ring: History::new(kind, &[]),
        owner: 1,
        attached: Some(1),
        input: VecDeque::new(),
        offset: 0,
        queued: 0,
        uncommitted: false,
        unacked: 0,
        blocked: false,
        progress: Instant::now(),
        closing: None,
        masker: Terminal::masker_for(kind, Size { rows: 24, cols: 80 }),
        stderr_masker: StreamMasker::new(),
    }
}

fn sent(deliveries: &[Delivery]) -> Vec<u8> {
    deliveries.iter().flat_map(|d| d.tail.clone()).collect()
}

/// No stretch of eight bytes of `key` is in `text`: a key shown in part is shown.
fn shows_no_part_of(text: &[u8], key: &str) -> bool {
    key.as_bytes()
        .windows(8)
        .all(|w| !text.windows(8).any(|t| t == w))
}

#[test]
fn the_keys_are_ones_the_shared_patterns_find() {
    for key in keys() {
        assert!(
            !crate::mask::mask_secrets(&format!("token {key}\n")).contains(&key[4..]),
            "{key} is not found"
        );
    }
}

#[test]
fn a_key_in_one_read_is_in_no_delivery_no_ring_byte_and_no_ack_count() {
    for key in keys() {
        let mut t = bare(SessionKind::Terminal);
        let now = Instant::now();
        let mut out = vec![];
        t.output(format!("token {key}\r\n").into_bytes(), now, &mut out);
        t.release_held(now, true, &mut out);
        let shown = sent(&out);
        assert!(shows_no_part_of(&shown, &key));
        assert!(String::from_utf8_lossy(&shown).starts_with("token "));
        assert!(shows_no_part_of(&t.ring.bytes(), &key));
        // The credit counts what the page was handed, which is the masked bytes, and the ring holds the same bytes.
        assert_eq!(t.unacked, shown.len() as u64);
        assert_eq!(t.ring.bytes(), shown);
    }
}

#[test]
fn a_key_split_across_two_reads_is_masked_in_every_place_at_every_byte() {
    for key in keys() {
        let text = format!("token {key} done\r\n").into_bytes();
        for cut in 1..text.len() {
            // Once with the second read straight after the first, and once with the hold's time out between them, which
            // flushes the first half as it stands and masks the rest as it arrives.
            for gap in [Duration::ZERO, HOLD_TIME * 2] {
                let mut t = bare(SessionKind::Terminal);
                let start = Instant::now();
                let mut out = vec![];
                t.output(text[..cut].to_vec(), start, &mut out);
                t.release_held(start + gap, false, &mut out);
                t.output(text[cut..].to_vec(), start + gap, &mut out);
                t.release_held(start + gap, true, &mut out);
                let shown = sent(&out);
                assert!(
                    shows_no_part_of(&shown, &key),
                    "cut at {cut} (gap {gap:?}) showed part of {key}: {}",
                    String::from_utf8_lossy(&shown)
                );
                assert!(shows_no_part_of(&t.ring.bytes(), &key));
                assert_eq!(t.ring.bytes(), shown, "the ring is what was delivered");
                assert_eq!(t.unacked, shown.len() as u64);
            }
        }
    }
}

#[test]
fn a_keystroke_that_is_no_key_is_delivered_in_its_own_batch() {
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    t.output(b"$ ".to_vec(), now, &mut out);
    t.output(b" ".to_vec(), now, &mut out);
    assert_eq!(sent(&out), b"$  ");
}

#[test]
fn what_is_held_is_delivered_when_its_time_is_up_and_not_before() {
    let key = &keys()[0];
    let half = &key[..12];
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    t.output(half.as_bytes().to_vec(), now, &mut out);
    assert!(sent(&out).is_empty(), "a key's start is held");
    t.release_held(now, false, &mut out);
    assert!(sent(&out).is_empty(), "not before its time");
    t.release_held(now + HOLD_TIME, false, &mut out);
    let shown = sent(&out);
    assert!(!shown.is_empty());
    assert!(!String::from_utf8_lossy(&shown).contains(&half[4..]));
    assert_eq!(t.ring.bytes(), shown);
}

#[test]
fn a_lanes_stdout_is_not_masked_here_but_its_stderr_is() {
    let key = &keys()[0];
    let mut t = bare(SessionKind::Lane);
    let now = Instant::now();
    let mut out = vec![];
    t.output(format!("{{\"k\":\"{key}\"}}\n").into_bytes(), now, &mut out);
    // The core parses a lane's stdout and masks what it shows, so the daemon leaves it as the agent wrote it.
    assert!(String::from_utf8_lossy(&sent(&out)).contains(key.as_str()));
    let mut errors = vec![];
    t.error_output(format!("failed with {key}\n").into_bytes(), now, &mut errors);
    t.release_held(now, true, &mut errors);
    assert!(shows_no_part_of(&sent(&errors), key));
    assert!(shows_no_part_of(&t.ring.error_bytes(), key));
    assert!(String::from_utf8_lossy(&sent(&errors)).starts_with("failed with "));
}

#[test]
fn a_key_split_across_two_stderr_reads_is_masked() {
    let key = &keys()[0];
    let text = format!("failed with {key}\n").into_bytes();
    for cut in 1..text.len() {
        let mut t = bare(SessionKind::Lane);
        let now = Instant::now();
        let mut out = vec![];
        t.error_output(text[..cut].to_vec(), now, &mut out);
        t.error_output(text[cut..].to_vec(), now, &mut out);
        t.release_held(now, true, &mut out);
        assert!(shows_no_part_of(&sent(&out), key), "cut at {cut}");
        assert!(shows_no_part_of(&t.ring.error_bytes(), key));
    }
}

#[test]
fn a_replay_after_a_reconnect_holds_only_the_masked_stream_and_counts_its_bytes() {
    let key = &keys()[0];
    let mut terminals = Terminals::default();
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    t.output(format!("token {key}\r\nnext\r\n").into_bytes(), now, &mut out);
    t.release_held(now, true, &mut out);
    let id = t.record.id.clone();
    terminals.live.insert(id.clone(), t);
    // A second window attaches and asks for the history.
    let replay = terminals.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        now,
    );
    let replayed: Vec<u8> = replay
        .iter()
        .filter(|d| matches!(d.message, Message::Output { .. }))
        .flat_map(|d| d.tail.clone())
        .collect();
    assert!(!replayed.is_empty());
    assert!(shows_no_part_of(&replayed, key));
    assert!(String::from_utf8_lossy(&replayed).contains("next"));
    assert_eq!(terminals.live[&id].unacked, replayed.len() as u64);
}

#[test]
fn a_handover_flushes_what_is_held_masked_into_what_crosses_and_the_page_still_gets_it_if_it_fails() {
    let key = &keys()[0];
    let mut terminals = Terminals::default();
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    // The first half of a key is held at a batch's end.
    t.output(format!("token {}", &key[..20]).into_bytes(), now, &mut out);
    let before = sent(&out);
    assert!(!String::from_utf8_lossy(&before).contains(&key[4..]));
    let id = t.record.id.clone();
    terminals.live.insert(id.clone(), t);
    terminals.flush_held(now);
    let snapshot = terminals.snapshot().unwrap();
    let crossing = snapshot.output.concat();
    assert!(
        !String::from_utf8_lossy(&crossing).contains(&key[4..20]),
        "the flushed half crossed in the clear: {}",
        String::from_utf8_lossy(&crossing)
    );
    assert!(String::from_utf8_lossy(&crossing).starts_with("token "));
    assert!(
        crossing.len() > before.len(),
        "the held text crossed, masked, and was not lost"
    );
    // A handover that fails goes on in this loop: the flushed text is delivered, once, by the next tick.
    let delivered = sent(&terminals.tick(now));
    assert_eq!(delivered.len() + before.len(), crossing.len());
    assert!(sent(&terminals.tick(now)).is_empty());
    // The count is of masked bytes, before and after the flush alike.
    assert_eq!(terminals.live[&id].unacked, crossing.len() as u64);
}

/// Item 205d: a key a full-screen program draws in pieces, its tail before its head and in two reads, reaches no
/// delivery, no ring byte, no replay and no handover, and the ack count is of the masked bytes.
#[test]
fn a_key_drawn_out_of_order_on_the_alternate_screen_is_in_no_delivery_ring_replay_or_handover() {
    for key in keys() {
        let mut terminals = Terminals::default();
        let mut t = bare(SessionKind::Terminal);
        let now = Instant::now();
        let mut out = vec![];
        let half = key.len() / 2;
        t.output(b"\x1b[?1049h\x1b[H\x1b[2J".to_vec(), now, &mut out);
        t.output(format!("\x1b[6;{}H{}", 11 + half, &key[half..]).into_bytes(), now, &mut out);
        t.output(format!("\x1b[6;11H{}\x1b[24;1H", &key[..half]).into_bytes(), now, &mut out);
        assert!(shows_no_part_of(&sent(&out), &key));
        // The drawing waits for its hold, then goes out masked, and the loop is told when.
        let id = t.record.id.clone();
        terminals.live.insert(id.clone(), t);
        assert_eq!(terminals.deadline(), Some(now + HOLD_TIME));
        let t = terminals.live.get_mut(&id).unwrap();
        t.release_held(now + HOLD_TIME / 2, false, &mut out);
        assert!(!String::from_utf8_lossy(&sent(&out)).contains('•'), "not before its time");
        // `tick` releases it for a terminal with a program; this one has none, so the test releases it as `tick` would.
        t.release_held(now + HOLD_TIME, false, &mut out);
        let shown = sent(&out);
        assert!(shows_no_part_of(&shown, &key), "{key}");
        assert!(String::from_utf8_lossy(&shown).contains('•'));
        let t = &terminals.live[&id];
        assert_eq!(t.ring.bytes(), shown, "the ring is what was delivered");
        assert_eq!(t.unacked, shown.len() as u64);
        let replay = terminals.command(2, Message::Attach { id: id.clone(), replay: true }, &[], now);
        assert!(shows_no_part_of(&sent(&replay), &key));
        terminals.flush_held(now);
        assert!(shows_no_part_of(&terminals.snapshot().unwrap().output.concat(), &key));
    }
}

/// A failed handover leaves its flushed bytes pending; a same-peer attach with a replay carries them, so the next tick
/// must not send them again, and the credit is of the replay alone.
#[test]
fn a_replay_after_a_failed_handover_is_not_followed_by_the_same_bytes_again() {
    let key = &keys()[0];
    let mut terminals = Terminals::default();
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    t.output(format!("token {}", &key[..20]).into_bytes(), now, &mut out);
    let id = t.record.id.clone();
    terminals.live.insert(id.clone(), t);
    terminals.flush_held(now);
    let replay = terminals.command(1, Message::Attach { id: id.clone(), replay: true }, &[], now);
    let replayed = sent(&replay);
    assert!(String::from_utf8_lossy(&replayed).contains("token "));
    assert!(sent(&terminals.tick(now)).is_empty(), "the flushed bytes went out twice");
    assert_eq!(terminals.live[&id].unacked, replayed.len() as u64);
}

/// A predecessor from before the masker kept the program's own bytes, so a ring it hands over may hold a credential: the
/// successor drops that history and says the replay is incomplete, instead of replaying it as masked. A ring from a
/// masking predecessor is adopted whole.
#[test]
fn a_ring_from_a_predecessor_before_the_masker_is_not_replayed() {
    let key = &keys()[0];
    for masked in [false, true] {
        let mut t = bare(SessionKind::Terminal);
        t.pty = None;
        t.record.status = SessionState::Exited { code: Some(0) };
        t.ring.push(format!("token {key}\r\nnext\r\n").as_bytes());
        let id = t.record.id.clone();
        let mut old = Terminals::default();
        old.live.insert(id.clone(), t);
        let mut snap = old.snapshot().unwrap();
        assert!(snap.manifest.sessions[0].masked, "a masking daemon says so");
        snap.manifest.sessions[0].masked = masked;
        let mut new = Terminals::adopt(snap.manifest, snap.output, snap.stderr, snap.reconstruction, vec![]).unwrap();
        let replay = new.command(2, Message::Attach { id: id.clone(), replay: true }, &[], Instant::now());
        let shown = sent(&replay);
        let incomplete = replay.iter().any(|d| matches!(d.message, Message::ReplayEnd { complete: false, .. }));
        if masked {
            assert!(String::from_utf8_lossy(&shown).contains("next"));
        } else {
            assert!(shows_no_part_of(&shown, key) && !String::from_utf8_lossy(&shown).contains("next"));
            assert!(incomplete, "the replay must say it is incomplete");
        }
    }
}

/// Flushed bytes a failed handover left are not sent to a peer that detached before the next tick: it has no credit for
/// them. A same-peer attach without a replay still gets them afterwards, counted.
#[test]
fn flushed_bytes_are_not_sent_after_the_peer_detached() {
    let key = &keys()[0];
    let mut terminals = Terminals::default();
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    t.output(format!("token {}", &key[..20]).into_bytes(), now, &mut out);
    let id = t.record.id.clone();
    terminals.live.insert(id.clone(), t);
    terminals.flush_held(now);
    terminals.command(1, Message::Detach { id: id.clone() }, &[], now);
    assert!(sent(&terminals.tick(now)).is_empty(), "output went to a detached peer");
    assert_eq!(terminals.live[&id].unacked, 0);
    terminals.command(1, Message::Attach { id: id.clone(), replay: false }, &[], now);
    let delivered = sent(&terminals.tick(now));
    assert!(!delivered.is_empty());
    assert_eq!(terminals.live[&id].unacked, delivered.len() as u64);
}

/// Without a replay the same peer still gets the flushed bytes, and their credit is counted so an ack of them is valid.
#[test]
fn an_attach_without_a_replay_keeps_the_flushed_bytes_and_their_credit() {
    let key = &keys()[0];
    let mut terminals = Terminals::default();
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let mut out = vec![];
    t.output(format!("token {}", &key[..20]).into_bytes(), now, &mut out);
    let id = t.record.id.clone();
    terminals.live.insert(id.clone(), t);
    terminals.flush_held(now);
    terminals.command(1, Message::Attach { id: id.clone(), replay: false }, &[], now);
    let delivered = sent(&terminals.tick(now));
    assert!(!delivered.is_empty());
    assert_eq!(terminals.live[&id].unacked, delivered.len() as u64);
    let ack = terminals.command(1, Message::Ack { id, bytes: delivered.len() as u64 }, &[], now);
    assert!(!ack.iter().any(|d| matches!(d.message, Message::Error { .. })));
}

/// A masked redraw past one frame (a big screen's whole redraw after a resize) goes to the peer as frames of the replay's
/// size, in order, and is counted once: a frame the encoder refuses would close the shared connection.
#[test]
fn a_masked_output_past_one_frame_is_delivered_in_wire_sized_frames_in_order() {
    let mut t = bare(SessionKind::Terminal);
    let now = Instant::now();
    let limit = crate::sessions::COALESCE_BYTES;
    let bytes: Vec<u8> = (0..limit * 2 + 5).map(|i| b'a' + (i % 26) as u8).collect();
    let mut out = vec![];
    t.emit(bytes.clone(), now, &mut out);
    assert_eq!(out.len(), 3);
    assert!(out.iter().all(|d| d.tail.len() <= limit));
    assert_eq!(sent(&out), bytes);
    assert_eq!(t.unacked, bytes.len() as u64);
    let mut err = vec![];
    t.emit_error(bytes.clone(), now, &mut err);
    assert!(err.iter().all(|d| d.tail.len() <= limit) && sent(&err) == bytes);
}

/// The shadows' cells of every live terminal together are bounded: Open refuses past the budget, and a resize that would
/// pass it is not taken.
#[test]
fn the_live_terminals_shadow_cells_are_bounded_together() {
    let mut t = Terminals::default();
    let big = Size { rows: 1000, cols: 1000 };
    let ask = |t: &mut Terminals, n: usize, size: Size| {
        let mut r = super::tests::request(n, "read end", true);
        r.size = size;
        t.command(1, Message::Open { request: r }, &[], Instant::now())
    };
    for n in 0..2 {
        assert!(matches!(ask(&mut t, n, big)[0].message, Message::OpenOk { .. }));
    }
    let refused = ask(&mut t, 2, big);
    assert!(matches!(refused[0].message, Message::Error { code: ErrorCode::Busy }));
    let small = Size { rows: 24, cols: 80 };
    assert!(matches!(ask(&mut t, 3, small)[0].message, Message::OpenOk { .. }));
    let id = super::tests::request(3, "", true).id;
    t.command(1, Message::Resize { id: id.clone(), size: Size { rows: 400, cols: 300 } }, &[], Instant::now());
    assert_eq!(t.list().iter().find(|s| s.id == id).unwrap().size, small);
    t.stop(Instant::now());
}

/// Exited terminals hold no shadow on the live path, so a manifest whose exited terminals' sizes alone pass the budget is
/// adopted, and the successor builds no masker for them.
#[test]
fn exited_terminals_are_outside_the_adoption_budget_and_get_no_masker() {
    let big = Size { rows: 1000, cols: 1000 };
    let count = (MAX_TOTAL_CELLS / big.cells() + 2) as usize;
    let build = || {
        let mut old = Terminals::default();
        for i in 0..count {
            let mut t = bare(SessionKind::Terminal);
            t.record.id = format!("s{i}-0123456789abcdef");
            t.record.size = big;
            t.masker = None;
            t.record.status = SessionState::Exited { code: Some(0) };
            t.ring.push(b"done\r\n");
            old.live.insert(t.record.id.clone(), t);
        }
        old.snapshot().unwrap()
    };
    let snap = build();
    let new = Terminals::adopt(snap.manifest, snap.output, snap.stderr, snap.reconstruction, vec![])
        .expect("exited terminals are not counted");
    assert_eq!(new.live.len(), count);
    assert!(new.live.values().all(|t| t.masker.is_none()), "an exited terminal kept a masker");
}

/// A lane's stderr from a predecessor before the masker may hold a credential, and the successor's stderr masker only
/// guards what comes next: that stderr is dropped and the replay says it is incomplete. Stderr from a masking
/// predecessor is adopted whole.
#[test]
fn legacy_lane_stderr_is_dropped_and_a_masked_lanes_is_kept() {
    let key = &keys()[0];
    for masked in [false, true] {
        let mut t = bare(SessionKind::Lane);
        t.record.status = SessionState::Exited { code: Some(0) };
        t.ring.push(b"out\r\n");
        t.ring.stderr(format!("token {key}\r\nwarning\r\n").as_bytes());
        let id = t.record.id.clone();
        let mut old = Terminals::default();
        old.live.insert(id.clone(), t);
        let mut snap = old.snapshot().unwrap();
        assert!(snap.manifest.sessions[0].stderr_masked, "a masking daemon says so");
        snap.manifest.sessions[0].stderr_masked = masked;
        let new = Terminals::adopt(snap.manifest, snap.output, snap.stderr, snap.reconstruction, vec![]).unwrap();
        let kept = new.live[&id].ring.error_bytes();
        if masked {
            assert!(String::from_utf8_lossy(&kept).contains("warning"));
            assert!(new.live[&id].ring.complete());
        } else {
            assert!(kept.is_empty(), "unmasked stderr was kept");
            assert!(!new.live[&id].ring.complete(), "the lane must say its history is incomplete");
            assert!(new.live[&id].ring.dropped() > 0);
        }
    }
}

/// Item 205f: a handover inside a control sequence carries where the scanner stood, with a CSI's parameters and nothing of
/// an OSC's payload, and the manifest that holds it reads back whole. In text nothing is carried and the manifest's bytes
/// have no field for it, so a successor from before this item reads them as before.
#[test]
fn a_handover_carries_the_scanner_s_place_and_no_text() {
    let cases: [(&[u8], Option<(State, Option<&str>)>); 3] = [
        (b"$ vim\r\n\x1b[?10", Some((State::Csi, Some("?10")))),
        (b"$ x\r\n\x1b]0;my secret-ish title", Some((State::Osc, None))),
        (b"$ ls\r\n", None),
    ];
    for (bytes, want) in cases {
        let mut terminals = Terminals::default();
        let mut t = bare(SessionKind::Terminal);
        let now = Instant::now();
        t.output(bytes.to_vec(), now, &mut vec![]);
        terminals.live.insert(t.record.id.clone(), t);
        terminals.flush_held(now);
        let manifest = terminals.snapshot().unwrap().manifest;
        let carried = manifest.sessions[0].scanning.clone();
        assert_eq!(carried.as_ref().map(|s| (s.state, s.sequence.as_deref())), want);
        let json = serde_json::to_vec(&manifest).unwrap();
        assert!(!String::from_utf8_lossy(&json).contains("secret-ish"), "an OSC's payload crossed");
        assert_eq!(String::from_utf8_lossy(&json).contains("scanning"), want.is_some());
        assert_eq!(Manifest::decode(&json).unwrap(), manifest);
    }
}

/// A manifest whose carried scanner state holds text or invalid metadata is refused before anything is adopted, while a
/// valid scanner place is accepted for both a terminal and a lane's stderr (items 205f and 205g).
#[test]
fn a_manifest_carrying_text_in_the_scanner_s_place_is_refused() {
    let mut old = Terminals::default();
    let mut t = bare(SessionKind::Terminal);
    t.record.status = SessionState::Exited { code: Some(0) };
    old.live.insert(t.record.id.clone(), t);
    let base = old.snapshot().unwrap().manifest;
    let place = |state, sequence: Option<&str>| ScannerSnapshot {
        state,
        sequence: sequence.map(str::to_owned),
        utf8_remaining: 0,
        utf8_lead: 0,
    };
    for kind in [SessionKind::Terminal, SessionKind::Lane] {
        for good in [
            place(State::Csi, Some("1;2")),
            place(State::Escape, Some("(")),
            place(State::Osc, None),
            place(State::String, None),
        ] {
            let mut m = base.clone();
            m.sessions[0].session.kind = kind;
            m.sessions[0].scanning = Some(good);
            assert!(m.validate().is_ok(), "{kind:?} rejected valid scanning");
        }
        for bad in [
            place(State::Ground, None),
            place(State::Osc, Some("0;title")),
            place(State::String, Some("payload")),
            place(State::Csi, Some("password")),
            place(State::Csi, Some(&"1".repeat(257))),
            ScannerSnapshot { utf8_remaining: 1, utf8_lead: 0xe2, ..place(State::Csi, Some("")) },
        ] {
            let mut m = base.clone();
            m.sessions[0].session.kind = kind;
            m.sessions[0].scanning = Some(bad);
            assert!(m.validate().is_err(), "{kind:?} accepted invalid scanning");
        }
    }
}

/// Opens a running pipe lane whose child waits quietly on stdin, so tests can drive stderr deterministically across a
/// handover and then stop and reap the child cleanly.
fn open_lane(terminals: &mut Terminals, n: usize) -> (String, ProcessIdentity) {
    let mut req = super::tests::request(n, "read end", true);
    req.kind = SessionKind::Lane;
    let id = req.id.clone();
    let out = terminals.command(1, Message::Open { request: req }, &[], Instant::now());
    let Message::OpenOk { session } = &out[0].message else {
        panic!("lane open {n} failed: {:?}", out.iter().map(|d| d.message.name()).collect::<Vec<_>>());
    };
    (id, session.process)
}

fn stop_and_reap(terminals: &mut Terminals, pid: u32) {
    terminals.stop(Instant::now());
    let until = Instant::now() + Duration::from_secs(4);
    while !terminals.is_empty() {
        assert!(Instant::now() < until, "lane did not stop");
        terminals.tick(Instant::now());
        std::thread::sleep(Duration::from_millis(2));
    }
    os::reap(pid);
}

/// Transfers `old` over a real Unix socket pair (`handover::transfer` and `handover::collect`), returning the adopted
/// successor `Terminals` with live pipe descriptors transferred through kernel rights.
fn wire_handover(old: &mut Terminals) -> Terminals {
    use std::os::unix::net::UnixStream;
    let (mut sender, mut successor) = UnixStream::pair().unwrap();
    sender.set_nonblocking(true).unwrap();
    successor.set_nonblocking(true).unwrap();
    let receiver = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(3);
        let adopted = super::super::handover::collect(&successor, until).unwrap();
        super::super::handover::send(&mut successor, Message::Adopted {}, &[], &[], until).unwrap();
        adopted
    });
    super::super::handover::transfer(&mut sender, old, Instant::now() + Duration::from_secs(3)).unwrap();
    assert!(old.list().is_empty());
    receiver.join().unwrap()
}

/// Item 205g: a lane's stderr scanner place crosses a real wire handover with no text or payload, restores in the
/// successor's `stderr_masker`, keeps a key split across a cut SGR sequence masked without breaking the CSI terminator,
/// and leaves OSC payload out of the manifest while passing the OSC's rest through unchanged. In text or on an exited
/// lane, no `scanning` field is written.
#[test]
fn a_lanes_stderr_handover_carries_the_scanner_across_a_cut_sequence() {
    if super::super::handover::isolate(
        module_path!(),
        "a_lanes_stderr_handover_carries_the_scanner_across_a_cut_sequence",
    ) {
        return;
    }
    let key = &keys()[0];
    let (head, tail) = key.split_at(16);
    let now = Instant::now();

    // 1. Running lane cut mid-SGR inside a secret on stderr: manifest carries CSI params, wire handover transfers pipes
    //    and manifest, and the successor keeps both the mask and the `\x1b[31m` terminator intact.
    let mut old = Terminals::default();
    let (id, process) = open_lane(&mut old, 71);
    let mut out = vec![];
    old.live
        .get_mut(&id)
        .unwrap()
        .error_output(format!("failed with {head}\x1b[3").into_bytes(), now, &mut out);
    old.flush_held(now);
    let snap = old.snapshot().unwrap();
    assert_eq!(
        snap.manifest.sessions[0].scanning.as_ref().map(|s| (s.state, s.sequence.as_deref())),
        Some((State::Csi, Some("3")))
    );
    let json = serde_json::to_vec(&snap.manifest).unwrap();
    assert_eq!(Manifest::decode(&json).unwrap(), snap.manifest);
    let mut adopted = wire_handover(&mut old);
    let mut more = vec![];
    let lane = adopted.live.get_mut(&id).unwrap();
    lane.attached = Some(1);
    lane.error_output(format!("1m{tail} done\n").into_bytes(), now, &mut more);
    lane.release_held(now, true, &mut more);
    let ring = adopted.live[&id].ring.error_bytes();
    let shown = String::from_utf8_lossy(&ring);
    assert!(shows_no_part_of(&ring, key), "lane stderr secret leaked across handover: {shown:?}");
    assert!(shows_no_part_of(&sent(&more), key), "successor delivery leaked secret: {shown:?}");
    assert!(
        ring.windows(5).any(|w| w == b"\x1b[31m"),
        "cut SGR sequence was corrupted across lane handover: {shown:?}"
    );
    assert!(shown.ends_with(" done\n"), "plain text after masked key was lost: {shown:?}");
    stop_and_reap(&mut adopted, process.pid);

    // 2. Running lane cut mid-OSC on stderr: no OSC payload crosses in the manifest, the OSC's rest passes through
    //    unchanged without being masked as text, and a key after the OSC terminator is still masked.
    let mut old = Terminals::default();
    let (id, process) = open_lane(&mut old, 72);
    old.live
        .get_mut(&id)
        .unwrap()
        .error_output(b"warn\n\x1b]0;secret-ish-title-".to_vec(), now, &mut vec![]);
    old.flush_held(now);
    let snap = old.snapshot().unwrap();
    assert_eq!(
        snap.manifest.sessions[0].scanning.as_ref().map(|s| (s.state, s.sequence.as_deref())),
        Some((State::Osc, None))
    );
    let json = serde_json::to_vec(&snap.manifest).unwrap();
    assert!(!String::from_utf8_lossy(&json).contains("secret-ish"), "an OSC payload crossed in a lane manifest");
    assert_eq!(Manifest::decode(&json).unwrap(), snap.manifest);
    let mut adopted = wire_handover(&mut old);
    let lane = adopted.live.get_mut(&id).unwrap();
    lane.error_output(format!("password=in_title\x07failed with {key}\n").into_bytes(), now, &mut vec![]);
    lane.release_held(now, true, &mut vec![]);
    let ring = adopted.live[&id].ring.error_bytes();
    let shown = String::from_utf8_lossy(&ring);
    assert!(
        shown.contains("\x1b]0;secret-ish-title-password=in_title\x07"),
        "the rest of the cut OSC was read as text or mangled: {shown:?}"
    );
    assert!(shows_no_part_of(&ring, key), "key after OSC end leaked: {shown:?}");
    stop_and_reap(&mut adopted, process.pid);

    // 3. In Ground text or on an exited lane, `scanning` is omitted from the manifest JSON.
    for exited in [false, true] {
        let mut terminals = Terminals::default();
        let mut t = bare(SessionKind::Lane);
        if exited {
            t.error_output(b"warn \x1b[3".to_vec(), now, &mut vec![]);
            t.record.status = SessionState::Exited { code: Some(0) };
        } else {
            t.error_output(b"plain stderr\n".to_vec(), now, &mut vec![]);
        }
        terminals.live.insert(t.record.id.clone(), t);
        terminals.flush_held(now);
        let manifest = terminals.snapshot().unwrap().manifest;
        assert!(manifest.sessions[0].scanning.is_none());
        let json = serde_json::to_vec(&manifest).unwrap();
        assert!(!String::from_utf8_lossy(&json).contains("scanning"));
    }
}
