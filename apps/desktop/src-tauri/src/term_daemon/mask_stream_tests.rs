//! The stream masker's tests that need no daemon (item 205b, `docs/terminal-masking.md`, "Tests the rows must carry").
//! Every key here is made up from a seeded body at run time, so no scanner reads the source as holding one, and a
//! failure names the case, never the key.
use super::*;

/// A seeded generator (xorshift, as mask.rs's tests have one): the same streams on every run.
struct Gen(u64);

impl Gen {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }

    /// 64 to 96 of the package's `body` characters.
    fn body(&mut self) -> String {
        let a: Vec<char> = "abcdefABCDEF0123456789".chars().collect();
        (0..64 + self.below(33)).map(|_| a[self.below(a.len())]).collect()
    }
}

/// A key of each family the shared table masks whole, built from `s`, with its prefix: the part that is no secret and that
/// a flush may show when a read's end cuts the prefix itself.
fn families(s: &str) -> Vec<(String, String)> {
    let lower = s.to_lowercase();
    let mut out: Vec<(String, String)> = Vec::new();
    for p in ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"] {
        out.push((p.into(), s[..36].into()));
    }
    for p in ["github_pat_", "glpat-", "sk-ant-api03-", "xoxb-", "xoxp-", "sk_live_", "rk_test_", "whsec_", "AIza", "xapp-1-", "npm_", "hf_", "pypi-AgEIcHlwaS5vcmc", "glrt-", "gsk_", "lin_api_", "ntn_", "skey_test_", "r8_", "pplx-", "xai-", "dckr_pat_", "GOCSPX-", "ATATT3", "nfp_"] {
        out.push((p.into(), s.into()));
    }
    for p in ["shpat_", "shpss_", "dop_v1_", "sbp_"] {
        out.push((p.into(), lower.clone()));
    }
    out.push(("AKIA".into(), s[..16].to_uppercase()));
    out.push(("eyJ".into(), format!("{s}.eyJ{s}.{s}")));
    out.push(("SG.".into(), format!("{s}.{s}")));
    out.push(("123456789:AA".into(), s.into()));
    out.push(("AGE-SECRET-KEY-1".into(), s.to_uppercase()));
    out
}

/// The text and the control bytes of a stream, read as the scanner reads it, apart from the masker's own bookkeeping: a
/// byte is a control's when the scanner is out of its Ground state before or after it, or when it is a C0 control other
/// than a tab, `\r` or `\n`.
fn split(bytes: &[u8]) -> (String, Vec<u8>) {
    let mut scanner = ControlSequenceScanner::default();
    let (mut text, mut ctl) = (Vec::new(), Vec::new());
    for &b in bytes {
        let before = scanner.state();
        scanner.feed(&[b], |_| {});
        let c0 = (b < 0x20 && !matches!(b, b'\t' | b'\r' | b'\n')) || b == 0x7f;
        if before != State::Ground || scanner.state() != State::Ground || c0 {
            ctl.push(b);
        } else {
            text.push(b);
        }
    }
    (String::from_utf8(text).expect("the text is UTF-8"), ctl)
}

/// The cells each line of `text` takes, as the emulator counts them (a tab, `\r` and a control take none here).
fn widths(text: &str) -> Vec<usize> {
    text.split('\n').map(|l| l.chars().map(|c| c.width().unwrap_or(0)).sum()).collect()
}

/// `batches` through one masker at one moment, then flushed.
fn masked(batches: &[&[u8]]) -> Vec<u8> {
    let (mut m, now) = (StreamMasker::new(), Instant::now());
    let mut out: Vec<u8> = batches.iter().flat_map(|b| m.feed(b, now)).collect();
    out.extend(m.flush());
    out
}

/// Whether any `n` characters in a row of `secret` stand in `text`.
fn shows(text: &str, secret: &str, n: usize) -> bool {
    let c: Vec<char> = secret.chars().collect();
    c.len() >= n && c.windows(n).any(|w| text.contains(&w.iter().collect::<String>()))
}

const SGR: &str = "\x1b[1;31m";
const RESET: &str = "\x1b[0m";

/// Controls pass through byte for byte, every column stays where it was, and no key is left, over generated streams of
/// text, wide characters, keys (some coloured part way) and every kind of sequence, cut into batches anywhere.
#[test]
fn controls_pass_byte_for_byte_and_columns_stay_where_they_were() {
    let controls = [
        SGR, RESET, "\x1b[38;5;208m", "\x1b]8;;https://example.test/a\x07", "\x1b]8;;\x1b\\", "\x1b[2J", "\x1b[H", "\x1b[12;40H",
        "\x1b[K", "\x1b[?1049h", "\x1b[?1049l", "\x1b[?2004h", "\x1b]0;a title\x07", "\x1bP+q544e\x1b\\", "\x1b7", "\x1b8", "\x07", "\x08",
        "\x1b[5C", "\x1b(0",
    ];
    let words = ["hello", "ls -la", "密码", "中文テキスト", "😀", "naïve", "build", "=", ":", "token", "path/to/file.txt", "\t", "\r", "\r\n"];
    let mut g = Gen(2051);
    for run in 0..300 {
        let mut stream = String::new();
        let mut keys: Vec<String> = Vec::new();
        for _ in 0..40 {
            match g.below(6) {
                0 | 1 => stream += words[g.below(words.len())],
                2 => stream += controls[g.below(controls.len())],
                3 => stream.push(' '),
                4 => {
                    let fam = families(&g.body());
                    let (p, s) = &fam[g.below(fam.len())];
                    let key = format!("{p}{s}");
                    // coloured part way, as a program colouring its own output may
                    let at = 1 + g.below(key.len() - 1);
                    if g.below(2) == 0 && key.is_char_boundary(at) {
                        stream += &format!(" {}{SGR}{}{RESET} ", &key[..at], &key[at..]);
                    } else {
                        stream += &format!(" {key} ");
                    }
                    keys.push(s.clone());
                }
                _ => {
                    let value = format!("{}密码", g.body());
                    stream += &[format!(" token={value} "), format!(" \"password\": \"{value}\" ")][g.below(2)];
                    keys.push(value);
                }
            }
        }
        let bytes = stream.as_bytes();
        let mut cuts: Vec<usize> = (0..1 + g.below(6)).map(|_| g.below(bytes.len() + 1)).collect();
        cuts.sort_unstable();
        let mut batches: Vec<&[u8]> = Vec::new();
        let mut last = 0;
        for c in cuts.into_iter().chain([bytes.len()]) {
            batches.push(&bytes[last..c]);
            last = c;
        }
        let out = masked(&batches);
        let ((text_in, ctl_in), (text_out, ctl_out)) = (split(bytes), split(&out));
        assert!(ctl_in == ctl_out, "run {run}: the controls changed");
        assert!(widths(&text_in) == widths(&text_out), "run {run}: a line's width changed");
        assert!(!keys.iter().any(|k| shows(&text_out, k, 12)), "run {run}: a key was shown");
    }
}

/// A key of every family, split at every byte across two batches, and coloured at every position, is never in the
/// output, and its mask takes the cells it did.
#[test]
fn a_key_split_at_every_byte_or_coloured_anywhere_is_never_shown() {
    let mut g = Gen(205);
    for (k, (prefix, secret)) in families(&g.body()).into_iter().enumerate() {
        let key = format!("{prefix}{secret}");
        let line = format!("the key {key} done\r\n");
        let want = format!("the key {} done\r\n", "•".repeat(key.len()));
        let bytes = line.as_bytes();
        for cut in 0..=bytes.len() {
            let out = masked(&[&bytes[..cut], &bytes[cut..]]);
            assert!(String::from_utf8_lossy(&out) == want, "family {k}, cut {cut}");
        }
        for at in 1..key.len() {
            let coloured = format!("the key {}{SGR}{}{RESET} done\r\n", &key[..at], &key[at..]);
            let out = String::from_utf8(masked(&[coloured.as_bytes()])).unwrap();
            // the colours inside the key go after its mask, in their order
            assert!(out == format!("the key {}{SGR}{RESET} done\r\n", "•".repeat(key.len())), "family {k}, colour at {at}");
        }
    }
}

/// A flush at a time out, or before a handover, lets out no part of a key that was held: the part before the cut is
/// masked as soon as a key's continuation would make the patterns mask it, and the part after is masked with it.
#[test]
fn a_flush_never_lets_a_held_part_of_a_key_out() {
    let mut g = Gen(8);
    let body = g.body();
    // (what comes before the secret, the secret, what comes after it): the families a prefix names, and secrets a name
    // frames, each in a frame the shared patterns mask it in
    let mut cases: Vec<(String, String, &str)> = families(&body)
        .into_iter()
        .filter(|(p, _)| p != "eyJ" && p != "SG." && p != "123456789:AA")
        .map(|(p, s)| (format!("say {p}"), s, " ok"))
        .collect();
    for (head, tail) in [("say token=", " ok"), ("password: ", ""), ("say Authorization: Bearer ", " ok"), ("{\"api_key\": \"", "\"}"), ("say secret='", "' ok")] {
        cases.push((head.to_string(), body.clone(), tail));
    }
    for (k, (head, secret, tail)) in cases.into_iter().enumerate() {
        let line = format!("{head}{secret}{tail}\r\n");
        let bytes = line.as_bytes();
        for cut in 0..=bytes.len() {
            for handover in [false, true] {
                let (mut m, t0) = (StreamMasker::new(), Instant::now());
                let mut out = m.feed(&bytes[..cut], t0);
                if handover {
                    out.extend(m.flush());
                } else {
                    out.extend(m.poll(t0 + HOLD_TIME));
                }
                assert!(m.deadline().is_none(), "case {k}, cut {cut}: something is still held");
                out.extend(m.feed(&bytes[cut..], t0 + HOLD_TIME));
                out.extend(m.flush());
                let text = String::from_utf8(out).unwrap();
                assert!(!shows(&text, &secret, 4), "case {k}, cut {cut}, handover {handover}");
                assert!(widths(&text) == widths(&line), "case {k}, cut {cut}");
            }
        }
    }
}

/// A keystroke that is no key goes out in the batch that brought it; one that extends a run of token characters waits
/// for at most HOLD_TIME, and goes out unmasked when it is no key's.
#[test]
fn typing_stays_fast() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    assert_eq!(m.feed(b"user@host ~ % ", t0), b"user@host ~ % ");
    assert_eq!(m.feed(b"l", t0), b"");
    assert_eq!(m.deadline(), Some(t0 + HOLD_TIME));
    assert_eq!(m.poll(t0 + HOLD_TIME - Duration::from_millis(1)), b"");
    assert_eq!(m.poll(t0 + HOLD_TIME), b"l");
    assert_eq!(m.deadline(), None);
    let t1 = t0 + Duration::from_millis(100);
    // the next letter waits with the run it extends; a blank, a `?` and Enter go out at once, and with them the run
    assert_eq!(m.feed(b"s", t1), b"");
    assert_eq!(m.feed(b" ", t1), b"s ");
    assert_eq!(m.feed(b"?", t1), b"?");
    assert_eq!(m.feed(b"\r\n", t1), b"\r\n");
    assert_eq!(m.deadline(), None);
    // an SGR with no text after it goes out at once too
    assert_eq!(m.feed(SGR.as_bytes(), t1), SGR.as_bytes());
}

/// A private key block is masked a line at a time as it streams, each body line as soon as it ends, so a block of
/// kilobytes needs no holdback of kilobytes; its END line ends it, and what follows is read as any text is.
#[test]
fn a_key_block_is_masked_a_line_at_a_time() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let mut g = Gen(4096);
    let begin = m.feed(b"$ cat id_rsa\r\n-----BEGIN RSA PRIVATE KEY-----\r\n", t0);
    assert!(String::from_utf8(begin).unwrap().starts_with("$ cat id_rsa\r\n"));
    for i in 0..40 {
        let body: String = g.body().chars().take(64).collect();
        let out = String::from_utf8(m.feed(format!("{body}\r\n").as_bytes(), t0)).unwrap();
        assert!(out == format!("{}\r\n", "•".repeat(64)), "line {i}");
    }
    // a body line cut by a read and a time out is masked at the flush, its rest after it
    let body = g.body();
    assert_eq!(m.feed(&body.as_bytes()[..30], t0), b"");
    assert_eq!(String::from_utf8(m.poll(t0 + HOLD_TIME)).unwrap(), "•".repeat(30));
    assert_eq!(String::from_utf8(m.feed(format!("{}\r\n", &body[30..64]).as_bytes(), t0)).unwrap(), format!("{}\r\n", "•".repeat(34)));
    assert_eq!(m.feed(b"-----END RSA PRIVATE KEY-----\r\n", t0), b"-----END RSA PRIVATE KEY-----\r\n");
    assert_eq!(m.feed(b"QUJDREVGR0hJSktMTU5PUA==\r\n", t0), b"QUJDREVGR0hJSktMTU5PUA==\r\n");
}

/// A body line with blanks after its base64, which most PEM readers ignore, keeps the block open (CodeRabbit on #1092): it is
/// masked whole, blanks and all, and so is the body line after it. Refused, it ended the block, and both showed.
#[test]
fn a_body_line_padded_with_blanks_keeps_the_key_block_open() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let _ = m.feed(b"-----BEGIN RSA PRIVATE KEY-----\r\n", t0);
    let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
    let padded = String::from_utf8(m.feed(format!("{body}   \r\n").as_bytes(), t0)).unwrap();
    assert_eq!(padded, format!("{}\r\n", "•".repeat(body.len() + 3)));
    let next = String::from_utf8(m.feed(format!("{body}\r\n").as_bytes(), t0)).unwrap();
    assert_eq!(next, format!("{}\r\n", "•".repeat(body.len())));
}

/// No more than HOLD_BYTES is held: a longer run goes out in its batch, masked as a flush masks it.
#[test]
fn no_more_than_hold_bytes_is_held() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let run = "abcdefgh".repeat(70);
    assert_eq!(m.feed(run.as_bytes(), t0), run.as_bytes());
    assert_eq!(m.deadline(), None);
    // a key longer than the hold, cut by a read: masked at the flush the overflow makes, and its rest after it
    let mut g = Gen(512);
    let secret = g.body().repeat(8);
    let key = format!("\r\nx sk-ant-api03-{secret}");
    let mut out = m.feed(&key.as_bytes()[..HOLD_BYTES + 100], t0);
    assert!(m.deadline().is_none());
    out.extend(m.feed(&key.as_bytes()[HOLD_BYTES + 100..], t0));
    out.extend(m.feed(b" done\r\n", t0));
    let text = String::from_utf8(out).unwrap();
    assert!(!shows(&text, &secret, 6) && text.ends_with(" done\r\n"));
}

/// A breaking control ends the text being read: a cursor move between two halves of a key is part of neither, so the
/// half before it is flushed (masked, as it starts with a prefix) and the move passes unchanged. A hyperlink around a key
/// is transparent: the key inside it is masked whole and the link's sequences pass as they were.
#[test]
fn breaking_and_transparent_controls() {
    let mut g = Gen(1049);
    let key = format!("ghp_{}", &g.body()[..36]);
    let moved = format!("x {}\x1b[5C{} y\r\n", &key[..18], &key[18..]);
    let out = String::from_utf8(masked(&[moved.as_bytes()])).unwrap();
    assert_eq!(out, format!("x {}\x1b[5C{} y\r\n", "•".repeat(18), &key[18..]));
    let linked = format!("see \x1b]8;;https://example.test/k\x1b\\{key}\x1b]8;;\x1b\\ now\r\n");
    let out = String::from_utf8(masked(&[linked.as_bytes()])).unwrap();
    assert_eq!(out, format!("see \x1b]8;;https://example.test/k\x1b\\{}\x1b]8;;\x1b\\ now\r\n", "•".repeat(key.len())));
}

/// A wide character in a key takes two cells, so its mask is two `•`; a sequence or a character cut by a read's end is
/// held whole and read with the rest.
#[test]
fn wide_characters_and_cut_sequences() {
    let out = String::from_utf8(masked(&[b"password=\xe5\xaf", b"\x86\xe7\xa0\x81x ok\r\n"])).unwrap();
    assert_eq!(out, "password=••••• ok\r\n");
    let mut g = Gen(31);
    let key = format!("glpat-{}", &g.body()[..20]);
    let coloured = format!("k {}{SGR}{} z\r\n", &key[..10], &key[10..]);
    let bytes = coloured.as_bytes();
    let at = coloured.find(SGR).unwrap() + 3;
    let out = String::from_utf8(masked(&[&bytes[..at], &bytes[at..]])).unwrap();
    assert_eq!(out, format!("k {}{SGR} z\r\n", "•".repeat(key.len())));
}

/// A character cut by a flush is not handed on in pieces: its end may complete a secret's value, so it is read with the
/// line when it ends.
#[test]
fn a_flush_does_not_send_half_a_character() {
    let (mut m, now) = (StreamMasker::new(), Instant::now());
    let mut out = m.feed(b"password=\xe5", now);
    out.extend(m.flush());
    out.extend(m.feed(b"\xaf\x86 \r\n", now));
    out.extend(m.flush());
    assert_eq!(String::from_utf8(out).unwrap(), "password=•• \r\n");
}

/// A composite key cut inside its first part (a Postman key is two parts joined by a hyphen) and flushed at a time out
/// shows none of that part: the made-up continuations cover a hyphen, a dot and an underscore between parts.
#[test]
fn a_composite_key_cut_in_its_first_part_is_masked_at_a_time_out() {
    for (head, part) in [("PMAK-", "ABCDEFGHIJ"), ("SG.", "ABCDEFGHIJ"), ("re_", "ABCDEFGHIJ")] {
        let (mut m, t0) = (StreamMasker::new(), Instant::now());
        let mut out = m.feed(format!("say {head}{part}").as_bytes(), t0);
        out.extend(m.poll(t0 + HOLD_TIME));
        let text = String::from_utf8(out).unwrap();
        assert!(!shows(&text, part, 4), "{head}");
        // the time out released the held text (all of it, as cells), and nothing is left waiting
        assert_eq!(text.chars().count(), format!("say {head}{part}").chars().count(), "{head}");
        assert!(m.deadline().is_none(), "{head}");
    }
}

/// A secret's value that outgrows the line's kept context stays masked to its end, though its name was trimmed away and
/// the value alone is no key's shape (lower-case letters only).
#[test]
fn a_long_value_stays_masked_after_its_name_is_trimmed() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let value = "qwertyuiopasdfghjklzxcvbnm".repeat(4);
    let mut out = m.feed(b"say token=", t0);
    // each batch is a run past the hold, so it is handed on and the line grows past CONTEXT_MAX
    for _ in 0..80 {
        out.extend(m.feed(value.as_bytes(), t0));
    }
    out.extend(m.feed(value.as_bytes(), t0));
    // the assignment's name has left the line and the masker carries the value on, so it is the continuation that masks it
    assert!(!m.line.contains("token="), "the name was not trimmed");
    assert!(m.cont, "the value is not being continued");
    out.extend(m.flush());
    let text = String::from_utf8(out).unwrap();
    assert!(!shows(&text, &value, 8));
    // the value ends at a space, and what follows is read as any text is
    let after = m.feed(b" done\r\n", t0);
    assert_eq!(after, b" done\r\n");
}

/// A quoted value that outgrows the kept context keeps its quote through every later trim, so a space inside it does not
/// end the masking (the page and the history must never see the words after it).
#[test]
fn a_quoted_value_with_spaces_stays_masked_through_repeated_trims() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let words = "qwertyuiopasdfghjklzxcvbnm qwertyuiopasdfghjklzxcvbnm ";
    let mut out = m.feed(b"say password=\"", t0);
    for _ in 0..400 {
        out.extend(m.feed(words.as_bytes(), t0));
    }
    assert!(!m.line.contains("password="), "the name was not trimmed");
    assert!(m.cont && m.quote == Some('"'), "the quoted value is not being continued");
    out.extend(m.flush());
    let text = String::from_utf8(out).unwrap();
    assert!(!text.contains("qwertyuiop"), "a masked word was shown at byte {}", text.find("qwertyuiop").unwrap_or(0));
}

/// A value whose name was trimmed away is read twice when a batch ends it and also ends in a long run: the first read must
/// not end the continuation before the flush that follows it has masked the value's rest.
#[test]
fn a_continued_value_is_masked_when_the_batch_that_ends_it_overflows_the_hold() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    m.line = "qwerty".into();
    m.cont = true;
    let mut batch = String::from("asdfgh done ");
    batch.push_str(&"q".repeat(HOLD_BYTES + 8));
    let mut out = m.feed(batch.as_bytes(), t0);
    out.extend(m.flush());
    let text = String::from_utf8(out).unwrap();
    assert!(!text.contains("asdfgh"), "{text}");
}

/// An unfinished OSC replaced again and again keeps no more scanner events than a transparent control can have.
#[test]
fn an_unfinished_control_replaced_again_and_again_keeps_few_events() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    m.feed(b"\x1b]0;", t0);
    m.poll(t0 + HOLD_TIME);
    for _ in 0..20_000 {
        m.feed(b"\x1b]0;a", t0);
    }
    assert!(m.events.len() <= EVENTS_MAX, "{}", m.events.len());
}

/// A successor reads the ring's last line for what the predecessor knew: a row of only cells is a key block's row, so the
/// base64 rows after it are masked; a value that ends in cells and is unended goes on to the next space.
#[test]
fn a_masker_resumed_from_a_ring_goes_on_with_a_key_block_and_a_value() {
    let t0 = Instant::now();
    let mut m = StreamMasker::resumed("$ cat key\r\n•••••••••••••••••••••••••••\r\n".as_bytes());
    let mut out = m.feed(b"YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=\r\nplain words\r\n", t0);
    out.extend(m.flush());
    assert_eq!(String::from_utf8(out).unwrap(), format!("{}\r\nplain words\r\n", "•".repeat(36)));
    let mut m = StreamMasker::resumed("export token=•••••".as_bytes());
    let mut out = m.feed(b"asdfgh done\r\n", t0);
    out.extend(m.flush());
    assert_eq!(String::from_utf8(out).unwrap(), "•••••• done\r\n");
    let mut m = StreamMasker::resumed(b"$ ls\r\n");
    assert_eq!(m.feed(b"YWJjZGVm\r\n", t0), b"YWJjZGVm\r\n");
}

/// A quoted value cut by a handover ends at its closing quote, not at the first space inside it.
#[test]
fn a_quoted_value_resumed_from_a_ring_ends_at_its_closing_quote() {
    let t0 = Instant::now();
    let mut m = StreamMasker::resumed("export password=\"••••••".as_bytes());
    let mut out = m.feed(b"zzqq wxyzv\" done\r\n", t0);
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("zzqq") && !shown.contains("wxyzv"), "{shown}");
    assert!(shown.ends_with("\" done\r\n"), "{shown}");
}

/// A handover that falls just after a backslash in a double-quoted value cannot tell from the ring that the last cell was
/// one, so the next quote is read as escaped and the rest of the value stays masked.
#[test]
fn a_handover_after_a_backslash_in_a_quoted_value_keeps_masking_past_the_quote() {
    let t0 = Instant::now();
    let mut m = StreamMasker::resumed("say password=\"••••".as_bytes());
    let mut out = m.feed(b"\"rest\" after\r\n", t0);
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("rest"), "{shown}");
}

/// A long double-quoted value with apostrophes in it ends at the closing double quote: the first trim reads the quote that
/// opened the value (the character before its span), not an apostrophe inside it, so the text after the value is shown and
/// every word inside it, before and after an apostrophe, stays masked. The value starts with no apostrophe or with one, so
/// the span the first trim reads holds an even or an odd number of them whichever way the cut falls.
#[test]
fn an_apostrophe_in_a_long_double_quoted_value_does_not_become_its_delimiter() {
    for lead in ["", "it's ", "a'b'c "] {
        let (mut m, t0) = (StreamMasker::new(), Instant::now());
        let words = "qwertyuiop'asdfghjkl zxcvbnmqwerty ";
        let mut out = m.feed(format!("say password=\"{lead}").as_bytes(), t0);
        for _ in 0..400 {
            out.extend(m.feed(words.as_bytes(), t0));
        }
        assert!(m.cont, "the value outgrew the kept context");
        assert_eq!(m.quote, Some('"'), "{lead}");
        out.extend(m.feed(b"\" visible words\r\n", t0));
        out.extend(m.flush());
        let text = String::from_utf8(out).unwrap();
        assert!(!text.contains("qwertyuiop") && !text.contains("asdfghjkl") && !text.contains("zxcvbnm"), "{lead}: a masked word was shown");
        assert!(text.ends_with("\" visible words\r\n"), "{lead}: {}", &text[text.len().saturating_sub(40)..]);
    }
}

/// A name the ring ends on, before its value has arrived, is carried across a handover: the value that follows is masked
/// to its end, and the text after it is shown.
#[test]
fn an_assignment_pending_at_a_handover_still_masks_its_value() {
    let t0 = Instant::now();
    let mut m = StreamMasker::resumed(b"export password=");
    let mut out = m.feed(b"zzqq done\r\n", t0);
    out.extend(m.flush());
    assert_eq!(String::from_utf8(out).unwrap(), "•••• done\r\n");
    let mut m = StreamMasker::resumed(b"export password=\"");
    let mut out = m.feed(b"zzqq wxyzv\" done\r\n", t0);
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("zzqq") && !shown.contains("wxyzv") && shown.ends_with("\" done\r\n"), "{shown}");
    // a prompt is not a name: the successor shows what follows it
    let mut m = StreamMasker::resumed(b"user@host:~$ ");
    assert_eq!(m.feed(b"ls\r\n", t0), b"ls\r\n");
}

/// A value that outgrows the kept context ends at its closing quote, never at an escaped one in it, wherever a batch is
/// cut (even between the backslash and its quote).
#[test]
fn a_trimmed_quoted_value_does_not_end_at_an_escaped_quote() {
    for tail in ["qq\\\"visible-looking words\\\"more\" after\r\n", "qq\\", "qq\\\\"] {
        let (mut m, t0) = (StreamMasker::new(), Instant::now());
        let words = "qwertyuiop asdfghjkl zxcvbnmqwerty ";
        let mut out = m.feed(b"say password=\"", t0);
        for _ in 0..400 {
            out.extend(m.feed(words.as_bytes(), t0));
        }
        assert!(m.cont && m.quote == Some('"'), "the value outgrew the kept context");
        if tail == "qq\\" {
            // the cut falls between the backslash and its quote: the quote that follows is part of the value
            out.extend(m.feed(tail.as_bytes(), t0));
            out.extend(m.flush());
            out.extend(m.feed(b"\"hidden words\" after\r\n", t0));
            out.extend(m.flush());
            let text = String::from_utf8(out).unwrap();
            assert!(!text.contains("hidden") && text.ends_with("\" after\r\n"), "{text}");
        } else if tail == "qq\\\\" {
            // an even run of backslashes escapes nothing: the next quote ends the value
            out.extend(m.feed(tail.as_bytes(), t0));
            out.extend(m.flush());
            out.extend(m.feed(b"\" shown words\r\n", t0));
            out.extend(m.flush());
            let text = String::from_utf8(out).unwrap();
            assert!(text.ends_with("\" shown words\r\n"), "{text}");
        } else {
            out.extend(m.feed(tail.as_bytes(), t0));
            out.extend(m.flush());
            let text = String::from_utf8(out).unwrap();
            assert!(!text.contains("visible-looking") && !text.contains("more") && text.ends_with("\" after\r\n"), "{text}");
        }
    }
}

/// A handover right after a value's name has the value's opening quote as its first byte: the quote is the value's
/// delimiter, not the end of an empty bare value, so a quoted value with a space in it stays masked to its closing quote.
#[test]
fn a_handover_before_the_opening_quote_keeps_the_value_pending() {
    let t0 = Instant::now();
    let mut m = StreamMasker::resumed(b"export password=");
    let mut out = m.feed(b"\"zzqq wxyzv\" done\r\n", t0);
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("zzqq") && !shown.contains("wxyzv"), "{shown}");
    assert!(shown.ends_with("\" done\r\n"), "{shown}");
    // the value that begins with no quote is a bare one, ending at its first space
    let mut m = StreamMasker::resumed(b"export password=");
    let mut out = m.feed(b"zzqqwxyzv done\r\n", t0);
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("zzqq") && shown.ends_with(" done\r\n"), "{shown}");
    // and the first byte may arrive in a batch of its own, after an empty one
    let mut m = StreamMasker::resumed(b"export password=");
    let mut out = m.feed(b"", t0);
    out.extend(m.feed(b"\"zzqq", t0));
    out.extend(m.feed(b" wxyzv\" done\r\n", t0));
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("zzqq") && !shown.contains("wxyzv"), "{shown}");
}

/// A handover cannot tell whether the cell before it stood for a backslash, so an escaped quote that arrives whole after it
/// (`\"`) is followed both ways and the value's rest stays masked to its real closing quote.
#[test]
fn an_escape_pair_arriving_whole_after_a_handover_does_not_end_the_value() {
    let t0 = Instant::now();
    let mut m = StreamMasker::resumed("say password=\"••••".as_bytes());
    let mut out = m.feed(b"\\\"rest\" after\r\n", t0);
    out.extend(m.flush());
    let shown = String::from_utf8(out).unwrap();
    assert!(!shown.contains("rest"), "{shown}");
    assert!(shown.ends_with("\" after\r\n"), "{shown}");
}
