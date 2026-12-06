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
    for p in ["shpat_", "shpss_", "shpca_", "shppa_", "dop_v1_", "doo_v1_", "dor_v1_", "sbp_"] {
        out.push((p.into(), lower.clone()));
    }
    out.push(("AKIA".into(), s[..16].to_uppercase()));
    out.push(("ASIA".into(), s[..16].to_uppercase()));
    out.push(("re_".into(), format!("{}_{s}", &s[..10])));
    out.push(("PMAK-".into(), format!("{}-{s}", &s[..24])));
    out.push(("sk.eyJ".into(), format!("{s}.{s}")));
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
    let mut cases: Vec<(String, String, &str)> = families(&body).into_iter().map(|(p, s)| (format!("say {p}"), s, " ok")).collect();
    for (head, tail) in [
        ("say token=", " ok"),
        ("password: ", ""),
        ("say Authorization: Bearer ", " ok"),
        ("{\"api_key\": \"", "\"}"),
        ("say secret='", "' ok"),
        // a value a later `@` makes a URL's password
        ("say postgres://app:", "@db ok"),
    ] {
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
    assert_eq!(m.feed(body[..30].as_bytes(), t0), b"");
    assert_eq!(String::from_utf8(m.poll(t0 + HOLD_TIME)).unwrap(), "•".repeat(30));
    assert_eq!(String::from_utf8(m.feed(format!("{}\r\n", &body[30..64]).as_bytes(), t0)).unwrap(), format!("{}\r\n", "•".repeat(34)));
    assert_eq!(m.feed(b"-----END RSA PRIVATE KEY-----\r\n", t0), b"-----END RSA PRIVATE KEY-----\r\n");
    assert_eq!(m.feed(b"QUJDREVGR0hJSktMTU5PUA==\r\n", t0), b"QUJDREVGR0hJSktMTU5PUA==\r\n");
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

/// A hold that ran out is released by the next batch before the batch is read, and a hold is timed from the batch that
/// brought its earliest byte still held (CodeRabbit on #584), so a suffix that arrives late still waits its HOLD_TIME.
#[test]
fn a_hold_is_timed_from_its_own_batch_and_an_overdue_one_leaves_with_the_next() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    assert_eq!(m.feed(b"l", t0), b"");
    let t1 = t0 + HOLD_TIME * 2;
    assert_eq!(m.feed(b"s", t1), b"l");
    assert_eq!(m.deadline(), Some(t1 + HOLD_TIME));
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    assert_eq!(m.feed(b"ab", t0), b"");
    let t1 = t0 + Duration::from_millis(7);
    assert_eq!(m.feed(b" cd", t1), b"ab ");
    assert_eq!(m.deadline(), Some(t1 + HOLD_TIME));
}

/// An unfinished control string counts against HOLD_BYTES as held text does.
#[test]
fn a_long_unfinished_control_string_is_not_held_past_the_limit() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let osc = format!("\x1b]0;{}", "x".repeat(HOLD_BYTES + 100));
    assert_eq!(m.feed(osc.as_bytes(), t0), osc.as_bytes());
    assert_eq!(m.deadline(), None);
}

/// A PEM header followed by a breaking control before its line end still opens the block, so its body is masked.
#[test]
fn a_key_block_opened_before_a_breaking_control_still_masks_its_body() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let mut out = m.feed(b"-----BEGIN RSA PRIVATE KEY-----\x1b[0K\r\n", t0);
    out.extend(m.feed(b"QUJDREVGR0hJSktMTU5PUA==\r\n", t0));
    assert!(String::from_utf8(out).unwrap().ends_with(&format!("{}\r\n", "•".repeat(24))));
}

/// A character cut by a flush inside a masked value is never handed on as the bytes it had: they are written as a cell and
/// the rest of the character is dropped.
#[test]
fn a_character_cut_by_a_flush_inside_a_value_is_not_shown() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let mut out = m.feed(b"password=\xe5\xaf", t0);
    out.extend(m.flush());
    out.extend(m.feed(b"\x86\xe7\xa0\x81x ok\r\n", t0));
    out.extend(m.flush());
    let text = String::from_utf8(out).expect("no cut character is left in the output");
    assert!(!text.contains('密') && !text.contains('码') && text.starts_with("password=•"), "{text:?}");
}

/// A value longer than the line's kept context stays masked to its end: trimming does not drop its name.
#[test]
fn a_value_longer_than_the_kept_context_stays_masked() {
    let (mut m, t0) = (StreamMasker::new(), Instant::now());
    let value = Gen(512).body().repeat(100);
    let mut out = m.feed(b"password=", t0);
    for part in value.as_bytes().chunks(100) {
        out.extend(m.feed(part, t0));
    }
    out.extend(m.feed(b" done\r\n", t0));
    let text = String::from_utf8(out).unwrap();
    assert!(!shows(&text, &value, 12) && text.ends_with(" done\r\n"));
}

/// A sequence that ends in `m` with a cursor-moving byte inside it is not an SGR: it breaks the text where it stands.
#[test]
fn a_colour_with_a_carriage_return_inside_is_a_breaking_control() {
    let key = format!("ghp_{}", &Gen(7).body()[..36]);
    let line = format!("k {}\x1b[1;\r31m{} z\r\n", &key[..20], &key[20..]);
    let out = String::from_utf8(masked(&[line.as_bytes()])).unwrap();
    assert!(out.starts_with(&format!("k {}\x1b[1;\r31m", "•".repeat(20))), "{out:?}");
}
