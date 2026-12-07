use super::{frame, messages::*, records::*, *};
use serde_json::{json, Value};

const MANIFEST: &[u8] = include_bytes!("../../test-data/term-daemon/manifest-v1.json");
const SESSION: &[u8] = include_bytes!("../../test-data/term-daemon/session-v1.json");
const MESSAGES: &[u8] = include_bytes!("../../test-data/term-daemon/messages-v1.json");
const INPUT: &[u8] = include_bytes!("../../test-data/term-daemon/input-v1.frame");
const ID: &str = "s12-0123456789abcdef";

// This exhaustive match is deliberately independent of Message::name: a new variant requires updating S1's test.
fn pinned_name(message: &Message) -> &'static str {
    match message {
        Message::Challenge { .. } => "challenge",
        Message::Proof { .. } => "proof",
        Message::Hello { .. } => "hello",
        Message::HelloAck { .. } => "hello-ack",
        Message::Open { .. } => "open",
        Message::OpenOk { .. } => "open-ok",
        Message::Input { .. } => "input",
        Message::Resize { .. } => "resize",
        Message::Close { .. } => "close",
        Message::List { .. } => "list",
        Message::ListReply { .. } => "list-reply",
        Message::Attach { .. } => "attach",
        Message::Detach { .. } => "detach",
        Message::Ack { .. } => "ack",
        Message::Foreground { .. } => "foreground",
        Message::ForegroundReply { .. } => "foreground-reply",
        Message::Output { .. } => "output",
        Message::ReplayEnd { .. } => "replay_end",
        Message::Exit { .. } => "exit",
        Message::Closed { .. } => "closed",
        Message::Error { .. } => "error",
        Message::Shutdown { .. } => "shutdown",
        Message::PrepareHandover { .. } => "prepare_handover",
        Message::Takeover { .. } => "takeover",
        Message::Manifest { .. } => "manifest",
        Message::Retained { .. } => "retained",
        Message::Descriptors { .. } => "descriptors",
        Message::Adopted { .. } => "adopted",
    }
}

fn decode_value(value: &Value) -> Result<Envelope, Error> {
    let bytes = frame::encode(&serde_json::to_vec(value).unwrap(), &[]).unwrap();
    messages::decode(&bytes).map(|(envelope, _)| envelope)
}

#[test]
fn golden_all_messages_strict_roundtrip_and_s1_message_set() {
    let cases: Vec<Value> = serde_json::from_slice(MESSAGES).unwrap();
    let expected = [
        "challenge",
        "proof",
        "hello",
        "hello-ack",
        "open",
        "open-ok",
        "input",
        "resize",
        "close",
        "list",
        "list-reply",
        "attach",
        "detach",
        "ack",
        "foreground",
        "foreground-reply",
        "output",
        "replay_end",
        "exit",
        "closed",
        "error",
        "shutdown",
        "prepare_handover",
        "takeover",
        "manifest",
        "retained",
        "descriptors",
        "adopted",
    ];
    assert_eq!(cases.len(), expected.len());
    let doc = include_str!("../../../../../docs/terminal-daemon.md");
    for (case, name) in cases.iter().zip(expected) {
        let envelope = decode_value(case).unwrap();
        assert_eq!(envelope.message.name(), name);
        assert_eq!(pinned_name(&envelope.message), name);
        assert!(
            doc.contains(&format!("`{name}`")),
            "document the new message {name}"
        );
        assert_eq!(serde_json::to_value(&envelope).unwrap(), *case);
        let bytes = messages::encode(&envelope, &[]).unwrap();
        assert!(messages::decode(&bytes).is_ok());

        let mut unknown = case.clone();
        unknown["unexpected"] = json!(true);
        assert!(decode_value(&unknown).is_err(), "outer unknown {name}");
        let mut unknown = case.clone();
        unknown["message"]["unexpected"] = json!(true);
        assert!(decode_value(&unknown).is_err(), "message unknown {name}");
        let mut newer = case.clone();
        newer["protocol"] = json!(2);
        assert!(decode_value(&newer).is_err());
    }
}

#[test]
fn golden_binary_frame_pins_header_json_and_raw_tail() {
    let (envelope, tail) = messages::decode(INPUT).unwrap();
    assert_eq!(envelope.message.name(), "input");
    assert_eq!(tail, [27, 91, 65, 0, 255, 10]);
    assert_eq!(messages::encode(&envelope, tail).unwrap().as_slice(), INPUT);
}

#[test]
fn messages_refuse_unknown_types_fields_malformed_json_and_control_tails() {
    for bytes in [b"".as_slice(), b"{", b"null", b"[]", b"{}", b"\xff", b"{} {}",
        br#"{"protocol":1,"protocol":1,"message":{"type":"list"}}"#,
        br#"{"protocol":1,"message":{"type":"input","id":"s12-0123456789abcdef","id":"s12-0123456789abcdef"}}"#,
        br#"{"protocol":1,"message":{"type":"approve"}}"#] {
        let frame = frame::encode(bytes, &[]).unwrap();
        assert!(messages::decode(&frame).is_err());
    }
    let message = Envelope {
        protocol: Version,
        message: Message::Shutdown {},
    };
    assert_eq!(
        messages::encode(&message, &[1]).err(),
        Some(Error::UnexpectedTail)
    );
    let frame = frame::encode(&serde_json::to_vec(&message).unwrap(), &[1]).unwrap();
    assert_eq!(messages::decode(&frame).err(), Some(Error::UnexpectedTail));
}

#[test]
fn golden_records_preserve_unknown_exit_and_independent_versions() {
    let record = SessionRecord::decode(SESSION).unwrap();
    assert_eq!(record.id, ID);
    assert_eq!(
        serde_json::to_value(record).unwrap(),
        serde_json::from_slice::<Value>(SESSION).unwrap()
    );
    let manifest = Manifest::decode(MANIFEST).unwrap();
    assert_eq!(manifest.sessions.len(), 3);
    assert_eq!(
        manifest.sessions[2].session.status,
        SessionState::Exited { code: None }
    );
    assert_eq!(
        serde_json::to_value(manifest).unwrap(),
        serde_json::from_slice::<Value>(MANIFEST).unwrap()
    );
    assert!(negotiate(&[3, 1, 2]).is_ok());
    assert_eq!(negotiate(&[0, 2, 3]), Err(Error::UnsupportedVersion));
    assert_eq!(negotiate(&[]), Err(Error::UnsupportedVersion));
    for version in [
        json!(0),
        json!(2),
        json!(-1),
        json!(1.0),
        json!("1"),
        Value::Null,
    ] {
        for path in [
            "/version",
            "/sessions/0/session/version",
            "/sessions/0/modes/version",
        ] {
            let mut manifest: Value = serde_json::from_slice(MANIFEST).unwrap();
            *manifest.pointer_mut(path).unwrap() = version.clone();
            assert!(
                Manifest::decode(&serde_json::to_vec(&manifest).unwrap()).is_err(),
                "{path} {version}"
            );
        }
        let mut record: Value = serde_json::from_slice(SESSION).unwrap();
        record["version"] = version;
        assert!(SessionRecord::decode(&serde_json::to_vec(&record).unwrap()).is_err());
    }
}

#[test]
fn records_refuse_unknown_nested_fields_and_secret_metadata() {
    for path in [
        "",
        "/sessions/0",
        "/sessions/0/session",
        "/sessions/0/session/size",
        "/sessions/0/session/process",
        "/sessions/0/session/status",
        "/sessions/0/session/meta",
        "/sessions/0/modes",
        "/sessions/0/retained",
    ] {
        let mut manifest: Value = serde_json::from_slice(MANIFEST).unwrap();
        manifest.pointer_mut(path).unwrap()["API_KEY"] = json!("fake-canary-never-a-real-secret");
        assert!(
            Manifest::decode(&serde_json::to_vec(&manifest).unwrap()).is_err(),
            "unknown at {path}"
        );
    }
    let mut session = SessionRecord::decode(SESSION).unwrap();
    session.meta.run_key = Some("x".repeat(1024));
    assert_eq!(session.validate(), Err(Error::InvalidRecord));
    for (path, value) in [
        ("/process/pid", json!(0)),
        ("/process/pid", json!(u32::MAX)),
        ("/process/started", json!(0)),
        ("/size/cols", json!(0)),
        ("/id", json!("../../file")),
        ("/folder", json!("bad\u{0}folder")),
        ("/kind", json!("approval")),
    ] {
        let mut session: Value = serde_json::from_slice(SESSION).unwrap();
        *session.pointer_mut(path).unwrap() = value;
        assert!(
            SessionRecord::decode(&serde_json::to_vec(&session).unwrap()).is_err(),
            "{path}"
        );
    }
}

#[test]
fn manifest_session_tombstone_and_retention_limits() {
    let original = Manifest::decode(MANIFEST).unwrap();
    let mut manifest = original.clone();
    manifest.sessions.push(manifest.sessions[0].clone());
    assert_eq!(manifest.validate(), Err(Error::InvalidRecord));
    for (path, value) in [
        ("/sessions/0/retained/output_bytes", json!(512 * 1024 + 1)),
        (
            "/sessions/1/retained/output_bytes",
            json!(16 * 1024 * 1024 + 1),
        ),
        ("/sessions/1/retained/stderr_bytes", json!(8 * 1024 + 1)),
        ("/sessions/2/retained/output_bytes", json!(64 * 1024 + 1)),
        ("/sessions/0/retained/complete", json!(true)),
        ("/sessions/0/modes/bytes", json!(vec![0; 8193])),
    ] {
        let mut value_json: Value = serde_json::from_slice(MANIFEST).unwrap();
        *value_json.pointer_mut(path).unwrap() = value;
        assert!(
            Manifest::decode(&serde_json::to_vec(&value_json).unwrap()).is_err(),
            "{path}"
        );
    }
    for (count, ended, valid) in [
        (64, false, true),
        (65, false, false),
        (20, true, true),
        (21, true, false),
    ] {
        let mut manifest = Manifest {
            version: Version,
            sessions: vec![],
        };
        for i in 0..count {
            let mut entry = original.sessions[if ended { 2 } else { 0 }].clone();
            entry.session.id = format!("s{i}-0123456789abcdef");
            manifest.sessions.push(entry);
        }
        assert_eq!(manifest.validate().is_ok(), valid);
    }
}

#[test]
fn largest_legal_manifest_chunks_fit_frames_and_reassemble_exactly() {
    let template = Manifest::decode(MANIFEST).unwrap().sessions.remove(0);
    let mut manifest = Manifest {
        version: Version,
        sessions: Vec::new(),
    };
    for i in 0..64 {
        let mut entry = template.clone();
        entry.session.id = format!("s{i}-0123456789abcdef");
        entry.session.folder = "\u{1}".repeat(4096);
        entry.session.meta.codex_home = Some("x".repeat(900));
        entry.modes.as_mut().unwrap().bytes = vec![255; 8192];
        manifest.sessions.push(entry);
    }
    manifest.validate().unwrap();
    assert!(serde_json::to_vec(&manifest).unwrap().len() > 1_048_576);
    let mut decoded = Vec::new();
    for chunk in manifest.chunks().unwrap() {
        let wire = messages::encode(
            &Envelope {
                protocol: Version,
                message: Message::Manifest { chunk },
            },
            &[],
        )
        .unwrap();
        assert!(wire.len() <= 1_048_576);
        let Message::Manifest { chunk } = messages::decode(&wire).unwrap().0.message else {
            panic!("manifest expected")
        };
        decoded.push(chunk);
    }
    assert_eq!(Manifest::assemble(decoded).unwrap(), manifest);
    let empty = Manifest {
        version: Version,
        sessions: vec![],
    };
    assert_eq!(Manifest::assemble(empty.chunks().unwrap()).unwrap(), empty);
}

#[test]
fn manifest_assembly_refuses_missing_reordered_repeated_or_inconsistent_parts() {
    let manifest = Manifest::decode(MANIFEST).unwrap();
    assert!(Manifest::assemble(vec![]).is_err());
    let mut chunks = manifest.chunks().unwrap();
    chunks.pop();
    assert!(Manifest::assemble(chunks).is_err());
    let mut chunks = manifest.chunks().unwrap();
    chunks.swap(0, 1);
    assert!(Manifest::assemble(chunks).is_err());
    let mut chunks = manifest.chunks().unwrap();
    chunks[1] = chunks[0].clone();
    assert!(Manifest::assemble(chunks).is_err());
    let mut chunks = manifest.chunks().unwrap();
    chunks[1].parts = 2;
    assert!(Manifest::assemble(chunks).is_err());
    let mut chunks = manifest.chunks().unwrap();
    chunks[1].manifest.sessions[0].session.id = chunks[0].manifest.sessions[0].session.id.clone();
    assert!(Manifest::assemble(chunks).is_err());
}

#[test]
fn message_payload_limits_and_validation_apply_both_ways() {
    let cases: Vec<Value> = serde_json::from_slice(MESSAGES).unwrap();
    for (index, path, value) in [
        (4, "/message/request/launch/argv", json!([])),
        (4, "/message/request/launch/argv", json!(["bad\u{0}arg"])),
        (4, "/message/request/launch/env", json!({"BAD=KEY":"x"})),
        (
            4,
            "/message/request/meta",
            json!({"API_TOKEN":"fake-token"}),
        ),
        (4, "/message/request/size/rows", json!(0)),
        (2, "/message/protocols", json!([])),
        (26, "/message/entries", json!([])),
    ] {
        let mut case = cases[index].clone();
        *case.pointer_mut(path).unwrap() = value;
        assert!(decode_value(&case).is_err(), "{path}");
    }
    let invalid = Envelope {
        protocol: Version,
        message: Message::Input { id: "invalid".into(), tape: 0 },
    };
    assert_eq!(
        messages::encode(&invalid, &[]).err(),
        Some(Error::InvalidRecord)
    );
    let retained = Envelope {
        protocol: Version,
        message: Message::Retained {
            id: ID.into(),
            stream: Stream::Output,
            offset: 16 * 1024 * 1024,
        },
    };
    assert_eq!(
        messages::encode(&retained, &[0]).err(),
        Some(Error::TooLarge)
    );
    for n in [64, 65] {
        let envelope = Envelope {
            protocol: Version,
            message: Message::Descriptors {
                entries: (0..n)
                    .map(|i| DescriptorRef {
                        id: format!("s{i}-0123456789abcdef"),
                        slot: DescriptorSlot::Master,
                    })
                    .collect(),
            },
        };
        assert_eq!(messages::encode(&envelope, &[]).is_ok(), n == 64);
    }
    let mut open = cases[4].clone();
    open["message"]["request"]["launch"]["env"]["FAKE_API_KEY"] = json!("fake-canary");
    let decoded = decode_value(&open).unwrap();
    assert!(messages::encode(&decoded, &[]).is_ok());
    assert!(!String::from_utf8_lossy(MANIFEST).contains("fake-canary"));
}

#[test]
fn hello_ack_says_the_daemons_health_as_a_word_and_nothing_else_is_taken_for_it() {
    let cases: Vec<Value> = serde_json::from_slice(MESSAGES).unwrap();
    let ack = &cases[3];
    assert_eq!(ack["message"]["type"], "hello-ack");
    assert_eq!(ack["message"]["health"], "healthy");
    for word in ["healthy", "degraded"] {
        let mut case = ack.clone();
        case["message"]["health"] = json!(word);
        let envelope = decode_value(&case).unwrap();
        assert_eq!(serde_json::to_value(&envelope).unwrap(), case, "{word}");
    }
    // A word this build does not know is refused, never read as healthy: only the daemon's own probe says so.
    for bad in [json!("sick"), json!("Healthy"), json!(true), json!(null), json!(1)] {
        let mut case = ack.clone();
        case["message"]["health"] = bad.clone();
        assert!(decode_value(&case).is_err(), "{bad}");
    }
    // The flag 153b left as a placeholder is gone, not kept beside the word, and the word is required.
    let mut old = ack.clone();
    old["message"].as_object_mut().unwrap().remove("health");
    assert!(decode_value(&old).is_err());
    old["message"]["trustd_healthy"] = json!(true);
    assert!(decode_value(&old).is_err());
}

/// A resize past the cell budget still decodes: the frame is not a protocol error, so the connection stays open and the
/// terminal alone refuses the size (`Terminals`).
#[test]
fn an_oversized_resize_frame_decodes() {
    for (rows, cols) in [(1025u16, 1024u16), (u16::MAX, u16::MAX), (0, 80)] {
        let value = serde_json::json!({"protocol": 1, "message": {
            "type": "resize", "id": "s12-0123456789abcdef", "size": {"rows": rows, "cols": cols}
        }});
        let decoded = decode_value(&value);
        assert!(decoded.is_ok(), "{rows}x{cols} was refused");
    }
}

/// The masker's shadow screen holds a cell for every row and column, so a size past the cell budget is refused before
/// anything is allocated, and the real sizes are not.
#[test]
fn a_size_past_the_cell_budget_is_refused() {
    assert!(Size { rows: 50, cols: 300 }.validate().is_ok());
    assert!(Size { rows: 1024, cols: 1024 }.validate().is_ok());
    assert!(Size { rows: u16::MAX, cols: u16::MAX }.validate().is_err());
    assert!(Size { rows: 1025, cols: 1024 }.validate().is_err());
    assert!(Size { rows: 0, cols: 80 }.validate().is_err());
}
