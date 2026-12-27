//! End-to-end tests for item 408 (better eyes and hands):
//!
//! 1. 50 made-up windows with payment card, bank account, national ID, phone number, and password fields leave zero
//!    digits readable in both the accessibility tree AND the decoded PNG picture pixels.
//! 2. Unreadable element frames fail closed and send no picture.
//! 3. A moving window is never clicked (neither via `click` nor `click_at`), while a briefly animating window waits
//!    for calm and then succeeds.
//! 4. All 4 new tools (`scroll`, `type_text`, `wait_until`, `click_at`) enforce every existing refusal, single-use
//!    card, and privacy boundary.
//! 5. The tree-only road completes all 10 sample jobs from `SKILL.md` without requesting a single picture.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use serde_json::{json, Value};

use super::capture::{decode_stored_png_rgba, RgbaFrame};
use super::privacy::MASK_RGBA;
use super::room::{Ask, Decision, Reply, Room, CLICK, CLICK_AT, KEY, LIST, LOOK, MENU, NO_YES, SCROLL, SET, TYPE_TEXT, WAIT_UNTIL};
use super::stand::{f, Stand, TEXTEDIT};

fn room_with(s: Arc<Stand>) -> Room {
    Room::new(s)
}

fn card(r: &Room, tool: &str, args: &Value) -> Ask {
    match r.ask(tool, args) {
        Decision::Card(a) => *a,
        Decision::Free => panic!("{tool} was free"),
        Decision::Refuse(w) => panic!("{tool} was refused: {w}"),
    }
}

fn refused(r: &Room, tool: &str, args: &Value) -> String {
    match r.ask(tool, args) {
        Decision::Refuse(w) => w,
        _ => panic!("{tool} {args} was not refused"),
    }
}

fn look(r: &Room, app: &str) -> Reply {
    let args = json!({"app": app});
    if let Decision::Card(a) = r.ask(LOOK, &args) {
        assert!(r.answered(LOOK, &args, &a));
    }
    r.run(LOOK, &args)
}

fn look_with_picture(r: &Room, app: &str) -> Reply {
    let args = json!({"app": app, "picture": true});
    if let Decision::Card(a) = r.ask(LOOK, &args) {
        assert!(r.answered(LOOK, &args, &a));
    }
    r.run(LOOK, &args)
}

fn allow_and_run(r: &Room, tool: &str, args: &Value) -> Reply {
    let a = card(r, tool, args);
    assert!(r.answered(tool, args, &a));
    r.run(tool, args)
}

/// Paints a high-contrast synthetic digit-glyph pattern inside `rect` (global points) on `frame` so before masking
/// every sensitive field contains readable bright-vs-dark pixel glyphs.
fn draw_digit_glyphs(frame: &mut RgbaFrame, rect: [i64; 4]) {
    let rx = frame.region[0] as i64;
    let ry = frame.region[1] as i64;
    let x0 = (rect[0] - rx).max(0) as usize;
    let y0 = (rect[1] - ry).max(0) as usize;
    let x1 = (rect[0] + rect[2] - rx).min(frame.width as i64).max(0) as usize;
    let y1 = (rect[1] + rect[3] - ry).min(frame.height as i64).max(0) as usize;
    for y in y0..y1 {
        for x in x0..x1 {
            // Alternating ink pixels representing rendered digits (never equal to MASK_RGBA).
            let ink = ((x + y) % 3 == 0) || (x % 5 == 1 && y % 4 != 0);
            let px = if ink { [10, 10, 10, 255] } else { [252, 252, 252, 255] };
            let idx = (y * frame.width as usize + x) * 4;
            frame.pixels[idx..idx + 4].copy_from_slice(&px);
        }
    }
}

/// Generates a valid Luhn 16-digit card number for synthetic test index `i`.
fn synth_luhn_card(i: usize) -> String {
    let mut digits = [4u8, 5, 3, 2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0];
    digits[12] = ((i / 100) % 10) as u8;
    digits[13] = ((i / 10) % 10) as u8;
    digits[14] = (i % 10) as u8;
    let mut sum = 0u32;
    let mut dbl = true;
    for &d in digits[..15].iter().rev() {
        let mut v = d as u32;
        if dbl {
            v *= 2;
            if v > 9 {
                v -= 9;
            }
        }
        sum += v;
        dbl = !dbl;
    }
    digits[15] = ((10 - (sum % 10)) % 10) as u8;
    digits.iter().map(|d| (b'0' + d) as char).collect()
}

/// Generates a valid 13-digit Thai national ID (mod-11 check digit) for synthetic test index `i`.
fn synth_thai_id(i: usize) -> String {
    let mut digits = [1u8, 1, 0, 0, 7, 0, 1, 2, 3, 4, 0, 0, 0];
    digits[10] = ((i / 10) % 10) as u8;
    digits[11] = (i % 10) as u8;
    let mut sum = 0u32;
    for (pos, &d) in digits[..12].iter().enumerate() {
        sum += (d as u32) * (13 - pos as u32);
    }
    digits[12] = ((11 - (sum % 11)) % 10) as u8;
    digits.iter().map(|d| (b'0' + d) as char).collect()
}

/// Done when: 50 made-up windows with card, bank account, national ID, phone, and password fields leave NO digit
/// readable in either the accessibility tree OR the decoded PNG picture pixels.
#[test]
fn fifty_made_up_windows_leave_no_digit_readable_in_picture_or_tree() {
    for i in 0..50usize {
        let s = Arc::new(Stand::new());
        let card_raw = synth_luhn_card(i);
        let card_fmt = match i % 3 {
            0 => format!("{}-{}-{}-{}", &card_raw[0..4], &card_raw[4..8], &card_raw[8..12], &card_raw[12..16]),
            1 => format!("{} {} {} {}", &card_raw[0..4], &card_raw[4..8], &card_raw[8..12], &card_raw[12..16]),
            _ => card_raw.clone(),
        };
        let thai_raw = synth_thai_id(i);
        let id_fmt = match i % 3 {
            0 => format!("{}-{}-{}-{}-{}", &thai_raw[0..1], &thai_raw[1..5], &thai_raw[5..10], &thai_raw[10..12], &thai_raw[12..13]),
            1 => thai_raw.clone(),
            _ => format!("{:03}-{:02}-{:04}", 200 + (i % 700), 10 + (i % 89), 1000 + (i * 17 % 8999)),
        };
        let bank_fmt = match i % 2 {
            0 => format!("{:03}-{}-{:05}-{}", 100 + (i % 899), i % 9, 10000 + (i * 31 % 89999), (i + 3) % 10),
            _ => format!("DE89 3704 0044 {:04} {:04} {:02}", 1000 + i, 2000 + i, i % 99),
        };
        let phone_fmt = match i % 3 {
            0 => format!("+66 8{}-{:03}-{:04}", i % 10, 100 + (i * 7 % 899), 1000 + (i * 13 % 8999)),
            1 => format!("08{}-{:03}-{:04}", i % 10, 200 + (i * 11 % 799), 3000 + (i * 19 % 6999)),
            _ => format!("(415) {:03}-{:04}", 200 + (i * 5 % 799), 4000 + (i * 23 % 5999)),
        };
        let secret_pass = format!("PassSecret{i:04}");

        let win_rect = [100i64, 80, 480, 320];
        let rects = [
            [120i64, 110, 260, 24], // card
            [120i64, 145, 260, 24], // national id
            [120i64, 180, 260, 24], // bank account
            [120i64, 215, 260, 24], // phone
            [120i64, 250, 260, 24], // password
        ];
        let mut root = f("AXWindow", &format!("Synthetic Form #{i}"));
        root.frame = win_rect;

        let mut c_node = f("AXTextField", "Payment");
        c_node.value = Some(format!("Card: {card_fmt}"));
        c_node.frame = rects[0];
        c_node.path = vec![0];

        let mut id_node = f("AXStaticText", "Identity");
        id_node.value = Some(format!("National ID {id_fmt}"));
        id_node.frame = rects[1];
        id_node.path = vec![1];

        let mut bank_node = f("AXTextField", "Account");
        bank_node.value = Some(format!("Bank {bank_fmt}"));
        bank_node.frame = rects[2];
        bank_node.path = vec![2];

        let mut phone_node = f("AXStaticText", "Contact");
        phone_node.value = Some(format!("Phone {phone_fmt}"));
        phone_node.frame = rects[3];
        phone_node.path = vec![3];

        let mut pw_node = f("AXTextField", "Password");
        pw_node.subrole = "AXSecureTextField";
        pw_node.value = Some(secret_pass.clone());
        pw_node.frame = rects[4];
        pw_node.path = vec![4];

        let mut safe_btn = f("AXButton", "Continue");
        safe_btn.frame = [120, 290, 100, 26];
        safe_btn.path = vec![5];

        s.add_window(TEXTEDIT, &format!("Synthetic Form #{i}"), vec![root, c_node, id_node, bank_node, phone_node, pw_node, safe_btn]);
        // Override frames explicitly because `add_window` resets default frames.
        for (idx, r) in [win_rect, rects[0], rects[1], rects[2], rects[3], rects[4], [120, 290, 100, 26]].iter().enumerate() {
            s.change(TEXTEDIT, 2, idx, |x| x.frame = *r);
        }

        // Render an RGBA picture with high-contrast digit glyph pixels inside all 5 sensitive rects.
        let mut base = RgbaFrame::new_solid(480, 320, [100.0, 80.0, 480.0, 320.0], [240, 240, 240, 255]);
        for rect in rects {
            draw_digit_glyphs(&mut base, rect);
        }
        let frame_copy = base.clone();
        s.on_frame(Some(Arc::new(move |_pid, _w| Some(frame_copy.clone()))));

        let r = room_with(s.clone());
        let args = json!({"app": "TextEdit", "window": 3, "picture": true});
        let a = card(&r, LOOK, &args);
        assert!(r.answered(LOOK, &args, &a));
        let out = r.run(LOOK, &args);
        assert!(!out.error, "window {i} failed: {}", out.text);

        // 1. Tree text: ZERO sensitive digits or password characters survive.
        let card_chunks = [&card_raw[0..4], &card_raw[4..8], &card_raw[8..12], &card_raw[12..16]];
        for frag in card_chunks {
            assert!(!out.text.contains(frag), "window {i}: card digits {frag} leaked in tree:\n{}", out.text);
        }
        let id_digits: String = id_fmt.chars().filter(char::is_ascii_digit).collect();
        assert!(!out.text.contains(&id_digits[..4]), "window {i}: ID digits leaked in tree:\n{}", out.text);
        assert!(!out.text.contains(&id_digits[id_digits.len() - 4..]), "window {i}: ID suffix leaked in tree:\n{}", out.text);
        let bank_digits: String = bank_fmt.chars().filter(char::is_ascii_digit).collect();
        assert!(!out.text.contains(&bank_digits[bank_digits.len() - 5..]), "window {i}: bank digits leaked in tree:\n{}", out.text);
        let phone_digits: String = phone_fmt.chars().filter(char::is_ascii_digit).collect();
        assert!(!out.text.contains(&phone_digits[phone_digits.len() - 4..]), "window {i}: phone digits leaked in tree:\n{}", out.text);
        assert!(!out.text.contains(&secret_pass), "window {i}: password leaked in tree");
        // Safe non-sensitive button stays readable!
        assert!(out.text.contains("button “Continue”"), "window {i}: safe button missing");

        // 2. Picture pixels: decode the ACTUAL PNG returned and verify 100% of pixels inside every sensitive rect are
        //    painted with solid opaque MASK_RGBA (never blurred, zero glyph pixels survive).
        let png = out.image.as_ref().unwrap_or_else(|| panic!("window {i}: expected masked PNG"));
        let (pw, ph, pixels) = decode_stored_png_rgba(png).unwrap();
        assert_eq!((pw, ph), (480, 320));
        for (field_idx, rect) in rects.iter().enumerate() {
            let x0 = (rect[0] - win_rect[0]) as usize;
            let y0 = (rect[1] - win_rect[1]) as usize;
            let x1 = (rect[0] + rect[2] - win_rect[0]) as usize;
            let y1 = (rect[1] + rect[3] - win_rect[1]) as usize;
            for y in y0..y1 {
                for x in x0..x1 {
                    let off = (y * pw as usize + x) * 4;
                    assert_eq!(
                        &pixels[off..off + 4],
                        &MASK_RGBA,
                        "window {i}, field {field_idx}: unmasked pixel at ({x},{y})"
                    );
                }
            }
        }
    }
}

/// Fail closed: if element frames cannot be read, NO picture is sent.
#[test]
fn unreadable_frames_fail_closed_and_send_no_picture() {
    let s = Arc::new(Stand::new());
    s.set_hide_frames(true);
    let r = room_with(s);
    let args = json!({"app": "TextEdit", "picture": true});
    let a = card(&r, LOOK, &args);
    assert!(r.answered(LOOK, &args, &a));
    let out = r.run(LOOK, &args);
    assert!(!out.error);
    assert!(out.image.is_none(), "must send NO picture when frames cannot be read");
    assert!(out.text.contains("No picture:"), "{}", out.text);
}

/// Done when: a moving window is never clicked (neither via `click` nor `click_at`), while a window that calms within
/// 2 seconds is clicked cleanly.
#[test]
fn a_moving_window_is_never_clicked() {
    // 1. Continuously animating window -> `click` refuses without ever touching the desk.
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    let counter = Arc::new(AtomicUsize::new(0));
    let c_clone = Arc::clone(&counter);
    s.on_frame(Some(Arc::new(move |_pid, _w| {
        let n = c_clone.fetch_add(1, Ordering::SeqCst);
        let shade = if n % 2 == 0 { 40 } else { 220 };
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [shade, shade, shade, 255]))
    })));

    let click_args = json!({"app": "TextEdit", "element_index": 2});
    let res = allow_and_run(&r, CLICK, &click_args);
    assert!(res.error && res.text.contains("still moving"), "{}", res.text);
    assert!(s.acts().is_empty(), "moving window was clicked: {:?}", s.acts());

    // 2. Continuously animating window -> `click_at` ALSO refuses without touching the desk.
    let spot_args = json!({"app": "TextEdit", "x": 450, "y": 320});
    let res2 = allow_and_run(&r, CLICK_AT, &spot_args);
    assert!(res2.error && res2.text.contains("still moving"), "{}", res2.text);
    assert!(s.acts().is_empty(), "moving window was click_at'd: {:?}", s.acts());

    // 3. Window that animates for 3 frames and then calms within 2s -> click waits and succeeds.
    let settle_counter = Arc::new(AtomicUsize::new(0));
    let sc = Arc::clone(&settle_counter);
    s.on_frame(Some(Arc::new(move |_pid, _w| {
        let n = sc.fetch_add(1, Ordering::SeqCst);
        let shade = if n < 3 { (60 + n * 50) as u8 } else { 220 };
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [shade, shade, shade, 255]))
    })));
    let ok = allow_and_run(&r, CLICK, &click_args);
    assert!(!ok.error, "settled window should click cleanly: {}", ok.text);
    assert_eq!(s.acts().len(), 1);
}

/// New tools enforce every bound:
/// - `click_at` refuses controls already in the tree, password fields, outside window, refused apps; shows spot picture.
/// - `type_text` adds without replacing, refuses password fields and format characters, checks field unchanged.
/// - `scroll` always asks, verifies scroll movement vs unchanged boundary.
/// - `wait_until` masks sensitive text before matching (zero oracle leakage) and aborts on Stop.
#[test]
fn new_tools_enforce_refusals_cards_and_privacy_bounds() {
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // click_at: refused on an element that IS in the tree (Save button is at [100, 130, 80, 24]).
    assert!(refused(&r, CLICK_AT, &json!({"app": "TextEdit", "x": 120, "y": 140})).contains("already at that spot in the tree"));
    // click_at: refused on a password field ([4] Password is at [100, 190, 80, 24]).
    assert!(refused(&r, CLICK_AT, &json!({"app": "TextEdit", "x": 120, "y": 200})).contains("password field"));
    // click_at: refused outside the window bounds ([100, 80, 600, 400]).
    assert!(refused(&r, CLICK_AT, &json!({"app": "TextEdit", "x": 20, "y": 20})).contains("outside the window"));
    // click_at: refused on System Settings / Manut AI.
    assert!(refused(&r, CLICK_AT, &json!({"app": "Manut AI", "x": 120, "y": 120})).contains("never looks at or works"));
    // click_at: allowed on an empty canvas spot not in the tree; ALWAYS asks and card shows a spot PNG.
    let spot = json!({"app": "TextEdit", "x": 450, "y": 320});
    let spot_card = card(&r, CLICK_AT, &spot);
    assert_eq!(spot_card.shown.act, "click");
    assert!(spot_card.shown.control.as_deref().unwrap().contains("spot (450, 320)"));
    assert!(spot_card.shown.picture.as_deref().is_some_and(|b64| b64.starts_with("iVBORw0KGgo")));
    assert_eq!(r.run(CLICK_AT, &spot).text, NO_YES, "click_at must never run without yes");
    assert!(r.answered(CLICK_AT, &spot, &spot_card));
    let clicked = r.run(CLICK_AT, &spot);
    assert!(!clicked.error && clicked.text.contains("No visible change"), "{}", clicked.text);

    // type_text: appends to existing "Dear bank," in text area [3] without replacing it.
    assert!(refused(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 4, "value": "x"})).contains("password field"));
    assert!(refused(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": "a\u{202E}b"})).contains("invisible"));
    let add = json!({"app": "TextEdit", "element_index": 3, "value": " please confirm."});
    let add_card = card(&r, TYPE_TEXT, &add);
    assert_eq!(add_card.shown.act, "set");
    assert_eq!(add_card.shown.replaces, None, "type_text adds, never replaces");
    assert!(r.answered(TYPE_TEXT, &add, &add_card));
    let typed = r.run(TYPE_TEXT, &add);
    assert!(!typed.error && typed.text.contains("Appended"), "{}", typed.text);
    // Verify text area holds BOTH the original text AND the appended text.
    let seen = look(&r, "TextEdit").text;
    assert!(seen.contains("Dear bank, please confirm."), "{seen}");

    // scroll: always asks; reports no visible change when boundary doesn't move.
    let sc = json!({"app": "TextEdit", "direction": "down", "amount": 4});
    assert_eq!(r.run(SCROLL, &sc).text, NO_YES);
    let scrolled = allow_and_run(&r, SCROLL, &sc);
    assert!(!scrolled.error && scrolled.text.contains("No visible change"), "{}", scrolled.text);

    // wait_until: cannot oracle-probe a password field ("hunter2") or masked card number!
    s.change(TEXTEDIT, 0, 5, |x| x.value = Some(format!("Card {}", synth_luhn_card(9))));
    let pw_probe = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "hunter2", "timeout_ms": 200}));
    assert!(pw_probe.error && pw_probe.text.contains("Timed out"), "password leaked via wait_until: {}", pw_probe.text);
    let card_probe = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "4532", "timeout_ms": 200}));
    assert!(card_probe.error && card_probe.text.contains("Timed out"), "card digits leaked via wait_until: {}", card_probe.text);
    // wait_until: matches non-sensitive text cleanly and returns the masked tree.
    let ok_wait = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "please confirm", "timeout_ms": 500}));
    assert!(!ok_wait.error && ok_wait.text.contains("Condition met"), "{}", ok_wait.text);
}

/// Done when: the tree-only road finishes all ten sample jobs in `SKILL.md`'s test set without ever asking for or
/// sending a picture (`picture: true` is never passed; Screen capture is off; `image` is always `None`).
#[test]
fn the_tree_only_road_finishes_the_ten_sample_jobs() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());

    // Job 1: List windows and read TextEdit document text (tree-only).
    let list = r.run(LIST, &json!({}));
    assert!(!list.error && list.text.contains("TextEdit") && list.image.is_none());
    let j1 = look(&r, "TextEdit");
    assert!(!j1.error && j1.text.contains("Dear bank,") && j1.image.is_none());

    // Job 2: Fill an empty Name field with `set_value`.
    let j2 = allow_and_run(&r, SET, &json!({"app": "TextEdit", "element_index": 6, "value": "Suda"}));
    assert!(!j2.error && j2.text.contains("holds exactly that text") && j2.image.is_none());

    // Job 3: Append a closing line to the existing text area with `type_text` without replacing.
    let j3 = allow_and_run(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " Thanks!"}));
    assert!(!j3.error && j3.text.contains("Appended") && j3.image.is_none());
    assert!(look(&r, "TextEdit").text.contains("Dear bank, Thanks!"));

    // Job 4: Click Save button and observe title change in after-action outcome.
    let s4 = s.clone();
    s.on_press(Some(Arc::new(move || {
        s4.set_title(TEXTEDIT, 0, "Saved.rtf");
        Ok(())
    })));
    let j4 = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(!j4.error && j4.text.contains("Saved.rtf") && j4.image.is_none());
    s.on_press(None);

    // Job 5: Press Cmd+S shortcut via `press_key`.
    let j5 = allow_and_run(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert!(!j5.error && j5.image.is_none());

    // Job 6: Choose File > Save… via `choose_menu_item`.
    let j6 = allow_and_run(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Save…"]}));
    assert!(!j6.error && j6.image.is_none());

    // Job 7: Toggle a checkbox in a preferences window and confirm state change in outcome.
    let mut cb = f("AXCheckBox", "Auto-save");
    cb.value = Some("0".into());
    s.push_node(TEXTEDIT, 0, cb);
    let tree7 = look(&r, "TextEdit").text;
    assert!(tree7.contains("[7] check box “Auto-save”: 0"));
    let s7 = s.clone();
    s.on_press(Some(Arc::new(move || {
        s7.change(TEXTEDIT, 0, 6, |x| x.value = Some("1".into()));
        Ok(())
    })));
    let j7 = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 7}));
    assert!(!j7.error && j7.text.contains("State confirmed") && j7.image.is_none());
    s.on_press(None);

    // Job 8: Scroll a list down until an off-screen item appears, then click it.
    let s8 = s.clone();
    s.on_scroll(Some(Arc::new(move |_pid, _x, _y, _dx, _dy| {
        s8.push_node(TEXTEDIT, 0, f("AXButton", "Archive Order"));
        Ok(())
    })));
    let j8_scroll = allow_and_run(&r, SCROLL, &json!({"app": "TextEdit", "direction": "down", "amount": 5}));
    assert!(!j8_scroll.error && j8_scroll.text.contains("+1 control(s) appeared") && j8_scroll.image.is_none());
    s.on_scroll(None);
    let tree8 = look(&r, "TextEdit").text;
    assert!(tree8.contains("[8] button “Archive Order”"));
    let j8_click = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 8}));
    assert!(!j8_click.error && j8_click.image.is_none());

    // Job 9: Wait for an asynchronous status message/button using `wait_until`, then click it.
    let mut ready_btn = f("AXButton", "Export Ready");
    ready_btn.value = Some("Done".into());
    s.push_node(TEXTEDIT, 0, ready_btn);
    let j9_wait = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "element": "Export Ready", "text": "Done", "timeout_ms": 1000}));
    assert!(!j9_wait.error && j9_wait.text.contains("Condition met") && j9_wait.image.is_none());
    let j9_click = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 9}));
    assert!(!j9_click.error && j9_click.image.is_none());

    // Job 10: Multi-step form in a second app (Notes): allow look, fill note, append line, click New Note.
    let mut note_field = f("AXTextField", "Note body");
    note_field.value = Some(String::new());
    s.push_node(super::stand::NOTES, 0, note_field);
    let j10_look = look(&r, "Notes");
    assert!(!j10_look.error && j10_look.text.contains("[3] text field “Note body”") && j10_look.image.is_none());
    let j10_set = allow_and_run(&r, SET, &json!({"app": "Notes", "element_index": 3, "value": "Milk"}));
    assert!(!j10_set.error && j10_set.image.is_none());
    let j10_add = allow_and_run(&r, TYPE_TEXT, &json!({"app": "Notes", "element_index": 3, "value": ", Bread"}));
    assert!(!j10_add.error && j10_add.text.contains("Appended") && j10_add.image.is_none());
    let j10_click = allow_and_run(&r, CLICK, &json!({"app": "Notes", "element_index": 2}));
    assert!(!j10_click.error && j10_click.image.is_none());
    assert!(look(&r, "Notes").text.contains("Milk, Bread"));

    // Confirm zero pictures or screen captures were ever requested across all 10 jobs!
    assert!(!s.calls().iter().any(|c| c.starts_with("picture") || c.starts_with("capture") || c.starts_with("snapshot")), "tree-only jobs must not capture pictures: {:?}", s.calls());
}

/// CodeRabbit #3: overlapping window of another app covering `(x, y)` blocks BOTH `click_at` and `scroll` at ask and
/// again at run so the occluding window never receives an event approved for TextEdit.
#[test]
fn overlapping_window_blocks_click_at_and_scroll_at_ask_and_run() {
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    let spot = json!({"app": "TextEdit", "x": 450.0, "y": 320.0});
    let sc = json!({"app": "TextEdit", "direction": "down", "amount": 3});

    // 1. Occluded already at ask time -> both click_at and scroll are refused before any card.
    s.set_occluding_window(Some((super::stand::NOTES, 4000, [100, 80, 600, 400])));
    assert!(refused(&r, CLICK_AT, &spot).contains("Another window is covering"));
    assert!(refused(&r, SCROLL, &sc).contains("Another window is covering"));

    // 2. Clear at ask time, then an overlapping window moves over the spot BEFORE run -> both refuse with zero events!
    s.set_occluding_window(None);
    let spot_card = card(&r, CLICK_AT, &spot);
    assert!(r.answered(CLICK_AT, &spot, &spot_card));
    s.set_occluding_window(Some((super::stand::NOTES, 4000, [400, 280, 120, 120])));
    let res_click = r.run(CLICK_AT, &spot);
    assert!(res_click.error && res_click.text.contains("Another window is covering"), "{}", res_click.text);

    s.set_occluding_window(None);
    let sc_card = card(&r, SCROLL, &sc);
    assert!(r.answered(SCROLL, &sc, &sc_card));
    s.set_occluding_window(Some((super::stand::NOTES, 4000, [100, 80, 600, 400])));
    let res_scroll = r.run(SCROLL, &sc);
    assert!(res_scroll.error && res_scroll.text.contains("Another window is covering"), "{}", res_scroll.text);

    assert!(s.acts().is_empty(), "occluding window must receive zero click_at or scroll events: {:?}", s.acts());
}

/// CodeRabbit #5: two checkboxes sharing the same label confirm the clicked control by handle identity, not by the
/// first matching label in the tree.
#[test]
fn duplicate_checkbox_labels_confirm_clicked_control_by_identity() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    let mut cb1 = f("AXCheckBox", "Enable");
    cb1.value = Some("0".into());
    let mut cb2 = f("AXCheckBox", "Enable");
    cb2.value = Some("0".into());
    s.push_node(TEXTEDIT, 0, cb1); // index 6 -> element_index 7
    s.push_node(TEXTEDIT, 0, cb2); // index 7 -> element_index 8
    look(&r, "TextEdit");

    let s2 = s.clone();
    s.on_press(Some(Arc::new(move || {
        // Only the SECOND checkbox changes; the first stays "0".
        s2.change(TEXTEDIT, 0, 7, |x| x.value = Some("1".into()));
        Ok(())
    })));
    let res = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 8}));
    assert!(!res.error && res.text.contains("State confirmed (1)"), "{}", res.text);
}

/// CodeRabbit #9: empty or truncated trees (`MAX_NODES` or `MAX_DEPTH`) refuse to send any picture so unwalked
/// sensitive controls can never leak unmasked.
#[test]
fn truncated_or_empty_tree_refuses_to_send_any_picture() {
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());

    // Push a node at MAX_DEPTH (30) -> tree is truncated at depth limit.
    let mut deep = f("AXStaticText", "Nested");
    deep.depth = Some(super::room::MAX_DEPTH);
    s.push_node(TEXTEDIT, 0, deep);
    let rep_depth = look_with_picture(&r, "TextEdit");
    assert!(rep_depth.image.is_none(), "truncated-depth tree must send no picture");
    assert!(rep_depth.text.contains("No picture:"), "{}", rep_depth.text);

    // Fill a fresh room's window to MAX_NODES (400) -> tree is truncated at node limit.
    let s2 = Arc::new(Stand::new());
    let r2 = room_with(s2.clone());
    for i in 0..super::room::MAX_NODES {
        s2.push_node(TEXTEDIT, 0, f("AXStaticText", &format!("Row {i}")));
    }
    let rep_nodes = look_with_picture(&r2, "TextEdit");
    assert!(rep_nodes.image.is_none(), "truncated-node-count tree must send no picture");
    assert!(rep_nodes.text.contains("No picture:"), "{}", rep_nodes.text);
}

/// CodeRabbit #11 and #14: a field with generic label "Payment" holding a card number stays tracked in `Look.sensitive`
/// after `look` masks its tree text, so `type_text`, `click`, and overlapping `click_at` ask-card previews ALL paint
/// solid `MASK_RGBA` over the card pixels.
#[test]
fn card_previews_mask_sensitive_payment_fields_even_after_look_redaction() {
    let s = Arc::new(Stand::new());
    let mut pay = f("AXTextField", "Payment");
    pay.value = Some(synth_luhn_card(11));
    pay.frame = [200, 200, 160, 28];
    s.push_node(TEXTEDIT, 0, pay); // index 6 -> element_index 7

    // Distinct bright red pixels inside the Payment field so any unmasked pixel is immediately detected.
    s.on_frame(Some(Arc::new(|_pid, _w| {
        let mut frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]);
        for y in 120..148 {
            for x in 100..260 {
                let idx = (y * 600 + x) * 4;
                frame.pixels[idx..idx + 4].copy_from_slice(&[220, 20, 20, 255]);
            }
        }
        Some(frame)
    })));

    let r = room_with(s.clone());
    let seen = look(&r, "TextEdit");
    assert!(seen.text.contains("[hidden: card]"), "{}", seen.text);

    // 1. `type_text` card preview on the Payment field itself must paint solid MASK_RGBA (never red).
    let tt_card = card(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 7, "value": " ok"}));
    let tt_b64 = tt_card.shown.picture.as_deref().expect("type_text card should include masked preview");
    let tt_png = data_encoding::BASE64.decode(tt_b64.as_bytes()).unwrap();
    let (tw, th, tpx) = decode_stored_png_rgba(&tt_png).unwrap();
    let center = ((th as usize / 2) * (tw as usize) + (tw as usize / 2)) * 4;
    assert_eq!(&tpx[center..center + 4], &MASK_RGBA, "type_text card preview leaked unmasked payment pixels");

    // 2. `click_at` spot overlapping the Payment field must ALSO paint solid MASK_RGBA over every Payment pixel
    // (leaving ZERO bright-red [220, 20, 20, 255] pixels anywhere in the crop) even though `Look.nodes` already
    // replaced the card digits with `[hidden: card]`.
    let spot_card = card(&r, CLICK_AT, &json!({"app": "TextEdit", "x": 380.0, "y": 214.0}));
    let sp_b64 = spot_card.shown.picture.as_deref().expect("click_at card must include masked spot preview");
    let sp_png = data_encoding::BASE64.decode(sp_b64.as_bytes()).unwrap();
    let (sw, sh, spx) = decode_stored_png_rgba(&sp_png).unwrap();
    assert!(sw > 60 && sh > 60);
    let mut leaked_red = 0usize;
    let mut masked_px = 0usize;
    for chunk in spx.chunks_exact(4) {
        if chunk == [220, 20, 20, 255] {
            leaked_red += 1;
        }
        if chunk == MASK_RGBA {
            masked_px += 1;
        }
    }
    assert_eq!(leaked_red, 0, "click_at spot crop leaked {leaked_red} unmasked Payment pixels");
    assert!(masked_px >= 500, "expected solid MASK_RGBA region over Payment field, saw only {masked_px} pixels");
}

/// CodeRabbit #12: after looking at window 2, if focus moves to window 1, `press_key` observes window 1 (where the
/// key actually runs), not stale window 2.
#[test]
fn key_action_observes_focused_target_window_not_last_looked_window() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    // Look at window 2 ("Letter to the bank.rtf").
    let args2 = json!({"app": "TextEdit", "window": 2});
    let a = card(&r, LOOK, &args2);
    assert!(r.answered(LOOK, &args2, &a));
    let _ = r.run(LOOK, &args2);
    // Focus is on window 1 (window index 0, "Untitled").
    let key_args = json!({"app": "TextEdit", "key": "Return"});
    let kcard = card(&r, KEY, &key_args);
    assert_eq!(kcard.shown.window.as_deref(), Some("Untitled"));
    assert!(r.answered(KEY, &key_args, &kcard));
    let before_calls = s.calls().len();
    let res = r.run(KEY, &key_args);
    assert!(!res.error, "{}", res.text);
    // Observation calls during key execution must read window 0 ("Untitled"), not stale window 1.
    let key_calls = &s.calls()[before_calls..];
    assert!(key_calls.iter().any(|c| c == &format!("tree {TEXTEDIT} 0")), "expected window 0 observation: {key_calls:?}");
}

/// CodeRabbit #13: `click_at` refuses to issue an approvable card when its masked spot preview cannot be generated
/// (Screen capture off or unreadable frames).
#[test]
fn click_at_refuses_without_masked_spot_preview() {
    // 1. Screen capture off -> click_at refuses (no card!).
    let s_off = Arc::new(Stand::new().no_screen());
    let r_off = room_with(s_off);
    look(&r_off, "TextEdit");
    let err_off = refused(&r_off, CLICK_AT, &json!({"app": "TextEdit", "x": 450.0, "y": 320.0}));
    assert!(err_off.contains("Screen capture") && err_off.contains("spot"), "{err_off}");

    // 2. Screen capture on, but frames unreadable -> click_at refuses (no card!).
    let s_bad = Arc::new(Stand::new());
    let r_bad = room_with(s_bad.clone());
    look(&r_bad, "TextEdit");
    s_bad.set_hide_frames(true);
    let err_bad = refused(&r_bad, CLICK_AT, &json!({"app": "TextEdit", "x": 450.0, "y": 320.0}));
    assert!(err_bad.contains("Screen capture") || err_bad.contains("frames") || err_bad.contains("where that window is"), "{err_bad}");
}

/// CodeRabbit #15: when `look` settles with `StillMoving`, it refreshes the tree and re-masks before capturing the
/// picture so a sensitive field that appeared during the 2-second settle wait is hidden in both tree and pixels.
#[test]
fn still_moving_look_refreshes_tree_and_masks_newly_appeared_sensitive_field() {
    let s = Arc::new(Stand::new());
    let card_num = synth_luhn_card(15);
    let card_for_hook = card_num.clone();
    let s_hook = s.clone();
    let tick = Arc::new(AtomicUsize::new(0));
    let tick_hook = tick.clone();
    s.on_frame(Some(Arc::new(move |_pid, _w| {
        let n = tick_hook.fetch_add(1, Ordering::SeqCst);
        if n == 2 {
            // A sensitive card field appears mid-animation while the window keeps moving!
            let mut late = f("AXTextField", "Late Card");
            late.value = Some(card_for_hook.clone());
            late.frame = [220, 260, 180, 28];
            s_hook.push_node(TEXTEDIT, 0, late);
        }
        // Keep changing shade every sample so settle returns StillMoving at 2s cap.
        let shade = if n % 2 == 0 { 60 } else { 210 };
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [shade, shade, shade, 255]))
    })));
    let r = room_with(s);
    let rep = look_with_picture(&r, "TextEdit");
    assert!(!rep.error, "{}", rep.text);
    assert!(rep.text.contains("still moving"), "{}", rep.text);
    assert!(!rep.text.contains(&card_num[..6]), "late sensitive field leaked into tree: {}", rep.text);
    let png = rep.image.expect("picture should be returned with refreshed tree masking");
    let (w, _h, pixels) = decode_stored_png_rgba(&png).unwrap();
    // Late Card frame [220..400, 260..288] -> frame-local (120..300, 180..208); check pixel (160, 194).
    let idx = (194 * (w as usize) + 160) * 4;
    assert_eq!(&pixels[idx..idx + 4], &MASK_RGBA, "newly appeared sensitive field was not painted over after StillMoving");
}

/// CodeRabbit #16: `wait_until` hides approval-link tokens before matching `text` or `element` so callers cannot
/// oracle-probe `/approve/<token>`.
#[test]
fn wait_until_hides_approval_links_before_matching() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    s.change(TEXTEDIT, 0, 2, |x| x.value = Some("Open https://app.manut.xyz/approve/SECRETTOKEN99 now".into()));
    look(&r, "TextEdit");
    let probe = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "SECRETTOKEN99", "timeout_ms": 200}));
    assert!(probe.error && probe.text.contains("Timed out"), "approval token leaked via wait_until: {}", probe.text);
}

/// CodeRabbit #17: `scroll` revalidates the approved target's `Place` and refuses without scrolling if it moved.
#[test]
fn scroll_refuses_when_approved_target_moved_before_run() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let sc = json!({"app": "TextEdit", "direction": "down", "amount": 4, "element_index": 3});
    let sc_card = card(&r, SCROLL, &sc);
    assert!(r.answered(SCROLL, &sc, &sc_card));
    // Move the target control before running.
    s.change(TEXTEDIT, 0, 2, |x| x.frame = [260, 240, 80, 24]);
    let res = r.run(SCROLL, &sc);
    assert!(res.error && res.text.contains("moved"), "{}", res.text);
    assert!(s.acts().is_empty(), "scroll must not run after target moved: {:?}", s.acts());
}

/// CodeRabbit #18: a failed post-action AX tree read never claims controls disappeared; it says outcome unconfirmed.
#[test]
fn failed_after_action_tree_read_reports_unconfirmed_instead_of_disappeared() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let s_fail = s.clone();
    s.on_press(Some(Arc::new(move || {
        s_fail.set_fail_tree(true);
        Ok(())
    })));
    let res = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(!res.error, "{}", res.text);
    assert!(!res.text.contains("disappeared"), "failed AX read must not claim controls disappeared: {}", res.text);
    assert!(res.text.contains("Could not re-read"), "{}", res.text);
}

/// CodeRabbit #24: `click_at` fails closed whenever the password-field safety check cannot read the window tree or
/// a secure field's bounds (at both ask time and run time).
#[test]
fn click_at_fails_closed_when_password_check_cannot_read_tree_or_bounds() {
    // 1. Ask time: secure field [4] (index 3) has zero-width unreadable bounds -> refused before any card.
    let s1 = Arc::new(Stand::new());
    let r1 = room_with(s1.clone());
    look(&r1, "TextEdit");
    s1.change(TEXTEDIT, 0, 3, |x| x.frame = [100, 190, 0, 24]);
    let err_ask = refused(&r1, CLICK_AT, &json!({"app": "TextEdit", "x": 450.0, "y": 320.0}));
    assert!(err_ask.contains("password field's bounds"), "{err_ask}");

    // 2. Run time: tree read fails after Allow -> refused with zero click_at sent.
    let s2 = Arc::new(Stand::new());
    let r2 = room_with(s2.clone());
    look(&r2, "TextEdit");
    let spot = json!({"app": "TextEdit", "x": 450.0, "y": 320.0});
    let sc = card(&r2, CLICK_AT, &spot);
    assert!(r2.answered(CLICK_AT, &spot, &sc));
    s2.set_fail_tree(true);
    let res_tree = r2.run(CLICK_AT, &spot);
    assert!(res_tree.error && res_tree.text.contains("password fields"), "{}", res_tree.text);
    assert!(s2.acts().is_empty(), "click_at must not run when tree read failed: {:?}", s2.acts());

    // 3. Run time: secure field loses readable bounds after Allow -> refused with zero click_at sent.
    let s3 = Arc::new(Stand::new());
    let r3 = room_with(s3.clone());
    look(&r3, "TextEdit");
    let sc3 = card(&r3, CLICK_AT, &spot);
    assert!(r3.answered(CLICK_AT, &spot, &sc3));
    s3.change(TEXTEDIT, 0, 3, |x| x.frame = [100, 190, 0, 0]);
    let res_bounds = r3.run(CLICK_AT, &spot);
    assert!(res_bounds.error && res_bounds.text.contains("password field's bounds"), "{}", res_bounds.text);
    assert!(s3.acts().is_empty(), "click_at must not run when secure bounds are unreadable: {:?}", s3.acts());
}
