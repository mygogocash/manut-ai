//! The alternate screen's masker (item 205d). A second vt100 parser stands in for the page: it is fed exactly what the
//! masker hands on, and what it shows is checked. No key here is real: each is built from made-up pieces, and the first
//! test checks the shared patterns find each, so a changed pattern cannot make a test pass by hiding nothing.
use std::time::Duration;

use super::*;

const SIZE: Size = Size { rows: 24, cols: 80 };

fn keys() -> Vec<String> {
    vec![
        format!("ghp_{}", "a1B2".repeat(9)),
        format!("AKIA{}", "Q7W2E9R4T6Y1U3I5"),
        format!("sk-proj-{}", "Zx9Kq3Lm7Np2Rt5Vw8Yb4Cd6Fg1Hj0".repeat(2)),
        format!("xoxb-{}", "1234567890-abcdefABCDEF0123456789"),
    ]
}

/// No stretch of six bytes of `key` past its first four (a prefix is no secret) is in `bytes`.
fn shows_no_part_of(bytes: &[u8], key: &str) -> bool {
    key.as_bytes()[4..].windows(6).all(|w| !bytes.windows(6).any(|t| t == w))
}

/// What a page fed `bytes` from the start shows.
fn page(bytes: &[u8]) -> vt100::Parser {
    let mut p = vt100::Parser::new(NonZeroU16::new(SIZE.rows).unwrap(), NonZeroU16::new(SIZE.cols).unwrap(), 0);
    p.process(bytes);
    p
}

fn row(p: &vt100::Parser, r: u16) -> String {
    p.screen().rows(0, SIZE.cols).nth(usize::from(r)).unwrap_or_default()
}

fn cup(r: u16, c: u16) -> String {
    format!("\x1b[{};{}H", r + 1, c + 1)
}

/// A masker already on the alternate screen, with what it handed on so far.
fn on_alt(now: Instant) -> (ScreenMasker, Vec<u8>) {
    let mut m = ScreenMasker::new(SIZE);
    let out = m.feed(b"$ vim\r\n\x1b[?1049h\x1b[H\x1b[2J", now);
    assert!(m.alternate());
    (m, out)
}

/// Every batch, each a `gap` after the last, then everything held: what the page was handed.
fn run(batches: &[String], gap: Duration) -> Vec<u8> {
    let start = Instant::now();
    let (mut m, mut out) = on_alt(start);
    let mut now = start;
    for b in batches {
        out.extend(m.feed(b.as_bytes(), now));
        now += gap;
        out.extend(m.poll(now));
    }
    out.extend(m.flush());
    out
}

#[test]
fn the_keys_are_ones_the_shared_patterns_find() {
    for key in keys() {
        assert!(!mask::mask_secrets(&format!("token {key}")).contains(&key[4..]), "{key} is not found");
    }
}

#[test]
fn a_key_drawn_in_one_read_never_reaches_the_page_and_the_rest_is_drawn() {
    for key in keys() {
        let out = run(&[format!("{}title: notes{}token {key} end{}", cup(0, 0), cup(5, 2), cup(23, 0))], Duration::ZERO);
        assert!(shows_no_part_of(&out, &key), "{key}");
        let p = page(&out);
        assert_eq!(row(&p, 0).trim_end(), "title: notes");
        let shown = row(&p, 5);
        assert!(shown.starts_with("  token "), "{shown}");
        // A cell for each of the key's characters, so every column after it stays where it was. The word after the key
        // may be masked too, as a flush masks what a key's continuation could reach: hiding more, never less.
        let masked = shown.chars().filter(|&c| c == '•').count();
        assert!(masked >= key.chars().count() - 4, "{shown}");
        assert_eq!(shown.trim_end().chars().count(), "  token ".len() + key.len() + " end".len(), "{shown}");
        assert_eq!(p.screen().cursor_position(), (23, 0));
    }
}

#[test]
fn a_key_split_across_two_reads_at_every_byte_is_never_shown() {
    for key in keys() {
        let text = format!("{}token {key} end", cup(3, 1));
        for cut in 1..text.len() {
            if !text.is_char_boundary(cut) {
                continue;
            }
            // straight after, and with the hold's time out between the two reads
            for gap in [Duration::ZERO, HOLD_TIME * 2] {
                let out = run(&[text[..cut].to_string(), text[cut..].to_string()], gap);
                assert!(shows_no_part_of(&out, &key), "cut at {cut}, gap {gap:?}");
            }
        }
    }
}

#[test]
fn a_key_drawn_out_of_order_by_cursor_moves_is_never_shown() {
    for key in keys() {
        let chars: Vec<char> = key.chars().collect();
        // Each character on its own, by its own cursor move: last to first, then from the middle outwards.
        let backwards: String = (0..chars.len()).rev().map(|i| format!("{}{}", cup(7, 10 + i as u16), chars[i])).collect();
        let mut middle: Vec<usize> = (0..chars.len()).collect();
        middle.sort_by_key(|&i| (i as isize - chars.len() as isize / 2).abs());
        let outwards: String = middle.iter().map(|&i| format!("{}{}", cup(7, 10 + i as u16), chars[i])).collect();
        // the tail first and the head after, as two pieces
        let half = chars.len() / 2;
        let tail = format!("{}{}", cup(9, 10 + half as u16), chars[half..].iter().collect::<String>());
        let head = format!("{}{}", cup(9, 10), chars[..half].iter().collect::<String>());
        for drawing in [&backwards, &outwards] {
            let out = run(std::slice::from_ref(drawing), Duration::ZERO);
            assert!(shows_no_part_of(&out, &key), "one read");
            assert_eq!(row(&page(&out), 7).trim().chars().filter(|&c| c == '•').count(), chars.len());
        }
        // A read for each character, all within one hold.
        let reads: Vec<String> = (0..chars.len()).rev().map(|i| format!("{}{}", cup(7, 10 + i as u16), chars[i])).collect();
        let out = run(&reads, Duration::ZERO);
        let shown: String = String::from_utf8_lossy(&out).chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        assert!(!shown.contains(&key[key.len() - 6..]), "a read a character");
        assert!(shows_no_part_of(&out, &key));
        for gap in [Duration::ZERO, HOLD_TIME / 2] {
            let out = run(&[tail.clone(), head.clone()], gap);
            assert!(shows_no_part_of(&out, &key), "tail then head, gap {gap:?}");
        }
        // The head first: it is masked when drawn, whatever comes after and however late.
        let out = run(&[head.clone(), tail.clone()], HOLD_TIME * 10);
        assert!(shows_no_part_of(&out, &key), "head then tail, late");
    }
}

#[test]
fn a_key_the_program_breaks_at_the_screen_edge_is_one_key() {
    for key in keys() {
        let cut = 6;
        let first = &key[..cut];
        let rest = &key[cut..];
        let out = run(&[format!("{}{first}{}{rest}", cup(4, SIZE.cols - cut as u16), cup(5, 0))], Duration::ZERO);
        assert!(shows_no_part_of(&out, &key), "{key}");
    }
}

#[test]
fn controls_that_draw_nothing_reach_the_page_and_drawing_ones_do_not() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut out = m.feed(b"\x1b[?2004h\x1b[?1000;1006h\x1b[c\x1b[6n\x1b]0;notes\x07\x1b=\x1b[2 q\x1b[>1u", start);
    out.extend(m.feed(b"\x1b[5;5Hhi\x1b[?25l\x1b[4h\x1b(0\x1b]8;;https://example.com\x07", start));
    assert!(out.is_empty(), "held until the render");
    out.extend(m.poll(start + HOLD_TIME));
    let text = String::from_utf8_lossy(&out);
    for passed in ["\x1b[?2004h", "\x1b[?1000;1006h", "\x1b[c", "\x1b[6n", "\x1b]0;notes\x07", "\x1b=", "\x1b[2 q", "\x1b[>1u"] {
        assert!(text.contains(passed), "{passed:?} was not handed on");
    }
    for kept in ["\x1b[4h", "\x1b(0", "\x1b]8;"] {
        assert!(!text.contains(kept), "{kept:?} was handed on");
    }
    // The drawing comes from the shadow instead, and the cursor is hidden by its diff.
    let p = page(&[b"\x1b[?1049h".as_slice(), &out].concat());
    assert_eq!(&row(&p, 4)[4..6], "hi");
    assert!(p.screen().hide_cursor());
}

#[test]
fn line_drawing_reaches_the_page_as_box_characters() {
    let out = run(&[format!("{}\x1b(0lqqk\x1b(B ok", cup(0, 0))], Duration::ZERO);
    assert!(row(&page(&out), 0).starts_with("┌──┐ ok"));
}

#[test]
fn leaving_the_alternate_screen_hands_the_stream_back_to_the_stream_masker() {
    let key = &keys()[0];
    let start = Instant::now();
    let (mut m, mut out) = on_alt(start);
    out.extend(m.feed(format!("{}editing", cup(2, 0)).as_bytes(), start));
    out.extend(m.feed(format!("\x1b[?1049l$ echo token {key}\r\n").as_bytes(), start));
    assert!(!m.alternate());
    out.extend(m.flush());
    assert!(shows_no_part_of(&out, key));
    let text = String::from_utf8_lossy(&out);
    // the screen as it stood went out before the switch, and the switch is handed on as the program wrote it
    let drawn = text.find("editing").expect("drawn before leaving");
    let left = text.find("\x1b[?1049l").expect("left");
    assert!(drawn < left);
    assert!(text[left..].contains("$ echo token "));
}

#[test]
fn mode_1047_and_47_are_alternate_screens_too() {
    for (enter, leave) in [("\x1b[?1047h", "\x1b[?1047l"), ("\x1b[?47h", "\x1b[?47l")] {
        let key = &keys()[1];
        let start = Instant::now();
        let mut m = ScreenMasker::new(SIZE);
        let mut out = m.feed(enter.as_bytes(), start);
        assert!(m.alternate(), "{enter:?}");
        let half = key.len() / 2;
        out.extend(m.feed(format!("{}{}{}{}", cup(1, 10 + half as u16), &key[half..], cup(1, 10), &key[..half]).as_bytes(), start));
        out.extend(m.feed(leave.as_bytes(), start));
        assert!(!m.alternate(), "{leave:?}");
        assert!(shows_no_part_of(&out, key));
    }
}

#[test]
fn a_resize_draws_the_page_whole_at_the_new_size() {
    let start = Instant::now();
    let (mut m, mut out) = on_alt(start);
    out.extend(m.feed(format!("{}left", cup(0, 0)).as_bytes(), start));
    out.extend(m.flush());
    m.resize(Size { rows: 10, cols: 40 }, start);
    let after = m.feed(format!("{}right", cup(9, 30)).as_bytes(), start);
    assert!(after.is_empty());
    let after = m.flush();
    // drawn whole: the screen cleared and every cell written again
    assert!(String::from_utf8_lossy(&after).contains("\x1b[H\x1b[J"));
    let mut p = vt100::Parser::new(NonZeroU16::new(10).unwrap(), NonZeroU16::new(40).unwrap(), 0);
    p.process(&after);
    assert!(p.screen().contents().contains("left"));
    assert!(p.screen().contents().contains("right"));
}

#[test]
fn a_masker_resumed_from_the_ring_after_a_handover_goes_on_from_the_page_s_screen() {
    let key = &keys()[2];
    let start = Instant::now();
    let (mut m, mut ring) = on_alt(start);
    ring.extend(m.feed(format!("{}token {key}{}status", cup(1, 0), cup(2, 0)).as_bytes(), start));
    ring.extend(m.flush());
    assert!(shows_no_part_of(&ring, key));
    // The successor is given only the ring, which holds no key, and draws on from it with a diff.
    let mut next = ScreenMasker::resumed(SIZE, &ring, true, None);
    assert!(next.alternate());
    let more = [next.feed(format!("{}more", cup(3, 0)).as_bytes(), start), next.flush()].concat();
    assert!(!String::from_utf8_lossy(&more).contains("\x1b[J"), "not drawn whole");
    let p = page(&[ring.as_slice(), &more].concat());
    assert!(row(&p, 2).starts_with("status"));
    assert!(row(&p, 3).starts_with("more"));
    assert!(row(&p, 1).starts_with("token •"));
    // A ring whose switch to the alternate screen has left it still resumes there.
    assert!(ScreenMasker::resumed(SIZE, b"plain text", true, None).alternate());
    assert!(!ScreenMasker::resumed(SIZE, b"plain text", false, None).alternate());
}

#[test]
fn ordinary_text_on_the_alternate_screen_is_shown_as_written() {
    let lines = ["fn main() {", "    let total = price * count; // satang", "    println!(\"{total}\");", "}"];
    let drawing: String = lines.iter().enumerate().map(|(i, l)| format!("{}{l}", cup(i as u16, 0))).collect();
    let p = page(&run(&[drawing], Duration::ZERO));
    for (i, l) in lines.iter().enumerate() {
        assert_eq!(row(&p, i as u16).trim_end(), *l);
    }
}

fn full_screen_drawing(size: Size) -> String {
    let words = ["alpha", "beta_2", "gamma-ray", "x=42", "path/to/file.rs:10", "Delta", "eps"];
    let mut drawing = String::new();
    for r in 0..size.rows {
        drawing.push_str(&format!("\x1b[{};1H", r + 1));
        let mut line = String::new();
        let mut i = r as usize;
        while line.len() + 20 < size.cols as usize {
            line.push_str(words[i % words.len()]);
            line.push_str(&format!("{r}{i} "));
            i += 3;
        }
        drawing.push_str(&line);
    }
    drawing
}

#[test]
fn a_full_screen_of_new_text_is_read_and_drawn() {
    // 50 rows of 200 columns of words, none a key, every row new: exercises the full-screen render path deterministically.
    let size = Size { rows: 50, cols: 200 };
    let drawing = full_screen_drawing(size);
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    out.extend(m.feed(drawing.as_bytes(), start));
    out.extend(m.flush());
    assert!(!out.is_empty());
    let mut p = vt100::Parser::new(NonZeroU16::new(size.rows).unwrap(), NonZeroU16::new(size.cols).unwrap(), 0);
    p.process(&out);
    assert!(p.screen().alternate_screen());
    let first_row = p.screen().rows(0, size.cols).next().unwrap_or_default();
    let last_row = p.screen().rows(0, size.cols).nth(usize::from(size.rows - 1)).unwrap_or_default();
    assert!(first_row.starts_with("alpha00 "), "{first_row}");
    assert!(last_row.starts_with("alpha4949 "), "{last_row}");
}

#[test]
#[ignore = "wall-clock benchmark; run with cargo test --release -- --ignored"]
fn a_full_screen_of_new_text_is_read_in_good_time() {
    // 50 rows of 200 columns of words, none a key, every row new: the worst a render reads.
    let size = Size { rows: 50, cols: 200 };
    let drawing = full_screen_drawing(size);
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    m.feed(b"\x1b[?1049h", start);
    let t = Instant::now();
    m.feed(drawing.as_bytes(), start);
    let out = m.flush();
    let took = t.elapsed();
    eprintln!("a new screen of {} rows read and drawn in {took:?}", size.rows);
    assert!(!out.is_empty());
    assert!(took < Duration::from_secs(2), "{took:?}");
}

#[test]
fn a_resize_of_a_quiet_program_is_rendered_at_the_deadline() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    m.flush();
    assert!(m.deadline().is_none());
    m.resize(Size { rows: 10, cols: 40 }, start);
    // without a deadline the daemon would wait for output that a quiet program never sends
    let due = m.deadline().expect("a resize starts the hold");
    let out = m.poll(due);
    assert!(String::from_utf8_lossy(&out).contains("\x1b[H\x1b[J"));
}

#[test]
fn a_control_without_an_end_is_not_kept_whole() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    m.feed(b"\x1b]0;", start);
    let chunk = vec![b'x'; 16 * 1024];
    for _ in 0..16 {
        m.feed(&chunk, start);
    }
    assert!(m.run.len() <= RUN_MAX && m.run.is_empty(), "the unfinished control is dropped, not kept");
    m.feed(b"\x07", start);
    // the terminator ends the skipped sequence, and drawing goes on as before
    m.feed(format!("{}hello", cup(0, 0)).as_bytes(), start);
    let out = m.flush();
    assert!(page(&out).screen().contents().contains("hello"));
}

/// An inline image the page can show is not lost on the alternate screen for being past the cap that bounds other
/// controls: an iTerm image of 100 KiB or of 2 KiB (the scanner keeps no event for an OSC past 256 characters) reaches the
/// page whole, a sixel too, and an unknown OSC of that size is still dropped.
#[test]
fn an_inline_image_past_the_control_cap_reaches_the_page() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut image = b"\x1b]1337;File=inline=1:".to_vec();
    image.resize(100 * 1024, b'A');
    image.push(0x07);
    let mut small = b"\x1b]1337;File=inline=1:".to_vec();
    small.resize(2 * 1024, b'A');
    small.extend(b"\x1b\\");
    let mut sixel = b"\x1bPq".to_vec();
    sixel.resize(100 * 1024, b'~');
    sixel.extend(b"\x1b\\");
    for seq in [&image, &small, &sixel] {
        let mut out = m.feed(seq, start);
        out.extend(m.flush());
        assert!(out.windows(seq.len()).any(|w| w == &seq[..]), "the image did not reach the page whole: {} bytes out, {} in, starts {:?}", out.len(), seq.len(), &seq[..6]);
    }
    let mut unknown = b"\x1b]52;".to_vec();
    unknown.resize(100 * 1024, b'x');
    unknown.push(0x07);
    let mut out = m.feed(&unknown, start);
    out.extend(m.flush());
    assert!(out.len() < 1024, "an oversized unknown control was kept");
    assert!(!m.overflow && m.run.is_empty());
}

/// A private key drawn on separate rows, its header on one and its body below, is masked row by row: no row of the body
/// is a key's shape on its own, so the block's header is what makes the rows after it a body.
#[test]
fn a_private_key_block_drawn_on_separate_rows_is_masked() {
    let body = ["YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=", "bW5vcHFyc3R1dnd4eXphYmNkZWZnaGlqa2xt"];
    let draw = format!(
        "{}-----BEGIN PRIVATE KEY-----{}{}{}{}{}-----END PRIVATE KEY-----{}after the key",
        cup(2, 0),
        cup(3, 0),
        body[0],
        cup(4, 0),
        body[1],
        cup(5, 0),
        cup(6, 0)
    );
    let out = run(&[draw], Duration::ZERO);
    let p = page(&out);
    let shown = (0..SIZE.rows).map(|r| row(&p, r)).collect::<Vec<_>>().join("\n");
    for b in body {
        assert!(shows_no_part_of(shown.as_bytes(), &format!("xxxx{b}")), "a row of the body is shown");
    }
    assert!(shown.contains("after the key"));
}

/// An OSC whose terminator is the byte that passes the cap has ended: the flag that skips an oversized control must not
/// stay set into the next sequence, whose end (here a switch to the normal screen) would be swallowed with it.
#[test]
fn a_control_ending_on_the_cap_does_not_swallow_the_next_switch() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut osc = b"\x1b]0;".to_vec();
    osc.resize(RUN_MAX, b'x');
    osc.push(0x07);
    m.feed(&osc, start);
    assert!(!m.overflow);
    m.feed(b"\x1b[?1049l", start);
    assert!(!m.alternate());
}

/// While an oversized control is skipped no event is kept, so an OSC replaced again and again cannot grow them.
#[test]
fn an_oversized_control_replaced_again_and_again_keeps_no_events() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut osc = b"\x1b]0;".to_vec();
    osc.resize(RUN_MAX + 8, b'x');
    m.feed(&osc, start);
    assert!(m.overflow);
    for _ in 0..20_000 {
        m.feed(b"\x1b]0;a", start);
    }
    assert!(m.events.is_empty(), "{}", m.events.len());
}

/// Mouse tracking set in the same sequence as 1049 on a program already on the alternate screen reaches the page.
#[test]
fn a_mode_set_beside_1049_on_the_alternate_screen_reaches_the_page() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    m.feed(b"\x1b[?1049;1000h", start);
    let out = String::from_utf8(m.flush()).unwrap();
    assert!(out.contains("\x1b[?1000h"), "{out:?}");
    assert!(m.alternate());
}

/// A ring that entered by mode 47 and left by 1047 is on the normal screen, and a ring on the alternate screen whose
/// entry has aged out still is.
#[test]
fn a_ring_that_left_by_mode_1047_resumes_on_the_normal_screen() {
    let ring = b"$ vi\r\n\x1b[?47h\x1b[Hdrawing\x1b[?1047l$ ";
    let left = ScreenMasker::resumed(SIZE, ring, false, None);
    assert!(!left.alternate());
    // The replay's 1047l was read as the 47l it is: the shadow went back to the normal screen with what it held, where an
    // untranslated 1047l would have left it on the alternate screen and the mode repair would have emptied it.
    assert!(left.shadow.screen().contents().contains("$ vi"), "{:?}", left.shadow.screen().contents());
    let ring = b"$ vi\r\n\x1b[?1047h\x1b[Hdrawing";
    let held = ScreenMasker::resumed(SIZE, ring, true, None);
    assert!(held.alternate());
    assert!(held.shadow.screen().contents().contains("drawing"));
    // the ring's own record wins when the replay's last mode says the other
    assert!(!ScreenMasker::resumed(SIZE, b"\x1b[?47hdrawing", false, None).alternate());
}

/// A header that fills its row and a body that starts the next one are read apart, so the body is a key block's body.
#[test]
fn a_key_block_whose_rows_meet_at_the_screen_edge_is_masked_whole() {
    let size = Size { rows: 6, cols: 27 };
    let (header, footer) = ("-----BEGIN PRIVATE KEY-----", "-----END PRIVATE KEY-----");
    let body = ["YWJjZGVmZ2hpamtsbW5vcHFyc3R", "bW5vcHFyc3R1dnd4eXphYmNkZWZ"];
    assert_eq!(header.len(), 27);
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    let draw = format!("{}{header}{}{}{}{}{}{footer}", cup(0, 0), cup(1, 0), body[0], cup(2, 0), body[1], cup(3, 0));
    out.extend(m.feed(draw.as_bytes(), start));
    out.extend(m.flush());
    let mut p = vt100::Parser::new(NonZeroU16::new(6).unwrap(), NonZeroU16::new(27).unwrap(), 0);
    p.process(&out);
    for r in [1usize, 2] {
        let shown = p.screen().rows(0, 27).nth(r).unwrap();
        assert!(!shown.contains("YWJj") && !shown.contains("bW5v"), "row {r}: {shown}");
        assert!(shown.starts_with("•"), "row {r}: {shown}");
    }
}

/// A key's body rows stay masked when the screen scrolls and the header leaves the top: no row of the body is shown
/// because the line that opened the block is gone.
#[test]
fn a_key_body_stays_masked_after_its_header_scrolls_off() {
    let size = Size { rows: 6, cols: 40 };
    let body = ["YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=", "bW5vcHFyc3R1dnd4eXphYmNkZWZnaGlqa2xt"];
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    let draw = format!("{}-----BEGIN PRIVATE KEY-----{}{}{}{}", cup(0, 0), cup(1, 0), body[0], cup(2, 0), body[1]);
    out.extend(m.feed(draw.as_bytes(), start));
    out.extend(m.flush());
    // the cursor goes to the last row and a line feed there scrolls the header off the top
    out.extend(m.feed(format!("{}\r\nplain text", cup(5, 0)).as_bytes(), start));
    out.extend(m.flush());
    let mut p = vt100::Parser::new(NonZeroU16::new(6).unwrap(), NonZeroU16::new(40).unwrap(), 0);
    p.process(&out);
    let shown = p.screen().rows(0, 40).collect::<Vec<_>>().join("\n");
    assert!(!shown.contains("BEGIN"), "the header should have scrolled off: {shown}");
    assert!(shown.contains("plain text"), "{shown}");
    for b in body {
        assert!(!shown.contains(&b[..8]) && !shown.contains(&b[8..16]), "a body row is shown: {shown}");
    }
}

/// The header leaves the top before the screen was ever read with it on: the program draws the block and scrolls in one
/// batch. The rows of the body are still masked, though no render saw the header (a made-up body, no real key).
#[test]
fn a_key_body_is_masked_when_its_header_scrolls_off_in_the_batch_that_drew_it() {
    let size = Size { rows: 6, cols: 40 };
    let body = ["YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=", "bW5vcHFyc3R1dnd4eXphYmNkZWZnaGlqa2xt"];
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    out.extend(m.flush());
    let batch = format!(
        "{}-----BEGIN PRIVATE KEY-----{}{}{}{}{}\r\nplain text",
        cup(0, 0),
        cup(1, 0),
        body[0],
        cup(2, 0),
        body[1],
        cup(5, 0)
    );
    out.extend(m.feed(batch.as_bytes(), start));
    out.extend(m.flush());
    let mut p = vt100::Parser::new(NonZeroU16::new(6).unwrap(), NonZeroU16::new(40).unwrap(), 0);
    p.process(&out);
    let shown = p.screen().rows(0, 40).collect::<Vec<_>>().join("\n");
    assert!(!shown.contains("BEGIN"), "the header should have scrolled off: {shown}");
    assert!(shown.contains("plain text"), "{shown}");
    for b in body {
        assert!(!shown.contains(&b[..8]) && !shown.contains(&b[8..16]), "a body row is shown: {shown}");
    }
    assert!(shown.contains("••••••••"), "{shown}");
}

/// A quoted value with no ASCII letter in it is masked while its closing quote is still to come: when the hold runs out
/// first, nothing of it has gone to the page. Ordinary text in the same script, with no assignment, is shown.
#[test]
fn an_open_quoted_value_with_no_ascii_run_is_masked_at_the_deadline() {
    let start = Instant::now();
    let (mut m, mut out) = on_alt(start);
    out.extend(m.feed(format!("{}password=\"รหัสลับของฉัน", cup(1, 0)).as_bytes(), start));
    out.extend(m.poll(start + HOLD_TIME * 2));
    out.extend(m.feed(format!("{}ข้อความธรรมดา", cup(3, 0)).as_bytes(), start + HOLD_TIME * 2));
    out.extend(m.poll(start + HOLD_TIME * 4));
    let p = page(&out);
    let shown = (0..SIZE.rows).map(|r| row(&p, r)).collect::<Vec<_>>().join("\n");
    assert!(!shown.contains("รหัส") && !shown.contains("ลับ"), "{shown}");
    assert!(shown.contains("password=\""), "{shown}");
    assert!(shown.contains("ข้อความธรรมดา"), "{shown}");
}

/// An ordinary apostrophe earlier on the row does not hide the quote that opens the value: the unfinished double-quoted
/// password after it is masked at the deadline and the words before it are shown.
#[test]
fn an_apostrophe_before_an_open_quoted_value_does_not_hide_the_value() {
    let start = Instant::now();
    let (mut m, mut out) = on_alt(start);
    out.extend(m.feed(format!("{}don't forget password=\"รหัสลับของฉัน", cup(1, 0)).as_bytes(), start));
    out.extend(m.poll(start + HOLD_TIME * 2));
    let p = page(&out);
    let shown = row(&p, 1);
    assert!(!shown.contains("รหัส") && !shown.contains("ลับ"), "{shown}");
    assert!(shown.contains("don't forget password=\""), "{shown}");
    assert!(shown.contains("•"), "{shown}");
}

/// Mouse tracking beside 1049 on a program that stays on the alternate screen does not end the hold a key's tail waits in.
#[test]
fn a_mode_command_that_stays_keeps_the_hold_on_a_pending_tail() {
    let key = &keys()[2];
    let tail = &key[key.len() - 20..];
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut out = m.feed(format!("{}{tail}", cup(3, 0)).as_bytes(), start);
    out.extend(m.feed(b"\x1b[?1049;1000h", start));
    assert!(out.is_empty(), "drawn before the hold ended: {:?}", String::from_utf8_lossy(&out));
    out.extend(m.flush());
    assert!(String::from_utf8_lossy(&out).contains("\x1b[?1000h"));
}

/// A cursor position query is answered for the cursor where it was asked, wherever the batch goes on to draw.
#[test]
fn a_cursor_position_query_is_asked_at_the_cursor_it_was_made_at() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut out = m.feed(format!("{}\x1b[6n{}x", cup(1, 2), cup(4, 6)).as_bytes(), start);
    out.extend(m.flush());
    assert!(String::from_utf8_lossy(&out).contains("\x1b7\x1b[2;3H\x1b[6n\x1b8"), "{:?}", String::from_utf8_lossy(&out));
}

/// Mode 047 is mode 47, as the emulator and the ring read it.
#[test]
fn a_mode_number_with_leading_zeros_is_the_same_mode() {
    let start = Instant::now();
    let mut m = ScreenMasker::new(SIZE);
    m.feed(b"$ vi\r\n\x1b[?047h\x1b[Hdrawing", start);
    assert!(m.alternate());
    let out = m.feed(b"\x1b[?0047l", start);
    assert!(!m.alternate(), "{out:?}");
    let m = ScreenMasker::resumed(SIZE, b"\x1b[?001047h\x1b[Hdrawing", false, None);
    assert!(!m.alternate());
    assert!(["6", "006"].iter().all(|p| params(&format!("?{p}")).any(|q| q == "6")));
    assert!(params("?47:1").all(|p| p != "47"));
}

/// Origin mode and the scroll region, which the ring cannot hold, cross a handover with the masker's drawing state.
#[test]
fn origin_mode_and_margins_cross_a_handover() {
    let start = Instant::now();
    let (mut old, mut ring) = on_alt(start);
    ring.extend(old.feed(b"\x1b[3;10r\x1b[?6h\x1b[2;4Hhi", start));
    ring.extend(old.flush());
    let drawing = old.drawing().expect("not the default");
    assert_eq!(drawing, Drawing { origin: true, margins: Some((3, 10)) });
    let mut next = ScreenMasker::resumed(SIZE, &ring, true, Some(drawing));
    assert_eq!(next.drawing(), Some(drawing));
    // Before any resize: the shadow itself holds the margins and origin mode, so an address relative to them lands on the
    // physical row below the margin's top (row 3 of the screen, index 2), as it does in the predecessor.
    for m in [&mut old, &mut next] {
        m.feed(b"\x1b[1;1HZ", start);
        m.process();
        assert_eq!(m.shadow.screen().cell(2, 0).map(|c| c.contents().to_owned()).as_deref(), Some("Z"));
        assert_eq!(m.shadow.screen().cell(0, 0).map(|c| c.contents().to_owned()).as_deref(), Some(""));
    }
    // Both are resized, which clears the margins but not origin mode, and the program sets margins and addresses again.
    let bigger = Size { rows: 30, cols: 100 };
    let step = |m: &mut ScreenMasker| {
        m.resize(bigger, start);
        m.feed(b"\x1b[5;12r\x1b[2;3Hmark", start);
        let out = [m.flush()].concat();
        let mut p = vt100::Parser::new(NonZeroU16::new(30).unwrap(), NonZeroU16::new(100).unwrap(), 0);
        p.process(&out);
        p.screen().contents()
    };
    assert_eq!(step(&mut next), step(&mut old));
    assert!(step(&mut next).contains("mark"));
}

/// `CSI 06n` is the cursor query `CSI 6n` is (a terminal reads the parameter as a number), so it too is asked at the cursor
/// it was made at, not where the batch's later drawing leaves it.
#[test]
fn a_cursor_query_with_a_leading_zero_is_asked_where_it_was_made() {
    let start = Instant::now();
    for query in ["\x1b[06n", "\x1b[?06n"] {
        let (mut m, _) = on_alt(start);
        let mut out = m.feed(format!("{}{query}{}x", cup(1, 2), cup(4, 6)).as_bytes(), start);
        out.extend(m.flush());
        assert!(String::from_utf8_lossy(&out).contains(&format!("\x1b7\x1b[2;3H{query}\x1b8")), "{query}: {:?}", String::from_utf8_lossy(&out));
    }
}

/// An inline image is drawn by the page at its cursor, so one sent before the batch moves the cursor on is put at the
/// cursor the program had when it sent it.
#[test]
fn an_inline_image_is_placed_where_the_program_drew_it() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let image = "\x1b]1337;File=inline=1:AAAA\x07";
    let mut out = m.feed(format!("{}{image}{}x", cup(2, 4), cup(9, 19)).as_bytes(), start);
    out.extend(m.flush());
    let sent = String::from_utf8_lossy(&out).into_owned();
    assert!(sent.contains(&format!("\x1b7\x1b[3;5H{image}\x1b8")), "{sent:?}");
}

/// The dashes of a key block's header split across batches are still a header's: the pre-scroll reading runs, so a header
/// that scrolls off before the first render leaves its body masked (a made-up body, no real key). Both dash runs are cut so
/// that no batch holds three in a row: only the two bytes kept from the batch before can tell the run is a header's, and
/// the body is drawn, and the header scrolled off, in the batch that ends the closing run.
#[test]
fn a_header_whose_dashes_are_split_across_batches_still_masks_its_body_after_it_scrolls_off() {
    let size = Size { rows: 6, cols: 40 };
    let body = ["YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=", "bW5vcHFyc3R1dnd4eXphYmNkZWZnaGlqa2xt"];
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    out.extend(m.flush());
    let batches = [format!("{}--", cup(0, 0)), "--".into(), "-BEGIN PRIVATE KEY--".into(), "--".into()];
    for batch in &batches {
        assert!(!batch.contains("---"), "{batch:?}");
        out.extend(m.feed(batch.as_bytes(), start));
    }
    let last = format!("-{}{}{}{}{}\r\nplain text", cup(1, 0), body[0], cup(2, 0), body[1], cup(5, 0));
    out.extend(m.feed(last.as_bytes(), start));
    out.extend(m.flush());
    let mut p = vt100::Parser::new(NonZeroU16::new(6).unwrap(), NonZeroU16::new(40).unwrap(), 0);
    p.process(&out);
    let rows = p.screen().rows(0, 40).collect::<Vec<_>>();
    let shown = rows.join("\n");
    assert!(!shown.contains("BEGIN"), "the header should have scrolled off: {shown}");
    for b in body {
        assert!(!shown.contains(&b[..8]), "a body row is shown: {shown}");
    }
    assert!(rows[0].starts_with('\u{2022}') && rows[1].starts_with('\u{2022}'), "the body rows stay as mask cells: {shown}");
}

/// A batch that ends on a complete header, read before the body comes, leaves the next batch (with no dashes of its own)
/// reading the screen byte by byte, so the body that scrolls the header off in it is still found, with no render between.
#[test]
fn a_header_alone_in_a_batch_still_masks_the_body_that_scrolls_it_off_in_the_next() {
    let size = Size { rows: 6, cols: 40 };
    let body = ["YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=", "bW5vcHFyc3R1dnd4eXphYmNkZWZnaGlqa2xt"];
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    out.extend(m.flush());
    out.extend(m.feed(format!("{}-----BEGIN PRIVATE KEY-----", cup(0, 0)).as_bytes(), start));
    // the batch is read where it ends, as a drawing that asks for the cursor would have it read
    m.process();
    let next = format!("{}{}{}{}{}\r\nplain text", cup(1, 0), body[0], cup(2, 0), body[1], cup(5, 0));
    out.extend(m.feed(next.as_bytes(), start));
    out.extend(m.flush());
    let mut p = vt100::Parser::new(NonZeroU16::new(6).unwrap(), NonZeroU16::new(40).unwrap(), 0);
    p.process(&out);
    let shown = p.screen().rows(0, 40).collect::<Vec<_>>().join("\n");
    assert!(!shown.contains("BEGIN"), "the header should have scrolled off: {shown}");
    for b in body {
        assert!(!shown.contains(&b[..8]), "a body row is shown: {shown}");
    }
}

/// A secret's name with no space in the 128 bytes before its opening quote is still read with the value: the open value
/// is masked at the deadline and the text before it is shown.
#[test]
fn an_open_quoted_value_after_a_long_unspaced_name_is_masked_at_the_deadline() {
    let size = Size { rows: 4, cols: 240 };
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h\x1b[H\x1b[2J", start);
    let lead = "x".repeat(150);
    out.extend(m.feed(format!("{}{lead}password=\"รหัสลับของฉัน", cup(1, 0)).as_bytes(), start));
    out.extend(m.poll(start + HOLD_TIME * 2));
    let mut p = vt100::Parser::new(NonZeroU16::new(4).unwrap(), NonZeroU16::new(240).unwrap(), 0);
    p.process(&out);
    let shown = p.screen().rows(0, 240).nth(1).unwrap_or_default();
    assert!(!shown.contains("รหัส") && !shown.contains("ลับ"), "{shown}");
    assert!(shown.contains("password=\""), "{shown}");
}

/// Printing along the bottom row, with no wrap in reach, never reads the whole screen: the rows are classified once for the
/// batch's start, not again for each byte typed.
#[test]
fn typing_along_the_bottom_row_reads_the_screen_once_per_batch() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    m.feed(format!("{}-----BEGIN PRIVATE KEY-----", cup(0, 0)).as_bytes(), start);
    let bottom = SIZE.rows - 1;
    assert!(m.may_change_rows(b'a', true, m.drawing.margins) || m.shadow.screen().cursor_position().0 < bottom);
    m.feed(cup(bottom, 0).as_bytes(), start);
    m.process();
    assert!(!m.may_change_rows(b'a', true, m.drawing.margins), "a character in the middle of the row cannot scroll");
    assert!(!m.may_change_rows(b'a', false, m.drawing.margins), "a control's payload cannot scroll");
    m.feed(cup(bottom, SIZE.cols - 1).as_bytes(), start);
    m.process();
    assert!(!m.may_change_rows(b'a', true, m.drawing.margins), "the last cell is written without wrapping");
    m.feed(b"b", start);
    m.process();
    assert!(m.may_change_rows(b'a', true, m.drawing.margins), "with the wrap pending the next character scrolls");
}

/// A tail drawn first and an image bigger than the control queue's cap queued before the head comes: the queue is let out
/// on its own, so the page is not drawn the tail before the hold is up, and the head within it masks the whole key.
#[test]
fn a_full_control_queue_does_not_draw_a_pending_tail() {
    let key = &keys()[2];
    let (head, tail) = key.split_at(key.len() / 2);
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut batch = format!("{}{tail}", cup(9, 10 + head.len() as u16)).into_bytes();
    batch.extend(b"\x1b]1337;File=inline=1:");
    batch.resize(batch.len() + CONTROLS_MAX + 8, b'A');
    batch.push(0x07);
    let mut out = m.feed(&batch, start);
    assert!(shows_no_part_of(&out, key) && !String::from_utf8_lossy(&out).contains(&tail[4..12]), "the tail was drawn early");
    assert!(out.windows(CONTROLS_MAX).any(|w| w.iter().all(|&b| b == b'A')), "the image did not reach the page");
    out.extend(m.feed(format!("{}{head}", cup(9, 10)).as_bytes(), start + HOLD_TIME / 2));
    out.extend(m.flush());
    assert!(shows_no_part_of(&out, key));
    assert_eq!(row(&page(&out), 9).chars().filter(|&c| c == '•').count(), key.chars().count());
}

/// The classification of an image prefix is read once for a sequence: a long sixel's parameter field is not scanned again
/// for every payload byte (and a sequence after it, that is no image, is not taken for one).
#[test]
fn the_image_classification_is_read_once_and_does_not_outlive_its_sequence() {
    let start = Instant::now();
    let (mut m, _) = on_alt(start);
    let mut sixel = b"\x1bP0;1;".to_vec();
    sixel.extend(b"1".repeat(64));
    sixel.push(b'q');
    sixel.resize(RUN_MAX + 8, b'~');
    m.feed(&sixel, start);
    assert!(m.image && !m.overflow, "a sixel past the cap is kept as an image");
    m.feed(b"\x07\x1b\\", start);
    let mut unknown = b"\x1b]52;".to_vec();
    unknown.resize(RUN_MAX + 8, b'x');
    m.feed(&unknown, start);
    assert!(!m.image && m.overflow, "an unknown control was taken for an image");
}

/// A program that chose DEC line drawing before entering mode 47 and leaves it without choosing again still draws boxes:
/// the page was reset to ASCII by the redraw, so the program's own sets are selected again on leaving.
#[test]
fn the_program_s_character_sets_come_back_when_it_leaves_the_alternate_screen() {
    let start = Instant::now();
    let mut m = ScreenMasker::new(SIZE);
    let mut out = m.feed(b"\x1b(0\x1b[?47h\x1b[Hdrawing", start);
    let before = out.len();
    out.extend(m.feed(b"\x1b[?47lqqq", start));
    out.extend(m.flush());
    // the page's own vt100 keeps no character sets, so the codes the masker writes are read as bytes
    let after = String::from_utf8_lossy(&out[before..]).into_owned();
    assert!(after.ends_with("\x1b(0\x1b)B\x0fqqq"), "{after:?}");
}

/// Mode 1049 gives back the sets the program entered with, not the ones it chose while on the alternate screen.
#[test]
fn mode_1049_gives_back_the_sets_it_was_entered_with() {
    let start = Instant::now();
    let mut m = ScreenMasker::new(SIZE);
    let mut out = m.feed(b"\x1b[?1049h\x1b(0\x1b[Hdrawing", start);
    let before = out.len();
    out.extend(m.feed(b"\x1b[?1049lqqq", start));
    out.extend(m.flush());
    let after = String::from_utf8_lossy(&out[before..]).into_owned();
    assert!(after.ends_with("\x1b(B\x1b)B\x0fqqq"), "{after:?}");
}

/// A scroll region reset later in the same batch changes nothing about a wrap earlier in it: the body that wraps off the
/// region's last row is read before the header leaves the region, so the rows after it stay masked. The body is two
/// screen rows written in one run, so no line feed or escape gives the screen a read between the header and the wrap.
#[test]
fn a_margin_reset_later_in_a_batch_does_not_change_an_earlier_wrap() {
    let size = Size { rows: 6, cols: 27 };
    let start = Instant::now();
    let mut m = ScreenMasker::new(size);
    let mut out = m.feed(b"\x1b[?1049h", start);
    // the last character is a space, so the row that wraps is read as the body alone before and after the scroll
    let draw = format!(
        "\x1b[1;3r{}-----BEGIN PRIVATE KEY-----\r\nYWJjZGVmZ2hpamtsbW5vcHFyc3RAbCdEfGhIjKlMnOpQrStUvWxYzK \x1b[r",
        cup(0, 0)
    );
    out.extend(m.feed(draw.as_bytes(), start));
    out.extend(m.flush());
    let mut p = vt100::Parser::new(NonZeroU16::new(6).unwrap(), NonZeroU16::new(27).unwrap(), 0);
    p.process(&out);
    let shown = p.screen().rows(0, 27).collect::<Vec<_>>().join("\n");
    assert!(!shown.contains("YWJj") && !shown.contains("AbCd") && !shown.contains("bCdE"), "{shown}");
    assert!(shown.contains('•'), "{shown}");
}

/// Apostrophes inside an unfinished double-quoted value do not push its opening quote out of the probe.
#[test]
fn apostrophes_inside_an_open_quoted_value_do_not_hide_its_opening_quote() {
    let start = Instant::now();
    let (mut m, mut out) = on_alt(start);
    out.extend(m.feed(format!("{}password=\"รหัสลับ{}", cup(1, 0), "'".repeat(10)).as_bytes(), start));
    out.extend(m.poll(start + HOLD_TIME * 2));
    let shown = row(&page(&out), 1);
    assert!(!shown.contains("รหัส") && !shown.contains("ลับ"), "{shown}");
}

/// What `old` hands over: its flush (the last bytes the ring gets) and a successor resumed from the whole ring, with the
/// scanner's place carried as the manifest carries it (item 205f).
fn hand_over(old: &mut ScreenMasker, ring: &mut Vec<u8>) -> ScreenMasker {
    ring.extend(old.flush());
    let mut next = ScreenMasker::resumed(SIZE, ring, old.alternate(), old.drawing());
    if let Some(s) = old.scanning() {
        next.resume_scanning(s);
    }
    next
}

/// Item 205f: a key whose head was drawn before a handover and whose tail after it. The successor's shadow holds the head
/// as cells, so the tail is read as the rest of the key they stand for, on the same row and on the next row when the head
/// ends at the screen's edge.
#[test]
fn a_tail_drawn_after_a_handover_beside_its_masked_head_is_masked() {
    for key in keys() {
        let half = key.len() / 2;
        let (head, tail) = key.split_at(half);
        // the same row, and the head ending at the last column with the tail on the next row by a cursor move
        let edge = SIZE.cols - half as u16;
        for (at, then) in [(cup(4, 6), cup(4, 6 + half as u16)), (cup(4, edge), cup(5, 0))] {
            let start = Instant::now();
            let (mut old, mut ring) = on_alt(start);
            ring.extend(old.feed(format!("{at}{head}").as_bytes(), start));
            let mut next = hand_over(&mut old, &mut ring);
            assert!(shows_no_part_of(&ring, &key), "the head crossed in the clear");
            let more = [next.feed(format!("{then}{tail}").as_bytes(), start), next.flush()].concat();
            assert!(!String::from_utf8_lossy(&more).contains(&tail[..6]), "{key}: the tail reached the page");
            assert!(shows_no_part_of(&[ring.as_slice(), &more].concat(), &key), "{key}");
        }
    }
}

/// A word glued to a program's own `•` is masked too after this item: the rule cannot tell those cells from a key's. A word
/// with a space after the bullet is not.
#[test]
fn a_word_after_a_bullet_and_a_space_is_shown() {
    let out = run(&[format!("{}• notes here", cup(2, 0))], Duration::ZERO);
    assert_eq!(row(&page(&out), 2).trim_end(), "• notes here");
}

/// Item 205f answers 205c's question: a control sequence cut at a handover is read by the successor as the rest of that
/// sequence, as the page reads it. Here the switch to the alternate screen is cut, so without the scanner's place the
/// successor would take `49h` for text, stay on the normal screen, and hand a key drawn by cursor moves to the page.
#[test]
fn a_switch_cut_at_a_handover_still_switches_the_successor() {
    let key = &keys()[0];
    let start = Instant::now();
    let mut old = ScreenMasker::new(SIZE);
    let mut ring = old.feed(b"$ vim\r\n\x1b[?10", start);
    let mut next = hand_over(&mut old, &mut ring);
    let chars: Vec<char> = key.chars().collect();
    let backwards: String = (0..chars.len()).rev().map(|i| format!("{}{}", cup(7, 10 + i as u16), chars[i])).collect();
    let more = [next.feed(format!("49h{backwards}").as_bytes(), start), next.flush()].concat();
    assert!(next.alternate(), "the successor did not see the switch");
    let shown = [ring.as_slice(), &more].concat();
    assert!(shows_no_part_of(&shown, key));
    let p = page(&shown);
    assert!(p.screen().alternate_screen());
    assert_eq!(row(&p, 7).trim().chars().filter(|&c| c == '•').count(), chars.len());
}

/// On the alternate screen the start of a cut sequence never left the predecessor: a CSI is rebuilt from its parameters
/// and handed on whole when it ends, so a cut switch back to the normal screen still leaves it on the page and no `49l`
/// is drawn as text.
#[test]
fn a_switch_back_cut_at_a_handover_leaves_the_alternate_screen_on_the_page() {
    let start = Instant::now();
    let (mut old, mut ring) = on_alt(start);
    ring.extend(old.feed(format!("{}menu\x1b[?10", cup(0, 0)).as_bytes(), start));
    let mut next = hand_over(&mut old, &mut ring);
    assert!(next.alternate());
    let more = [next.feed(b"49l$ done\r\n", start), next.flush()].concat();
    assert!(!next.alternate());
    let p = page(&[ring.as_slice(), &more].concat());
    assert!(!p.screen().alternate_screen(), "the page stayed on the alternate screen");
    assert!(!p.screen().contents().contains("49l"));
    assert!(p.screen().contents().contains("$ done"));
}

/// The payload of an OSC cut at a handover does not travel (a title or the clipboard may hold text), and the successor drops
/// its rest instead of drawing it as text; what follows the OSC is drawn.
#[test]
fn the_rest_of_an_osc_cut_at_a_handover_is_dropped_not_drawn() {
    let start = Instant::now();
    let (mut old, mut ring) = on_alt(start);
    ring.extend(old.feed(format!("{}\x1b]52;c;cGFydC1vbmUt", cup(1, 0)).as_bytes(), start));
    let carried = old.scanning().expect("inside a sequence");
    assert_eq!((carried.state, carried.sequence.as_deref()), (State::Osc, None), "an OSC's payload travelled");
    let mut next = hand_over(&mut old, &mut ring);
    let more = [next.feed(b"cGFydC10d28=\x07shown", start), next.flush()].concat();
    let p = page(&[ring.as_slice(), &more].concat());
    assert!(!p.screen().contents().contains("cGFydC10d28"), "the payload's rest was drawn");
    assert!(row(&p, 1).starts_with("shown"));
}

/// The scanner's place carries no text, and a place that would (an OSC's payload, letters among a CSI's parameters, a
/// character half read) is refused by the manifest's check and ignored by a masker.
#[test]
fn the_carried_scanner_state_holds_no_text() {
    let snap = |state, sequence: Option<&str>| ScannerSnapshot {
        state,
        sequence: sequence.map(str::to_owned),
        utf8_remaining: 0,
        utf8_lead: 0,
    };
    assert!(records::valid_scanning(&snap(State::Csi, Some("?10;2"))));
    assert!(records::valid_scanning(&snap(State::Escape, Some("("))));
    assert!(records::valid_scanning(&snap(State::Osc, None)));
    for bad in [
        snap(State::Ground, None),
        snap(State::Osc, Some("0;title")),
        snap(State::String, Some("q")),
        snap(State::Csi, Some("hunter2")),
        snap(State::Csi, Some(&"1".repeat(257))),
        ScannerSnapshot { utf8_remaining: 1, utf8_lead: 0xe2, ..snap(State::Csi, Some("")) },
    ] {
        assert!(!records::valid_scanning(&bad), "{bad:?}");
        let mut m = ScreenMasker::new(SIZE);
        m.resume_scanning(bad);
        assert_eq!(m.feed(b"plain", Instant::now()), b"", "held, read from text");
        assert_eq!(m.flush(), b"plain");
    }
    // In text nothing is carried, so a manifest from a handover in text is byte for byte what it was before this item.
    let start = Instant::now();
    let mut m = ScreenMasker::new(SIZE);
    m.feed(b"$ ls\r\nfile", start);
    assert!(m.scanning().is_none());
}

/// 205d's pull request listed underline among the styles the alternate screen loses. vt100 0.18.1 keeps underline (and
/// bold, dim, italic and inverse), so the render draws it; only blink and strike-through are lost (item 205f).
#[test]
fn underline_bold_and_inverse_reach_the_page_from_the_alternate_screen() {
    let out = run(&[format!("{}\x1b[4mu\x1b[0;1mb\x1b[0;7mi\x1b[0m", cup(0, 0))], Duration::ZERO);
    let p = page(&out);
    let cell = |c| p.screen().cell(0, c).unwrap().clone();
    assert!(cell(0).underline() && !cell(0).bold());
    assert!(cell(1).bold() && !cell(1).underline());
    assert!(cell(2).inverse());
}
