use super::super::terminals::tests::request;
use super::*;
use std::io::Read;

fn pair() -> (UnixStream, UnixStream) {
    let (a, b) = UnixStream::pair().unwrap();
    a.set_nonblocking(true).unwrap();
    b.set_nonblocking(true).unwrap();
    (a, b)
}
fn old() -> (Terminals, SessionRecord) {
    let mut old = Terminals::default();
    let reply = old.command(1, Message::Open { request: request(1, "trap 'printf SIGNALLED' HUP TERM; stty -echo; printf 'ready\\n'; while read answer; do printf 'alive:%s\\n' \"$answer\"; done", true) }, &[], Instant::now());
    let Message::OpenOk { session } = &reply[0].message else {
        panic!("open failed")
    };
    let record = session.clone();
    let until = Instant::now() + Duration::from_secs(5);
    while !old.snapshot().unwrap().output[0]
        .windows(5)
        .any(|w| w == b"ready")
    {
        assert!(Instant::now() < until);
        old.tick(Instant::now());
        std::thread::sleep(Duration::from_millis(2));
    }
    (old, record)
}
fn serving(old: &mut Terminals, record: &SessionRecord) {
    assert_eq!(
        old.list(),
        vec![record.clone()],
        "old owner lost its session or attachment"
    );
    assert!(old
        .command(
            1,
            Message::Input { id: record.id.clone(), tape: 0 },
            b"probe\n",
            Instant::now()
        )
        .is_empty());
    let until = Instant::now() + Duration::from_secs(3);
    let mut output = vec![];
    loop {
        for delivery in old.tick(Instant::now()) {
            output.extend(delivery.tail);
        }
        assert!(!output.windows(9).any(|w| w == b"SIGNALLED"));
        if output.windows(11).any(|w| w == b"alive:probe") {
            break;
        }
        assert!(
            Instant::now() < until,
            "old owner did not resume input/output"
        );
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn stop(t: &mut Terminals) {
    t.stop(Instant::now());
    let until = Instant::now() + Duration::from_secs(4);
    while !t.is_empty() {
        assert!(Instant::now() < until);
        t.tick(Instant::now());
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn s5_only_same_or_older_numeric_releases_are_known() {
    assert!(compatible("0.1.1", "0.1.2"));
    assert!(compatible("0.1.2", "0.1.2"));
    assert!(compatible(
        "0.1.2-nightly.20261130",
        "0.1.2-nightly.20261201"
    ));
    assert!(compatible("0.1.1", "0.1.2-nightly.20261201"));
    assert!(compatible("0.1.2-nightly.20261201", "0.1.2"));
    assert!(!compatible("0.1.2", "0.1.2-nightly.20261201"));
    assert!(!compatible(
        "0.1.2-nightly.20261202",
        "0.1.2-nightly.20261201"
    ));

    for version in [
        "0.1.3",
        "1.0.0",
        "unknown",
        "0.01.1",
        "0.1.1-beta.1",
        "0.1",
        "0.1.1.0",
        "0.1.4294967296",
    ] {
        assert!(!compatible(version, "0.1.2"), "{version}");
    }
    assert!(negotiate(&[2, 1]).is_ok());
    assert!(negotiate(&[2]).is_err());
}

#[test]
fn successor_token_is_one_use_and_expires_even_for_an_authenticated_peer() {
    let token = || Secret32(Zeroizing::new([7; 32]));
    let mut grant = Some(Grant::new(token()));
    assert!(Grant::consume(&mut grant, &token()).is_ok());
    assert!(Grant::consume(&mut grant, &token()).is_err());
    let mut expired = Grant::new(token());
    expired.until = Instant::now();
    assert!(Grant::consume(&mut Some(expired), &token()).is_err());
    let mut grant = Some(Grant::new(token()));
    assert!(Grant::consume(&mut grant, &Secret32(Zeroizing::new([8; 32]))).is_err());
    assert!(Grant::consume(&mut grant, &token()).is_err());
}

#[test]
fn s13_successor_dies_before_manifest_after_manifest_retained_rights_or_adoption_old_still_serves()
{
    // A dropped Unix peer is the kernel-visible effect of a successor exiting at each checkpoint.
    for checkpoint in 0..=5 {
        let (mut old, record) = old();
        let (mut sender, mut successor) = pair();
        let receiver = std::thread::spawn(move || {
            let until = Instant::now() + Duration::from_secs(2);
            if checkpoint == 4 {
                let adopted = collect(&successor, until).unwrap();
                assert_eq!(adopted.list().len(), 1);
                drop(adopted);
            } else {
                for _ in 0..checkpoint.min(3) {
                    receive(&successor, until).unwrap();
                }
                if checkpoint == 5 {
                    send(&mut successor, Message::List {}, &[], &[], until).unwrap();
                }
            }
        });
        assert!(
            transfer(
                &mut sender,
                &mut old,
                Instant::now() + Duration::from_secs(2)
            )
            .is_err(),
            "checkpoint {checkpoint}"
        );
        receiver.join().unwrap();
        serving(&mut old, &record);
        stop(&mut old);
    }
}

#[test]
fn s13_silent_successor_times_out_without_changing_old_owner() {
    if super::isolate(
        module_path!(),
        "s13_silent_successor_times_out_without_changing_old_owner",
    ) {
        return;
    }
    let (mut old, record) = old();
    let (mut sender, _silent) = pair();
    assert!(transfer(
        &mut sender,
        &mut old,
        Instant::now() + Duration::from_millis(30)
    )
    .is_err());
    serving(&mut old, &record);
    stop(&mut old);
}

#[test]
fn s13_adopted_is_the_only_commit_point_and_new_owner_serves_without_replaying_input() {
    if super::isolate(
        module_path!(),
        "s13_adopted_is_the_only_commit_point_and_new_owner_serves_without_replaying_input",
    ) {
        return;
    }
    let (mut old, record) = old();
    let before = old.snapshot().unwrap();
    let (mut sender, mut successor) = pair();
    let receiver = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(3);
        let adopted = collect(&successor, until).unwrap();
        send(&mut successor, Message::Adopted {}, &[], &[], until).unwrap();
        adopted
    });
    transfer(
        &mut sender,
        &mut old,
        Instant::now() + Duration::from_secs(3),
    )
    .unwrap();
    assert!(old.list().is_empty());
    let mut adopted = receiver.join().unwrap();
    let after = adopted.snapshot().unwrap();
    assert_eq!(after.output, before.output);
    assert_eq!(
        after.manifest.sessions[0].modes,
        before.manifest.sessions[0].modes
    );
    let mut detached = record.clone();
    detached.attached = false;
    assert_eq!(adopted.list(), vec![detached]);
    adopted.command(
        1,
        Message::Attach {
            id: record.id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    serving(&mut adopted, &record);
    stop(&mut adopted);
    os::reap(record.process.pid);
    assert!(matches!(
        adopted.list()[0].status,
        SessionState::Exited { code: None }
    ));
}

#[test]
fn cut_short_manifest_and_newer_manifest_never_acknowledge_or_change_old_owner() {
    if super::isolate(
        module_path!(),
        "cut_short_manifest_and_newer_manifest_never_acknowledge_or_change_old_owner",
    ) {
        return;
    }
    for newer in [false, true] {
        let (mut old, record) = old();
        let snapshot = old.snapshot().unwrap();
        let mut bytes = encode(
            Message::Manifest {
                chunk: snapshot.manifest.chunks().unwrap().remove(0),
            },
            &[],
        )
        .unwrap()
        .to_vec();
        if newer {
            let mut value: serde_json::Value = serde_json::from_slice(&bytes[8..]).unwrap();
            value["message"]["chunk"]["manifest"]["version"] = 2.into();
            bytes = frame::encode(&serde_json::to_vec(&value).unwrap(), &[]).unwrap();
        } else {
            bytes.truncate(bytes.len() / 2);
        }
        let (mut sender, successor) = pair();
        sender.write_all(&bytes).unwrap();
        sender.shutdown(std::net::Shutdown::Write).unwrap();
        assert!(collect(&successor, Instant::now() + Duration::from_secs(2)).is_err());
        drop(successor);
        let mut reply = [0; 1];
        assert!(matches!(sender.read(&mut reply), Ok(0) | Err(_)));
        serving(&mut old, &record);
        stop(&mut old);
    }
}

#[test]
fn incomplete_reordered_or_duplicate_retention_and_descriptor_slots_are_refused() {
    if super::isolate(
        module_path!(),
        "incomplete_reordered_or_duplicate_retention_and_descriptor_slots_are_refused",
    ) {
        return;
    }
    for fault in 0..5 {
        let (mut old, record) = old();
        let snapshot = old.snapshot().unwrap();
        let (mut sender, successor) = pair();
        let send = std::thread::spawn(move || {
            let until = Instant::now() + Duration::from_secs(2);
            for chunk in snapshot.manifest.chunks().unwrap() {
                super::send(&mut sender, Message::Manifest { chunk }, &[], &[], until).unwrap();
            }
            let id = snapshot.manifest.sessions[0].session.id.clone();
            if fault == 0 {
                return;
            }
            super::send(
                &mut sender,
                Message::Retained {
                    id: id.clone(),
                    stream: Stream::Output,
                    offset: if fault == 1 { 1 } else { 0 },
                },
                &snapshot.output[0],
                &[],
                until,
            )
            .unwrap();
            if fault == 1 {
                return;
            }
            if fault == 2 {
                return;
            }
            let slot = if fault == 3 {
                DescriptorSlot::Stdin
            } else {
                DescriptorSlot::Master
            };
            let fds = if fault == 4 {
                &[][..]
            } else {
                &snapshot.descriptors[..]
            };
            super::send(
                &mut sender,
                Message::Descriptors {
                    entries: vec![DescriptorRef { id, slot }],
                },
                &[],
                fds,
                until,
            )
            .unwrap();
        });
        assert!(collect(&successor, Instant::now() + Duration::from_secs(2)).is_err());
        send.join().unwrap();
        serving(&mut old, &record);
        stop(&mut old);
    }
}

#[test]
fn previous_0_1_1_v1_fixture_transfers_modes_retention_metadata_and_tombstone() {
    if super::isolate(
        module_path!(),
        "previous_0_1_1_v1_fixture_transfers_modes_retention_metadata_and_tombstone",
    ) {
        return;
    }
    let fixture = include_bytes!("../../../test-data/term-daemon/handover-0.1.1-v1.json");
    let mut manifest = Manifest::decode(fixture).unwrap();
    assert_eq!(
        serde_json::to_value(&manifest).unwrap(),
        serde_json::from_slice::<serde_json::Value>(fixture).unwrap()
    );
    let (mut old, record) = old();
    // Pids are machine-local. Only substitute the live stand-in's kernel identity, not any layout field.
    manifest.sessions[0].session.process = record.process;
    let mut expected = manifest.clone();
    // The fixture is from before the masker, so its retained output may hold a credential: the successor drops it (the
    // replay is then incomplete), and every session it hands on says its ring and stderr are masked.
    expected.sessions[0].retained.output_bytes = 0;
    expected.sessions[0].retained.dropped += 10;
    expected.sessions[0].retained.complete = false;
    for s in &mut expected.sessions {
        s.masked = true;
        s.stderr_masked = true;
    }
    let snapshot = Snapshot {
        manifest,
        output: vec![b"old\n\x1b[?200".to_vec(), vec![]],
        stderr: vec![vec![],vec![]],
        reconstruction: vec![vec![],vec![]],
        descriptors: old.snapshot().unwrap().descriptors,
    };
    let (mut sender, mut successor) = pair();
    let receiver = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(3);
        let adopted = collect(&successor, until).unwrap();
        send(&mut successor, Message::Adopted {}, &[], &[], until).unwrap();
        adopted
    });
    transfer_snapshot(
        &mut sender,
        &mut old,
        &snapshot,
        Instant::now() + Duration::from_secs(3),
    )
    .unwrap();
    let mut adopted = receiver.join().unwrap();
    let received = adopted.snapshot().unwrap();
    assert_eq!(received.manifest, expected);
    assert_eq!(received.output, [Vec::<u8>::new(), vec![]]);
    stop(&mut adopted);
    os::reap(record.process.pid);
}

#[test]
fn new_app_prepares_starts_successor_with_pipe_material_and_reconnects_using_standins() {
    if super::isolate(
        module_path!(),
        "new_app_prepares_starts_successor_with_pipe_material_and_reconnects_using_standins",
    ) {
        return;
    }
    let (app, mut previous) = pair();
    let (mut successor, mut old_door) = pair();
    let (mut old, record) = old();
    let (ready, state) = std::sync::mpsc::sync_channel(1);
    let server = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(3);
        let (message, _, _) = receive(&previous, until).unwrap();
        let Message::PrepareHandover { token } = message else {
            panic!("expected prepare")
        };
        let mut grant = Some(Grant::new(token));
        send(
            &mut previous,
            Message::HelloAck {
                protocol: Version,
                app_version: "0.1.1".into(),
                daemon_pid: std::process::id(),
                handover: true,
                health: crate::term_daemon::messages::Health::Healthy,
            },
            &[],
            &[],
            until,
        )
        .unwrap();
        drop(previous);
        let (message, _, _) = receive(&old_door, until).unwrap();
        let Message::Takeover { token } = message else {
            panic!("expected takeover")
        };
        let until = Grant::consume(&mut grant, &token).unwrap();
        transfer(&mut old_door, &mut old, until).unwrap();
        assert!(old.list().is_empty());
    });
    let (reconnected, _other) = pair();
    let mut reconnected = Some(reconnected);
    let spawned = std::sync::Arc::new(std::sync::Mutex::new(None));
    let task = spawned.clone();
    let result = upgrade(
        app,
        &[7; 32],
        move |material| {
            assert_eq!(&material[..32], &[7; 32]);
            let token = Secret32(Zeroizing::new(material[32..].try_into().unwrap()));
            *task.lock().unwrap() = Some(std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(3);
                send(&mut successor, Message::Takeover { token }, &[], &[], until).unwrap();
                let adopted = collect(&successor, until).unwrap();
                send(&mut successor, Message::Adopted {}, &[], &[], until).unwrap();
                ready.send(()).unwrap();
                adopted
            }));
            Ok(())
        },
        || {
            state.try_recv().map_err(|_| os::refused())?;
            reconnected.take().ok_or_else(os::refused)
        },
    );
    assert!(result.is_ok());
    server.join().unwrap();
    let mut adopted = spawned.lock().unwrap().take().unwrap().join().unwrap();
    stop(&mut adopted);
    os::reap(record.process.pid);
}
