//! A simulator's view from a paired phone, decided in the shell (item 206j): its opening, its pictures, Take control, a
//! tap, typing and closing; every refusal the brief names; the passkey; each limit one past; and each way a view ends with a
//! picture in flight dropped. The simulators are the stand-in of the acts' own tests, so no test starts one or reads a screen.

use super::*;
use crate::remote_sim_acts::views::{js_number, view_option, Holds, FRAME_MAX_BYTES, FRAME_PART, FRAME_SIDE_MAX, PICTURE_EVERY, TAP_MAX, TEXT_MAX_BYTES, VIEWS_MAX, VIEWS_PER_PHONE, VIEW_LEASE, VIEW_OPEN};
use crate::remote_sim_acts::views::{is_shell_view, uuid};
use crate::remote_sim_acts::views::read as read_view;

fn all_on(s: &Setup) {
    let mut on = listing(2);
    for device in on["devices"].as_array_mut().unwrap() {
        device["state"] = json!("on");
    }
    *s.tools.listing.lock().unwrap() = Some(on);
}

/// A Work phone's channel `stream`, in its grace, with every listed device on.
fn ready(stream: u32) -> Setup {
    let s = setup(Level::Work);
    all_on(&s);
    in_grace(&s, stream);
    s
}

fn open_on(s: &Setup, stream: u32, simulator: &str) -> String {
    let answer = ask_as(s, PHONE, stream, json!({"t": "view_open", "id": 1, "simulator": simulator}));
    assert_eq!(answer["t"], "done", "{answer}");
    answer["view"].as_str().unwrap().to_owned()
}

fn open(s: &Setup, simulator: &str) -> String {
    open_on(s, 7, simulator)
}

fn picture(view: &str) -> Value {
    json!({"t": "view_input", "id": 2, "view": view, "action": {"kind": "picture", "frame": null, "offset": 0}})
}

fn part(view: &str, frame: &str, offset: usize) -> Value {
    json!({"t": "view_input", "id": 3, "view": view, "action": {"kind": "picture", "frame": frame, "offset": offset}})
}

fn control(view: &str, held: bool) -> Value {
    json!({"t": "view_input", "id": 4, "view": view, "action": {"kind": "control", "held": held}})
}

fn tap(view: &str, x: f64, y: f64) -> Value {
    json!({"t": "view_input", "id": 5, "view": view, "action": {"kind": "click", "x": x, "y": y}})
}

fn typing(view: &str, text: &str) -> Value {
    json!({"t": "view_input", "id": 6, "view": view, "action": {"kind": "text", "text": text}})
}

fn close(view: &str) -> Value {
    json!({"t": "view_close", "id": 8, "view": view})
}

fn pictures_read(s: &Setup) -> usize {
    s.tools.asked().iter().filter(|a| a.starts_with("picture ")).count()
}

/// Sends `request` and holds its answer back until `release`: what the phone will hear, once the stand-in let it go.
fn held(s: &Setup, stream: u32, request: Value) -> mpsc::Receiver<Value> {
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, stream, 1, &request, r).is_none());
    rx
}

// --- Which messages are the shell's --------------------------------------------------------------------------------------

#[test]
fn a_simulators_view_is_claimed_and_a_previews_goes_to_the_page() {
    for ours in [
        &br#"{"t":"view_open","id":1,"simulator":"android:Pixel_8_API_35"}"#[..],
        br#"{"t":"view_open","id":1,"simulator":5}"#,
        br#"{"t":"view_open","id":1,"simulator":"x","port":3000}"#,
        br#"{"t":"view_input","id":1,"view":"01234567-89ab-8def-8123-456789abcdef","action":{"kind":"picture","frame":null,"offset":0}}"#,
        br#"{"t":"view_close","id":1,"view":"00000000-0000-8000-8000-000000000000"}"#,
    ] {
        assert!(claim(ours).is_some(), "{}", String::from_utf8_lossy(ours));
    }
    for page in [
        &br#"{"t":"view_open","id":1,"port":3000}"#[..],
        br#"{"t":"view_input","id":1,"view":"0b1c7d2e-1111-4222-8333-444455556666","action":{"kind":"picture","frame":null,"offset":0}}"#,
        br#"{"t":"view_close","id":1,"view":"0b1c7d2e-1111-4222-8333-444455556666"}"#,
        br#"{"t":"view_close","id":1,"view":5}"#,
        br#"{"t":"send","id":1,"message":"view_open sim-"}"#,
        // Not the shell's form: an upper-case spelling, and the names it gave before (item 206j's first form).
        br#"{"t":"view_close","id":1,"view":"01234567-89AB-8DEF-8123-456789ABCDEF"}"#,
        br#"{"t":"view_close","id":1,"view":"sim-0123456789abcdef0123456789abcdef"}"#,
    ] {
        assert!(claim(page).is_none(), "{}", String::from_utf8_lossy(page));
    }
}

// --- What the phone signs -----------------------------------------------------------------------------------------------

/// Written from `@manut/remote-channel`'s `answerOption` by `src/remote/simActsVector.test.ts`: the option id a phone signs
/// for each view request, so an answer bound here is one the phone made, and JavaScript's spelling of each tap's numbers.
#[test]
fn a_view_requests_option_id_is_the_one_the_phone_signs() {
    let vector: Value = serde_json::from_str(include_str!("../../remote_sim_acts_vector.json")).unwrap();
    let cases = vector["views"].as_array().unwrap();
    assert!(cases.len() >= 10);
    for case in cases {
        let request: Value = serde_json::from_str(case["message"].as_str().unwrap()).unwrap();
        let read = read_view(&request).unwrap_or_else(|r| panic!("{r} {case}"));
        assert_eq!(read.option, case["option"].as_str().unwrap(), "{case}");
    }
    for case in vector["numbers"].as_array().unwrap() {
        assert_eq!(js_number(case["value"].as_f64().unwrap()), case["text"].as_str().unwrap(), "{case}");
    }
}

// --- Opening and pictures -----------------------------------------------------------------------------------------------

#[test]
fn a_phone_at_work_opens_a_view_and_reads_its_frame_in_parts_from_the_shell() {
    let s = ready(7);
    let bytes = png(FRAME_PART + 100);
    *s.tools.picture.lock().unwrap() = Some(Ok((bytes.clone(), 640, 1280)));
    let view = open(&s, PIXEL);
    assert!(is_shell_view(&view), "{view}");
    let first = ask(&s, picture(&view));
    let p = &first["picture"];
    assert_eq!((p["total"].as_u64(), p["offset"].as_u64(), p["width"].as_u64(), p["height"].as_u64()), (Some(bytes.len() as u64), Some(0), Some(640), Some(1280)));
    assert_eq!(BASE64URL_NOPAD.decode(p["data"].as_str().unwrap().as_bytes()).unwrap(), bytes[..FRAME_PART]);
    let frame = p["frame"].as_str().unwrap().to_owned();
    let second = ask(&s, part(&view, &frame, FRAME_PART));
    assert_eq!(BASE64URL_NOPAD.decode(second["picture"]["data"].as_str().unwrap().as_bytes()).unwrap(), bytes[FRAME_PART..]);
    // Another frame's name, or a part past its end, is no part.
    assert_eq!(reason(&ask(&s, part(&view, "other", FRAME_PART))), "not_taken");
    assert_eq!(reason(&ask(&s, part(&view, &frame, 2 * FRAME_PART))), "not_taken");
    assert_eq!(pictures_read(&s), 1, "parts are read from memory");
}

#[test]
fn a_view_is_read_at_most_once_a_second_and_one_picture_at_a_time() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert!(ask(&s, picture(&view))["picture"].is_object());
    // Sooner than `PICTURE_EVERY`: no new picture, and nothing read.
    assert_eq!(ask(&s, picture(&view)), json!({"t": "done", "id": 2, "picture": null}));
    assert_eq!(pictures_read(&s), 1);
    // With a picture being read (`FRAMES_IN_FLIGHT` of them), one more is answered with none, and not read.
    let other = open(&s, IPHONE);
    let (release, began) = s.tools.picture_hold.arm();
    let first = held(&s, 7, picture(&other));
    began.recv_timeout(WAIT).unwrap();
    // A second past, so only the picture being read holds the next one back.
    s.acts.views_age(&other, PICTURE_EVERY);
    assert_eq!(ask(&s, picture(&other)), json!({"t": "done", "id": 2, "picture": null}));
    release.send(()).unwrap();
    assert!(first.recv_timeout(WAIT).unwrap()["picture"].is_object());
    assert_eq!(pictures_read(&s), 2);
}

#[test]
fn the_same_picture_again_is_not_sent_again() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert!(ask(&s, picture(&view))["picture"].is_object());
    // Let `PICTURE_EVERY` pass in the view's eyes, rather than wait a second.
    s.acts.views_age(&view, PICTURE_EVERY);
    assert_eq!(ask(&s, picture(&view))["picture"], Value::Null);
    *s.tools.picture.lock().unwrap() = Some(Ok((png_of(1, 9), 4, 8)));
    s.acts.views_age(&view, PICTURE_EVERY);
    assert!(ask(&s, picture(&view))["picture"].is_object());
    assert_eq!(pictures_read(&s), 3);
}

/// The passkey's check waits on the keychain: the switch turned off meanwhile stops Take control before it is taken.
#[test]
fn what_changed_while_the_passkey_was_stored_stops_the_act() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    s.env.gate.lock().unwrap().as_mut().unwrap().end(PHONE, "7");
    let challenge = ask(&s, control(&view, true));
    let mut with = control(&view, true);
    with["passkey"] = answer_to(&s, &challenge, &Shape::default());
    let (release, began) = s.env.store_hold.arm();
    let pending = held(&s, 7, with);
    began.recv_timeout(WAIT).unwrap();
    s.env.on.store(false, Ordering::SeqCst);
    release.send(()).unwrap();
    assert_eq!(reason(&pending.recv_timeout(WAIT).unwrap()), "not_offered");
    assert!(s.acts.holds().simulators.is_empty(), "no hold was taken");
    assert_eq!(s.env.woken.load(Ordering::SeqCst), 0);
}

#[test]
fn a_view_opens_only_of_a_device_that_is_on() {
    let s = setup(Level::Work);
    in_grace(&s, 7);
    // `listing(2)`: the Pixel is off.
    assert_eq!(reason(&ask(&s, json!({"t": "view_open", "id": 1, "simulator": PIXEL}))), "not_taken");
    assert_eq!(reason(&ask(&s, json!({"t": "view_open", "id": 1, "simulator": "android:Not_Listed"}))), "not_taken");
    assert_eq!(s.acts.views_open(), 0);
}

// --- The passkey ---------------------------------------------------------------------------------------------------------

#[test]
fn an_opening_out_of_grace_asks_for_the_passkey_and_the_answer_opens_it() {
    let s = setup(Level::Work);
    all_on(&s);
    let request = json!({"t": "view_open", "id": 1, "simulator": PIXEL});
    let challenge = ask(&s, request.clone());
    assert_eq!(challenge["t"], "challenge", "{challenge}");
    assert_eq!(challenge["binding"], work_binding(PHONE, "7"));
    assert_eq!(challenge["option"], view_option(VIEW_OPEN, &read_view(&request).unwrap().act));
    assert_eq!(s.acts.views_open(), 0, "nothing opened before the answer");
    let mut with = request.clone();
    with["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(ask(&s, with)["t"], "done");
    assert_eq!(s.acts.views_open(), 1);
}

#[test]
fn an_answer_for_another_simulator_opens_nothing() {
    let s = setup(Level::Work);
    all_on(&s);
    let challenge = ask(&s, json!({"t": "view_open", "id": 1, "simulator": PIXEL}));
    let mut other = json!({"t": "view_open", "id": 2, "simulator": IPHONE});
    other["passkey"] = answer_to(&s, &challenge, &Shape::default());
    assert_eq!(reason(&ask(&s, other)), "other_choice");
    assert_eq!(s.acts.views_open(), 0);
}

/// Past the grace a picture is refused and never challenged; a release and a close are done all the same; Take control and
/// a tap ask.
#[test]
fn past_the_grace_a_picture_is_refused_a_release_and_a_close_are_done_and_acts_ask() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    s.env.gate.lock().unwrap().as_mut().unwrap().end(PHONE, "7");
    assert_eq!(reason(&ask(&s, picture(&view))), "passkey_required");
    assert_eq!(pictures_read(&s), 0);
    assert_eq!(ask(&s, control(&view, true))["t"], "challenge");
    assert_eq!(ask(&s, tap(&view, 0.5, 0.5))["t"], "challenge");
    assert_eq!(ask(&s, control(&view, false))["t"], "done");
    assert_eq!(ask(&s, close(&view))["t"], "done");
    assert_eq!(s.acts.views_open(), 0);
}

// --- Refusals ------------------------------------------------------------------------------------------------------------

#[test]
fn an_unknown_device_a_missing_record_a_phone_below_work_and_the_switch_off_are_refused() {
    let s = ready(7);
    let open_request = json!({"t": "view_open", "id": 1, "simulator": PIXEL});
    assert_eq!(reason(&ask_as(&s, OTHER, 7, open_request.clone())), "unknown_device");
    let view = open(&s, PIXEL);
    assert_eq!(reason(&ask_as(&s, OTHER, 7, picture(&view))), "unknown_device");
    // The switch off: refused, and the view it had is ended.
    s.env.on.store(false, Ordering::SeqCst);
    assert_eq!(reason(&ask(&s, picture(&view))), "not_offered");
    assert_eq!(s.acts.views_open(), 0);
    s.env.on.store(true, Ordering::SeqCst);
    // No record read: every phone is refused.
    *s.env.gate.lock().unwrap() = Some(Gate::new());
    assert_eq!(reason(&ask(&s, open_request.clone())), "unknown_device");
    for level in [Level::Watch, Level::Answer] {
        let s = setup(level);
        all_on(&s);
        assert_eq!(reason(&ask(&s, open_request.clone())), "level");
    }
    assert_eq!(pictures_read(&s), 0);
}

#[test]
fn a_stream_the_shell_no_longer_holds_is_sent_nothing_and_has_nothing_opened() {
    let s = ready(7);
    let (r, rx) = reply();
    r.alive.store(false, Ordering::SeqCst);
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "view_open", "id": 1, "simulator": PIXEL}), r).is_none());
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "nothing was sent");
    assert_eq!(s.acts.views_open(), 0);
}

#[test]
fn an_unknown_act_and_a_field_out_of_shape_are_refused_at_once() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    let cases = [
        json!({"t": "view_input", "id": 9, "view": view, "action": {"kind": "swipe", "x": 0.1, "y": 0.1}}),
        json!({"t": "view_input", "id": 9, "view": view, "action": {"kind": "click", "x": 0.1, "y": 0.1, "force": 1}}),
        json!({"t": "view_input", "id": 9, "view": view, "action": {"kind": "click", "x": "0.1", "y": 0.1}}),
        json!({"t": "view_input", "id": 9, "view": view, "action": {"kind": "text", "text": ""}}),
        json!({"t": "view_input", "id": 9, "view": view, "action": {"kind": "picture", "frame": null, "offset": 32768}}),
        json!({"t": "view_input", "id": 9, "view": view, "action": {"kind": "picture", "frame": "f", "offset": 100}}),
        json!({"t": "view_input", "id": 9, "view": view, "action": "picture"}),
        json!({"t": "view_open", "id": 9, "simulator": PIXEL, "port": 3000}),
        json!({"t": "view_open", "id": 9, "simulator": "ios:booted"}),
        json!({"t": "view_close", "id": 9, "view": view, "path": "/tmp"}),
    ];
    for request in cases {
        let (r, _rx) = reply();
        let now = s.acts.take(PHONE, 7, 1, &request, r).unwrap_or_else(|| panic!("answered at once: {request}"));
        assert_eq!(reason(&serde_json::from_slice(&now).unwrap()), "malformed", "{request}");
    }
    assert!(s.tools.asked().iter().all(|a| a == "list"), "nothing was read or done");
}

#[test]
fn a_tap_on_a_view_that_is_not_open_or_not_this_channels_or_with_no_hold_is_not_taken() {
    let s = ready(7);
    in_grace(&s, 8);
    let view = open(&s, PIXEL);
    assert_eq!(reason(&ask(&s, tap(&view, 0.5, 0.5))), "not_taken", "no hold");
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    assert_eq!(reason(&ask_as(&s, PHONE, 8, tap(&view, 0.5, 0.5))), "not_taken", "another channel's view");
    assert_eq!(reason(&ask_as(&s, PHONE, 8, close(&view))), "not_taken");
    assert_eq!(reason(&ask(&s, tap("00000000-0000-8000-8000-000000000000", 0.5, 0.5))), "not_taken", "never opened");
    assert_eq!(ask(&s, close(&view))["t"], "done");
    assert_eq!(reason(&ask(&s, tap(&view, 0.5, 0.5))), "not_taken", "closed");
    assert!(!s.tools.asked().iter().any(|a| a.starts_with("tap")));
}

// --- Take control, taps and typing --------------------------------------------------------------------------------------

#[test]
fn take_control_of_an_android_device_lets_its_taps_and_typing_through_and_the_band_hears_of_it() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true)), json!({"t": "done", "id": 4}));
    assert_eq!(s.acts.holds(), Holds { version: 1, simulators: vec![PIXEL.to_string()] });
    assert_eq!(s.env.woken.load(Ordering::SeqCst), 1);
    assert_eq!(ask(&s, tap(&view, 0.25, 0.5)), json!({"t": "done", "id": 5}));
    assert_eq!(ask(&s, typing(&view, "hello")), json!({"t": "done", "id": 6}));
    assert!(s.tools.asked().ends_with(&[format!("tap 0.25 0.5 {PIXEL}"), format!("type hello {PIXEL}")]));
    assert_eq!(ask(&s, control(&view, false))["t"], "done");
    assert_eq!(s.acts.holds().simulators, Vec::<String>::new());
    assert_eq!(s.env.woken.load(Ordering::SeqCst), 2);
}

#[test]
fn an_iphones_take_control_ends_its_view() {
    let s = ready(7);
    let view = open(&s, IPHONE);
    assert_eq!(reason(&ask(&s, control(&view, true))), "not_taken");
    assert_eq!(s.acts.views_open(), 0);
    assert!(s.acts.holds().simulators.is_empty());
}

#[test]
fn one_view_holds_a_device_at_a_time() {
    let s = ready(7);
    in_grace(&s, 8);
    let first = open_on(&s, 7, PIXEL);
    let second = open_on(&s, 8, PIXEL);
    assert_eq!(ask(&s, control(&first, true))["t"], "done");
    assert_eq!(reason(&ask_as(&s, PHONE, 8, control(&second, true))), "busy");
    assert_eq!(s.acts.views_open(), 2, "the second goes on watching");
    assert_eq!(ask(&s, control(&first, false))["t"], "done");
    assert_eq!(ask_as(&s, PHONE, 8, control(&second, true))["t"], "done");
}

#[test]
fn a_word_that_leaves_the_hold_is_said_and_any_other_failure_lets_go() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    for word in ["uncertain", "busy", "too_long"] {
        *s.tools.input_word.lock().unwrap() = Some(word.into());
        assert_eq!(reason(&ask(&s, typing(&view, "a"))), word);
        assert_eq!(s.acts.holds().simulators, vec![PIXEL.to_string()], "{word}: the hold stands");
    }
    *s.tools.input_word.lock().unwrap() = Some("/Users/someone/Library/Android/sdk: denied".into());
    assert_eq!(reason(&ask(&s, typing(&view, "a"))), "not_taken");
    assert!(s.acts.holds().simulators.is_empty(), "the hold was let go");
    assert_eq!(reason(&ask(&s, tap(&view, 0.5, 0.5))), "not_taken");
}

// --- Limits --------------------------------------------------------------------------------------------------------------

#[test]
fn a_tap_at_the_screens_edge_is_malformed_and_one_inside_is_taken() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    let inside = TAP_MAX - f64::EPSILON;
    assert_eq!(ask(&s, tap(&view, inside, 0.0))["t"], "done");
    for (x, y) in [(TAP_MAX, 0.5), (0.5, TAP_MAX), (-0.0001, 0.5), (0.5, 1.5)] {
        let (r, _rx) = reply();
        let now = s.acts.take(PHONE, 7, 1, &tap(&view, x, y), r).expect("at once");
        assert_eq!(reason(&serde_json::from_slice(&now).unwrap()), "malformed", "{x} {y}");
    }
}

#[test]
fn typing_one_byte_past_its_limit_is_malformed() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    assert_eq!(ask(&s, typing(&view, &"a".repeat(TEXT_MAX_BYTES)))["t"], "done");
    // Bytes, not characters: one Thai letter is three.
    for past in ["a".repeat(TEXT_MAX_BYTES + 1), format!("{}ก", "a".repeat(TEXT_MAX_BYTES - 2))] {
        let (r, _rx) = reply();
        let now = s.acts.take(PHONE, 7, 1, &typing(&view, &past), r).expect("at once");
        assert_eq!(reason(&serde_json::from_slice(&now).unwrap()), "malformed");
    }
}

#[test]
fn a_view_name_not_of_the_shells_form_is_malformed() {
    let s = ready(7);
    let shell = "00000000-0000-8000-8000-000000000000";
    for other in [format!("{shell}0"), shell[1..].to_owned(), shell.replace("-8000-8000", "-4000-8000"), shell.to_uppercase().replace('0', "A"), format!("sim-{}", "0".repeat(32))] {
        let (r, _rx) = reply();
        let now = s.acts.take(PHONE, 7, 1, &close(&other), r).expect("at once");
        assert_eq!(reason(&serde_json::from_slice(&now).unwrap()), "malformed", "{other}");
    }
    assert_eq!(reason(&ask(&s, close(shell))), "not_taken", "read, and no view of that name");
}

/// The names the shell gives are ones the phone takes: `uuid` makes the vector's view and frame ids from the same bytes,
/// and the vector (written by `src/remote/simActsVector.test.ts` from machine-client's `PREVIEW_ID`) says the phone takes
/// both and none of the other spellings. The view's is the shell's; the frame's, of version 4, is not.
#[test]
fn a_view_and_a_frame_are_named_as_the_phone_takes_them() {
    let vector: Value = serde_json::from_str(include_str!("../../remote_sim_acts_vector.json")).unwrap();
    let ok = |id: &str| vector["viewIds"].as_array().unwrap().iter().find(|c| c["id"] == id).map(|c| c["ok"] == true);
    let bytes: [u8; 16] = data_encoding::HEXLOWER.decode(b"0123456789abcdef0123456789abcdef").unwrap().try_into().unwrap();
    let (view, frame) = (uuid(bytes, 8), uuid(bytes, 4));
    assert_eq!(
        (ok(&view), ok(&frame)),
        (Some(true), Some(true)),
        "generated shell view and frame ids must match vector"
    );
    assert!(is_shell_view(&view) && !is_shell_view(&frame));
    for (idx, case) in vector["viewIds"].as_array().unwrap().iter().enumerate() {
        let id = case["id"].as_str().unwrap();
        assert_eq!(is_shell_view(id), id == view, "viewIds vector case {idx}");
    }
}

#[test]
fn a_frame_past_its_bytes_or_sides_is_not_handed_on() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    for (bytes, width, height, ok) in [
        (png(FRAME_MAX_BYTES - 8), 4, 8, true),
        (png(FRAME_MAX_BYTES - 7), 4, 8, false),
        (png(10), FRAME_SIDE_MAX, FRAME_SIDE_MAX, true),
        (png(11), FRAME_SIDE_MAX + 1, 8, false),
        (png(12), 4, 0, false),
        (b"GIF89a....".to_vec(), 4, 8, false),
    ] {
        let size = bytes.len();
        *s.tools.picture.lock().unwrap() = Some(Ok((bytes, width, height)));
        s.acts.views_age(&view, PICTURE_EVERY);
        let answer = ask(&s, picture(&view));
        assert_eq!(answer["t"] == "done", ok, "{size} {width}x{height}: {}", answer["t"]);
        if !ok {
            assert_eq!(reason(&answer), "not_taken");
        }
    }
}

#[test]
fn a_channel_has_one_view_of_a_simulator_and_a_phone_its_limit_of_views() {
    let s = ready(7);
    let _first = open(&s, PIXEL);
    assert_eq!(reason(&ask(&s, json!({"t": "view_open", "id": 1, "simulator": PIXEL}))), "busy");
    // Its other channels share the phone's limit.
    for stream in 8..(8 + VIEWS_PER_PHONE as u32 - 1) {
        in_grace(&s, stream);
        open_on(&s, stream, PIXEL);
    }
    assert_eq!(s.acts.views_open(), VIEWS_PER_PHONE);
    in_grace(&s, 90);
    assert_eq!(reason(&ask_as(&s, PHONE, 90, json!({"t": "view_open", "id": 1, "simulator": PIXEL}))), "busy");
}

#[test]
fn the_shell_holds_its_limit_of_views() {
    let s = ready(7);
    let phones: Vec<String> = (0..VIEWS_MAX / VIEWS_PER_PHONE + 1).map(|n| format!("D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5{n:02X}")).collect();
    let doc = Doc { v: 1, host: None, devices: phones.iter().map(|p| device(p, Level::Work, &s.phone)).collect() };
    s.env.gate.lock().unwrap().as_mut().unwrap().learn(&doc);
    let mut stream = 100;
    for phone in &phones[..VIEWS_MAX / VIEWS_PER_PHONE] {
        for _ in 0..VIEWS_PER_PHONE {
            stream += 1;
            grace_for(&s, phone, stream);
            assert_eq!(ask_as(&s, phone, stream, json!({"t": "view_open", "id": 1, "simulator": PIXEL}))["t"], "done");
        }
    }
    assert_eq!(s.acts.views_open(), VIEWS_MAX);
    let last = phones.last().unwrap();
    grace_for(&s, last, 999);
    assert_eq!(reason(&ask_as(&s, last, 999, json!({"t": "view_open", "id": 1, "simulator": PIXEL}))), "busy");
}

/// Begins `phone`'s grace on channel `stream`, as `in_grace` does for `PHONE`.
fn grace_for(s: &Setup, phone: &str, stream: u32) {
    let mut gate = s.env.gate.lock().unwrap();
    let gate = gate.as_mut().unwrap();
    let session = stream.to_string();
    let binding = Binding { device_id: phone.into(), request_id: work_binding(phone, &session), revision: 1, option_id: "o".into() };
    gate.prove(&binding, gate.epoch(), Instant::now());
    assert!(gate.renew(phone, &session, gate.epoch(), Instant::now()));
}

#[test]
fn a_second_tap_while_one_is_under_way_is_busy_and_the_hold_stands() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    let (release, began) = s.tools.input_hold.arm();
    let first = held(&s, 7, tap(&view, 0.1, 0.1));
    began.recv_timeout(WAIT).unwrap();
    assert_eq!(reason(&ask(&s, tap(&view, 0.2, 0.2))), "busy");
    release.send(()).unwrap();
    assert_eq!(first.recv_timeout(WAIT).unwrap()["t"], "done");
    assert_eq!(s.tools.asked().iter().filter(|a| a.starts_with("tap")).count(), 1);
}

/// A hold let go while the device is looked up (an Android's serial can take `adb` a while) is read again right before the
/// tap is sent: nothing reaches the device, and the phone is told `not_taken`.
#[test]
fn a_hold_let_go_while_the_device_is_looked_up_sends_nothing() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    let (release, began) = s.tools.input_hold.arm();
    let pending = held(&s, 7, tap(&view, 0.1, 0.1));
    began.recv_timeout(WAIT).unwrap();
    assert_eq!(ask(&s, control(&view, false))["t"], "done");
    release.send(()).unwrap();
    assert_eq!(reason(&pending.recv_timeout(WAIT).unwrap()), "not_taken");
    assert!(!s.tools.asked().iter().any(|a| a.starts_with("tap")), "{:?}", s.tools.asked());
}

/// A phone that lets go and takes control again while a tap is under way holds a newer turn: the old tap is not sent, and
/// its failure leaves the new hold standing, so the next tap is taken.
#[test]
fn an_old_inputs_failure_never_lets_go_of_a_hold_taken_again_meanwhile() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    let (release, began) = s.tools.input_hold.arm();
    let pending = held(&s, 7, tap(&view, 0.1, 0.1));
    began.recv_timeout(WAIT).unwrap();
    assert_eq!(ask(&s, control(&view, false))["t"], "done");
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    *s.tools.input_word.lock().unwrap() = Some("not_delivered".into());
    release.send(()).unwrap();
    assert_eq!(reason(&pending.recv_timeout(WAIT).unwrap()), "not_taken");
    assert_eq!(s.acts.holds().simulators, vec![PIXEL.to_string()], "the newer hold stands");
    assert!(!s.tools.asked().iter().any(|a| a.starts_with("tap")), "the old tap was never sent");
    *s.tools.input_word.lock().unwrap() = None;
    assert_eq!(ask(&s, tap(&view, 0.2, 0.2))["t"], "done");
}

// --- How a view ends, and a frame in flight dropped ---------------------------------------------------------------------

#[test]
fn a_view_with_no_picture_asked_for_its_lease_ends_and_lets_go() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    let began = s.acts.views_lease(&view).unwrap();
    s.acts.sweep(began + VIEW_LEASE - Duration::from_nanos(1));
    assert_eq!(s.acts.views_open(), 1, "inside the lease");
    s.acts.sweep(began + VIEW_LEASE);
    assert_eq!(s.acts.views_open(), 0);
    assert!(s.acts.holds().simulators.is_empty());
    assert_eq!(reason(&ask(&s, picture(&view))), "not_taken");
}

/// A picture asked while the sweep looks renews the lease the sweep read: the view stands.
#[test]
fn a_lease_renewed_while_the_sweep_looks_keeps_its_view() {
    let s = ready(7);
    // The test's sweep is the only one, so the renewal below happens inside it, after it read the lease.
    s.acts.views_no_sweep();
    let (r, rx) = reply();
    assert!(s.acts.take(PHONE, 7, 1, &json!({"t": "view_open", "id": 1, "simulator": PIXEL}), r.clone()).is_none());
    let view = rx.recv_timeout(WAIT).unwrap()["view"].as_str().unwrap().to_owned();
    let began = s.acts.views_lease(&view).unwrap();
    // Between the sweep's reading of the lease and its close, the session is looked at: the picture is asked then.
    let (acts, touched) = (s.acts.clone(), view.clone());
    let (renewed, was_renewed) = mpsc::channel();
    *r.at_alive.lock().unwrap() = Some(Box::new(move || {
        acts.views_touch(&touched);
        renewed.send(acts.views_lease(&touched)).unwrap();
    }));
    s.acts.sweep(began + VIEW_LEASE);
    let lease = was_renewed.try_recv().expect("the lease was renewed inside the test's sweep");
    assert!(lease.is_some_and(|l| l > began), "renewed after the sweep read it");
    assert_eq!(s.acts.views_open(), 1);
}

#[test]
fn the_session_closing_ends_its_views_and_drops_the_picture_in_flight() {
    let s = ready(7);
    in_grace(&s, 8);
    let view = open(&s, PIXEL);
    let kept = open_on(&s, 8, IPHONE);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    let (release, began) = s.tools.picture_hold.arm();
    let pending = held(&s, 7, picture(&view));
    began.recv_timeout(WAIT).unwrap();
    s.acts.session_ended(7, 1);
    release.send(()).unwrap();
    // The road closed the stream, so the phone hears nothing; what the thread made of it is a refusal, never the frame.
    assert!(pending.recv_timeout(WAIT).is_ok_and(|a| a["t"] == "refused"));
    assert_eq!(s.acts.views_open(), 1, "another channel's view stands");
    assert!(s.acts.holds().simulators.is_empty());
    assert_eq!(ask_as(&s, PHONE, 8, close(&kept))["t"], "done");
}

#[test]
fn the_switch_turned_off_while_a_picture_is_read_drops_it_and_ends_the_view() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    let (release, began) = s.tools.picture_hold.arm();
    let pending = held(&s, 7, picture(&view));
    began.recv_timeout(WAIT).unwrap();
    s.env.on.store(false, Ordering::SeqCst);
    release.send(()).unwrap();
    assert_eq!(reason(&pending.recv_timeout(WAIT).unwrap()), "not_offered");
    assert_eq!(s.acts.views_open(), 0);
}

#[test]
fn the_phone_removed_while_a_picture_is_read_drops_it_and_ends_the_view() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    let (release, began) = s.tools.picture_hold.arm();
    let pending = held(&s, 7, picture(&view));
    began.recv_timeout(WAIT).unwrap();
    s.env.gate.lock().unwrap().as_mut().unwrap().learn_none();
    release.send(()).unwrap();
    assert_eq!(reason(&pending.recv_timeout(WAIT).unwrap()), "unknown_device");
    assert_eq!(s.acts.views_open(), 0);
}

#[test]
fn a_view_closed_while_its_picture_is_read_drops_the_picture() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    let (release, began) = s.tools.picture_hold.arm();
    let pending = held(&s, 7, picture(&view));
    began.recv_timeout(WAIT).unwrap();
    assert_eq!(ask(&s, close(&view))["t"], "done");
    release.send(()).unwrap();
    assert_eq!(reason(&pending.recv_timeout(WAIT).unwrap()), "not_taken");
}

#[test]
fn the_sweep_ends_the_views_of_a_session_that_closed_or_a_phone_narrowed() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    assert_eq!(ask(&s, control(&view, true))["t"], "done");
    s.env.gate.lock().unwrap().as_mut().unwrap().learn(&Doc { v: 1, host: None, devices: vec![device(PHONE, Level::Answer, &s.phone)] });
    s.acts.sweep(Instant::now());
    assert_eq!(s.acts.views_open(), 0);
    assert!(s.acts.holds().simulators.is_empty());
}

#[test]
fn every_slot_is_given_back() {
    let s = ready(7);
    let view = open(&s, PIXEL);
    ask(&s, picture(&view));
    ask(&s, close(&view));
    let until = Instant::now() + WAIT;
    while s.acts.running() > 0 && Instant::now() < until {
        std::thread::yield_now();
    }
    assert_eq!(s.acts.running(), 0);
}
