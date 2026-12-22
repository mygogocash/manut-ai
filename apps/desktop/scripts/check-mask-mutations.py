#!/usr/bin/env python3
"""Mutation-check the core's masker (item 205): each mutant must make its test fail, and the source is always restored.

The mutants are the ways the Rust port could quietly mask less than the package: a pattern dropped, a mask that keeps
the key's end, a step of the JavaScript reading undone, and the file view or found line sent unmasked. Run from anywhere:
    CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-<item>" python3 apps/desktop/scripts/check-mask-mutations.py [mutant ...]
"""
import os
import sys
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1] / "src-tauri"
MASK = ROOT / "src/mask.rs"
LANE = ROOT / "src/lane_files.rs"
TABLE = "mask::tests::the_shared_masker_table"
READING = "mask::tests::a_pattern_means_what_it_means_in_javascript"
BOUNDARY = "lane_files::tests::a_file_read_or_found_through_the_core_reaches_the_page_masked"
CONTEXT = "lane_files::tests::search_never_sends_a_private_key_body_without_its_masking_context"
STREAM = ROOT / "src/term_daemon/mask_stream.rs"
SPANS = "mask::tests::mask_spans_are_mask_secrets_exactly"
SPLIT = "term_daemon::mask_stream::tests::a_key_split_at_every_byte_or_coloured_anywhere_is_never_shown"
FLUSH = "term_daemon::mask_stream::tests::a_flush_never_lets_a_held_part_of_a_key_out"
SCREEN = ROOT / "src/term_daemon/mask_screen.rs"
ONE_READ = "term_daemon::mask_screen::tests::a_key_drawn_in_one_read_never_reaches_the_page_and_the_rest_is_drawn"
ORDER = "term_daemon::mask_screen::tests::a_key_drawn_out_of_order_by_cursor_moves_is_never_shown"
AFTER_HANDOVER = "term_daemon::mask_screen::tests::a_tail_drawn_after_a_handover_beside_its_masked_head_is_masked"
CUT_SWITCH = "term_daemon::mask_screen::tests::a_switch_cut_at_a_handover_still_switches_the_successor"
TERMINALS = ROOT / "src/term_daemon/terminals.rs"
STREAM_HANDOVER = "term_daemon::mask_stream::tests::a_control_sequence_cut_at_a_handover_keeps_masking_and_sequence_bytes_intact"
LANE_HANDOVER = "term_daemon::terminals::mask_tests::a_lanes_stderr_handover_carries_the_scanner_across_a_cut_sequence"
B = "\\"
# The last four characters of a capture group, as a mutant that keeps the key's end shows them.
END = "[{g}.char_indices().rev().nth(3).map_or(0, |(i, _)| i)..]"
# (name, file, text to replace, its replacement, how many times the text stands there, the test that must fail).
# A text given as ("line", prefix) is the one whole line that starts with the prefix.
MUTANTS = [
    ("drop-first-kept-pattern", MASK, 'kept: entries("kept").iter().map(compiled).collect(),', 'kept: entries("kept").iter().skip(1).map(compiled).collect(),', 1, TABLE),
    ("drop-the-yaml-kept-pattern", MASK, 'kept: entries("kept").iter().map(compiled).collect(),', 'kept: entries("kept").iter().enumerate().filter(|(i, _)| *i != 2).map(|(_, e)| compiled(e)).collect(),', 1, BOUNDARY),
    ("drop-first-whole-pattern", MASK, 'whole: entries("whole").iter().map(', 'whole: entries("whole").iter().skip(1).map(', 1, TABLE),
    ("drop-the-tokens-pass", MASK, "mask_tokens(s, &s.tokens, &mut tr, false);", "let _ = &s.tokens;", 1, TABLE),
    ("kept-mask-keeps-the-end", MASK, 'format!("{}{}{}", &c[1], s.mask, &c[3])', 'format!("{}{}{}{}", &c[1], s.mask, &c[2]' + END.format(g="c[2]") + ", &c[3])", 1, TABLE),
    ("whole-mask-keeps-the-end", MASK, "{ c[0].to_string() } else { s.mask.clone() }", '{ c[0].to_string() } else { format!("{}{}", s.mask, &c[0]' + END.format(g="c[0]") + ") }", 1, TABLE),
    ("rust-white-space", MASK, ("line", "const JS_SPACE: &str = "), 'const JS_SPACE: &str = r"' + B + 's";', 1, TABLE),
    ("rust-dot", MASK, ("line", "const JS_DOT: &str = "), 'const JS_DOT: &str = ".";', 1, READING),
    ("rust-case-folding", MASK, ".multi_line(lines).crlf(lines).build()", ".multi_line(lines).crlf(lines).case_insensitive(fold).build()", 1, TABLE),
    ("no-carriage-return-line-ends", MASK, ".crlf(lines)", ".crlf(false)", 1, BOUNDARY),
    ("whole-text-at-once", MASK, "if !self.lines || !(t.contains(", "if true || !(t.contains(", 1, TABLE),
    ("line-end-crlf-only", MASK, 'out += r"(?:$|(?-R:$))";', "out.push('$');", 1, TABLE),
    ("no-cut-after-carriage-return", MASK, "(self.starts && ch == '" + B + "n' && at > 0 && b[at - 1] == b'" + B + "r')", "false", 1, READING),
    # Item 205a: a text with a character outside the BMP read as Rust's characters rather than JavaScript's UTF-16 units,
    # a match JavaScript would end inside such a character narrowed rather than widened, a CRLF key block given the
    # mask line's old fixed `\n`, and a heredoc word that keeps a line's `\r` left unread.
    ("astral-not-read-as-units", MASK, "if !(self.wide && t.chars()", "if true || !(self.wide && t.chars()", 1, READING),
    ("split-character-narrowed", MASK, "let (from, to) = (down(m.start()).max(last), up(m.end()));", "let (from, to) = (up(m.start()).max(last), down(m.end()));", 1, READING),
    ("block-break-always-lf", MASK, 'let sep = s.block_break.find(&c[2]).map_or("' + B + 'n", |m| m.as_str());', 'let sep = "' + B + 'n";', 1, TABLE),
    ("heredoc-word-without-cr", MASK, 'r"^[A-Za-z0-9_.-]+' + B + 'r?$"', 'r"^[A-Za-z0-9_.-]+$"', 1, TABLE),
    ("unicode-word-boundary", MASK, "'b' => (r\"(?-u:" + B + "b)\".into(), false),", "'b' => (r\"" + B + "b\".into(), false),", 1, TABLE),
    ("unicode-digits", MASK, "'d' => (\"[0-9]\".into(), false),", "'d' => (r\"" + B + "d\".into(), false),", 1, READING),
    ("file-view-sent-unmasked", LANE, "let masked = mask_secrets(text);", "let masked = text.to_string();", 1, BOUNDARY),
    ("found-lines-of-a-key-file-sent", LANE, "mask_secrets(source) != source", "false", 1, CONTEXT),
    # Item 205b: mask_spans' replacements not narrowed to what they changed, and the terminal's stream masker skipped,
    # holding nothing back, treating a colour as a breaking control, or flushing only what the patterns already find.
    ("spans-not-narrowed", MASK, "let mut p = common_prefix(was, with);", "let mut p = 0;", 1, SPANS),
    ("stream-masker-skipped", STREAM, "self.byte(b, &mut out);", "out.push(b);", 1, SPLIT),
    ("stream-holds-nothing-back", STREAM, "let end = self.hold_from(&spans);", "let end = self.line.len();", 1, SPLIT),
    ("colour-treated-as-breaking", STREAM, "[ControlSequence::Csi(_, b'm')] => true,", "[ControlSequence::Csi(_, b'm')] => false,", 1, SPLIT),
    ("flush-narrowed", STREAM, "all.extend(probed(&self.line).into_iter()", "all.extend(Vec::<Range<usize>>::new().into_iter()", 1, FLUSH),
    # Item 205d: the alternate screen drawn from its shadow with no cell masked, a row read without the continuations
    # that find a key's head before its tail is drawn, and the drawing sent at once rather than held for a tail drawn first.
    ("screen-cells-not-masked", SCREEN, "let cells = self.masked_cells();", "let cells: Vec<(u16, u16)> = Vec::new();", 1, ONE_READ),
    ("screen-heads-not-probed", SCREEN, "mask_stream::probed(&text[from..end])", "Vec::<Range<usize>>::new()", 1, ORDER),
    ("screen-holds-nothing-back", SCREEN, "if self.since.is_some_and(|t| t + HOLD_TIME <= now) {", "if self.since.is_some() {", 1, ORDER),
    # Item 205f: a tail drawn after a handover beside its masked head, on the same row and on the next, and a control
    # sequence cut at a handover read by the successor as its rest.
    ("screen-tail-after-cells-shown", SCREEN, "if text[..start].ends_with(mark) {", "if false {", 1, AFTER_HANDOVER),
    ("screen-cells-at-the-edge-join-nothing", SCREEN, "let end_edge = |r: u16| edge(r, cols - 1) || first(r, cols - 1) == Some(mark);", "let end_edge = |r: u16| edge(r, cols - 1);", 1, AFTER_HANDOVER),
    ("screen-scanner-place-ignored", SCREEN, "if !records::valid_scanning(&s) {", "if true {", 1, CUT_SWITCH),
    # Item 205g: a lane's stderr scanner place carried across a daemon handover and restored by the stream masker.
    ("stream-scanner-place-ignored", STREAM, "if !records::valid_scanning(&s) {", "if true {", 1, STREAM_HANDOVER),
    ("lane-stderr-scanner-not-carried", TERMINALS, "t.stderr_masker.scanning()", "None", 1, LANE_HANDOVER),
    ("lane-stderr-scanner-not-restored", TERMINALS, "stderr_masker.resume_scanning(s);", "let _ = s;", 1, LANE_HANDOVER),
]


def anchored(source, text):
    """The text a mutant replaces, and how many times it stands in the source."""
    if isinstance(text, tuple):
        lines = [line for line in source.split("\n") if line.startswith(text[1])]
        return (lines[0] if lines else text[1]), len(lines)
    return text, source.count(text)


def main():
    if os.name != "posix":
        raise SystemExit("The lane file tests require Unix.")
    # Mutants named on the command line run alone (item 205b), so a change to one part of the masker checks its own
    # mutants without rebuilding the core for every other; with none named, all run.
    chosen = set(sys.argv[1:])
    unknown = chosen - {name for name, *_ in MUTANTS}
    if unknown:
        raise SystemExit(f"No such mutant: {', '.join(sorted(unknown))}")
    mutants = [m for m in MUTANTS if not chosen or m[0] in chosen]
    # Only the files the chosen mutants change are read, and only their anchors are checked, so a moved line in an
    # unrelated mutant's file does not stop a named run.
    originals = {m[1]: m[1].read_bytes() for m in mutants}
    # Every anchor is checked before anything is changed, so a moved line fails here and never half-way.
    for name, path, before, _after, count, _test in mutants:
        if anchored(originals[path].decode(), before)[1] != count:
            raise RuntimeError(f"{name}: mutation anchor changed")
    env = dict(os.environ)
    env.setdefault("CARGO_BUILD_JOBS", "2")
    env.setdefault("CARGO_TARGET_DIR", str(Path.home() / "Library/Caches/manut-ai-cargo-target"))
    logs = Path(tempfile.mkdtemp(prefix="item205-mutations-"))
    print(f"Mutation logs: {logs}", flush=True)

    def run(label, test, mutated=False):
        log = logs / f"{label}.log"
        with log.open("w") as out:
            result = subprocess.run(["cargo", "test", "--locked", "--lib", test, "--", "--exact"], cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT, timeout=1800)
        output = log.read_text()
        expected = "FAILED" if mutated else "ok"
        if "running 1 test" not in output or f"test {test} ... {expected}" not in output or result.returncode != (101 if mutated else 0):
            raise RuntimeError(f"{label}: missing expected assertion result; inspect {log}")
        print(f"{label}: {'CAUGHT' if mutated else 'PASS'}", flush=True)

    targets = sorted({test for *_, test in mutants})
    try:
        for test in targets:
            run(f"baseline-{test.rsplit('::', 1)[1]}", test)
        for name, path, before, after, _count, test in mutants:
            source = originals[path].decode()
            text, _ = anchored(source, before)
            try:
                path.write_text(source.replace(text, after))
                run(name, test, True)
            finally:
                path.write_bytes(originals[path])
        for test in targets:
            run(f"restored-{test.rsplit('::', 1)[1]}", test)
    finally:
        for path, original in originals.items():
            path.write_bytes(original)
    print(f"{len(mutants)}/{len(mutants)} mutants caught; sources restored.", flush=True)
    # The logs hold the table's made-up keys as the failing tests printed them, so they are kept only when a run went wrong.
    shutil.rmtree(logs, ignore_errors=True)


if __name__ == "__main__":
    main()
