// Case names and assertions ported from Paradev's TerminalModes.test.ts at
// 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c, MIT, Copyright (c) 2025-2026 Superset Inc.
use super::*;
use serde_json::{json, Value};

fn restored(m: &TerminalModes) -> TerminalModes {
    let mut next = TerminalModes::default();
    next.restore(TerminalModesSnapshot::decode(&m.snapshot().encode().unwrap()).unwrap())
        .unwrap();
    next
}

#[test]
fn checkpoint_carries_modes_and_unfinished_csi_across_output_eviction() {
    let mut modes = TerminalModes::default();
    modes.feed(b"\x1b[?2004;1004h\x1b[?1002h\x1b[?1006h\x1b[>7u");
    modes.feed("text\r\n".repeat(200_000).as_bytes());
    modes.feed(b"\x1b[?200");
    let mut next = restored(&modes);
    assert!(next.is_enabled(2004));
    assert_eq!(next.snapshot().keyboard.flags, 7);
    next.feed(b"4l");
    assert!(!next.is_enabled(2004));
    assert!(next.is_enabled(1004));
    assert_eq!(next.snapshot().mouse_mode, 1002);
}

#[test]
fn checkpoints_preserve_keyboard_stacks_in_both_screen_buffers() {
    let mut modes = TerminalModes::default();
    modes.feed(b"\x1b[>3u\x1b[>7u\x1b[?1049h\x1b[>5u\x1b[>15u");
    let mut next = restored(&modes);
    next.feed(b"\x1b[<u");
    assert_eq!(next.snapshot().keyboard.flags, 5);
    next.feed(b"\x1b[?1049l\x1b[<u");
    assert_eq!(next.snapshot().keyboard.flags, 3);
}

#[test]
fn unfinished_strings_cannot_turn_embedded_csi_text_into_modes_after_handoff() {
    for opener in ["\x1b]0;", "\x1bPq", "\x1b_", "\x1b^"] {
        let mut modes = TerminalModes::default();
        modes.feed(format!("{opener}{}", "x".repeat(600_000)).as_bytes());
        let mut next = restored(&modes);
        next.feed(b"[?2004h\x1b\\");
        assert!(!next.is_enabled(2004));
        next.feed(b"\x1b[?2004h");
        assert!(next.is_enabled(2004));
        assert!(next.snapshot().encode().unwrap().bytes.len() < 2000);
    }
}

#[test]
fn buffers_stay_bounded_under_unfinished_controls_and_keyboard_pushes() {
    let mut modes = TerminalModes::default();
    modes.feed(format!("{}\x1b[{}", "\x1b[>7u".repeat(1000), "1;".repeat(10_000)).as_bytes());
    assert_eq!(modes.snapshot().keyboard.main_stack.len(), 16);
    assert!(modes.snapshot().encode().unwrap().bytes.len() < 2000);
    modes.feed(b"2004h");
    assert!(!modes.is_enabled(2004));
}

#[test]
fn utf8_continuation_bytes_cannot_start_a_csi_including_across_checkpoints() {
    let mut modes = TerminalModes::default();
    modes.feed(&[0xe2]);
    let mut next = restored(&modes);
    next.feed(&[0x9b, 0x80, b'?', b'2', b'0', b'0', b'4', b'h']);
    assert!(!next.is_enabled(2004));
    next.feed("\u{9b}?2004h".as_bytes());
    assert!(next.is_enabled(2004));
}

#[test]
fn mode_transitions_agree_with_pinned_xterm_including_split_controls_and_resets() {
    // The page test checks this same fixture against the installed, unopened xterm 6.1.0-beta.338.
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../test-data/term-daemon/mode-transitions.json"
    ))
    .unwrap();
    let mut modes = TerminalModes::default();
    for case in cases {
        for byte in case["sequence"].as_str().unwrap().as_bytes() {
            modes.feed(&[*byte]);
        }
        for mode in [1, 66, 2004, 1004, 25, 7, 6, 45] {
            let enabled = case["enabled"].as_array().unwrap().contains(&json!(mode));
            assert_eq!(modes.is_enabled(mode), enabled, "{case} mode {mode}");
        }
        let snapshot = modes.snapshot();
        assert_eq!(json!(snapshot.insert), case["insert"], "{case}");
        assert_eq!(json!(snapshot.keyboard.flags), case["flags"], "{case}");
        assert_eq!(json!(snapshot.mouse_mode), case["mouseMode"], "{case}");
    }
}

#[test]
fn leaked_mode_reclaim_retains_shell_ownership_and_pending_markers_across_checkpoints() {
    let mut modes = TerminalModes::default();
    let marker = b"\x1b]777;superset-shell-ready\x07";
    modes.feed(marker);
    modes.feed(b"\x1b[?1004h\x1b[>7u");
    let mut next = restored(&modes);
    next.feed(marker);
    let disarm = next.collect_disarm().unwrap();
    next.feed(&disarm);
    assert!(!next.is_enabled(1004));
    assert_eq!(next.snapshot().keyboard.flags, 0);
}

#[test]
fn snapshot_and_reclaimer_correspond_to_the_page_contract() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../test-data/term-daemon/modes-v1.json")).unwrap();
    let mut modes = TerminalModes::default();
    for step in fixture["steps"].as_array().unwrap() {
        if step.is_null() {
            modes.note_shell_ready();
        } else {
            modes.feed(step.as_str().unwrap().as_bytes());
        }
    }
    assert_eq!(
        serde_json::to_value(modes.snapshot()).unwrap(),
        fixture["snapshot"]
    );
    assert_eq!(
        String::from_utf8(modes.build_preamble()).unwrap(),
        fixture["preamble"].as_str().unwrap()
    );
    let mut next = restored(&modes);
    assert_eq!(next.snapshot(), modes.snapshot());
    assert_eq!(next.collect_disarm().unwrap(), b"\x1b[<255u\x1b[=0;1u");
    assert!(next.collect_disarm().is_none());
}

#[test]
fn reclaimer_trace_pins_ownership_pending_rearm_and_disarm_for_every_mode() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../test-data/term-daemon/reclaimer-trace.json"
    ))
    .unwrap();
    let mut state = ReclaimerSnapshot::default();
    for step in fixture.as_array().unwrap() {
        match step["action"].as_str().unwrap() {
            "arm" => state.note_arm(
                serde_json::from_value(step["mode"].clone()).unwrap(),
                step["armed"].as_bool().unwrap(),
            ),
            "ready" => state.note_shell_ready(),
            "collect" => assert_eq!(
                String::from_utf8(state.collect_disarm().unwrap_or_default()).unwrap(),
                step["disarm"].as_str().unwrap()
            ),
            _ => panic!("unknown contract step"),
        }
        assert_eq!(serde_json::to_value(&state).unwrap(), step["snapshot"]);
        state = serde_json::from_value(step["snapshot"].clone()).unwrap();
    }
}

#[test]
fn preamble_for_each_mode_and_cursor_extra() {
    for mode in DEC_MODES {
        for enabled in [false, true] {
            let mut modes = TerminalModes::default();
            modes.feed(format!("\x1b[?{mode}{}", if enabled { 'h' } else { 'l' }).as_bytes());
            let preamble = String::from_utf8(modes.build_preamble()).unwrap();
            let escape = format!("\x1b[?{mode}{}", if enabled { 'h' } else { 'l' });
            assert_eq!(
                preamble.contains(&escape),
                !((mode == 6 && !enabled) || (mode == 2026 && enabled)),
                "{mode} {enabled}"
            );
        }
    }
    for seq in [
        "\x1b[4h",
        "\x1b[?9h",
        "\x1b[?1000h",
        "\x1b[?1002h",
        "\x1b[?1003h",
        "\x1b[?1006h",
        "\x1b[?1016h",
        "\x1b[=31;1u",
        "\x1b[?1049h",
    ] {
        let mut modes = TerminalModes::default();
        modes.feed(seq.as_bytes());
        assert!(
            String::from_utf8(modes.build_preamble())
                .unwrap()
                .contains(seq),
            "{seq:?}"
        );
    }
    for code in 0..=6 {
        let mut modes = TerminalModes::default();
        modes.feed(format!("\x1b[{code} q").as_bytes());
        assert!(String::from_utf8(modes.build_preamble())
            .unwrap()
            .ends_with(&format!("\x1b[{} q", code.max(1))));
    }
}

#[test]
fn snapshot_refuses_unknown_versions_fields_and_unbounded_state() {
    let base = serde_json::to_value(TerminalModesSnapshot::default()).unwrap();
    for (pointer, value) in [
        ("/version", json!(2)),
        ("/mouseMode", json!(12)),
        ("/mouseEncoding", json!(10)),
        ("/decModes", json!([7, 7])),
        ("/keyboard/mainStack", json!(vec![0; 17])),
        ("/keyboard/flags", json!(u32::MAX)),
        ("/parser/utf8Remaining", json!(4)),
        ("/parser/sequence", json!("x".repeat(257))),
        ("/reclaimer/modes/0/0", json!("focus")),
    ] {
        let mut bad = base.clone();
        *bad.pointer_mut(pointer).unwrap() = value;
        let record = ModesSnapshot {
            version: Version,
            bytes: serde_json::to_vec(&bad).unwrap(),
        };
        assert!(TerminalModesSnapshot::decode(&record).is_err(), "{pointer}");
    }
    let mut bad = base.clone();
    bad["newField"] = json!(true);
    assert!(serde_json::from_value::<TerminalModesSnapshot>(bad).is_err());
    assert!(TerminalModesSnapshot::decode(&ModesSnapshot {
        version: Version,
        bytes: vec![0; 8193]
    })
    .is_err());
    let mut optional = base;
    optional.as_object_mut().unwrap().remove("reclaimer");
    let mut modes = TerminalModes::default();
    modes
        .restore(serde_json::from_value(optional).unwrap())
        .unwrap();
    modes.note_shell_ready();
    assert!(modes.collect_disarm().is_none());
}
