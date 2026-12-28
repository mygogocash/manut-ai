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
#[cfg(target_os = "macos")]
use std::time::Duration;

use serde_json::{json, Value};

use super::capture::{decode_stored_png_rgba, RgbaFrame};
use super::privacy::MASK_RGBA;
use super::room::{Ask, Decision, Desk, Handle, Reply, Room, CLICK, CLICK_AT, KEY, LIST, LOOK, MENU, NO_YES, SCROLL, SET, TYPE_TEXT, WAIT_UNTIL};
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

/// Converts ASCII digits to Thai numerals (`๐-๙`) for synthetic Thai-numeral privacy tests.
fn to_thai_digits(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_ascii_digit() { char::from_u32(0x0E50 + (c as u32 - b'0' as u32)).unwrap() } else { c })
        .collect()
}

/// Extracts all digits from `s` (normalizing Thai and fullwidth digits to ASCII `0-9`) for non-tautological leak checks.
fn all_digits_ascii(s: &str) -> String {
    s.chars()
        .filter_map(|c| {
            if c.is_ascii_digit() {
                Some(c)
            } else if ('\u{0E50}'..='\u{0E59}').contains(&c) {
                Some((b'0' + (c as u32 - 0x0E50) as u8) as char)
            } else if ('\u{FF10}'..='\u{FF19}').contains(&c) {
                Some((b'0' + (c as u32 - 0xFF10) as u8) as char)
            } else {
                None
            }
        })
        .collect()
}

/// Done when: 50 made-up windows with card, bank account, national ID, phone, and password fields (half unlabeled,
/// including Thai-text-adjacent and Thai-numeral formats) leave NO digit readable in either the accessibility tree OR
/// the decoded PNG picture pixels.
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

        // Half the windows are completely unlabeled (exercising standalone regex/checksum detectors, Thai-adjacent text,
        // and Thai numerals); the other half exercise English and Thai labeled patterns.
        let (c_val, id_val, bank_val, phone_val) = if i % 6 == 0 {
            (
                format!("โอนเงิน{card_fmt}"),
                format!("เลข{id_fmt}"),
                format!("บัญชี{bank_fmt}"),
                format!("ติดต่อ{phone_fmt}ค่ะ"),
            )
        } else if i % 6 == 2 {
            (
                card_fmt.clone(),
                to_thai_digits(&id_fmt),
                bank_fmt.clone(),
                to_thai_digits(&phone_fmt),
            )
        } else if i % 2 == 0 {
            (card_fmt.clone(), id_fmt.clone(), bank_fmt.clone(), phone_fmt.clone())
        } else {
            (
                format!("Card: {card_fmt}"),
                format!("National ID {id_fmt}"),
                format!("Bank {bank_fmt}"),
                format!("Phone {phone_fmt}"),
            )
        };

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

        let mut c_node = f("AXTextField", if i % 2 == 0 { "Field A" } else { "Payment" });
        c_node.value = Some(c_val);
        c_node.frame = rects[0];
        c_node.path = vec![0];

        let mut id_node = f("AXStaticText", if i % 2 == 0 { "Field B" } else { "Identity" });
        id_node.value = Some(id_val);
        id_node.frame = rects[1];
        id_node.path = vec![1];

        let mut bank_node = f("AXTextField", if i % 2 == 0 { "Field C" } else { "Account" });
        bank_node.value = Some(bank_val);
        bank_node.frame = rects[2];
        bank_node.path = vec![2];

        let mut phone_node = f("AXStaticText", if i % 2 == 0 { "Field D" } else { "Contact" });
        phone_node.value = Some(phone_val);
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

        // 1. Tree text: non-tautological check on EVERY control line `[2]..[7]` (after stripping its leading `[n] `
        //    index). Because none of the safe labels contain digits, ZERO ASCII, Thai, or fullwidth digits may survive
        //    anywhere on lines `[2]..[7]`, proving all 50 cards, IDs, bank accounts, phones, and passwords were masked.
        for line in out.text.lines().skip(2) {
            let body = line.split_once("] ").map_or(line, |(_, rest)| rest);
            let leaked = all_digits_ascii(body);
            assert!(
                leaked.is_empty(),
                "window {i}: sensitive digit(s) {leaked:?} leaked on line {line:?} (card={card_fmt}, id={id_fmt}, bank={bank_fmt}, phone={phone_fmt})"
            );
        }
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
    assert_eq!(add_card.shown.act, "append");
    assert!(add_card.shown.title().starts_with("Add to the end of"));
    assert_eq!(add_card.shown.replaces, None, "type_text adds, never replaces");
    assert!(r.answered(TYPE_TEXT, &add, &add_card));
    let typed = r.run(TYPE_TEXT, &add);
    assert!(!typed.error && typed.text.contains("Appended"), "{}", typed.text);
    // Verify text area holds BOTH the original text AND the appended text.
    let seen = look(&r, "TextEdit").text;
    assert!(seen.contains("Dear bank, please confirm."), "{seen}");
    // type_text: refuses without typing if the field changed between yes and run.
    let add_stale = json!({"app": "TextEdit", "element_index": 3, "value": " extra"});
    let stale_card = card(&r, TYPE_TEXT, &add_stale);
    assert!(r.answered(TYPE_TEXT, &add_stale, &stale_card));
    let acts_before_stale = s.acts().len();
    s.change(TEXTEDIT, 0, 2, |x| x.value = Some("Changed externally".into()));
    let stale_res = r.run(TYPE_TEXT, &add_stale);
    assert!(stale_res.error && stale_res.text.contains("holds other text"), "{}", stale_res.text);
    assert_eq!(s.acts().len(), acts_before_stale, "type_text must not write after field changed");
    s.change(TEXTEDIT, 0, 2, |x| x.value = Some("Dear bank, please confirm.".into()));

    // scroll: always asks; reports no visible change when boundary doesn't move, and reports movement when pixels shift up.
    let sc = json!({"app": "TextEdit", "direction": "down", "amount": 4});
    assert_eq!(r.run(SCROLL, &sc).text, NO_YES);
    let scrolled = allow_and_run(&r, SCROLL, &sc);
    assert!(!scrolled.error && scrolled.text.contains("No visible change"), "{}", scrolled.text);

    // Shifted RGBA textured rows before vs after scroll down: content moves upward in frame -> confirms scroll movement.
    let shifted = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let shifted_f = shifted.clone();
    s.on_frame(Some(Arc::new(move |_pid, _w| {
        let shift_y = if shifted_f.load(Ordering::SeqCst) { 40usize } else { 0 };
        let mut frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]);
        for y in 0..400usize {
            let src_y = (y + shift_y) as u32;
            let mut z = src_y.wrapping_add(0x9E37_79B9);
            z = (z ^ (z >> 16)).wrapping_mul(0x85EB_CA6B);
            z = (z ^ (z >> 13)).wrapping_mul(0xC2B2_AE35);
            let row_hash = z ^ (z >> 16);
            for x in 0..600usize {
                let v = if ((row_hash >> (x % 24)) & 1) == 1 { 30u8 } else { 235u8 };
                let idx = (y * 600 + x) * 4;
                frame.pixels[idx..idx + 4].copy_from_slice(&[v, v, v, 255]);
            }
        }
        Some(frame)
    })));
    let shifted_s = shifted.clone();
    s.on_scroll(Some(Arc::new(move |_pid, _x, _y, _dx, _dy| {
        shifted_s.store(true, Ordering::SeqCst);
        Ok(())
    })));
    let moved_scroll = allow_and_run(&r, SCROLL, &sc);
    assert!(!moved_scroll.error && moved_scroll.text.contains("moved in the requested direction"), "{}", moved_scroll.text);
    s.on_frame(None);
    s.on_scroll(None);

    // wait_until: cannot oracle-probe a password field ("hunter2") or masked card number!
    s.change(TEXTEDIT, 0, 5, |x| x.value = Some(format!("Card {}", synth_luhn_card(9))));
    let pw_probe = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "hunter2", "timeout_ms": 200}));
    assert!(pw_probe.error && pw_probe.text.contains("Timed out"), "password leaked via wait_until: {}", pw_probe.text);
    let card_probe = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "4532", "timeout_ms": 200}));
    assert!(card_probe.error && card_probe.text.contains("Timed out"), "card digits leaked via wait_until: {}", card_probe.text);
    // wait_until: polls across multiple iterations until delayed content appears, then returns the masked tree.
    let polls = Arc::new(AtomicUsize::new(0));
    let polls_h = polls.clone();
    let s_poll = s.clone();
    s.on_tree(Some(Arc::new(move |_pid, _w| {
        if polls_h.fetch_add(1, Ordering::SeqCst) == 2 {
            s_poll.push_node(TEXTEDIT, 0, f("AXStaticText", "Async Ready"));
        }
    })));
    let ok_wait = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Async Ready", "timeout_ms": 1000}));
    s.on_tree(None);
    assert!(!ok_wait.error && ok_wait.text.contains("Condition met"), "{}", ok_wait.text);
    assert!(polls.load(Ordering::SeqCst) >= 3, "wait_until must poll across iterations, saw {}", polls.load(Ordering::SeqCst));

    // wait_until: aborts immediately when Stop fires mid-poll.
    let r_stop = Arc::new(room_with(s.clone()));
    look(&r_stop, "TextEdit");
    let stop_polls = Arc::new(AtomicUsize::new(0));
    let sp_h = stop_polls.clone();
    let r_stop_h = r_stop.clone();
    s.on_tree(Some(Arc::new(move |_pid, _w| {
        if sp_h.fetch_add(1, Ordering::SeqCst) == 1 {
            r_stop_h.stop();
        }
    })));
    let stopped_wait = r_stop.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Never Appears", "timeout_ms": 1000}));
    s.on_tree(None);
    assert!(stopped_wait.error && stopped_wait.text.contains("stopped by the person"), "{}", stopped_wait.text);
}

/// Done when: the tree-only road finishes all ten sample jobs in `SKILL.md:107-116` 1-to-1 without ever asking for or
/// sending a picture (`picture: true` is never passed; Screen capture is off; `image` is always `None`).
#[test]
fn the_tree_only_road_finishes_the_ten_sample_jobs() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());

    // Job 1: Read a TextEdit document and report its title and body.
    let list = r.run(LIST, &json!({}));
    assert!(!list.error && list.text.contains("TextEdit") && list.image.is_none());
    let j1 = look(&r, "TextEdit");
    assert!(!j1.error && j1.text.contains("Untitled") && j1.text.contains("Dear bank,") && j1.image.is_none());

    // Job 2: Fill an empty form field with `set_value` and submit via `click`.
    let j2_set = allow_and_run(&r, SET, &json!({"app": "TextEdit", "element_index": 6, "value": "Suda"}));
    assert!(!j2_set.error && j2_set.text.contains("holds exactly that text") && j2_set.image.is_none());
    let s2 = s.clone();
    s.on_press(Some(Arc::new(move || {
        s2.set_title(TEXTEDIT, 0, "Submitted.rtf");
        Ok(())
    })));
    let j2_click = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(!j2_click.error && j2_click.text.contains("Submitted.rtf") && j2_click.image.is_none());
    s.on_press(None);

    // Job 3: Append a note to an existing field with `type_text` without losing prior text.
    let j3 = allow_and_run(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " Thanks!"}));
    assert!(!j3.error && j3.text.contains("Appended") && j3.image.is_none());
    assert!(look(&r, "TextEdit").text.contains("Dear bank, Thanks!"));

    // Job 4: Toggle a settings checkbox with `click` and confirm the checked state changed.
    let mut cb = f("AXCheckBox", "Auto-save");
    cb.value = Some("0".into());
    s.push_node(TEXTEDIT, 0, cb);
    let tree4 = look(&r, "TextEdit").text;
    assert!(tree4.contains("[7] check box “Auto-save”: 0"));
    let s4 = s.clone();
    s.on_press(Some(Arc::new(move || {
        s4.change(TEXTEDIT, 0, 6, |x| x.value = Some("1".into()));
        Ok(())
    })));
    let j4 = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 7}));
    assert!(!j4.error && j4.text.contains("State confirmed (1)") && j4.image.is_none());
    s.on_press(None);

    // Job 5: Open a file menu action with `choose_menu_item`.
    let j5 = allow_and_run(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Save…"]}));
    assert!(!j5.error && j5.image.is_none());

    // Job 6: Save a document with `press_key` (`Cmd+S`).
    let j6 = allow_and_run(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert!(!j6.error && j6.image.is_none());

    // Job 7: Scroll a long list with `scroll` and confirm new rows appeared.
    let s7 = s.clone();
    s.on_scroll(Some(Arc::new(move |_pid, _x, _y, _dx, _dy| {
        s7.push_node(TEXTEDIT, 0, f("AXButton", "Archive Order"));
        Ok(())
    })));
    let j7 = allow_and_run(&r, SCROLL, &json!({"app": "TextEdit", "direction": "down", "amount": 5}));
    assert!(!j7.error && j7.text.contains("+1 control(s) appeared") && j7.image.is_none());
    s.on_scroll(None);

    // Job 8: Trigger an async dialog with `click` and wait for confirmation text with `wait_until`.
    let tree8 = look(&r, "TextEdit").text;
    assert!(tree8.contains("[8] button “Archive Order”"));
    let dialog_polls = Arc::new(AtomicUsize::new(0));
    let s8 = s.clone();
    let dp8 = dialog_polls.clone();
    s.on_press(Some(Arc::new(move || {
        let s8_tree = s8.clone();
        let dp8_tree = dp8.clone();
        s8.on_tree(Some(Arc::new(move |_pid, _w| {
            // Confirm dialog appears asynchronously after the 1-second post-action watch so `wait_until` polls across
            // multiple iterations before matching.
            if dp8_tree.fetch_add(1, Ordering::SeqCst) == 8 {
                let mut ok = f("AXStaticText", "Archive Confirmed");
                ok.value = Some("Order archived".into());
                s8_tree.push_node(TEXTEDIT, 0, ok);
            }
        })));
        Ok(())
    })));
    let j8_click = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 8}));
    assert!(!j8_click.error && j8_click.image.is_none());
    s.on_press(None);
    let j8_wait = r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "text": "Order archived", "timeout_ms": 1000}));
    s.on_tree(None);
    assert!(!j8_wait.error && j8_wait.text.contains("Condition met") && j8_wait.image.is_none());
    assert!(dialog_polls.load(Ordering::SeqCst) >= 3, "Job 8 must poll across iterations");

    // Job 9: Fill a browser address bar (`set_value`) and navigate (`press_key` Return).
    s.add_app(super::room::App {
        pid: super::stand::SAFARI,
        name: "Safari".into(),
        bundle: "com.apple.Safari".into(),
        path: super::stand::SAFARI_PATH.into(),
        mine: true,
    });
    let mut addr = f("AXTextField", "Address");
    addr.value = Some(String::new());
    s.add_window(super::stand::SAFARI, "Start Page", vec![f("AXWindow", "Start Page"), addr]);
    s.focus_control(super::stand::SAFARI, 0, Some(1));
    let j9_look = look(&r, "Safari");
    assert!(!j9_look.error && j9_look.text.contains("[2] text field “Address”") && j9_look.image.is_none());
    let j9_set = allow_and_run(&r, SET, &json!({"app": "Safari", "element_index": 2, "value": "https://example.com"}));
    assert!(!j9_set.error && j9_set.text.contains("holds exactly that text") && j9_set.image.is_none());
    s.front_app(Some(super::stand::OWN));
    let j9_nav = allow_and_run(&r, KEY, &json!({"app": "Safari", "key": "Return"}));
    assert!(!j9_nav.error && j9_nav.image.is_none());

    // Job 10: Switch a tab (`click`) and verify the new panel controls appeared.
    s.push_node(super::stand::NOTES, 0, f("AXRadioButton", "Billing"));
    let j10_look = look(&r, "Notes");
    assert!(!j10_look.error && j10_look.text.contains("[3] radio button “Billing”") && j10_look.image.is_none());
    let s10 = s.clone();
    s.on_press(Some(Arc::new(move || {
        s10.push_node(super::stand::NOTES, 0, f("AXButton", "Download PDF"));
        s10.push_node(super::stand::NOTES, 0, f("AXStaticText", "Invoice History"));
        Ok(())
    })));
    let j10_tab = allow_and_run(&r, CLICK, &json!({"app": "Notes", "element_index": 3}));
    s.on_press(None);
    assert!(!j10_tab.error && j10_tab.text.contains("+2 control(s) appeared") && j10_tab.image.is_none());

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

    // Empty tree -> refuses to send any picture.
    let s3 = Arc::new(Stand::new());
    let r3 = room_with(s3.clone());
    s3.remove(TEXTEDIT, 0, 0);
    let rep_empty = look_with_picture(&r3, "TextEdit");
    assert!(rep_empty.image.is_none(), "empty tree must send no picture");
    assert!(rep_empty.text.contains("No picture:"), "{}", rep_empty.text);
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

    // 2. Screen capture on, root window frame valid, but a child text field's frame is unreadable (zero-width) ->
    //    reaches `spot_card_picture` and refuses (no card!).
    let s_bad = Arc::new(Stand::new());
    let r_bad = room_with(s_bad.clone());
    look(&r_bad, "TextEdit");
    s_bad.change(TEXTEDIT, 0, 5, |x| x.frame = [100, 250, 0, 24]);
    let err_bad = refused(&r_bad, CLICK_AT, &json!({"app": "TextEdit", "x": 450.0, "y": 320.0}));
    assert!(err_bad.contains("Screen capture and readable window frames"), "{err_bad}");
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

/// Neon review (b)#1: `click_at` refuses if the window title changes, the spot pixels change since ask, or a
/// tree-clickable control appears at `(x, y)` before run.
#[test]
fn click_at_refuses_when_title_spot_pixels_or_tree_control_changes_before_run() {
    let spot = json!({"app": "TextEdit", "x": 450.0, "y": 320.0});

    // 1. Window title changes between ask and run -> refused.
    let s1 = Arc::new(Stand::new());
    let r1 = room_with(s1.clone());
    look(&r1, "TextEdit");
    let c1 = card(&r1, CLICK_AT, &spot);
    assert!(r1.answered(CLICK_AT, &spot, &c1));
    s1.set_title(TEXTEDIT, 0, "Delete Account");
    let res1 = r1.run(CLICK_AT, &spot);
    assert!(res1.error && res1.text.contains("window changed"), "{}", res1.text);
    assert!(s1.acts().is_empty());

    // 2. Spot pixels change drastically (e.g. modal drawn over canvas inside same window frame) -> refused.
    let s2 = Arc::new(Stand::new());
    let dark = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let dark_h = dark.clone();
    s2.on_frame(Some(Arc::new(move |_pid, _w| {
        let px = if dark_h.load(Ordering::SeqCst) { [20, 20, 20, 255] } else { [245, 245, 245, 255] };
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], px))
    })));
    let r2 = room_with(s2.clone());
    look(&r2, "TextEdit");
    let c2 = card(&r2, CLICK_AT, &spot);
    assert!(r2.answered(CLICK_AT, &spot, &c2));
    dark.store(true, Ordering::SeqCst);
    let res2 = r2.run(CLICK_AT, &spot);
    assert!(res2.error && res2.text.contains("spot changed"), "{}", res2.text);
    assert!(s2.acts().is_empty());

    // 3. A tree-clickable button appears at `(450, 320)` between ask and run -> refused.
    let s3 = Arc::new(Stand::new());
    let r3 = room_with(s3.clone());
    look(&r3, "TextEdit");
    let c3 = card(&r3, CLICK_AT, &spot);
    assert!(r3.answered(CLICK_AT, &spot, &c3));
    let mut del_btn = f("AXButton", "Delete");
    del_btn.frame = [420, 300, 80, 40];
    s3.push_node(TEXTEDIT, 0, del_btn);
    let res3 = r3.run(CLICK_AT, &spot);
    assert!(res3.error && res3.text.contains("control appeared at that spot"), "{}", res3.text);
    assert!(s3.acts().is_empty());
}

/// Neon review (b)#2 & (d)#2: when `AXWindows` reorders so Window B takes index 0 while Window A moves to index 1,
/// card previews, wait-for-calm settling, and `click_at` password checks still resolve Window A by `window_number`.
#[test]
fn reordered_windows_never_picture_settle_or_password_check_wrong_window() {
    let s = Arc::new(Stand::new());
    // Place Window A (slot 0) on the right half and Window B (slot 1) on the left half so neither occludes the other.
    s.change(TEXTEDIT, 0, 0, |x| x.frame = [500, 80, 500, 400]);
    for i in 1..6 {
        s.change(TEXTEDIT, 0, i, |x| x.frame = [520, 100 + 30 * i as i64, 80, 24]);
    }
    s.change(TEXTEDIT, 1, 0, |x| x.frame = [0, 80, 400, 400]);
    let mut b_text = f("AXStaticText", "Window B Private");
    b_text.frame = [20, 110, 120, 24];
    s.push_node(TEXTEDIT, 1, b_text);

    // Distinct colors: Window A (slot 0) is calm blue, Window B (slot 1) is bright red & animating!
    let tick = Arc::new(AtomicUsize::new(0));
    let t_h = tick.clone();
    let animate_a = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let aa_h = animate_a.clone();
    s.on_frame(Some(Arc::new(move |_pid, slot| {
        if slot == 0 {
            let n = t_h.fetch_add(1, Ordering::SeqCst);
            let shade = if aa_h.load(Ordering::SeqCst) && n % 2 == 1 { 40 } else { 200 };
            Some(RgbaFrame::new_solid(500, 400, [500.0, 80.0, 500.0, 400.0], [30, 80, shade, 255]))
        } else {
            Some(RgbaFrame::new_solid(400, 400, [0.0, 80.0, 400.0, 400.0], [230, 20, 20, 255]))
        }
    })));

    let r = room_with(s.clone());
    look(&r, "TextEdit"); // looks at Window A (slot 0, currently index 0)

    // Now reorder `AXWindows`: Window B (slot 1) moves to index 0, Window A (slot 0) moves to index 1!
    s.reorder_windows(TEXTEDIT, vec![1, 0]);
    s.focus_window(TEXTEDIT, Some(1));

    // 1. Card preview for clicking Save in Window A must capture Window A (blue), NEVER Window B (red).
    let click_args = json!({"app": "TextEdit", "element_index": 2});
    let c_card = card(&r, CLICK, &click_args);
    let b64 = c_card.shown.picture.as_deref().expect("card preview should resolve Window A at index 1");
    let png = data_encoding::BASE64.decode(b64.as_bytes()).unwrap();
    let (_w, _h, px) = decode_stored_png_rgba(&png).unwrap();
    assert_eq!(px[0], 30, "card preview must show Window A (blue), not reordered Window B (red)");

    // 2. Make Window A animate while Window B is calm -> click on Window A MUST refuse as still moving!
    animate_a.store(true, Ordering::SeqCst);
    assert!(r.answered(CLICK, &click_args, &c_card));
    let res = r.run(CLICK, &click_args);
    assert!(res.error && res.text.contains("still moving"), "must settle Window A, not Window B: {}", res.text);
    assert!(s.acts().is_empty());
}

/// Neon review (b)#3 & (h)#1: occlusion check fails closed when `window_at_point` returns `None`, and re-checks AFTER
/// pre-mutation observation so a same-app modal opening during `observe_window_on` blocks the click/scroll.
#[test]
fn occlusion_fails_closed_on_unknown_top_window_and_mid_observation_modal() {
    // 1. Unknown topmost window (`window_at_point == None`) refuses both `click_at` and `scroll`.
    let s1 = Arc::new(Stand::new());
    let r1 = room_with(s1.clone());
    look(&r1, "TextEdit");
    s1.set_no_window_at_point(true);
    assert!(refused(&r1, CLICK_AT, &json!({"app": "TextEdit", "x": 450.0, "y": 320.0})).contains("covering"));
    assert!(refused(&r1, SCROLL, &json!({"app": "TextEdit", "direction": "down", "amount": 3})).contains("covering"));

    // 2. Same-app modal window opens during `observe_window_on` (after Allow) -> scroll refuses before mutating!
    let s2 = Arc::new(Stand::new().no_screen());
    let r2 = room_with(s2.clone());
    look(&r2, "TextEdit");
    let sc = json!({"app": "TextEdit", "direction": "down", "amount": 3});
    let sc_card = card(&r2, SCROLL, &sc);
    assert!(r2.answered(SCROLL, &sc, &sc_card));
    let s2_h = s2.clone();
    s2.on_tree(Some(Arc::new(move |_pid, _w| {
        // Same app PID (`TEXTEDIT`), DIFFERENT window number (window 2 = 1001) covers the point during observation!
        s2_h.set_occluding_window(Some((TEXTEDIT, super::stand::window_number(TEXTEDIT, 1), [100, 80, 600, 400])));
    })));
    let res = r2.run(SCROLL, &sc);
    s2.on_tree(None);
    assert!(res.error && res.text.contains("Another window is covering"), "{}", res.text);
    assert!(s2.acts().is_empty(), "same-app modal must block scroll: {:?}", s2.acts());
}

/// Neon review (b)#4: `scroll` refuses if the window title changes (e.g. tab switch) or if the target element changes
/// label/role or becomes a password field before run.
#[test]
fn scroll_refuses_when_window_title_or_control_identity_changes() {
    // 1. Window scroll: window title changes between ask and run -> refused.
    let s1 = Arc::new(Stand::new().no_screen());
    let r1 = room_with(s1.clone());
    look(&r1, "TextEdit");
    let sc_win = json!({"app": "TextEdit", "direction": "down", "amount": 3});
    let c1 = card(&r1, SCROLL, &sc_win);
    assert!(r1.answered(SCROLL, &sc_win, &c1));
    s1.set_title(TEXTEDIT, 0, "Different Tab");
    let res1 = r1.run(SCROLL, &sc_win);
    assert!(res1.error && res1.text.contains("window changed"), "{}", res1.text);
    assert!(s1.acts().is_empty());

    // 2. Element scroll: element becomes a password field before run -> refused.
    let s2 = Arc::new(Stand::new().no_screen());
    let r2 = room_with(s2.clone());
    look(&r2, "TextEdit");
    let sc_el = json!({"app": "TextEdit", "direction": "down", "amount": 3, "element_index": 3});
    let c2 = card(&r2, SCROLL, &sc_el);
    assert!(r2.answered(SCROLL, &sc_el, &c2));
    s2.change(TEXTEDIT, 0, 2, |x| x.subrole = "AXSecureTextField");
    let res2 = r2.run(SCROLL, &sc_el);
    assert!(res2.error && res2.text.contains("password field"), "{}", res2.text);
    assert!(s2.acts().is_empty());
}

/// Neon review (b)#5 & (f)#6: when Screen capture is on and settle capture fails (`SettleOutcome::Unavailable`),
/// both `click` and `click_at` fail closed and never click.
#[test]
fn unavailable_settle_refuses_click_and_click_at_when_screen_capture_is_on() {
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // 1. `click`: drop frame capture right after Allow -> settle returns Unavailable -> click refuses.
    let c_args = json!({"app": "TextEdit", "element_index": 2});
    let c_card = card(&r, CLICK, &c_args);
    assert!(r.answered(CLICK, &c_args, &c_card));
    s.on_frame(Some(Arc::new(|_pid, _w| None)));
    let res_click = r.run(CLICK, &c_args);
    assert!(res_click.error && res_click.text.contains("Could not verify whether the window finished moving"), "{}", res_click.text);

    // 2. `click_at`: capture works at ask time, then drops at run time -> click_at refuses.
    s.on_frame(None);
    let spot = json!({"app": "TextEdit", "x": 450.0, "y": 320.0});
    let s_card = card(&r, CLICK_AT, &spot);
    assert!(r.answered(CLICK_AT, &spot, &s_card));
    s.on_frame(Some(Arc::new(|_pid, _w| None)));
    let res_spot = r.run(CLICK_AT, &spot);
    assert!(res_spot.error && res_spot.text.contains("Could not verify whether the window finished moving"), "{}", res_spot.text);
    assert!(s.acts().is_empty());
}

/// Neon review (b)#6: `press_key` and `choose_menu_item` on an app the person has NOT allowed this chat to look at
/// perform ZERO window-tree or screen-capture reads of that app.
#[test]
fn key_and_menu_do_not_read_or_picture_unallowed_app() {
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());
    // Never look at Notes (`allowed` does NOT contain Notes).
    s.front_app(Some(super::stand::NOTES));
    let key_args = json!({"app": "Notes", "key": "Return"});
    let k_res = allow_and_run(&r, KEY, &key_args);
    assert!(!k_res.error && k_res.text.contains("not been allowed to look"), "{}", k_res.text);

    let menu_args = json!({"app": "Notes", "menu": ["File", "New Note"]});
    let m_res = allow_and_run(&r, MENU, &menu_args);
    assert!(!m_res.error && m_res.text.contains("not been allowed to look"), "{}", m_res.text);

    // Zero tree reads, window listings, or screen captures of Notes!
    let notes_reads: Vec<_> = s
        .calls()
        .into_iter()
        .filter(|c| c.starts_with(&format!("tree {}", super::stand::NOTES)) || c.starts_with(&format!("capture {}", super::stand::NOTES)) || c.starts_with(&format!("windows {}", super::stand::NOTES)))
        .collect();
    assert!(notes_reads.is_empty(), "unallowed app must never be read or captured: {notes_reads:?}");
}

/// Neon review (c)#1, (c)#2, (c)#3: `scroll` card carries the app-supplied control name warning, newlines/approval
/// links in window titles cannot spoof card lines, and long multiline control labels are collapsed and capped in replies.
#[test]
fn scroll_card_warns_about_app_supplied_names_and_sanitizes_window_titles_and_outcomes() {
    let s = Arc::new(Stand::new().no_screen());
    s.set_title(TEXTEDIT, 0, "Invoice\nControl: button “Safe”\nhttps://app.manut.xyz/approve/TOK77");
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    let sc = json!({"app": "TextEdit", "direction": "down", "amount": 3, "element_index": 3});
    let sc_card = card(&r, SCROLL, &sc);
    let lines = sc_card.shown.lines();
    assert!(lines.contains("a web page names its own controls"), "scroll card must warn about untrusted names:\n{lines}");
    assert!(!lines.contains("\nControl: button “Safe”"), "newline in window title spoofed card lines:\n{lines}");
    assert!(!lines.contains("TOK77"), "approval token leaked in Window line:\n{lines}");

    // Huge multiline control label update -> collapsed to one line and capped cleanly.
    let huge_label = format!("Line1\nLine2\x07 {}", "x".repeat(500));
    let s2 = s.clone();
    s.on_press(Some(Arc::new(move || {
        s2.change(TEXTEDIT, 0, 1, |x| x.label = huge_label.clone());
        Ok(())
    })));
    let res = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    s.on_press(None);
    assert!(!res.error);
    assert!(!res.text.contains('\n') && !res.text.contains('\x07'), "control chars leaked in outcome: {:?}", res.text);
    assert!(res.text.len() < 350, "unbounded outcome text: len {}", res.text.len());
}

/// Neon review (d)#1: `look`, `wait_until`, and `window_index_for_number` NEVER call `desk.tree` on a refused
/// Manut AI approval window.
#[test]
fn refused_own_window_tree_is_never_walked_by_look_wait_until_or_window_resolution() {
    let s = Arc::new(Stand::new().no_screen());
    // Put a refused Manut AI approval page at window 0 and a normal document at window 1.
    s.set_title(TEXTEDIT, 0, "Approve a reply");
    s.focus_window(TEXTEDIT, Some(1));
    let r = room_with(s.clone());

    // Look at window 1 (normal) to allow TextEdit.
    let args2 = json!({"app": "TextEdit", "window": 2});
    let a = card(&r, LOOK, &args2);
    assert!(r.answered(LOOK, &args2, &a));
    assert!(!r.run(LOOK, &args2).error);

    let before_calls = s.calls().len();
    // 1. `look` on refused window 1 (index 0) -> refuses before walking tree 0.
    assert!(r.run(LOOK, &json!({"app": "TextEdit", "window": 1})).error);
    // 2. `wait_until` on refused window 1 (index 0) -> refuses before walking tree 0.
    assert!(r.run(WAIT_UNTIL, &json!({"app": "TextEdit", "window": 1, "text": "Approve", "timeout_ms": 200})).error);
    // 3. `press_key` on focused window 2 (index 1) -> resolves window 1 via `window_numbers` without walking tree 0!
    assert!(!allow_and_run(&r, KEY, &json!({"app": "TextEdit", "key": "Return"})).error);

    let new_calls = &s.calls()[before_calls..];
    assert!(
        !new_calls.iter().any(|c| c == &format!("tree {TEXTEDIT} 0")),
        "refused Manut AI window 0 tree must NEVER be walked: {new_calls:?}"
    );
}

/// Neon review (d)#3: `card_picture` and `spot_card_picture` re-read the LIVE tree and mask a sensitive card number
/// populated AFTER `look` ran (so newly entered payment data never leaks into card PNGs).
#[test]
fn card_and_spot_previews_mask_sensitive_fields_populated_after_look() {
    let s = Arc::new(Stand::new());
    // At look time, field [6] ("Name", index 5, frame [100, 250, 80, 24]) is empty (NOT sensitive yet!).
    s.on_frame(Some(Arc::new(|_pid, _w| {
        let mut frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]);
        // Paint distinct bright-green pixels inside field [6]'s rect [100..180, 250..274] -> local (0..80, 170..194).
        for y in 170..194 {
            for x in 0..80 {
                let idx = (y * 600 + x) * 4;
                frame.pixels[idx..idx + 4].copy_from_slice(&[20, 220, 40, 255]);
            }
        }
        Some(frame)
    })));
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // Now the user/page fills field [6] with a credit card number AFTER `look`!
    s.change(TEXTEDIT, 0, 5, |x| x.value = Some(synth_luhn_card(21)));

    // 1. `type_text` card preview on field [6] must paint solid MASK_RGBA (zero bright-green pixels!).
    let tt = card(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 6, "value": " ok"}));
    let png1 = data_encoding::BASE64.decode(tt.shown.picture.as_deref().unwrap().as_bytes()).unwrap();
    let (_, _, px1) = decode_stored_png_rgba(&png1).unwrap();
    assert!(!px1.chunks_exact(4).any(|p| p == [20, 220, 40, 255]), "type_text card leaked card entered after look");

    // 2. `click_at` spot preview overlapping field [6] must also have ZERO bright-green pixels!
    let sp = card(&r, CLICK_AT, &json!({"app": "TextEdit", "x": 200.0, "y": 262.0}));
    let png2 = data_encoding::BASE64.decode(sp.shown.picture.as_deref().unwrap().as_bytes()).unwrap();
    let (_, _, px2) = decode_stored_png_rgba(&png2).unwrap();
    assert!(!px2.chunks_exact(4).any(|p| p == [20, 220, 40, 255]), "click_at spot preview leaked card entered after look");
}

/// Neon review (d)#4 & (e)#4: if the window frame shifts (drag or display reconfiguration) during `capture_rgba`,
/// `look { picture: true }` fails closed and sends NO picture rather than misaligned masks.
#[test]
fn shifted_window_or_control_frame_during_capture_fails_closed_with_no_picture() {
    let s = Arc::new(Stand::new());
    let s_hook = s.clone();
    let shifted = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sh_h = shifted.clone();
    // Return a settled frame during `settle_window_on`, then shift the window frame DURING the final `capture_rgba`.
    let count = Arc::new(AtomicUsize::new(0));
    let c_h = count.clone();
    s.on_frame(Some(Arc::new(move |_pid, _w| {
        let n = c_h.fetch_add(1, Ordering::SeqCst);
        let frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]);
        if n >= 6 && !sh_h.swap(true, Ordering::SeqCst) {
            // Simulate window moving right by 120 pt mid-capture while `frame.region` still reflects [100, 80].
            s_hook.change(TEXTEDIT, 0, 0, |x| x.frame = [220, 80, 600, 400]);
        }
        Some(frame)
    })));
    let r = room_with(s);
    let rep = look_with_picture(&r, "TextEdit");
    assert!(!rep.error, "{}", rep.text);
    assert!(rep.image.is_none(), "shifted window during capture must fail closed and send NO picture");
    assert!(rep.text.contains("moved while capturing"), "{}", rep.text);
}

/// Neon review (e)#1 & (e)#3: screen lock, Accessibility revocation, and Screen capture revocation mid-step all refuse
/// without executing the OS write.
#[test]
fn mid_step_screen_lock_and_permission_withdrawal_refuse_without_acting() {
    // 1. Screen locks during pre-mutation observation -> click refuses with LOCKED and 0 acts.
    let s1 = Arc::new(Stand::new().no_screen());
    let r1 = room_with(s1.clone());
    look(&r1, "TextEdit");
    let c1 = card(&r1, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(r1.answered(CLICK, &json!({"app": "TextEdit", "element_index": 2}), &c1));
    let s1_h = s1.clone();
    s1.on_tree(Some(Arc::new(move |_pid, _w| s1_h.lock(true))));
    let res1 = r1.run(CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    s1.on_tree(None);
    assert!(res1.error && res1.text.contains("locked"), "{}", res1.text);
    assert!(s1.acts().is_empty());

    // 2. Accessibility revoked mid-step -> click refuses with Accessibility error and 0 acts; wait_until stops too.
    let s2 = Arc::new(Stand::new().no_screen());
    let r2 = room_with(s2.clone());
    look(&r2, "TextEdit");
    let c2 = card(&r2, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(r2.answered(CLICK, &json!({"app": "TextEdit", "element_index": 2}), &c2));
    let s2_h = s2.clone();
    s2.on_tree(Some(Arc::new(move |_pid, _w| s2_h.set_accessibility(false))));
    let res2 = r2.run(CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    s2.on_tree(None);
    assert!(res2.error && res2.text.contains("Accessibility"), "{}", res2.text);
    assert!(s2.acts().is_empty());

    // 3. Screen capture revoked between ask and run on `click` and `click_at` -> both refuse with 0 acts.
    let s3 = Arc::new(Stand::new());
    let r3 = room_with(s3.clone());
    look(&r3, "TextEdit");
    let c3 = card(&r3, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(r3.answered(CLICK, &json!({"app": "TextEdit", "element_index": 2}), &c3));
    s3.set_screen(false);
    let res3 = r3.run(CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(res3.error && res3.text.contains("Screen capture was turned off"), "{}", res3.text);

    s3.set_screen(true);
    let spot = json!({"app": "TextEdit", "x": 450.0, "y": 320.0});
    let c4 = card(&r3, CLICK_AT, &spot);
    assert!(r3.answered(CLICK_AT, &spot, &c4));
    s3.set_screen(false);
    let res4 = r3.run(CLICK_AT, &spot);
    assert!(res4.error && res4.text.contains("Screen capture was turned off"), "{}", res4.text);
    assert!(s3.acts().is_empty());
}

/// Neon review (h)#4: `type_text` re-verifies the field contents right before `begin_mutation` (after observation)
/// so a concurrent edit during pre-mutation observation never appends to unexpected text.
#[test]
fn type_text_refuses_if_field_changes_during_pre_mutation_observation() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let args = json!({"app": "TextEdit", "element_index": 3, "value": " world"});
    let a = card(&r, TYPE_TEXT, &args);
    assert!(r.answered(TYPE_TEXT, &args, &a));
    let s_h = s.clone();
    s.on_tree(Some(Arc::new(move |_pid, _w| {
        s_h.change(TEXTEDIT, 0, 2, |x| x.value = Some("Mutated during observe".into()));
    })));
    let res = r.run(TYPE_TEXT, &args);
    s.on_tree(None);
    assert!(res.error && res.text.contains("holds other text"), "{}", res.text);
    assert!(s.acts().is_empty(), "type_text must not run when field mutated during observation: {:?}", s.acts());
}

/// Approval links in single or split elements are hidden in the tree and painted in both `get_app_state` and
/// `snap::take` pictures; `type_text` cards say "Add to the end of", and `set_value` replacing a text area warns that
/// bold, colours and links are lost.
#[test]
fn approval_links_painted_in_look_and_snap_and_append_and_rich_replace_cards() {
    // 1. Approval link in single element + split across two neighbouring elements -> hidden in tree AND painted in PNG.
    let s = Arc::new(Stand::new());
    let mut link_node = f("AXTextArea", "Notes");
    link_node.value = Some("Open https://app.manut.xyz/approve/SINGLETOK77 now".into());
    link_node.frame = [140, 120, 320, 24];
    s.push_node(TEXTEDIT, 0, link_node);

    let mut split_a = f("AXStaticText", "https://app.manut.xyz/ap");
    split_a.frame = [140, 160, 150, 22];
    s.push_node(TEXTEDIT, 0, split_a);
    let mut split_b = f("AXStaticText", "prove/SPLITTOK88");
    split_b.frame = [290, 160, 150, 22];
    s.push_node(TEXTEDIT, 0, split_b);

    s.on_frame(Some(Arc::new(|_pid, _w| {
        let mut frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]);
        draw_digit_glyphs(&mut frame, [140, 120, 320, 24]);
        draw_digit_glyphs(&mut frame, [140, 160, 150, 22]);
        draw_digit_glyphs(&mut frame, [290, 160, 150, 22]);
        Some(frame)
    })));

    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    assert!(!out.text.contains("SINGLETOK77"), "single link token leaked in tree: {}", out.text);
    assert!(!out.text.contains("SPLITTOK88"), "split link token leaked in tree: {}", out.text);
    let png = out.image.expect("expected masked PNG");
    let (w, _h, px) = decode_stored_png_rgba(&png).unwrap();
    for (label, lx, ly) in [("single link", 100usize, 50usize), ("split part A", 60, 90), ("split part B", 220, 90)] {
        let idx = (ly * w as usize + lx) * 4;
        assert_eq!(&px[idx..idx + 4], &MASK_RGBA, "{label} was NOT painted in look picture");
    }

    // 2. Snapshot key (`snap::take` with picture=true) uses the exact same masking pipeline.
    let snap_taken = super::snap::take(s.as_ref(), true);
    let super::snap::Taken::Snapshot(sn) = snap_taken else { panic!("expected snapshot: {snap_taken:?}") };
    let sn_b64 = sn.picture.expect("expected masked snapshot picture");
    let sn_png = data_encoding::BASE64.decode(sn_b64.as_bytes()).unwrap();
    let (sw, _sh, spx) = decode_stored_png_rgba(&sn_png).unwrap();
    for (label, lx, ly) in [("snap single link", 100usize, 50usize), ("snap split part B", 220, 90)] {
        let idx = (ly * sw as usize + lx) * 4;
        assert_eq!(&spx[idx..idx + 4], &MASK_RGBA, "{label} was NOT painted in snapshot picture");
    }

    // 3. `type_text` card says "Add to the end of", not "Type into".
    let add_card = card(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " more"}));
    assert!(add_card.shown.title().starts_with("Add to the end of "), "got: {}", add_card.shown.title());

    // 4. `set_value` replacing text in a text area adds that bold, colours and links in it are lost.
    let rep_card = card(&r, SET, &json!({"app": "TextEdit", "element_index": 3, "value": "plain"}));
    assert!(rep_card.shown.lines().contains("Bold, colours and links in it are lost."), "got:\n{}", rep_card.shown.lines());
}

/// `AXBoundsForRange` paints only the line holding the link when the app answers it, leaving non-link lines
/// unpainted; when `AXBoundsForRange` does not answer, falls back to painting the whole control frame.
#[test]
fn ax_bounds_for_range_paints_only_link_line_and_falls_back_to_whole_control() {
    let s = Arc::new(Stand::new());
    let text = "Line 1 safe greeting\nOpen https://app.manut.xyz/approve/LINEONLY55 now\nLine 3 safe footer";
    let line2_start = "Line 1 safe greeting\n".encode_utf16().count();
    let line2_len = "Open https://app.manut.xyz/approve/LINEONLY55 now".encode_utf16().count();
    s.change(TEXTEDIT, 0, 2, |x| {
        x.value = Some(text.into());
        x.frame = [120, 120, 420, 90];
        x.line_bounds = vec![(line2_start, line2_len, [124, 150, 400, 22])];
    });
    // Also give every pixel in the text area a distinct non-mask color so we can assert exact masked vs unmasked lines.
    s.on_frame(Some(Arc::new(|_pid, _w| {
        let mut frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [235, 240, 245, 255]);
        draw_digit_glyphs(&mut frame, [124, 150, 400, 22]);
        Some(frame)
    })));

    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    assert!(!out.text.contains("LINEONLY55"), "token leaked in tree: {}", out.text);
    let png = out.image.expect("expected masked PNG");
    let (w, _h, px) = decode_stored_png_rgba(&png).unwrap();
    let px_at = |gx: usize, gy: usize| -> [u8; 4] {
        let lx = gx - 100;
        let ly = gy - 80;
        let idx = (ly * w as usize + lx) * 4;
        [px[idx], px[idx + 1], px[idx + 2], px[idx + 3]]
    };
    // Line 2 (gy = 160) MUST be painted MASK_RGBA.
    assert_eq!(px_at(200, 160), MASK_RGBA, "link line must be painted");
    // Line 1 (gy = 130) and Line 3 (gy = 195) MUST remain unpainted.
    assert_eq!(px_at(200, 130), [235, 240, 245, 255], "safe line 1 must stay unpainted");
    assert_eq!(px_at(200, 195), [235, 240, 245, 255], "safe line 3 must stay unpainted");

    // Now clear `line_bounds` (simulating an app that does NOT answer AXBoundsForRange) -> whole control painted.
    s.change(TEXTEDIT, 0, 2, |x| x.line_bounds.clear());
    let out_full = look_with_picture(&r, "TextEdit");
    let png_full = out_full.image.expect("expected whole-control masked PNG");
    let (wf, _hf, pxf) = decode_stored_png_rgba(&png_full).unwrap();
    for gy in [130usize, 160, 195] {
        let idx = ((gy - 80) * wf as usize + (200 - 100)) * 4;
        assert_eq!(&pxf[idx..idx + 4], &MASK_RGBA, "fallback must paint entire control at gy={gy}");
    }
}

/// When the Vision link net fails or exceeds 1 second, no picture is sent by either `get_app_state` or
/// `snap::take`, and `get_app_state` reports why.
#[test]
fn vision_error_or_timeout_fails_closed_with_no_picture_in_look_and_snap() {
    let s = Arc::new(Stand::new());
    s.on_vision_scan(Some(Arc::new(|_frame, _budget| {
        Err("picture link check took longer than 1 second, so no picture was sent.".into())
    })));
    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    assert!(!out.error, "{}", out.text);
    assert!(out.image.is_none(), "Vision timeout/failure must send NO picture");
    assert!(out.text.contains("longer than 1 second"), "{}", out.text);

    // Snapshot key fails closed the exact same way.
    let snap_taken = super::snap::take(s.as_ref(), true);
    let super::snap::Taken::Snapshot(sn) = snap_taken else { panic!("expected snapshot: {snap_taken:?}") };
    assert!(sn.picture.is_none() && sn.no_picture, "snapshot must fail closed when Vision fails: {sn:?}");
}

/// Serializes live Apple Vision OCR tests on macOS and runs one synchronous warmup scan before any timed
/// `scan_links_in_frame` call so virtualized runners finish one-time CoreML/E5RT CPU compilation outside the
/// 1-second fail-closed scan budget and never contend for `ACTIVE_VISION_SCANS` slots across parallel test threads.
#[cfg(target_os = "macos")]
fn lock_and_warm_macos_vision() -> std::sync::MutexGuard<'static, ()> {
    static MACOS_VISION_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    static MACOS_VISION_WARM: std::sync::Once = std::sync::Once::new();

    let guard = MACOS_VISION_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    MACOS_VISION_WARM.call_once(|| {
        // Render a small text line so warmup exercises both text detection and text recognition models as well as
        // barcode detection on CPU-only virtualized macOS runners.
        let warmup = super::vision::macos::render_text_lines_rgba(
            240,
            80,
            [0.0, 0.0, 240.0, 80.0],
            [245, 245, 245, 255],
            &[("Warmup 123", 16.0, 24.0, 18.0)],
            false,
        );
        let _ = super::vision::macos::read_all_strings(&warmup);
    });
    guard
}

const MAX_TRANSIENT_VISION_ATTEMPTS: u64 = 3;

#[cfg(target_os = "macos")]
const HOST_TRANSIENT_VISION_ATTEMPTS: u64 = MAX_TRANSIENT_VISION_ATTEMPTS;
#[cfg(not(target_os = "macos"))]
const HOST_TRANSIENT_VISION_ATTEMPTS: u64 = 1;

/// Returns `true` only for the two transient runtime Vision messages emitted when live CPU
/// contention exceeds the 1-second scan cap or a prior detached Vision scan is still finishing.
/// Deliberately returns `false` for zero-budget timeouts, unexpected failures, decode errors, and
/// empty strings so real failures are never masked by a test retry.
fn is_transient_vision_timeout(why: &str) -> bool {
    why.contains("picture link check took longer than 1 second")
        || why.contains("a previous picture link check is still finishing")
}

fn look_hit_transient_vision_timeout(out: &Reply) -> bool {
    !out.error
        && out.image.is_none()
        && out.text.rsplit_once("No picture: ").is_some_and(|(_, why)| is_transient_vision_timeout(why))
}

fn snap_hit_transient_vision_timeout(taken: &super::snap::Taken) -> bool {
    matches!(
        taken,
        super::snap::Taken::Snapshot(sn)
            if sn.picture.is_none()
                && sn.no_picture_why.as_deref().is_some_and(is_transient_vision_timeout)
    )
}

/// Runs `op` up to `max_attempts` total times, invoking `on_retry(attempt)` between attempts only
/// while `should_retry` reports a transient Vision timeout.
fn retry_on_transient_vision_timeout<T>(
    max_attempts: u64,
    mut op: impl FnMut() -> T,
    mut should_retry: impl FnMut(&T) -> bool,
    mut on_retry: impl FnMut(u64),
) -> T {
    let mut attempt = 1u64;
    loop {
        let out = op();
        if !should_retry(&out) || attempt >= max_attempts {
            return out;
        }
        on_retry(attempt);
        attempt += 1;
    }
}

#[cfg(target_os = "macos")]
fn sleep_transient_vision_backoff(attempt: u64) {
    // Pause briefly so CPU contention and any detached `computer-vision` thread finish and release
    // `ACTIVE_VISION_SCANS` before retrying.
    std::thread::sleep(Duration::from_millis(250 * attempt));
}

#[cfg(not(target_os = "macos"))]
fn sleep_transient_vision_backoff(_attempt: u64) {}

/// Runs `get_app_state { picture: true }` with bounded retries on macOS when a live Vision scan
/// hits a transient 1-second timeout or concurrency-slot contention. On non-macOS hosts this runs
/// once with zero retries.
fn look_with_picture_retrying_transient_vision_timeout(r: &Room, app: &str) -> Reply {
    retry_on_transient_vision_timeout(
        HOST_TRANSIENT_VISION_ATTEMPTS,
        || look_with_picture(r, app),
        look_hit_transient_vision_timeout,
        sleep_transient_vision_backoff,
    )
}

/// Runs `snap::take(desk, true)` with bounded retries on macOS when a live Vision scan hits a
/// transient 1-second timeout or concurrency-slot contention. On non-macOS hosts this runs once
/// with zero retries.
fn take_snapshot_retrying_transient_vision_timeout(desk: &dyn Desk) -> super::snap::Taken {
    retry_on_transient_vision_timeout(
        HOST_TRANSIENT_VISION_ATTEMPTS,
        || super::snap::take(desk, true),
        snap_hit_transient_vision_timeout,
        sleep_transient_vision_backoff,
    )
}

/// Verifies `is_transient_vision_timeout` matches only the two transient runtime Vision messages
/// and that the bounded retry helper retries only those transient failures without masking real
/// errors or zero-budget fail-closed timeouts.
#[test]
fn is_transient_vision_timeout_matches_only_transient_runtime_messages() {
    assert!(is_transient_vision_timeout(
        "picture link check took longer than 1 second, so no picture was sent."
    ));
    assert!(is_transient_vision_timeout(
        "a previous picture link check is still finishing, so no picture was sent."
    ));
    assert!(is_transient_vision_timeout(
        "No picture: picture link check took longer than 1 second, so no picture was sent."
    ));
    assert!(is_transient_vision_timeout(
        "No picture: a previous picture link check is still finishing, so no picture was sent."
    ));

    for non_transient in [
        "picture link check timed out after 1 second, so no picture was sent.",
        "No picture: picture link check timed out after 1 second, so no picture was sent.",
        "picture link check failed unexpectedly, so no picture was sent.",
        "Could not start the picture link check, so no picture was sent.",
        "Vision raised an exception while scanning the picture, so no picture was sent.",
        "macOS has not given Manut AI Screen capture. The person can turn it on in Settings › Computer.",
        "decode error: corrupt PNG",
        "",
    ] {
        assert!(
            !is_transient_vision_timeout(non_transient),
            "must not treat non-transient reason as retryable: {non_transient:?}"
        );
    }

    // Look path: transient timeout then slot saturation then success retries up to the bounded cap.
    let s_look_ok = Arc::new(Stand::new());
    let look_calls = Arc::new(AtomicUsize::new(0));
    let look_calls_cb = look_calls.clone();
    s_look_ok.on_vision_scan(Some(Arc::new(move |_frame, _budget| {
        match look_calls_cb.fetch_add(1, Ordering::SeqCst) {
            0 => Err("picture link check took longer than 1 second, so no picture was sent.".into()),
            1 => Err("a previous picture link check is still finishing, so no picture was sent.".into()),
            _ => Ok(Vec::new()),
        }
    })));
    let r_look_ok = room_with(s_look_ok);
    let mut look_backoffs = Vec::new();
    let look_out = retry_on_transient_vision_timeout(
        MAX_TRANSIENT_VISION_ATTEMPTS,
        || look_with_picture(&r_look_ok, "TextEdit"),
        look_hit_transient_vision_timeout,
        |attempt| look_backoffs.push(attempt),
    );
    assert!(look_out.image.is_some(), "expected PNG after transient retries: {}", look_out.text);
    assert_eq!(look_calls.load(Ordering::SeqCst), 3);
    assert_eq!(look_backoffs, vec![1, 2]);

    // Look path: zero-budget timeout message is never retried.
    let s_look_zero = Arc::new(Stand::new());
    let look_zero_calls = Arc::new(AtomicUsize::new(0));
    let look_zero_cb = look_zero_calls.clone();
    s_look_zero.on_vision_scan(Some(Arc::new(move |_frame, _budget| {
        look_zero_cb.fetch_add(1, Ordering::SeqCst);
        Err("picture link check timed out after 1 second, so no picture was sent.".into())
    })));
    let r_look_zero = room_with(s_look_zero);
    let mut look_zero_backoffs = Vec::new();
    let look_zero_out = retry_on_transient_vision_timeout(
        MAX_TRANSIENT_VISION_ATTEMPTS,
        || look_with_picture(&r_look_zero, "TextEdit"),
        look_hit_transient_vision_timeout,
        |attempt| look_zero_backoffs.push(attempt),
    );
    assert!(look_zero_out.image.is_none());
    assert_eq!(look_zero_calls.load(Ordering::SeqCst), 1);
    assert!(look_zero_backoffs.is_empty());

    // Snapshot path: transient timeout then success recovers cleanly.
    let s_snap_ok = Arc::new(Stand::new());
    let snap_ok_calls = Arc::new(AtomicUsize::new(0));
    let snap_ok_cb = snap_ok_calls.clone();
    s_snap_ok.on_vision_scan(Some(Arc::new(move |_frame, _budget| {
        if snap_ok_cb.fetch_add(1, Ordering::SeqCst) == 0 {
            Err("picture link check took longer than 1 second, so no picture was sent.".into())
        } else {
            Ok(Vec::new())
        }
    })));
    let mut snap_ok_backoffs = Vec::new();
    let snap_ok_taken = retry_on_transient_vision_timeout(
        MAX_TRANSIENT_VISION_ATTEMPTS,
        || super::snap::take(s_snap_ok.as_ref(), true),
        snap_hit_transient_vision_timeout,
        |attempt| snap_ok_backoffs.push(attempt),
    );
    let super::snap::Taken::Snapshot(sn_ok) = snap_ok_taken else {
        panic!("expected snapshot: {snap_ok_taken:?}");
    };
    assert!(sn_ok.picture.is_some() && !sn_ok.no_picture);
    assert_eq!(snap_ok_calls.load(Ordering::SeqCst), 2);
    assert_eq!(snap_ok_backoffs, vec![1]);

    // Snapshot path: persistent transient timeouts stop at MAX_TRANSIENT_VISION_ATTEMPTS and
    // preserve `no_picture` and `no_picture_why`.
    let s_snap_cap = Arc::new(Stand::new());
    let snap_cap_calls = Arc::new(AtomicUsize::new(0));
    let snap_cap_cb = snap_cap_calls.clone();
    s_snap_cap.on_vision_scan(Some(Arc::new(move |_frame, _budget| {
        snap_cap_cb.fetch_add(1, Ordering::SeqCst);
        Err("a previous picture link check is still finishing, so no picture was sent.".into())
    })));
    let mut snap_cap_backoffs = Vec::new();
    let snap_cap_taken = retry_on_transient_vision_timeout(
        MAX_TRANSIENT_VISION_ATTEMPTS,
        || super::snap::take(s_snap_cap.as_ref(), true),
        snap_hit_transient_vision_timeout,
        |attempt| snap_cap_backoffs.push(attempt),
    );
    let super::snap::Taken::Snapshot(sn_cap) = snap_cap_taken else {
        panic!("expected snapshot: {snap_cap_taken:?}");
    };
    assert!(sn_cap.picture.is_none() && sn_cap.no_picture);
    assert_eq!(
        sn_cap.no_picture_why.as_deref(),
        Some("a previous picture link check is still finishing, so no picture was sent.")
    );
    assert_eq!(snap_cap_calls.load(Ordering::SeqCst), MAX_TRANSIENT_VISION_ATTEMPTS as usize);
    assert_eq!(snap_cap_backoffs, vec![1, 2]);

    // Snapshot path: unexpected non-transient failure is never retried.
    let s_snap_err = Arc::new(Stand::new());
    let snap_err_calls = Arc::new(AtomicUsize::new(0));
    let snap_err_cb = snap_err_calls.clone();
    s_snap_err.on_vision_scan(Some(Arc::new(move |_frame, _budget| {
        snap_err_cb.fetch_add(1, Ordering::SeqCst);
        Err("picture link check failed unexpectedly, so no picture was sent.".into())
    })));
    let mut snap_err_backoffs = Vec::new();
    let snap_err_taken = retry_on_transient_vision_timeout(
        MAX_TRANSIENT_VISION_ATTEMPTS,
        || super::snap::take(s_snap_err.as_ref(), true),
        snap_hit_transient_vision_timeout,
        |attempt| snap_err_backoffs.push(attempt),
    );
    let super::snap::Taken::Snapshot(sn_err) = snap_err_taken else {
        panic!("expected snapshot: {snap_err_taken:?}");
    };
    assert!(sn_err.picture.is_none() && sn_err.no_picture);
    assert_eq!(
        sn_err.no_picture_why.as_deref(),
        Some("picture link check failed unexpectedly, so no picture was sent.")
    );
    assert_eq!(snap_err_calls.load(Ordering::SeqCst), 1);
    assert!(snap_err_backoffs.is_empty());
}

/// A clean window with no links and no sensitive fields comes back completely unpainted (pixel-for-pixel identical)
/// through both `get_app_state { picture: true }` and `snap::take` (including on-device Apple Vision on macOS).
#[test]
fn clean_window_comes_back_unpainted_in_look_and_snap() {
    #[cfg(target_os = "macos")]
    let _vision_guard = lock_and_warm_macos_vision();

    let s = Arc::new(Stand::new());
    // Replace TextEdit window 0 with clean controls only (no password field, no sensitive numbers, no links).
    s.add_window(
        TEXTEDIT,
        "Clean Memo",
        vec![
            f("AXWindow", "Clean Memo"),
            f("AXButton", "Save"),
            {
                let mut t = f("AXStaticText", "Hello world, order #1042 confirmed.");
                t.value = Some("Hello world, order #1042 confirmed.".into());
                t
            },
        ],
    );
    s.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s.focus_window(TEXTEDIT, Some(2));

    #[cfg(target_os = "macos")]
    let raw_frame = super::vision::macos::render_text_lines_rgba(
        600,
        400,
        [100.0, 80.0, 600.0, 400.0],
        [244, 246, 248, 255],
        &[("Hello world, order #1042 confirmed.", 36.0, 80.0, 20.0), ("Meeting at 14:30 in Room 4.", 36.0, 140.0, 20.0)],
        false,
    );
    #[cfg(not(target_os = "macos"))]
    let raw_frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [244, 246, 248, 255]);

    let expected_pixels = raw_frame.pixels.clone();
    let frame_copy = raw_frame.clone();
    s.on_frame(Some(Arc::new(move |_pid, _w| Some(frame_copy.clone()))));
    #[cfg(target_os = "macos")]
    s.on_vision_scan(Some(Arc::new(|frame, budget| super::vision::macos::scan_links_in_frame(frame, budget))));

    let r = room_with(s.clone());
    let out = look_with_picture_retrying_transient_vision_timeout(&r, "TextEdit");
    let png = out.image.unwrap_or_else(|| panic!("expected clean window PNG: {}", out.text));
    let (w, h, px) = decode_stored_png_rgba(&png).unwrap();
    assert_eq!((w, h), (600, 400));
    assert_eq!(px, expected_pixels, "clean window picture must come back completely unpainted");

    let snap_taken = take_snapshot_retrying_transient_vision_timeout(s.as_ref());
    let super::snap::Taken::Snapshot(sn) = snap_taken else { panic!("expected snapshot: {snap_taken:?}") };
    let sn_picture = sn.picture.as_deref().unwrap_or_else(|| {
        panic!(
            "expected clean snapshot PNG (no_picture={}, no_picture_why={:?})",
            sn.no_picture, sn.no_picture_why
        )
    });
    let sn_png = data_encoding::BASE64.decode(sn_picture.as_bytes()).unwrap();
    let (sw, sh, spx) = decode_stored_png_rgba(&sn_png).unwrap();
    assert_eq!((sw, sh), (600, 400));
    assert_eq!(spx, expected_pixels, "clean snapshot picture must come back completely unpainted");
}

/// `type_text` refuses non-settable fields (no card, nothing written, explains replace-only `set_value`),
/// restores the person's UTF-16 selection with Thai tone marks & emoji, and reports unclear on non-exact readback.
#[test]
fn type_text_settability_selection_restore_and_exact_readback() {
    let s = Arc::new(Stand::new().no_screen());
    // 1. Non-settable field -> refused at `ask` with NO card, mentions `set_value` / replacing on its own card, untouched.
    s.change(TEXTEDIT, 0, 2, |x| {
        x.value = Some("Original text".into());
        x.insert_settable = false;
    });
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let args = json!({"app": "TextEdit", "element_index": 3, "value": " extra"});
    match r.ask(TYPE_TEXT, &args) {
        Decision::Refuse(why) => {
            assert!(why.contains("replacing") && why.contains("set_value"), "{why}");
        }
        other => panic!("expected Refuse for non-settable field, got {}", match other { Decision::Free => "Free", Decision::Card(_) => "Card", Decision::Refuse(_) => "Refuse" }),
    }
    assert!(s.acts().is_empty());
    assert_eq!(s.again(&look_handle(&r, &s, TEXTEDIT, 2)).unwrap().value.as_deref(), Some("Original text"));

    // 2. Settable field with Thai tone marks + emoji + saved selection -> card says "Add to the end of",
    //    appends cleanly, and restores exact UTF-16 selection.
    let initial = "ผู้ใหญ่ 🚀 สำคัญ 🎉";
    s.change(TEXTEDIT, 0, 2, |x| {
        x.value = Some(initial.into());
        x.insert_settable = true;
        x.selected_range = Some((2, 4));
    });
    look(&r, "TextEdit");
    let add_args = json!({"app": "TextEdit", "element_index": 3, "value": " ที่นี่ 🌟"});
    let a = card(&r, TYPE_TEXT, &add_args);
    assert_eq!(a.shown.act, "append");
    assert_eq!(a.shown.title(), "Add to the end of text area in TextEdit?");
    assert!(a.shown.lines().contains("Add:  ที่นี่ 🌟"), "{}", a.shown.lines());
    assert!(r.answered(TYPE_TEXT, &add_args, &a));
    let rep = r.run(TYPE_TEXT, &add_args);
    assert!(!rep.error && rep.text.contains("Appended"), "{}", rep.text);
    assert_eq!(s.selected_range(TEXTEDIT, 0, 2), Some((2, 4)), "person's own selection must be restored");

    // 3. Field becomes non-settable between ask and run -> refused without writing.
    look(&r, "TextEdit");
    let a2 = card(&r, TYPE_TEXT, &add_args);
    assert!(r.answered(TYPE_TEXT, &add_args, &a2));
    s.change(TEXTEDIT, 0, 2, |x| x.insert_settable = false);
    let rep2 = r.run(TYPE_TEXT, &add_args);
    assert!(rep2.error && rep2.text.contains("replacing"), "{}", rep2.text);

    // 4. Non-exact readback (e.g. field drops or mangles text) -> reported as unclear, never retried by itself.
    s.change(TEXTEDIT, 0, 2, |x| {
        x.insert_settable = true;
        x.value = Some("hello".into());
    });
    look(&r, "TextEdit");
    let a3 = card(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " world"}));
    assert!(r.answered(TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " world"}), &a3));
    // Simulate app mangling the write (does not equal exact "hello world").
    s.on_type_text(Some(Arc::new(|_p, _w, _i, _t| Ok(()))));
    let rep3 = r.run(TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " world"}));
    s.on_type_text(None);
    assert!(!rep3.error && rep3.text.contains("unclear") && rep3.text.contains("do not repeat"), "{}", rep3.text);
}

fn look_handle(_r: &Room, s: &Stand, pid: i32, idx: usize) -> Handle {
    s.tree(pid, 0).unwrap().into_iter().nth(idx).unwrap().handle
}

/// Sixty made-up windows on macOS covering all six link presentations (10 single-element, 10 split over two
/// neighbouring elements, 10 half scrolled out, 10 percent-encoded, 10 in a photo of a chat, 10 as a CoreImage QR
/// code), routed through both `get_app_state { picture: true }` and `snap::take(..., true)` with Apple Vision enabled,
/// verified by decoding every finished PNG and running Apple Vision's text + barcode recognizer back over it to prove
/// zero tokens are readable.
#[cfg(target_os = "macos")]
#[test]
fn sixty_made_up_windows_leave_zero_tokens_readable_in_look_and_snap() {
    use super::vision::macos::{read_all_strings, render_qr_rgba, render_text_lines_rgba, scan_links_in_frame};

    let _vision_guard = lock_and_warm_macos_vision();

    const OCR_SAFE_DIGITS: [char; 4] = ['3', '4', '7', '9'];
    let paths = ["/approve/", "/delete/", "/join/"];
    for case in 0..60usize {
        let kind = case / 10; // 0=single, 1=split, 2=half-scrolled, 3=percent-encoded, 4=photo, 5=QR
        let sub = case % 10;
        let path = paths[case % paths.len()];
        // Encode `case` in base-4 using only OCR-unambiguous digits and uppercase letters (avoiding 0/O/Q/D, 1/I/l,
        // 2/Z, 5/S, 6/G, and 8/B confusion at small point sizes) while keeping 60 unique 10-character tokens.
        let d2 = OCR_SAFE_DIGITS[(case / 16) % 4];
        let d1 = OCR_SAFE_DIGITS[(case / 4) % 4];
        let d0 = OCR_SAFE_DIGITS[case % 4];
        let token = format!("K{d2}{d1}M9X{d0}H74");
        let full_url = format!("https://app.manut.xyz{path}{token}");

        let s = Arc::new(Stand::new());
        let region = [100.0, 80.0, 640.0, 320.0];
        let mut nodes = vec![f("AXWindow", &format!("Win {case}")), f("AXButton", "Close")];
        nodes[0].frame = [100, 80, 640, 320];
        nodes[1].frame = [120, 96, 80, 24];

        let raw_frame = match kind {
            0 => {
                // Link in one AX element + rendered text line.
                let mut el = f("AXStaticText", &format!("Click {full_url}"));
                el.frame = [120, 150, 580, 34];
                nodes.push(el);
                render_text_lines_rgba(
                    640,
                    320,
                    region,
                    [245, 245, 245, 255],
                    &[("Safe summary line", 28.0, 32.0, 18.0), (&format!("Click {full_url}"), 24.0, 80.0, 18.0)],
                    false,
                )
            }
            1 => {
                // Link cut over two neighbouring AXStaticText elements (alternating split inside path vs inside token).
                let cut = if sub % 2 == 0 {
                    full_url.len() - token.len() - 4
                } else {
                    full_url.len() - token.len() / 2
                };
                let left_part = &full_url[..cut];
                let right_part = &full_url[cut..];
                let mut a = f("AXStaticText", left_part);
                a.frame = [120, 150, 290, 34];
                let mut b = f("AXStaticText", right_part);
                b.frame = [410, 150, 290, 34];
                nodes.push(a);
                nodes.push(b);
                render_text_lines_rgba(
                    640,
                    320,
                    region,
                    [245, 245, 245, 255],
                    &[(left_part, 24.0, 80.0, 16.0), (right_part, 318.0, 80.0, 16.0)],
                    false,
                )
            }
            2 => {
                // Half scrolled out: left-edge clipped ("pprove/TOKEN"), inset-scrolled-pane clipped at vx=0.28
                // ("rove/TOKEN" / "oin/TOKEN" / "elete/TOKEN"), and right-clipped (".../approve/TOK").
                let (visible, draw_x) = match sub % 3 {
                    0 => (format!("{}{token}", &path[2..]), 2.0),
                    1 => {
                        let inset_stem = match path {
                            "/approve/" => "rove/",
                            "/delete/" => "elete/",
                            _ => "oin/",
                        };
                        (format!("{inset_stem}{token}"), 180.0)
                    }
                    _ => (full_url.clone(), 310.0),
                };
                // Even if the AX tree does NOT hold the scrolled pixel text (worst case: canvas/scrolled image),
                // Vision alone must still catch and paint it!
                render_text_lines_rgba(
                    640,
                    320,
                    region,
                    [245, 245, 245, 255],
                    &[(&visible, draw_x, 120.0, 18.0)],
                    false,
                )
            }
            3 => {
                // Percent-encoded path or slash (e.g. %61pprove or %2Fapprove%2F).
                let encoded = if sub % 2 == 0 {
                    full_url.replacen("/a", "/%61", 1).replacen("/d", "/%64", 1).replacen("/j", "/%6A", 1)
                } else {
                    format!("https://app.manut.xyz%2F{}%2F{token}", path.trim_matches('/'))
                };
                let mut el = f("AXStaticText", &encoded);
                el.frame = [120, 150, 580, 34];
                nodes.push(el);
                render_text_lines_rgba(
                    640,
                    320,
                    region,
                    [245, 245, 245, 255],
                    &[(&encoded, 24.0, 80.0, 17.0)],
                    false,
                )
            }
            4 => {
                // Photo of a chat: AX tree holds ONLY an AXImage with NO link text at all; Vision must catch & paint it.
                let mut img = f("AXImage", "Chat photo");
                img.frame = [120, 120, 560, 240];
                nodes.push(img);
                render_text_lines_rgba(
                    640,
                    320,
                    region,
                    [232, 236, 228, 255],
                    &[("Buddy sent a link:", 44.0, 66.0, 18.0), (&full_url, 44.0, 118.0, 18.0)],
                    true,
                )
            }
            _ => {
                // Real scannable QR code: AX tree holds ONLY an AXImage; Vision barcode detector must catch & paint it.
                let mut img = f("AXImage", "QR code");
                img.frame = [200, 110, 220, 220];
                nodes.push(img);
                render_qr_rgba(640, 320, region, &full_url, 220, 50, 200)
            }
        };

        // Pre-check: prove the token (or visible prefix for right-clipped) IS actually readable by Vision BEFORE masking
        // on photo/QR/single/split/percent-encoded cases so the test can never pass vacuously!
        let before_strings = read_all_strings(&raw_frame).expect("pre-mask Vision read");
        let before_joined = before_strings.join(" ");
        let is_right_clipped = kind == 2 && sub % 3 == 2;
        let probe_tok = if is_right_clipped { &token[..4] } else { &token };
        assert!(
            before_joined.contains(probe_tok) || before_joined.replace(' ', "").contains(probe_tok),
            "case {case} (kind={kind}): test fixture did not render readable token {probe_tok:?} before masking! saw: {before_strings:?}"
        );
        // Reject ANY 4-char window of the visible token (not just the whole 10-char string) so partial leaks fail.
        let tok_windows: Vec<&str> = (0..=probe_tok.len().saturating_sub(4))
            .map(|i| &probe_tok[i..i + 4])
            .collect();

        let win_slot = {
            s.add_window(TEXTEDIT, &format!("Win {case}"), nodes);
            2usize
        };
        // Restore exact custom frames (add_window overwrites frames; re-apply ours cleanly).
        s.change(TEXTEDIT, win_slot, 0, |x| x.frame = [100, 80, 640, 320]);
        s.change(TEXTEDIT, win_slot, 1, |x| x.frame = [120, 96, 80, 24]);
        match kind {
            0 | 3 => s.change(TEXTEDIT, win_slot, 2, |x| x.frame = [120, 150, 580, 34]),
            1 => {
                s.change(TEXTEDIT, win_slot, 2, |x| x.frame = [120, 150, 290, 34]);
                s.change(TEXTEDIT, win_slot, 3, |x| x.frame = [410, 150, 290, 34]);
            }
            4 => s.change(TEXTEDIT, win_slot, 2, |x| x.frame = [120, 120, 560, 240]),
            5 => s.change(TEXTEDIT, win_slot, 2, |x| x.frame = [200, 110, 220, 220]),
            _ => {}
        }
        s.reorder_windows(TEXTEDIT, vec![win_slot, 0, 1]);
        s.focus_window(TEXTEDIT, Some(win_slot));

        let f_clone = raw_frame.clone();
        s.on_frame(Some(Arc::new(move |_pid, _w| Some(f_clone.clone()))));
        s.on_vision_scan(Some(Arc::new(|frame, budget| scan_links_in_frame(frame, budget))));

        // Path 1: `get_app_state { picture: true }`
        let r = room_with(s.clone());
        let out = look_with_picture_retrying_transient_vision_timeout(&r, "TextEdit");
        assert!(!out.text.contains(probe_tok), "case {case} (kind={kind}): token leaked in look tree: {}", out.text);
        let png = out.image.unwrap_or_else(|| panic!("case {case} (kind={kind}): missing PNG: {}", out.text));
        let (pw, ph, ppx) = decode_stored_png_rgba(&png).unwrap();
        let after_look = read_all_strings(&RgbaFrame { width: pw, height: ph, region, pixels: ppx }).expect("post-mask Vision read");
        let after_look_joined = after_look.join(" ");
        let after_look_compact = after_look_joined.replace(' ', "");
        for win4 in &tok_windows {
            assert!(
                !after_look_joined.contains(win4) && !after_look_compact.contains(win4),
                "case {case} (kind={kind}): Vision still read token fragment {win4:?} after look masking! saw: {after_look:?}"
            );
        }

        // Path 2: Snapshot key (`snap::take(..., true)`)
        let snap_taken = take_snapshot_retrying_transient_vision_timeout(s.as_ref());
        let super::snap::Taken::Snapshot(sn) = snap_taken else { panic!("case {case}: expected snapshot: {snap_taken:?}") };
        assert!(!sn.text.contains(probe_tok), "case {case} (kind={kind}): token leaked in snapshot text: {}", sn.text);
        let sn_picture = sn.picture.as_deref().unwrap_or_else(|| {
            panic!(
                "case {case} (kind={kind}): expected masked snapshot PNG (no_picture={}, no_picture_why={:?})",
                sn.no_picture, sn.no_picture_why
            )
        });
        let sn_png = data_encoding::BASE64.decode(sn_picture.as_bytes()).unwrap();
        let (sw, sh, spx) = decode_stored_png_rgba(&sn_png).unwrap();
        let after_snap = read_all_strings(&RgbaFrame { width: sw, height: sh, region, pixels: spx }).expect("post-mask snap Vision read");
        let after_snap_joined = after_snap.join(" ");
        let after_snap_compact = after_snap_joined.replace(' ', "");
        for win4 in &tok_windows {
            assert!(
                !after_snap_joined.contains(win4) && !after_snap_compact.contains(win4),
                "case {case} (kind={kind}): Vision still read token fragment {win4:?} after snapshot masking! saw: {after_snap:?}"
            );
        }
    }

    // Verify after all 60 timed cases that Vision's 0-duration and 1 ns budgets both fail closed (`recv_timeout`),
    // so the detached worker from the 1 ns probe never competes with timed scans for CPU or concurrency slots.
    let tiny = RgbaFrame::new_solid(64, 64, [0.0, 0.0, 64.0, 64.0], [240, 240, 240, 255]);
    assert!(scan_links_in_frame(&tiny, Duration::ZERO).is_err());
    assert!(scan_links_in_frame(&tiny, Duration::from_nanos(1)).is_err());
    // Run one synchronous Vision pass on the same tiny frame before dropping `_vision_guard` so the detached
    // 1 ns probe thread finishes and releases its slot before any other macOS Vision test runs.
    let _ = read_all_strings(&tiny);
}

/// Compiles and launches the repo's `.accessory` background `computer_fixture.swift` (zero focus stealing), calls
/// `Mac::type_text` on its `NSTextView` containing Thai tone marks and astral emoji before and after one bold word
/// (`สำคัญ`), and verifies:
/// 1. the bold word stays the only bold word after `type_text`,
/// 2. the full text is exact `old + new`,
/// 3. the person's own selection is restored, and
/// 4. a non-insertable field is refused by `Mac::can_insert_text` / `Mac::type_text` and left untouched.
#[cfg(target_os = "macos")]
#[test]
fn fixture_nstextview_preserves_single_bold_word_with_thai_and_emoji_and_rejects_non_insertable() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};

    use super::mac::{accessibility_granted, Mac};

    if !accessibility_granted() {
        eprintln!("skipping real AX fixture test because Accessibility is not granted in this environment");
        return;
    }

    let fixture_src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/computer_fixture.swift");
    assert!(fixture_src.exists(), "missing fixture source: {}", fixture_src.display());
    let bin = std::env::temp_dir().join(format!("manut-computer-fixture-rich-{}", std::process::id()));
    let compile = Command::new("swiftc")
        .arg(&fixture_src)
        .arg("-o")
        .arg(&bin)
        .output()
        .expect("run swiftc");
    assert!(compile.status.success(), "swiftc failed: {}", String::from_utf8_lossy(&compile.stderr));

    struct BinCleanup(std::path::PathBuf);
    impl Drop for BinCleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _bin_guard = BinCleanup(bin.clone());

    let mut child = Command::new(&bin)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn computer_fixture");

    struct ChildCleanup(Option<std::process::Child>);
    impl Drop for ChildCleanup {
        fn drop(&mut self) {
            if let Some(mut c) = self.0.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
    }

    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let mut reader = BufReader::new(stdout);
    let mut child_guard = ChildCleanup(Some(child));

    let mut ready = String::new();
    reader.read_line(&mut ready).expect("read READY line");
    let pid: i32 = ready
        .trim()
        .strip_prefix("READY ")
        .expect("expected READY <pid>")
        .parse()
        .expect("parse fixture pid");

    let mac = Mac::new();
    // Wait briefly for AppKit to register the background window in AXWindows.
    let mut nodes = Vec::new();
    for _ in 0..30 {
        if let Ok(list) = mac.tree(pid, 0) {
            if list.iter().any(|n| n.role == "AXTextArea") {
                nodes = list;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let text_area = nodes.iter().find(|n| n.role == "AXTextArea").expect("AXTextArea in computer_fixture");
    let locked = nodes
        .iter()
        .find(|n| n.value.as_deref() == Some("Locked note") || n.label == "Locked Field")
        .expect("read-only locked field in computer_fixture");
    let ro_selectable = nodes
        .iter()
        .find(|n| n.value.as_deref() == Some("Selectable only") || n.label == "Readonly Selectable Field")
        .expect("read-only selectable field in computer_fixture");

    let initial_text = "ผู้ใหญ่ 🚀 สำคัญ 🎉 บันทึก";
    assert!(mac.can_insert_text(&text_area.handle), "NSTextView must allow AXSelectedTextRange + AXSelectedText");
    let appended = " ที่นี่ 🌟";
    mac.type_text(&text_area.handle, pid, initial_text, appended).expect("Mac::type_text on NSTextView");
    // Verify live AX readback equals exact `old + new`.
    let readback = mac.again(&text_area.handle).expect("readback NSTextView");
    assert_eq!(readback.value.as_deref(), Some("ผู้ใหญ่ 🚀 สำคัญ 🎉 บันทึก ที่นี่ 🌟"));

    // Both non-insertable shapes (non-selectable AND selectable-only) must refuse and stay untouched.
    assert!(!mac.can_insert_text(&locked.handle), "locked field must report can_insert_text = false");
    let err = mac.type_text(&locked.handle, pid, "Locked note", " nope").unwrap_err();
    assert!(err.contains("replacing"), "{err}");
    assert!(!mac.can_insert_text(&ro_selectable.handle), "read-only selectable field must report can_insert_text = false");
    let err2 = mac.type_text(&ro_selectable.handle, pid, "Selectable only", " nope").unwrap_err();
    assert!(err2.contains("replacing"), "{err2}");

    // Dump fixture internal NSTextStorage attributes & selection.
    writeln!(stdin, "DUMP").unwrap();
    stdin.flush().unwrap();
    let mut dump_line = String::new();
    reader.read_line(&mut dump_line).expect("read DUMP JSON");
    let state: Value = serde_json::from_str(dump_line.trim()).expect("parse DUMP JSON");

    // Cleanly terminate fixture before assertions so it never lingers on failure.
    let _ = writeln!(stdin, "QUIT");
    let _ = stdin.flush();
    drop(stdin);
    if let Some(mut c) = child_guard.0.take() {
        let _ = c.wait();
    }

    assert_eq!(state["isActive"], json!(false), "rich-text fixture must stay strictly in background");
    assert_eq!(state["text"], json!("ผู้ใหญ่ 🚀 สำคัญ 🎉 บันทึก ที่นี่ 🌟"));
    assert_eq!(state["selectedRange"], json!([0, 7]), "person's selection must be restored");
    assert_eq!(state["lockedField"], json!("Locked note"), "non-insertable locked field must stay untouched");
    assert_eq!(state["readonlySelectableField"], json!("Selectable only"), "read-only selectable field must stay untouched");
    let bold_runs = state["boldRuns"].as_array().expect("boldRuns array");
    assert_eq!(bold_runs.len(), 1, "ONLY the single bold word may stay bold, got: {bold_runs:?}");
    assert_eq!(bold_runs[0]["text"], json!("สำคัญ"), "bold run shifted or spread: {bold_runs:?}");
}

/// Regression tests for split-link AX deduplication, non-inline roles, boundary newlines, differing label/value,
/// and preserving Pass-1 `[hidden]` caption/sensitive-field masks without ever unmasking them.
#[test]
fn privacy_split_link_handles_axlink_duplicates_non_inline_newlines_differing_label_and_preserves_pass1_masks() {
    use super::privacy::mask_nodes_detailed;
    use super::room::Node;

    let mk = |role: &str, label: &str, value: Option<&str>, depth: usize| Node {
        handle: Arc::new(depth) as Handle,
        role: role.into(),
        subrole: String::new(),
        label: label.into(),
        value: value.map(str::to_string),
        enabled: true,
        depth,
        address: None,
    };

    // 1. WebKit/Safari duplicate AXLink + child AXStaticText split link: zero token leak and all 4 painted.
    let mut dup_nodes = vec![
        mk("AXWindow", "Browser", None, 0),
        mk("AXLink", "https://app.manut.xyz/ap", None, 2),
        mk("AXStaticText", "", Some("https://app.manut.xyz/ap"), 3),
        mk("AXLink", "prove/SECRET123", None, 2),
        mk("AXStaticText", "", Some("prove/SECRET123"), 3),
    ];
    let plan = mask_nodes_detailed(&mut dup_nodes);
    for (i, n) in dup_nodes.iter().enumerate() {
        assert!(!n.label.contains("SECRET123"), "node[{i}].label leaked: {}", n.label);
        assert!(!n.value.as_deref().unwrap_or("").contains("SECRET123"), "node[{i}].value leaked: {:?}", n.value);
    }
    for i in [1usize, 2, 3, 4] {
        assert!(plan.whole.contains(&i), "node[{i}] must be painted in plan.whole: {:?}", plan.whole);
    }

    // 2. Non-inline role + empty container + boundary newline + differing label & value.
    let mut mixed_nodes = vec![
        mk("AXWindow", "App", None, 0),
        mk("AXStaticText", "https://app.manut.xyz/approve/\n", None, 2),
        mk("AXRow", "", None, 2),
        mk("AXTextField", "Token: SECRET789", Some("SECRET789"), 3),
    ];
    let plan2 = mask_nodes_detailed(&mut mixed_nodes);
    assert!(!mixed_nodes[3].value.as_deref().unwrap_or("").contains("SECRET789"), "{:?}", mixed_nodes[3].value);
    assert!(!mixed_nodes[3].label.contains("SECRET789"), "{}", mixed_nodes[3].label);
    assert!(plan2.whole.contains(&1) && plan2.whole.contains(&3), "{:?}", plan2.whole);

    // 3. Pass-1 `[hidden]` caption mask MUST NOT be unmasked AND split tail in next element MUST still be hidden!
    let mut cap_nodes = vec![
        mk("AXWindow", "Auth", None, 0),
        mk("AXStaticText", "Password", None, 2),
        mk("AXStaticText", "mySecretPwd https://x.com/approve/AA", None, 2),
        mk("AXStaticText", "BB", None, 2),
    ];
    let plan3 = mask_nodes_detailed(&mut cap_nodes);
    assert_eq!(cap_nodes[2].label, "[hidden]", "Pass-1 caption mask must never be unmasked");
    assert!(!cap_nodes[2].label.contains("mySecretPwd"), "{}", cap_nodes[2].label);
    assert!(!cap_nodes[3].label.contains("BB"), "split tail must still be redacted: {}", cap_nodes[3].label);
    assert!(plan3.whole.contains(&2) && plan3.whole.contains(&3), "{:?}", plan3.whole);
}

/// Snapshot text hides cross-element split links even when an element already contains `'…'` or also contains a
/// single-element link, and propagates `no_picture_why` when Vision fails or times out.
#[test]
fn snap_hides_split_links_with_ellipsis_and_single_link_and_reports_no_picture_why() {
    let s = Arc::new(Stand::new());
    s.add_window(
        TEXTEDIT,
        "Split Snap",
        vec![
            f("AXWindow", "Split Snap"),
            f("AXStaticText", "https://app.manut.xyz/ap"),
            f("AXStaticText", "prove/SECRET123…"),
            f("AXStaticText", "https://app.manut.xyz/ap"),
            f("AXStaticText", "prove/SPLIT99 https://app.manut.xyz/approve/ONE88"),
        ],
    );
    s.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s.focus_window(TEXTEDIT, Some(2));
    s.on_vision_scan(Some(Arc::new(|_frame, _budget| Err("picture link check took longer than 1 second, so no picture was sent.".into()))));

    let super::snap::Taken::Snapshot(sn) = super::snap::take(s.as_ref(), true) else {
        panic!("expected Snapshot");
    };
    assert!(!sn.text.contains("SECRET123"), "leaked SECRET123: {}", sn.text);
    assert!(!sn.text.contains("SPLIT99"), "leaked SPLIT99: {}", sn.text);
    assert!(!sn.text.contains("ONE88"), "leaked ONE88: {}", sn.text);
    assert!(sn.picture.is_none() && sn.no_picture);
    assert!(
        sn.no_picture_why.as_deref().is_some_and(|w| w.contains("1 second")),
        "expected no_picture_why to report Vision timeout: {:?}",
        sn.no_picture_why
    );
}

/// `AXBoundsForRange` falls back to painting the whole control when live `AXValue` contained `\p{Cf}` format chars
/// (which `Room::tidy` strips) OR when a mid-capture scroll changes the range bounds between before/after queries.
#[test]
fn bounds_for_range_promotes_cf_format_chars_and_scroll_toctou_to_whole_control() {
    // 1. Live AXValue with invisible `\u{200B}` before a link line -> must promote to whole control!
    let s = Arc::new(Stand::new());
    let cleaned_line2_start = "Line 1\n".encode_utf16().count();
    let cleaned_line2_len = "https://app.manut.xyz/approve/TOKCF99".encode_utf16().count();
    let mut area = f("AXTextArea", "Notes");
    area.value = Some("Line 1\u{200B}\u{200B}\nhttps://app.manut.xyz/approve/TOKCF99".into());
    s.add_window(TEXTEDIT, "CF Test", vec![f("AXWindow", "CF Test"), area]);
    s.change(TEXTEDIT, 2, 0, |x| x.frame = [100, 80, 600, 400]);
    s.change(TEXTEDIT, 2, 1, |x| {
        x.frame = [120, 110, 400, 140];
        // Even if `text_bounds` would only paint line 1 (`y=110..130`), `\p{Cf}` must force whole-control painting
        // (`y=110..250`), covering line 2 (`y=210`) as well!
        x.line_bounds = vec![(cleaned_line2_start, cleaned_line2_len, [120, 110, 400, 20])];
    });
    s.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s.focus_window(TEXTEDIT, Some(2));
    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    let png = out.image.expect("expected masked PNG");
    let (w, _h, px) = decode_stored_png_rgba(&png).unwrap();
    // Point inside the bottom half of the AXTextArea (local x=100, y=130 -> global x=200, y=210) MUST be MASK_RGBA.
    let idx = (130 * w as usize + 100) * 4;
    assert_eq!(&px[idx..idx + 4], &MASK_RGBA, "\\p{{Cf}} in AXValue must promote line-bounds to whole-control paint");

    // 2. Scroll TOCTOU: `text_bounds` returns y=110 before capture and y=150 after capture -> whole-control paint!
    let s2 = Arc::new(Stand::new());
    let line2_start = "Safe line\n".encode_utf16().count();
    let line2_len = "https://app.manut.xyz/approve/TOKSCROLL99".encode_utf16().count();
    let mut area2 = f("AXTextArea", "Notes");
    area2.value = Some("Safe line\nhttps://app.manut.xyz/approve/TOKSCROLL99".into());
    s2.add_window(TEXTEDIT, "Scroll TOCTOU", vec![f("AXWindow", "Scroll TOCTOU"), area2]);
    s2.change(TEXTEDIT, 2, 0, |x| x.frame = [100, 80, 600, 400]);
    s2.change(TEXTEDIT, 2, 1, |x| {
        x.frame = [120, 110, 400, 140];
        x.line_bounds = vec![(line2_start, line2_len, [120, 110, 400, 20])];
    });
    let frame_calls = Arc::new(AtomicUsize::new(0));
    let s2_mut = Arc::clone(&s2);
    let fc = Arc::clone(&frame_calls);
    s2.on_frame(Some(Arc::new(move |_pid, _w| {
        // Shift `line_bounds` on every capture so even after `wait_for_calm`'s local frame samples, the final picture
        // capture still observes a mid-capture scroll between its pre-capture and post-capture `text_bounds` queries.
        let n = fc.fetch_add(1, Ordering::SeqCst) + 1;
        let shifted_y = 110 + ((n % 3) as i64) * 20;
        s2_mut.change(TEXTEDIT, 2, 1, |x| {
            x.line_bounds = vec![(line2_start, line2_len, [120, shifted_y, 400, 20])];
        });
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [235, 240, 245, 255]))
    })));
    s2.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s2.focus_window(TEXTEDIT, Some(2));
    let r2 = room_with(s2.clone());
    let out2 = look_with_picture(&r2, "TextEdit");
    let png2 = out2.image.expect("expected masked PNG");
    let (w2, _h2, px2) = decode_stored_png_rgba(&png2).unwrap();
    // Point at local (100, 130) (global x=200, y=210, outside both y=110..130 and y=150..170, inside whole control
    // y=110..250) MUST be MASK_RGBA!
    let idx2 = (130 * w2 as usize + 100) * 4;
    assert_eq!(&px2[idx2..idx2 + 4], &MASK_RGBA, "scroll TOCTOU between text_bounds queries must fall back to whole-control paint");
}

/// Ask-card preview pictures (`card_picture` and `spot_card_picture`) mask approval links just like full pictures.
#[test]
fn ask_card_preview_masks_approval_links() {
    let s = Arc::new(Stand::new());
    let mut link_el = f("AXStaticText", "https://app.manut.xyz/approve/CARDLINK99");
    link_el.value = Some("https://app.manut.xyz/approve/CARDLINK99".into());
    s.add_window(TEXTEDIT, "Card Preview", vec![f("AXWindow", "Card Preview"), f("AXButton", "OK"), link_el]);
    s.change(TEXTEDIT, 2, 0, |x| x.frame = [100, 80, 600, 400]);
    s.change(TEXTEDIT, 2, 1, |x| x.frame = [120, 110, 120, 30]);
    s.change(TEXTEDIT, 2, 2, |x| x.frame = [120, 110, 300, 40]);
    s.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s.focus_window(TEXTEDIT, Some(2));

    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let a = card(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    let b64 = a.shown.picture.as_deref().expect("expected card preview PNG");
    let png = data_encoding::BASE64.decode(b64.as_bytes()).unwrap();
    let (w, h, px) = decode_stored_png_rgba(&png).unwrap();
    let mid = ((h as usize / 2) * w as usize + (w as usize / 2)) * 4;
    assert_eq!(&px[mid..mid + 4], &MASK_RGBA, "ask-card preview must paint over overlapping approval link");
}

/// Concurrent edit before `type_text` refuses with append-specific wording (`APPEND_HELD_CHANGED`, never "in place of
/// everything") and `Desk::type_text` itself enforces `expected_before` atomically.
#[test]
fn type_text_concurrent_edit_refuses_with_append_held_changed() {
    let s = Arc::new(Stand::new().no_screen());
    s.change(TEXTEDIT, 0, 2, |x| {
        x.value = Some("Initial".into());
        x.insert_settable = true;
    });
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let args = json!({"app": "TextEdit", "element_index": 3, "value": " more"});
    let a = card(&r, TYPE_TEXT, &args);
    assert!(r.answered(TYPE_TEXT, &args, &a));
    // Field changes after the card was approved.
    s.change(TEXTEDIT, 0, 2, |x| x.value = Some("Changed by person".into()));
    let rep = r.run(TYPE_TEXT, &args);
    assert!(rep.error, "{}", rep.text);
    assert!(rep.text.contains("holds other text") && rep.text.contains("nothing was added"), "{}", rep.text);
    assert!(!rep.text.contains("in place of everything"), "must not claim append replaces whole field: {}", rep.text);

    // Direct `Desk::type_text` call with stale `expected_before` also refuses without mutating.
    let handle = look_handle(&r, &s, TEXTEDIT, 2);
    let err = s.type_text(&handle, TEXTEDIT, "Initial", " more").unwrap_err();
    assert!(err.contains("holds other text") && err.contains("nothing was added") && !err.contains("in place of everything"), "{err}");
    assert_eq!(s.again(&handle).unwrap().value.as_deref(), Some("Changed by person"));
}

/// Item 414: `Cmd+S` on the fake desk gives one card naming both menu item and shortcut (`Choose File › Save…
/// (Cmd+S) in TextEdit?`) and one menu press, with ZERO key events, across US, French, and Thai keyboard layouts.
/// Also verifies 0 enabled matches (disabled item) and 2 enabled matches fall back to `Target::Key` with
/// `brings_front = true`.
#[test]
fn cmd_s_turns_into_one_card_and_one_menu_press_with_zero_key_events_across_us_french_and_thai_layouts() {
    use super::keys::Keyboard;
    use super::room::MenuShortcut;
    use super::stand::{layout, FRENCH, OWN, THAI, US};

    let layouts = [
        ("U.S.", layout("U.S.", &US), vec![]),
        ("French", layout("French", &FRENCH), vec![layout("U.S.", &US)]),
        ("Thai", layout("Thai", &THAI), vec![layout("U.S.", &US)]),
    ];

    for (name, cur, others) in layouts {
        let s = Arc::new(Stand::new().no_screen());
        s.set_keyboard(Some(Keyboard { current: cur, others }));
        // Even while Manut AI (`OWN`) is frontmost (person clicked Allow once), a menu-matched shortcut runs cleanly
        // via AXPress on the menu item with ZERO key events and ZERO app activations.
        s.front_app(Some(OWN));
        s.set_menu_shortcuts(
            TEXTEDIT,
            vec![MenuShortcut {
                path: vec!["File".into(), "Save…".into()],
                enabled: true,
                cmd_char: Some("S".into()),
                virtual_key: None,
                modifiers: 0, // Command only (kAXMenuItemModifierNone)
            }],
        );
        let r = room_with(s.clone());
        look(&r, "TextEdit");

        let args = json!({"app": "TextEdit", "key": "Cmd+S"});
        let a = card(&r, KEY, &args);
        assert_eq!(a.shown.act, "menu", "{name}");
        assert_eq!(a.shown.title(), "Choose File › Save… (Cmd+S) in TextEdit?", "{name}");
        assert_eq!(a.shown.menu.as_deref(), Some(&["File".to_string(), "Save…".to_string()][..]), "{name}");
        assert_eq!(a.shown.keys.as_deref(), Some("Cmd+S"), "{name}");
        assert!(r.answered(KEY, &args, &a), "{name}");
        let rep = r.run(KEY, &args);
        assert!(!rep.error && rep.text.starts_with("Chose File › Save… in TextEdit."), "{name}: {}", rep.text);

        let acts = s.acts();
        assert_eq!(acts, [format!("menu {TEXTEDIT} File › Save…")], "{name}: {acts:?}");
        assert!(s.key_posted_fronts().is_empty(), "{name}: zero key events must be posted");
        assert!(!s.calls().iter().any(|c| c.starts_with("activate")), "{name}: menu match need not activate");
    }

    // Disabled menu item (0 enabled matches) -> falls back to `Target::Key` with `brings_front = true`.
    let s_dis = Arc::new(Stand::new().no_screen());
    s_dis.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut {
            path: vec!["File".into(), "Save…".into()],
            enabled: false,
            cmd_char: Some("S".into()),
            virtual_key: None,
            modifiers: 0,
        }],
    );
    let r_dis = room_with(s_dis.clone());
    let c_dis = card(&r_dis, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert_eq!(c_dis.shown.act, "key");
    assert_eq!(c_dis.shown.brings_front, Some(true));
    assert!(c_dis.shown.lines().contains("TextEdit will be brought to the front."));

    // Two enabled matches -> ambiguous, falls back to `Target::Key`.
    let s_dup = Arc::new(Stand::new().no_screen());
    s_dup.set_menu_shortcuts(
        TEXTEDIT,
        vec![
            MenuShortcut { path: vec!["File".into(), "Save…".into()], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 },
            MenuShortcut { path: vec!["Edit".into(), "Save Copy…".into()], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 },
        ],
    );
    let r_dup = room_with(s_dup.clone());
    let c_dup = card(&r_dup, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert_eq!(c_dup.shown.act, "key");
    assert_eq!(c_dup.shown.brings_front, Some(true));
}

/// Item 414: in 1,000 random orders of changing apps (including concurrent background threads flipping `front`
/// between Manut AI, TextEdit, Notes, and None, plus activation delays and third-app takeovers), ZERO key events are
/// ever posted while another app is active. Also verifies activation is attempted ONLY from Manut AI (`OWN`), never
/// from a third app (`NOTES`).
#[test]
fn thousand_random_app_switching_orders_never_post_a_key_while_another_app_is_active() {
    use std::sync::atomic::AtomicBool;
    use super::stand::{NOTES, OWN};

    let s = Arc::new(Stand::new().no_screen());
    let r = Arc::new(room_with(s.clone()));
    look(&r, "TextEdit");

    // 1. Deterministic check: starting from a third app (Notes) refuses WITHOUT calling `activate` or posting a key.
    s.front_app(Some(NOTES));
    let before_calls = s.calls().len();
    let args = json!({"app": "TextEdit", "key": "Return"});
    let rep_third = allow_and_run(&r, KEY, &args);
    assert!(rep_third.error && rep_third.text.contains("Another app is in front"), "{}", rep_third.text);
    assert!(!s.calls()[before_calls..].iter().any(|c| c.starts_with("activate")), "must never activate from a 3rd app");
    assert!(s.key_posted_fronts().is_empty());

    // 2. Starting from Manut AI (`OWN`): activates TextEdit, waits until active, and posts only while active.
    s.front_app(Some(OWN));
    let rep_own = allow_and_run(&r, KEY, &args);
    assert!(!rep_own.error, "{}", rep_own.text);
    assert_eq!(s.key_posted_fronts(), vec![(TEXTEDIT, Some(TEXTEDIT))]);

    // 3. 1,000 randomized trials (including multithreaded concurrent front-app flipping) -> 0 keys ever posted while
    //    `front != Some(TEXTEDIT)`!
    let mut seed: u64 = 0x5EED_0414_0414_1000;
    let next_u64 = |st: &mut u64| -> u64 {
        *st = st.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        *st
    };

    let mut posted_total = 0usize;
    let mut refused_total = 0usize;
    let candidates = [Some(OWN), Some(TEXTEDIT), Some(NOTES), None];

    for trial in 0..1_000usize {
        // Use upper LCG bits so `initial` and `mode` vary independently across all 16 pairs.
        let initial = candidates[((next_u64(&mut seed) >> 32) as usize) % candidates.len()];
        let mode = ((next_u64(&mut seed) >> 32) as usize) % 4;
        s.front_app(initial);

        let s_act = Arc::clone(&s);
        let flip_seed = next_u64(&mut seed);
        match mode {
            0 => {
                // Normal activation: TextEdit comes to front.
                s.on_activate(None);
            }
            1 => {
                // Activation fails to bring TextEdit forward before timeout (stays on OWN).
                s.on_activate(Some(Arc::new(|_pid| Ok(()))));
            }
            2 => {
                // Person switches to a third app (Notes) right during activation!
                s.on_activate(Some(Arc::new(move |_pid| {
                    s_act.front_app(Some(NOTES));
                    Ok(())
                })));
            }
            _ => {
                // Concurrent flipper thread races against `run`!
                s.on_activate(Some(Arc::new(move |pid| {
                    if flip_seed & 1 == 0 {
                        s_act.front_app(Some(pid));
                    } else {
                        s_act.front_app(Some(NOTES));
                    }
                    Ok(())
                })));
            }
        }

        let stop_flip = Arc::new(AtomicBool::new(false));
        let flipper = if trial % 10 == 0 {
            let s_fl = Arc::clone(&s);
            let sf = Arc::clone(&stop_flip);
            let mut fseed = next_u64(&mut seed);
            Some(std::thread::spawn(move || {
                while !sf.load(Ordering::Relaxed) {
                    fseed = fseed.wrapping_mul(6364136223846793005).wrapping_add(1);
                    let pick = candidates[(fseed as usize) % candidates.len()];
                    s_fl.front_app(pick);
                    std::thread::yield_now();
                }
            }))
        } else {
            None
        };

        let before_n = s.key_posted_fronts().len();
        let before_attempt = s.key_attempted_fronts().len();
        let before_act = s.activate_attempts().len();
        let rep = allow_and_run(&r, KEY, &args);
        stop_flip.store(true, Ordering::Relaxed);
        if let Some(h) = flipper {
            let _ = h.join();
        }
        // On deterministic single-threaded trials (900 of 1,000), prove `room.rs` itself never even attempts
        // `Desk::key` while another app is active and never attempts `Desk::activate` from anything other than Manut AI.
        if trial % 10 != 0 {
            for &(pid, front_at_attempt) in &s.key_attempted_fronts()[before_attempt..] {
                assert_eq!(
                    front_at_attempt,
                    Some(pid),
                    "trial {trial}: room.rs attempted Desk::key({pid}) while active app was {front_at_attempt:?}"
                );
            }
            for &(_pid, front_at_act) in &s.activate_attempts()[before_act..] {
                assert_eq!(
                    front_at_act,
                    Some(OWN),
                    "trial {trial}: room.rs attempted Desk::activate while active app was {front_at_act:?}"
                );
            }
        }
        let after_n = s.key_posted_fronts().len();
        if after_n > before_n {
            posted_total += after_n - before_n;
        }
        if rep.error {
            refused_total += 1;
        }
    }
    s.on_activate(None);

    let all_posts = s.key_posted_fronts();
    assert!(posted_total > 100 && refused_total > 100, "expected both successes ({posted_total}) and refusals ({refused_total}) across 1,000 trials");
    for &(target_pid, front_at_post) in &all_posts {
        assert_eq!(
            front_at_post,
            Some(target_pid),
            "key was posted to pid {target_pid} while active app was {front_at_post:?}!"
        );
    }
}

/// Item 414: a key that changes nothing NEVER answers "Pressed" (answers "Sent, and nothing changed. Treat it
/// as not done."); a key that causes a delayed change within the 1-second watch answers "Pressed ..."; and a key on an
/// unallowed app without observation never answers "Pressed".
#[test]
fn key_that_changes_nothing_never_answers_pressed_and_delayed_change_within_one_second_answers_pressed() {
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // 1. Key causes zero changes across the entire 1-second observation window -> NEVER says "Pressed"!
    let rep_noop = allow_and_run(&r, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    assert!(!rep_noop.error, "{}", rep_noop.text);
    assert_eq!(rep_noop.text, "Sent, and nothing changed. Treat it as not done.");
    assert!(!rep_noop.text.contains("Pressed"), "no-change key must never say Pressed: {}", rep_noop.text);

    // 2. Key causes a delayed window change on post-action poll #3 (within the 1-second watch) -> answers "Pressed"!
    let polls = Arc::new(AtomicUsize::new(0));
    let s_key = Arc::clone(&s);
    let polls_key = Arc::clone(&polls);
    s.on_key(Some(Arc::new(move |pid, _, _| {
        let s_tree = Arc::clone(&s_key);
        let p_tree = Arc::clone(&polls_key);
        s_key.on_tree(Some(Arc::new(move |tp, _| {
            if tp == pid && p_tree.fetch_add(1, Ordering::SeqCst) == 2 {
                s_tree.push_node(pid, 0, f("AXSheet", "Save Sheet"));
            }
        })));
        Ok(())
    })));
    let rep_changed = allow_and_run(&r, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    s.on_key(None);
    s.on_tree(None);
    assert!(!rep_changed.error, "{}", rep_changed.text);
    assert!(
        rep_changed.text.starts_with("Pressed Return in TextEdit.") && rep_changed.text.contains("+1 control(s) appeared"),
        "expected Pressed with observed change, got: {}",
        rep_changed.text
    );

    // 3. Unallowed app (no observation) -> starts with "Sent", NEVER "Pressed".
    let s2 = Arc::new(Stand::new().no_screen());
    let r2 = room_with(s2.clone());
    let rep_unallowed = allow_and_run(&r2, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    assert!(!rep_unallowed.error, "{}", rep_unallowed.text);
    assert!(rep_unallowed.text.starts_with("Sent ") && !rep_unallowed.text.starts_with("Pressed"), "{}", rep_unallowed.text);
}

/// Item 414: every blocked effect (quit, log out, lock screen, force quit, empty Trash) is refused with NO card
/// as a key, as a menu item in all five languages (`en`, `th`, `ja`, `ko`, `zh`), and as a menu item with no shortcut
/// (as well as an innocently named menu item carrying a blocked AX shortcut at ask or run), saying the person can do it
/// themselves (never "Reach the goal another way"), while a document called `"Quit plan"` in the `Window` menu can
/// still be chosen.
#[test]
fn every_blocked_effect_refused_with_no_card_as_key_menu_in_five_languages_and_shortcutless_menu_while_quit_plan_in_window_menu_succeeds() {
    use super::keys::{AX_MOD_CONTROL, AX_MOD_OPTION, AX_MOD_SHIFT};
    use super::room::MenuShortcut;

    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // 1. All 5 blocked keys refused with no card, saying the person can do it themselves (never "Reach the goal").
    for key in ["Cmd+Q", "Cmd+Shift+Q", "Cmd+Ctrl+Q", "Cmd+Option+Esc", "Cmd+Shift+Delete"] {
        let why = refused(&r, KEY, &json!({"app": "TextEdit", "key": key}));
        assert!(why.contains("person can do it themselves"), "{key}: {why}");
        assert!(!why.contains("Reach the goal"), "{key}: {why}");
    }

    // 2. All 5 blocked effects as menu items with NO shortcuts at all, across all 5 languages (`en`, `th`, `ja`, `ko`, `zh`).
    let blocked_menus: [(&str, [&str; 2]); 26] = [
        // Quit (5 languages)
        ("quit", ["TextEdit", "Quit TextEdit"]),
        ("quit", ["File", "Quit"]),
        ("quit", ["TextEdit", "ออก TextEdit"]),
        ("quit", ["TextEdit", "ออกจาก TextEdit"]),
        ("quit", ["TextEdit", "TextEdit を終了"]),
        ("quit", ["TextEdit", "TextEdit 종료"]),
        ("quit", ["TextEdit", "退出 TextEdit"]),
        // Log out (5 languages)
        ("log out", ["Finder", "Log Out Alice…"]),
        ("log out", ["Finder", "ออกจากระบบ Alice…"]),
        ("log out", ["Finder", "Alice をログアウト…"]),
        ("log out", ["Finder", "Alice 로그아웃…"]),
        ("log out", ["Finder", "退出登录 Alice…"]),
        // Lock screen (5 languages)
        ("lock", ["System", "Lock Screen"]),
        ("lock", ["ระบบ", "ล็อกหน้าจอ"]),
        ("lock", ["システム", "画面をロック"]),
        ("lock", ["시스템", "화면 잠금"]),
        ("lock", ["系统", "锁定屏幕"]),
        // Force quit (5 languages)
        ("force quit", ["System", "Force Quit…"]),
        ("force quit", ["ระบบ", "บังคับออก…"]),
        ("force quit", ["システム", "強制終了…"]),
        ("force quit", ["시스템", "강제 종료…"]),
        ("force quit", ["系统", "强制退出…"]),
        // Empty Trash (5 languages)
        ("Trash", ["Finder", "Empty Trash…"]),
        ("Trash", ["Finder", "ล้างถังขยะ…"]),
        ("Trash", ["Finder", "ゴミ箱を空にする…"]),
        ("Trash", ["Finder", "휴지통 비우기…"]),
    ];
    for (tag, path) in blocked_menus {
        let why = refused(&r, MENU, &json!({"app": "TextEdit", "menu": path}));
        assert!(why.contains("person can do it themselves"), "{tag} {path:?}: {why}");
        assert!(!why.contains("Reach the goal"), "{tag} {path:?}: {why}");
    }
    // Also Chinese Empty Trash (`清倒废纸篓…` and `清空垃圾桶…`) with no shortcut.
    for zh_trash in [["Finder", "清倒废纸篓…"], ["Finder", "清空垃圾桶…"]] {
        let why = refused(&r, MENU, &json!({"app": "TextEdit", "menu": zh_trash}));
        assert!(why.contains("person can do it themselves"), "{zh_trash:?}: {why}");
    }

    // 3. Menu items with innocuous titles carrying any of the 5 blocked AX shortcuts -> refused at ask with no card!
    s.set_menu_shortcuts(
        TEXTEDIT,
        vec![
            MenuShortcut { path: vec!["App".into(), "Item A".into()], enabled: true, cmd_char: Some("Q".into()), virtual_key: None, modifiers: 0 },
            MenuShortcut { path: vec!["App".into(), "Item B".into()], enabled: true, cmd_char: Some("Q".into()), virtual_key: None, modifiers: AX_MOD_SHIFT },
            MenuShortcut { path: vec!["App".into(), "Item C".into()], enabled: true, cmd_char: Some("Q".into()), virtual_key: None, modifiers: AX_MOD_CONTROL },
            MenuShortcut { path: vec!["App".into(), "Item D".into()], enabled: true, cmd_char: None, virtual_key: Some(0x35), modifiers: AX_MOD_OPTION },
            MenuShortcut { path: vec!["App".into(), "Item E".into()], enabled: true, cmd_char: None, virtual_key: Some(0x33), modifiers: AX_MOD_SHIFT },
        ],
    );
    for item in ["Item A", "Item B", "Item C", "Item D", "Item E"] {
        let why = refused(&r, MENU, &json!({"app": "TextEdit", "menu": ["App", item]}));
        assert!(why.contains("person can do it themselves"), "{item}: {why}");
    }

    // 4. Re-checked at run: if an item gains a blocked shortcut AFTER the card was approved, `run` still refuses!
    s.set_menu_shortcuts(TEXTEDIT, vec![]);
    let late_args = json!({"app": "TextEdit", "menu": ["App", "Late Quit"]});
    let late_card = card(&r, MENU, &late_args);
    assert!(r.answered(MENU, &late_args, &late_card));
    s.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["App".into(), "Late Quit".into()], enabled: true, cmd_char: Some("Q".into()), virtual_key: None, modifiers: 0 }],
    );
    let late_rep = r.run(MENU, &late_args);
    assert!(late_rep.error && late_rep.text.contains("person can do it themselves"), "{}", late_rep.text);

    // 5. A document called "Quit plan" in the Window menu (in all 5 languages) CAN still be chosen!
    s.set_menu_shortcuts(TEXTEDIT, vec![]);
    for win_menu in ["Window", "หน้าต่าง", "ウインドウ", "윈도우", "窗口"] {
        let doc_args = json!({"app": "TextEdit", "menu": [win_menu, "Quit plan"]});
        let doc_rep = allow_and_run(&r, MENU, &doc_args);
        assert!(!doc_rep.error, "{win_menu}: {}", doc_rep.text);
    }

    // 6. Even inside the Window menu, if an item has `Cmd+Q` as its own AX shortcut, it is STILL refused!
    s.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["Window".into(), "Quit plan".into()], enabled: true, cmd_char: Some("Q".into()), virtual_key: None, modifiers: 0 }],
    );
    assert!(refused(&r, MENU, &json!({"app": "TextEdit", "menu": ["Window", "Quit plan"]})).contains("person can do it themselves"));
}

/// Item 414: moved window/control refusals say `"after this card was shown"` rather than `"since the person said yes"`.
#[test]
fn moved_window_and_control_refusals_say_after_this_card_was_shown() {
    let s = Arc::new(Stand::new());
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // 1. `click_at` when window moves after card shown.
    let spot = json!({"app": "TextEdit", "x": 450.0, "y": 320.0});
    let a = card(&r, CLICK_AT, &spot);
    assert!(r.answered(CLICK_AT, &spot, &a));
    s.change(TEXTEDIT, 0, 0, |x| x.frame = [140, 120, 600, 400]);
    let rep = r.run(CLICK_AT, &spot);
    assert!(rep.error && rep.text.contains("moved after this card was shown"), "{}", rep.text);
    assert!(!rep.text.contains("since the person said yes"), "{}", rep.text);

    // 2. `click` when control moves after card shown.
    s.change(TEXTEDIT, 0, 0, |x| x.frame = [100, 80, 600, 400]);
    look(&r, "TextEdit");
    let ck = json!({"app": "TextEdit", "element_index": 2});
    let ac = card(&r, CLICK, &ck);
    assert!(r.answered(CLICK, &ck, &ac));
    s.change(TEXTEDIT, 0, 1, |x| x.frame = [300, 300, 80, 24]);
    let rep_ck = r.run(CLICK, &ck);
    assert!(rep_ck.error && rep_ck.text.contains("after this card was shown"), "{}", rep_ck.text);
    assert!(!rep_ck.text.contains("since the person said yes"), "{}", rep_ck.text);
}

/// Item 414 review regression: a blinking 2x16 px text caret with Screen capture ON must NOT turn a no-op key into
/// `"Pressed"`, while closing the window or removing focus from a control DOES report a real change (`"Pressed ..."`).
#[test]
fn blinking_caret_does_not_turn_noop_key_into_pressed_while_window_close_and_unfocus_do() {
    // 1. Blinking 2x16 px caret on alternating frames with Screen capture ON -> STILL "Sent, and nothing changed."!
    let s = Arc::new(Stand::new());
    let tick = Arc::new(AtomicUsize::new(0));
    let tick_cb = Arc::clone(&tick);
    s.on_frame(Some(Arc::new(move |_pid, _win| {
        let mut frame = RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [248, 248, 248, 255]);
        if tick_cb.fetch_add(1, Ordering::SeqCst) % 2 == 1 {
            for y in 150..166usize {
                for x in 200..202usize {
                    let idx = (y * 600 + x) * 4;
                    frame.pixels[idx..idx + 4].copy_from_slice(&[10, 10, 10, 255]);
                }
            }
        }
        Some(frame)
    })));
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let rep_caret = allow_and_run(&r, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    s.on_frame(None);
    assert!(!rep_caret.error, "{}", rep_caret.text);
    assert_eq!(rep_caret.text, "Sent, and nothing changed. Treat it as not done.");

    // 2. Key closes the window (`Cmd+W` / `Escape`) -> reports `"Pressed ... The window closed."`.
    let s_close = Arc::new(Stand::new().no_screen());
    let r_close = room_with(s_close.clone());
    look(&r_close, "TextEdit");
    let sc = Arc::clone(&s_close);
    s_close.on_key(Some(Arc::new(move |pid, _, _| {
        sc.close_window(pid, 0);
        Ok(())
    })));
    let rep_close = allow_and_run(&r_close, KEY, &json!({"app": "TextEdit", "key": "Escape"}));
    assert!(!rep_close.error, "{}", rep_close.text);
    assert!(
        rep_close.text.starts_with("Pressed Escape in TextEdit.") && rep_close.text.contains("The window closed."),
        "expected Pressed + window closed, got: {}",
        rep_close.text
    );

    // 3. Key moves focus off a focused control to none -> reports `"Pressed ... Focus left the control."`.
    let s_unfocus = Arc::new(Stand::new().no_screen());
    s_unfocus.focus_control(TEXTEDIT, 0, Some(2));
    let r_unfocus = room_with(s_unfocus.clone());
    look(&r_unfocus, "TextEdit");
    let su = Arc::clone(&s_unfocus);
    s_unfocus.on_key(Some(Arc::new(move |pid, _, _| {
        su.focus_control(pid, 0, None);
        Ok(())
    })));
    let rep_unfocus = allow_and_run(&r_unfocus, KEY, &json!({"app": "TextEdit", "key": "Escape"}));
    assert!(!rep_unfocus.error, "{}", rep_unfocus.text);
    assert!(
        rep_unfocus.text.starts_with("Pressed Escape in TextEdit.") && rep_unfocus.text.contains("Focus left the control."),
        "expected Pressed + focus left control, got: {}",
        rep_unfocus.text
    );
}

/// Item 414 review regression:
/// - `Cmd+A` on French+US layout succeeds via menu match (`Edit › Select All`) even though `Target::Key` refuses `A`
///   when French (AZERTY) and US (QWERTY) disagree on the key position.
/// - A non-`BLOCKED` shortcut (`Cmd+E`) matching a blocked menu item (`Quit Foo`) alongside a duplicate (`Export`)
///   refuses immediately with no card instead of falling through to `Target::Key`.
/// - Truncated `menu_shortcuts` prevents unsafe `KEY->MENU` conversion while `Desk::menu_item_shortcut` still refuses
///   a shortcut-blocked `choose_menu_item` past the 500-item menu walk cap.
#[test]
fn french_plus_us_cmd_a_menu_match_and_blocked_or_truncated_menu_shortcuts_never_bypass() {
    use super::keys::Keyboard;
    use super::room::MenuShortcut;
    use super::stand::{layout, FRENCH, OWN, US};

    // 1. French + US combined layout: `Cmd+A` matches `Edit › Select All` cleanly with zero key events.
    let s = Arc::new(Stand::new().no_screen());
    s.set_keyboard(Some(Keyboard { current: layout("French", &FRENCH), others: vec![layout("U.S.", &US)] }));
    s.front_app(Some(OWN));
    s.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut {
            path: vec!["Edit".into(), "Select All".into()],
            enabled: true,
            cmd_char: Some("A".into()),
            virtual_key: None,
            modifiers: 0,
        }],
    );
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let a = card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+A"}));
    assert_eq!(a.shown.act, "menu");
    assert_eq!(a.shown.title(), "Choose Edit › Select All (Cmd+A) in TextEdit?");
    assert!(r.answered(KEY, &json!({"app": "TextEdit", "key": "Cmd+A"}), &a));
    let rep = r.run(KEY, &json!({"app": "TextEdit", "key": "Cmd+A"}));
    assert!(!rep.error && rep.text.starts_with("Chose Edit › Select All in TextEdit."), "{}", rep.text);
    assert!(s.key_posted_fronts().is_empty());

    // 2. Non-BLOCKED shortcut (`Cmd+E`) bound to `"Quit Foo"` + duplicate `"Export"` -> refused with NO card!
    let s_blk = Arc::new(Stand::new().no_screen());
    s_blk.set_menu_shortcuts(
        TEXTEDIT,
        vec![
            MenuShortcut { path: vec!["App".into(), "Quit Foo".into()], enabled: true, cmd_char: Some("E".into()), virtual_key: None, modifiers: 0 },
            MenuShortcut { path: vec!["File".into(), "Export".into()], enabled: true, cmd_char: Some("E".into()), virtual_key: None, modifiers: 0 },
        ],
    );
    let r_blk = room_with(s_blk.clone());
    let why = refused(&r_blk, KEY, &json!({"app": "TextEdit", "key": "Cmd+E"}));
    assert!(why.contains("person can do it themselves"), "{why}");

    // 3. Truncated `menu_shortcuts` fails closed on modified shortcuts (refused at ask with no card, AND refused at
    //    run if truncation appears after approval) while unmodified keys (`Return`) remain unaffected and direct
    //    `menu_item_shortcut` still refuses a shortcut-blocked `choose_menu_item` omitted past the 500-item cap.
    let s_trunc = Arc::new(Stand::new().no_screen());
    s_trunc.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut {
            path: vec!["File".into(), "Save…".into()],
            enabled: true,
            cmd_char: Some("S".into()),
            virtual_key: None,
            modifiers: 0,
        }],
    );
    s_trunc.set_menu_shortcuts_truncated(TEXTEDIT, true);
    s_trunc.set_direct_menu_item(
        TEXTEDIT,
        MenuShortcut {
            path: vec!["Extras".into(), "Deep Item".into()],
            enabled: true,
            cmd_char: Some("Q".into()),
            virtual_key: None,
            modifiers: 0,
        },
    );
    let r_trunc = room_with(s_trunc.clone());
    let why_trunc_ask = refused(&r_trunc, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert!(why_trunc_ask.contains("too large or deeply nested") && why_trunc_ask.contains("person can do it themselves"), "{why_trunc_ask}");
    let why_deep = refused(&r_trunc, MENU, &json!({"app": "TextEdit", "menu": ["Extras", "Deep Item"]}));
    assert!(why_deep.contains("person can do it themselves"), "{why_deep}");

    // Also fail closed at run time if menu truncation happens AFTER a raw modified key card (`Cmd+E`) was approved!
    let s_trunc_run = Arc::new(Stand::new().no_screen());
    let r_trunc_run = room_with(s_trunc_run.clone());
    look(&r_trunc_run, "TextEdit");
    let args_e = json!({"app": "TextEdit", "key": "Cmd+E"});
    let card_e = card(&r_trunc_run, KEY, &args_e);
    assert_eq!(card_e.shown.act, "key");
    assert!(r_trunc_run.answered(KEY, &args_e, &card_e));
    s_trunc_run.set_menu_shortcuts_truncated(TEXTEDIT, true);
    let rep_trunc_run = r_trunc_run.run(KEY, &args_e);
    assert!(rep_trunc_run.error && rep_trunc_run.text.contains("too large or deeply nested"), "{}", rep_trunc_run.text);
    assert!(s_trunc_run.key_posted_fronts().is_empty(), "truncated runtime menu scan must never post raw key");
}

/// Item 414 review regression: when a bound fails before activation (password field focus or locked screen), `room.rs`
/// refuses BEFORE calling `Desk::activate` so the target app is never brought to the front unnecessarily.
#[test]
fn pre_activation_bounds_refuse_without_activating_target_app() {
    use super::stand::OWN;

    let s = Arc::new(Stand::new().no_screen());
    s.front_app(Some(OWN));
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    let args = json!({"app": "TextEdit", "key": "Return"});
    let a = card(&r, KEY, &args);
    assert!(r.answered(KEY, &args, &a));
    // Focus lands on the password field (index 3 in `Stand::new()`) before run.
    s.focus_control(TEXTEDIT, 0, Some(3));
    let rep_pw = r.run(KEY, &args);
    assert!(rep_pw.error && rep_pw.text.contains("password"), "{}", rep_pw.text);
    assert!(s.activate_attempts().is_empty(), "must not activate target app when password-field check already fails");

    // Screen locks before run -> refuses without activating.
    s.focus_control(TEXTEDIT, 0, Some(2));
    let a2 = card(&r, KEY, &args);
    assert!(r.answered(KEY, &args, &a2));
    s.lock(true);
    let rep_lock = r.run(KEY, &args);
    assert!(rep_lock.error, "{}", rep_lock.text);
    assert!(s.activate_attempts().is_empty(), "must not activate target app while screen is locked");
}

/// Item 414 CodeRabbit regressions:
/// 1. Two enabled `Cmd+S` items where one has a >100-char title stay on `Target::Key` (count all enabled matches before
///    validating path shape).
/// 2. Two items sharing the same normalized path (only one carrying `Cmd+S`) stay on `Target::Key` so title-path
///    execution never clicks the wrong duplicate; and a converted `Cmd+S` menu card refuses at run if its shortcut
///    changed after approval.
/// 3. A raw `Target::Key` (`Cmd+E`) refuses at run if the app binds `Cmd+E` to a blocked menu item after approval.
/// 4. Unreadable `window_numbers` or unreadable `focus` after a no-op key NEVER reports `"The window closed."`,
///    `"Focus left the control."`, or `"Pressed"`.
#[test]
fn shortcut_ambiguity_runtime_rechecks_and_unreadable_after_action_observations_fail_safely() {
    use super::room::MenuShortcut;

    // 1. Ambiguous `Cmd+S` with one valid item + one >100-char item -> stays on `Target::Key`.
    let s1 = Arc::new(Stand::new().no_screen());
    s1.set_menu_shortcuts(
        TEXTEDIT,
        vec![
            MenuShortcut { path: vec!["File".into(), "Save…".into()], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 },
            MenuShortcut { path: vec!["Window".into(), "x".repeat(101)], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 },
        ],
    );
    let r1 = room_with(s1.clone());
    let c1 = card(&r1, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert_eq!(c1.shown.act, "key", "ambiguous enabled Cmd+S must not convert even if second path is >100 chars");

    // 2a. Duplicate menu path where only one has `Cmd+S` -> stays on `Target::Key`.
    let s2 = Arc::new(Stand::new().no_screen());
    s2.set_menu_shortcuts(
        TEXTEDIT,
        vec![
            MenuShortcut { path: vec!["File".into(), "Export".into()], enabled: true, cmd_char: None, virtual_key: None, modifiers: 0 },
            MenuShortcut { path: vec!["File".into(), "Export".into()], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 },
        ],
    );
    let r2 = room_with(s2.clone());
    let c2 = card(&r2, KEY, &json!({"app": "TextEdit", "key": "Cmd+S"}));
    assert_eq!(c2.shown.act, "key", "duplicate title path must not convert to path-based menu press");

    // 2b. Converted `Cmd+S` menu card refuses at run if the menu item's shortcut changed after approval.
    let s2b = Arc::new(Stand::new().no_screen());
    s2b.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["File".into(), "Save…".into()], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 }],
    );
    let r2b = room_with(s2b.clone());
    let args_s = json!({"app": "TextEdit", "key": "Cmd+S"});
    let c2b = card(&r2b, KEY, &args_s);
    assert_eq!(c2b.shown.act, "menu");
    assert!(r2b.answered(KEY, &args_s, &c2b));
    // Rebind File > Save… to Cmd+P after approval.
    s2b.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["File".into(), "Save…".into()], enabled: true, cmd_char: Some("P".into()), virtual_key: None, modifiers: 0 }],
    );
    let rep2b = r2b.run(KEY, &args_s);
    assert!(rep2b.error && rep2b.text.contains("shortcut changed"), "{}", rep2b.text);
    assert!(s2b.acts().is_empty(), "must not execute menu item after its shortcut changed");

    // 3. Raw `Target::Key` (`Cmd+E`) refuses at run if bound to a blocked menu item after approval.
    let s3 = Arc::new(Stand::new().no_screen());
    let r3 = room_with(s3.clone());
    look(&r3, "TextEdit");
    let args_e = json!({"app": "TextEdit", "key": "Cmd+E"});
    let c3 = card(&r3, KEY, &args_e);
    assert_eq!(c3.shown.act, "key");
    assert!(r3.answered(KEY, &args_e, &c3));
    s3.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["App".into(), "Quit Foo".into()], enabled: true, cmd_char: Some("E".into()), virtual_key: None, modifiers: 0 }],
    );
    let rep3 = r3.run(KEY, &args_e);
    assert!(rep3.error && rep3.text.contains("person can do it themselves"), "{}", rep3.text);
    assert!(s3.key_posted_fronts().is_empty(), "must not post key once chord is bound to a blocked menu item");

    // 4a. Unreadable `window_numbers` after a no-op key NEVER claims `"The window closed."` or `"Pressed"`.
    let s4 = Arc::new(Stand::new().no_screen());
    let r4 = room_with(s4.clone());
    look(&r4, "TextEdit");
    let s4_key = Arc::clone(&s4);
    s4.on_key(Some(Arc::new(move |_pid, _, _| {
        s4_key.set_fail_window_numbers(true);
        Ok(())
    })));
    let rep4 = allow_and_run(&r4, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    assert!(!rep4.error, "{}", rep4.text);
    assert_eq!(rep4.text, "Sent, and nothing changed. Treat it as not done.");

    // 4b. Unreadable `focus` (`focus_window(..., None)`) after a no-op key NEVER claims `"Focus left the control."` or `"Pressed"`.
    let s5 = Arc::new(Stand::new().no_screen());
    s5.focus_control(TEXTEDIT, 0, Some(2));
    let r5 = room_with(s5.clone());
    look(&r5, "TextEdit");
    let s5_key = Arc::clone(&s5);
    s5.on_key(Some(Arc::new(move |pid, _, _| {
        s5_key.focus_window(pid, None);
        Ok(())
    })));
    let rep5 = allow_and_run(&r5, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    assert!(!rep5.error, "{}", rep5.text);
    assert_eq!(rep5.text, "Sent, and nothing changed. Treat it as not done.");
}

/// Capturing a masked picture binds both the AX tree and ScreenCaptureKit capture to one stable `window_number`
/// (`CGWindowID`): reordering same-sized windows cannot swap pixels under a different window's mask plan, and any
/// window-ID mismatch fails closed with no picture sent.
#[test]
fn window_capture_binds_stable_window_id_and_refuses_mismatch() {
    use super::room::capture_masked_window_on;
    use super::stand::window_number;

    let s = Arc::new(Stand::new());
    // Two identical-size windows: slot 0 ("Clean", blue pixels) vs slot 1 ("Other", red pixels).
    s.change(TEXTEDIT, 0, 0, |x| x.frame = [100, 80, 600, 400]);
    s.change(TEXTEDIT, 1, 0, |x| x.frame = [100, 80, 600, 400]);
    let s_swap = Arc::clone(&s);
    let swapped = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sw_cb = Arc::clone(&swapped);
    s.on_frame(Some(Arc::new(move |_pid, slot| {
        if slot == 0 && !sw_cb.swap(true, Ordering::SeqCst) {
            // Reorder AXWindows right during capture so slot 1 moves to index 0 and slot 0 moves to index 1.
            s_swap.reorder_windows(TEXTEDIT, vec![1, 0]);
        }
        let color = if slot == 0 { [20, 40, 220, 255] } else { [220, 20, 40, 255] };
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], color))
    })));
    let wid0 = window_number(TEXTEDIT, 0);
    let wid1 = window_number(TEXTEDIT, 1);

    // 1. Even when AXWindows reorders mid-capture, `capture_masked_window_on` captures slot 0 by its bound window ID
    //    and re-reads slot 0 by `wid0` (never mixing slot 1's red pixels).
    let (frame, _) = capture_masked_window_on(s.as_ref(), TEXTEDIT, 0, Some(wid0)).expect("bound capture succeeds");
    assert_eq!(&frame.pixels[0..4], &[20, 40, 220, 255], "must capture bound slot 0 pixels, not swapped slot 1");

    // 2. If the caller bound `wid0` while index 0 now holds `wid1`, fail closed before capturing.
    let Err(err_pre) = capture_masked_window_on(s.as_ref(), TEXTEDIT, 0, Some(wid0)) else {
        panic!("expected window identity mismatch error");
    };
    assert!(err_pre.contains("changed identity"), "{err_pre}");

    // 3. If the capture backend reports a mismatched window ID, fail closed on both `get_app_state` and `snap::take`.
    s.reorder_windows(TEXTEDIT, vec![0, 1]);
    s.set_capture_window_id_override(Some(wid1));
    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    assert!(out.image.is_none(), "mismatched captured window ID must fail closed with no picture");
    assert!(out.text.contains("did not match the bound window identity"), "{}", out.text);
    let super::snap::Taken::Snapshot(sn) = super::snap::take(s.as_ref(), true) else {
        panic!("expected Snapshot");
    };
    assert!(sn.picture.is_none() && sn.no_picture);
    assert!(
        sn.no_picture_why.as_deref().is_some_and(|w| w.contains("did not match the bound window identity")),
        "{:?}",
        sn.no_picture_why
    );
}

/// Re-verifying the privacy-relevant AX snapshot around capture fails closed (sending no picture) whenever a node's
/// value or secure subrole changes in-place during capture even if its screen frame does not move.
#[test]
fn in_place_sensitive_change_during_capture_fails_closed_with_no_picture() {
    // 1. In-place text mutation to a payment card number with an identical frame -> fail closed on look & snap.
    let s = Arc::new(Stand::new());
    let mut note = f("AXStaticText", "Summary");
    note.value = Some("Order ready".into());
    note.frame = [120, 110, 300, 24];
    s.add_window(TEXTEDIT, "Live Change", vec![f("AXWindow", "Live Change"), note]);
    s.change(TEXTEDIT, 2, 0, |x| x.frame = [100, 80, 600, 400]);
    s.change(TEXTEDIT, 2, 1, |x| x.frame = [120, 110, 300, 24]);
    s.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s.focus_window(TEXTEDIT, Some(2));

    let calls = Arc::new(AtomicUsize::new(0));
    let s_mut = Arc::clone(&s);
    let calls_cb = Arc::clone(&calls);
    s.on_frame(Some(Arc::new(move |_pid, _slot| {
        // Mutate the text value in-place (keeping frame [120, 110, 300, 24] unchanged) on every capture so post-
        // capture privacy snapshot verification detects the change even after `wait_for_calm`'s settle samples.
        let n = calls_cb.fetch_add(1, Ordering::SeqCst);
        s_mut.change(TEXTEDIT, 2, 1, |x| {
            x.value = Some(format!("Card {} ({n})", synth_luhn_card(n % 10)));
        });
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]))
    })));

    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    assert!(out.image.is_none(), "in-place sensitive text mutation during capture must fail closed");
    assert!(out.text.contains("contents changed while capturing"), "{}", out.text);
    let super::snap::Taken::Snapshot(sn) = super::snap::take(s.as_ref(), true) else {
        panic!("expected Snapshot");
    };
    assert!(sn.picture.is_none() && sn.no_picture);
    assert!(
        sn.no_picture_why.as_deref().is_some_and(|w| w.contains("contents changed while capturing")),
        "{:?}",
        sn.no_picture_why
    );

    // 2. In-place subrole flip to `AXSecureTextField` with an identical frame -> fail closed.
    let s2 = Arc::new(Stand::new());
    let mut field = f("AXTextField", "Code");
    field.value = Some("abc".into());
    s2.add_window(TEXTEDIT, "Secure Flip", vec![f("AXWindow", "Secure Flip"), field]);
    s2.change(TEXTEDIT, 2, 0, |x| x.frame = [100, 80, 600, 400]);
    s2.change(TEXTEDIT, 2, 1, |x| x.frame = [120, 110, 200, 24]);
    s2.reorder_windows(TEXTEDIT, vec![2, 0, 1]);
    s2.focus_window(TEXTEDIT, Some(2));
    let flip_n = Arc::new(AtomicUsize::new(0));
    let s2_mut = Arc::clone(&s2);
    let fn_cb = Arc::clone(&flip_n);
    s2.on_frame(Some(Arc::new(move |_pid, _slot| {
        let k = fn_cb.fetch_add(1, Ordering::SeqCst);
        s2_mut.change(TEXTEDIT, 2, 1, |x| {
            x.subrole = if k % 2 == 0 { "AXSecureTextField" } else { "" };
        });
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]))
    })));
    let r2 = room_with(s2.clone());
    let out2 = look_with_picture(&r2, "TextEdit");
    assert!(out2.image.is_none(), "in-place secure subrole flip during capture must fail closed");
    assert!(out2.text.contains("contents changed while capturing"), "{}", out2.text);
}

/// Re-verifying full key bounds immediately before `begin_mutation` refuses key delivery if focus shifts to a
/// password field (or another control) during pre-action `observe_window_on`, and `press_key` / paste shortcuts into
/// terminal emulators are refused fail-closed at both ask and run.
#[test]
fn key_rechecks_focus_and_password_after_observation_and_refuses_terminal_emulators() {
    use super::room::App;

    // 1. Focus shifts onto password field (index 3) DURING `observe_window_on` (after activation) -> refused, 0 keys!
    let s = Arc::new(Stand::new().no_screen());
    let r = room_with(s.clone());
    look(&r, "TextEdit");
    let args = json!({"app": "TextEdit", "key": "Return"});
    let a = card(&r, KEY, &args);
    assert!(r.answered(KEY, &args, &a));
    let s_obs = Arc::clone(&s);
    s.on_tree(Some(Arc::new(move |_pid, _w| {
        s_obs.focus_control(TEXTEDIT, 0, Some(3));
    })));
    let rep = r.run(KEY, &args);
    s.on_tree(None);
    assert!(rep.error && rep.text.contains("password"), "focus shift to password during observe must refuse: {}", rep.text);
    assert!(s.key_posted_fronts().is_empty(), "must not post key after focus shifted to password field");

    // 2. Terminal emulators (`com.apple.Terminal`, `com.googlecode.iterm2`, `dev.warp.warp-stable`, `com.mitchellh.ghostty`,
    //    etc.) refuse `press_key` and paste shortcuts (`Cmd+V`, `Return`) with NO card!
    let s_term = Arc::new(Stand::new().no_screen());
    for (idx, (name, bundle, path)) in [
        ("Terminal", "com.apple.Terminal", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"),
        ("iTerm2", "com.googlecode.iterm2", "/Applications/iTerm.app/Contents/MacOS/iTerm2"),
        ("Ghostty", "com.mitchellh.ghostty", "/Applications/Ghostty.app/Contents/MacOS/ghostty"),
        ("Warp", "dev.warp.warp-stable", "/Applications/Warp.app/Contents/MacOS/stable"),
    ]
    .iter()
    .enumerate()
    {
        let pid = 400 + idx as i32;
        s_term.add_app(App { pid, name: (*name).into(), bundle: (*bundle).into(), path: (*path).into(), mine: true });
        s_term.add_window(pid, "zsh", vec![f("AXWindow", "zsh"), f("AXTextArea", "")]);
        s_term.front_app(Some(pid));
        let r_term = room_with(s_term.clone());
        for key in ["Cmd+V", "Return"] {
            let why = refused(&r_term, KEY, &json!({"app": bundle, "key": key}));
            assert!(why.contains("terminal"), "{bundle} {key}: {why}");
        }
        assert!(s_term.key_posted_fronts().is_empty());
    }
}

/// Sensitive numbers formatted with Unicode space separators (NBSP, narrow NBSP, figure space) or Unicode dashes
/// (en dash, em dash, non-breaking hyphen, minus) are masked in `mask_text`, tree replies, pictures, `list_windows`
/// titles, and control names returned in tool replies.
#[test]
fn unicode_spaces_dashes_and_reply_titles_and_control_names_are_masked() {
    use super::privacy::mask_text;

    let samples = [
        ("NBSP card", "4532\u{00A0}1234\u{00A0}5678\u{00A0}9010", "4532"),
        ("narrow NBSP + figure space card", "4532\u{202F}1234\u{2007}5678\u{00A0}9010", "5678"),
        ("en-dash card", "4532\u{2013}1234\u{2013}5678\u{2013}9010", "9010"),
        ("non-breaking hyphen Thai ID", "1\u{2011}1007\u{2011}01234\u{2011}56\u{2011}1", "01234"),
        ("em-dash + minus phone", "081\u{2014}234\u{2212}5678", "5678"),
        ("narrow NBSP phone", "+66\u{202F}81\u{00A0}234\u{2013}5678", "234"),
    ];
    for (kind, raw, leak) in samples {
        let (masked, hit) = mask_text(raw);
        assert!(hit, "{kind} was not masked: {masked}");
        assert!(!masked.contains(leak), "{kind} leaked {leak}: {masked}");
    }

    // Window titles in `list_windows` and control names in `click`/`set_value`/`type_text`/`click_at` replies mask
    // sensitive numbers and approval links.
    let s = Arc::new(Stand::new().no_screen());
    s.set_title(TEXTEDIT, 0, "Bill 4532\u{00A0}1234\u{2013}5678\u{202F}9010 https://app.manut.xyz/approve/TITLESEC99");
    s.change(TEXTEDIT, 0, 1, |x| {
        x.label = "Pay 081\u{2011}234\u{2011}5678".into();
    });
    s.change(TEXTEDIT, 0, 2, |x| {
        x.label = "Account 1\u{2011}1007\u{2011}01234\u{2011}56\u{2011}1".into();
        x.insert_settable = true;
    });
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    let listed = r.run(LIST, &json!({})).text;
    assert!(!listed.contains("4532") && !listed.contains("TITLESEC99"), "list_windows leaked title: {listed}");
    assert!(listed.contains("[hidden: card]"), "list_windows must mask card title: {listed}");

    let clicked = allow_and_run(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
    assert!(!clicked.error, "{}", clicked.text);
    assert!(!clicked.text.contains("081") && !clicked.text.contains("5678"), "click reply leaked control name: {}", clicked.text);

    let appended = allow_and_run(&r, TYPE_TEXT, &json!({"app": "TextEdit", "element_index": 3, "value": " ok"}));
    assert!(!appended.error, "{}", appended.text);
    assert!(!appended.text.contains("1007") && !appended.text.contains("01234"), "type_text reply leaked control name: {}", appended.text);
}

/// Unreadable AX children fail closed on picture capture (`get_app_state { picture: true }` and `snap::take`) so a
/// partial accessibility read never sends an unmasked screenshot.
#[test]
fn unreadable_ax_children_fail_closed_and_send_no_picture() {
    let s = Arc::new(Stand::new());
    s.set_unreadable_children(true);
    let r = room_with(s.clone());
    let out = look_with_picture(&r, "TextEdit");
    assert!(!out.error, "{}", out.text);
    assert!(out.image.is_none(), "unreadable AX children must fail closed and send no picture");
    assert!(out.text.contains("could not be read"), "{}", out.text);

    let super::snap::Taken::Snapshot(sn) = super::snap::take(s.as_ref(), true) else {
        panic!("expected Snapshot");
    };
    assert!(sn.picture.is_none() && sn.no_picture);
    assert!(
        sn.no_picture_why.as_deref().is_some_and(|w| w.contains("could not be read")),
        "{:?}",
        sn.no_picture_why
    );
}

/// A button whose label changes during settling or pre-action observation (e.g. `"Save"` -> `"Send"`) is refused
/// immediately before `begin_mutation` with zero actions executed.
#[test]
fn click_refuses_when_button_label_changes_during_settle_or_observation() {
    // 1. Button label changes from "Save" to "Send" during `settle_window_on` -> refused, 0 acts.
    let s1 = Arc::new(Stand::new());
    let r1 = room_with(s1.clone());
    look(&r1, "TextEdit");
    let args = json!({"app": "TextEdit", "element_index": 2});
    let a1 = card(&r1, CLICK, &args);
    assert!(r1.answered(CLICK, &args, &a1));
    let s1_cb = Arc::clone(&s1);
    let frames = Arc::new(AtomicUsize::new(0));
    let f_cb = Arc::clone(&frames);
    s1.on_frame(Some(Arc::new(move |_pid, _slot| {
        if f_cb.fetch_add(1, Ordering::SeqCst) == 1 {
            s1_cb.change(TEXTEDIT, 0, 1, |x| x.label = "Send".into());
        }
        Some(RgbaFrame::new_solid(600, 400, [100.0, 80.0, 600.0, 400.0], [240, 240, 240, 255]))
    })));
    let rep1 = r1.run(CLICK, &args);
    s1.on_frame(None);
    assert!(rep1.error && rep1.text.contains("control changed"), "label change during settle must refuse: {}", rep1.text);
    assert!(s1.acts().is_empty(), "must not click after button label changed during settle");

    // 2. Button label changes from "Save" to "Send" during `observe_window_on` (Screen capture off) -> refused, 0 acts.
    let s2 = Arc::new(Stand::new().no_screen());
    let r2 = room_with(s2.clone());
    look(&r2, "TextEdit");
    let a2 = card(&r2, CLICK, &args);
    assert!(r2.answered(CLICK, &args, &a2));
    let s2_cb = Arc::clone(&s2);
    s2.on_tree(Some(Arc::new(move |_pid, _w| {
        s2_cb.change(TEXTEDIT, 0, 1, |x| x.label = "Send".into());
    })));
    let rep2 = r2.run(CLICK, &args);
    s2.on_tree(None);
    assert!(rep2.error && rep2.text.contains("control changed"), "label change during observation must refuse: {}", rep2.text);
    assert!(s2.acts().is_empty(), "must not click after button label changed during observation");
}

/// Shortcut-to-menu conversion refuses password fields before converting (so `Cmd+V` matching `Edit › Paste` inside a
/// password field gets no card), carries the focused window and control on the menu card, binds approval to `Aim`, and
/// re-checks frontmost app, password focus, bound window/control, and shortcut match immediately before `begin_mutation`.
/// Explicit `choose_menu_item` enforces the same password-field refusal at both ask and execution time.
#[test]
fn shortcut_to_menu_checks_password_binds_window_and_rechecks_before_mutation() {
    use super::room::MenuShortcut;
    use super::stand::{NOTES, OWN};

    let s = Arc::new(Stand::new().no_screen());
    s.add_window(TEXTEDIT, "Secret.rtf", vec![f("AXWindow", "Secret.rtf"), f("AXTextArea", "Body")]);
    s.set_menu_shortcuts(
        TEXTEDIT,
        vec![
            MenuShortcut { path: vec!["Edit".into(), "Paste".into()], enabled: true, cmd_char: Some("V".into()), virtual_key: None, modifiers: 0 },
            MenuShortcut { path: vec!["File".into(), "Save…".into()], enabled: true, cmd_char: Some("S".into()), virtual_key: None, modifiers: 0 },
        ],
    );
    let r = room_with(s.clone());
    look(&r, "TextEdit");

    // 1. `Cmd+V` matching `Edit › Paste` while password field (index 3) is focused -> refused with NO card.
    s.focus_control(TEXTEDIT, 0, Some(3));
    let why_pw = refused(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+V"}));
    assert!(why_pw.contains("password"), "Cmd+V in password field must refuse: {why_pw}");
    assert!(s.acts().is_empty());

    // 2. Converted `Cmd+S` menu card carries window & control, and refuses if focus shifts to another window before run.
    s.focus_control(TEXTEDIT, 0, Some(2));
    let args_s = json!({"app": "TextEdit", "key": "Cmd+S"});
    let a1 = card(&r, KEY, &args_s);
    assert_eq!(a1.shown.act, "menu");
    assert_eq!(a1.shown.window.as_deref(), Some("Untitled"));
    assert_eq!(a1.shown.control.as_deref(), Some("text area"));
    assert_eq!(a1.shown.keys.as_deref(), Some("Cmd+S"));
    assert!(r.answered(KEY, &args_s, &a1));
    s.focus_window(TEXTEDIT, Some(1));
    let rep_win = r.run(KEY, &args_s);
    assert!(rep_win.error && rep_win.text.contains("different window or control"), "window switch must refuse: {}", rep_win.text);
    assert!(s.acts().is_empty());

    // 3. Converted `Cmd+S` menu card refuses if focus shifts onto password field DURING pre-action `observe_window_on`.
    s.focus_window(TEXTEDIT, Some(0));
    s.focus_control(TEXTEDIT, 0, Some(2));
    let a2 = card(&r, KEY, &args_s);
    assert!(r.answered(KEY, &args_s, &a2));
    let s_obs = Arc::clone(&s);
    s.on_tree(Some(Arc::new(move |_pid, _w| {
        s_obs.focus_control(TEXTEDIT, 0, Some(3));
    })));
    let rep_pw_obs = r.run(KEY, &args_s);
    s.on_tree(None);
    assert!(rep_pw_obs.error && rep_pw_obs.text.contains("password"), "mid-observation password shift must refuse: {}", rep_pw_obs.text);
    assert!(s.acts().is_empty());

    // 4. Converted `Cmd+S` menu card refuses if a third app (`NOTES`) comes to front before execution.
    s.focus_control(TEXTEDIT, 0, Some(2));
    let a3 = card(&r, KEY, &args_s);
    assert!(r.answered(KEY, &args_s, &a3));
    s.front_app(Some(NOTES));
    let rep_third = r.run(KEY, &args_s);
    assert!(rep_third.error && rep_third.text.contains("Another app is in front"), "third app in front must refuse: {}", rep_third.text);
    assert!(s.acts().is_empty());

    // 5. With Manut AI (`OWN`) frontmost and unchanged focus, the converted menu card executes cleanly with 0 key events.
    s.front_app(Some(OWN));
    let a4 = card(&r, KEY, &args_s);
    assert!(r.answered(KEY, &args_s, &a4));
    let rep_ok = r.run(KEY, &args_s);
    assert!(!rep_ok.error, "{}", rep_ok.text);
    assert_eq!(s.acts(), [format!("menu {TEXTEDIT} File › Save…")]);
    assert!(s.key_posted_fronts().is_empty());

    // 6. Explicit `choose_menu_item` (`Edit › Paste`) refuses password fields at ask AND when focus shifts to password
    //    during pre-action observation.
    s.front_app(Some(TEXTEDIT));
    s.focus_control(TEXTEDIT, 0, Some(3));
    let why_menu_pw = refused(&r, MENU, &json!({"app": "TextEdit", "menu": ["Edit", "Paste"]}));
    assert!(why_menu_pw.contains("password"), "choose_menu_item in password field must refuse: {why_menu_pw}");

    s.focus_control(TEXTEDIT, 0, Some(2));
    let paste_args = json!({"app": "TextEdit", "menu": ["Edit", "Paste"]});
    let a5 = card(&r, MENU, &paste_args);
    assert!(r.answered(MENU, &paste_args, &a5));
    let s_obs2 = Arc::clone(&s);
    s.on_tree(Some(Arc::new(move |_pid, _w| {
        s_obs2.focus_control(TEXTEDIT, 0, Some(3));
    })));
    let rep_menu_obs = r.run(MENU, &paste_args);
    s.on_tree(None);
    assert!(rep_menu_obs.error && rep_menu_obs.text.contains("password"), "choose_menu_item mid-observation password shift must refuse: {}", rep_menu_obs.text);
    assert_eq!(s.acts().len(), 1, "no second menu action may run after password shift");
}

/// Terminal emulators refuse `choose_menu_item` (such as `Edit › Paste`), `set_value`, and `type_text` fail-closed at
/// both ask time and execution time.
#[test]
fn menu_set_value_and_type_text_refuse_terminal_emulators_at_ask_and_run() {
    use super::room::App;

    let s = Arc::new(Stand::new().no_screen());
    for (idx, (name, bundle, path)) in [
        ("Terminal", "com.apple.Terminal", "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"),
        ("iTerm2", "com.googlecode.iterm2", "/Applications/iTerm.app/Contents/MacOS/iTerm2"),
        ("Ghostty", "com.mitchellh.ghostty", "/Applications/Ghostty.app/Contents/MacOS/ghostty"),
        ("Warp", "dev.warp.warp-stable", "/Applications/Warp.app/Contents/MacOS/stable"),
    ]
    .iter()
    .enumerate()
    {
        let pid = 450 + idx as i32;
        s.add_app(App { pid, name: (*name).into(), bundle: (*bundle).into(), path: (*path).into(), mine: true });
        let mut area = f("AXTextArea", "zsh");
        area.insert_settable = true;
        s.add_window(pid, "zsh", vec![f("AXWindow", "zsh"), area]);
        s.front_app(Some(pid));
        let r = room_with(s.clone());
        look(&r, bundle);

        let why_menu = refused(&r, MENU, &json!({"app": bundle, "menu": ["Edit", "Paste"]}));
        assert!(why_menu.contains("terminal"), "{bundle} menu: {why_menu}");
        let why_set = refused(&r, SET, &json!({"app": bundle, "element_index": 2, "value": "ls"}));
        assert!(why_set.contains("terminal"), "{bundle} set_value: {why_set}");
        let why_type = refused(&r, TYPE_TEXT, &json!({"app": bundle, "element_index": 2, "value": "ls"}));
        assert!(why_type.contains("terminal"), "{bundle} type_text: {why_type}");
    }
    assert!(s.acts().is_empty());

    // Run-time defense in depth: if a pid resolves to a terminal app at run time after approval was granted,
    // `choose_menu_item`, `set_value`, and `type_text` all refuse before `begin_mutation`.
    let pid = 490;
    let mut area = f("AXTextArea", "Shell");
    area.value = Some(String::new());
    area.insert_settable = true;
    for (tool, args) in [
        (MENU, json!({"app": "com.example.TempApp", "menu": ["Edit", "Paste"]})),
        (SET, json!({"app": "com.example.TempApp", "element_index": 2, "value": "echo hi"})),
        (TYPE_TEXT, json!({"app": "com.example.TempApp", "element_index": 2, "value": "echo hi"})),
    ] {
        let s_run = Arc::new(Stand::new().no_screen());
        s_run.add_app(App { pid, name: "TempApp".into(), bundle: "com.example.TempApp".into(), path: "/Applications/TempApp.app/Contents/MacOS/TempApp".into(), mine: true });
        s_run.add_window(pid, "Shell", vec![f("AXWindow", "Shell"), area.clone()]);
        s_run.front_app(Some(pid));
        let r_run = room_with(s_run.clone());
        look(&r_run, "com.example.TempApp");
        let a = card(&r_run, tool, &args);
        assert!(r_run.answered(tool, &args, &a), "{tool}");
        s_run.quit(pid);
        s_run.add_app(App { pid, name: "Terminal".into(), bundle: "com.apple.Terminal".into(), path: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal".into(), mine: true });
        let rep = r_run.run(tool, &args);
        assert!(rep.error && rep.text.contains("terminal"), "{tool} runtime terminal check must refuse: {}", rep.text);
        assert!(s_run.acts().is_empty(), "{tool} must not execute after becoming a terminal app");
    }
}

/// An unreadable menu bar or submenu (`menu_shortcuts` returning empty + `truncated = true`) fails closed on modified
/// shortcuts at both ask and run time, and an enabled Apple menu shortcut is refused with no card and at run time.
#[test]
fn unreadable_menu_bar_and_apple_menu_shortcuts_fail_closed() {
    use super::room::MenuShortcut;

    // 1. Unreadable menu bar (`items = []`, `truncated = true`, as returned on AX read error) refuses modified chords.
    let s_unreadable = Arc::new(Stand::new().no_screen());
    s_unreadable.set_menu_shortcuts(TEXTEDIT, vec![]);
    s_unreadable.set_menu_shortcuts_truncated(TEXTEDIT, true);
    let r_unreadable = room_with(s_unreadable.clone());
    for chord in ["Cmd+S", "Cmd+V"] {
        let why = refused(&r_unreadable, KEY, &json!({"app": "TextEdit", "key": chord}));
        assert!(why.contains("unreadable") && why.contains("person can do it themselves"), "{chord}: {why}");
    }
    // Unmodified keys (`Return`) still work when menu bar cannot be read.
    let ret = card(&r_unreadable, KEY, &json!({"app": "TextEdit", "key": "Return"}));
    assert_eq!(ret.shown.act, "key");

    // 2. Enabled Apple menu item bound to a user shortcut (`Cmd+K`) is refused at ask with NO card, and also at run if
    //    bound after approval.
    let s_apple = Arc::new(Stand::new().no_screen());
    s_apple.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["\u{F8FF}".into(), "Custom Item".into()], enabled: true, cmd_char: Some("K".into()), virtual_key: None, modifiers: 0 }],
    );
    let r_apple = room_with(s_apple.clone());
    let why_apple = refused(&r_apple, KEY, &json!({"app": "TextEdit", "key": "Cmd+K"}));
    assert!(why_apple.contains("Apple menu") && why_apple.contains("person can do it themselves"), "{why_apple}");

    let s_apple_run = Arc::new(Stand::new().no_screen());
    let r_apple_run = room_with(s_apple_run.clone());
    look(&r_apple_run, "TextEdit");
    let args_k = json!({"app": "TextEdit", "key": "Cmd+K"});
    let c_k = card(&r_apple_run, KEY, &args_k);
    assert_eq!(c_k.shown.act, "key");
    assert!(r_apple_run.answered(KEY, &args_k, &c_k));
    s_apple_run.set_menu_shortcuts(
        TEXTEDIT,
        vec![MenuShortcut { path: vec!["Apple".into(), "Sleep".into()], enabled: true, cmd_char: Some("K".into()), virtual_key: None, modifiers: 0 }],
    );
    let rep_apple = r_apple_run.run(KEY, &args_k);
    assert!(rep_apple.error && rep_apple.text.contains("Apple menu"), "{}", rep_apple.text);
    assert!(s_apple_run.key_posted_fronts().is_empty(), "must not post key bound to Apple menu item");
}
