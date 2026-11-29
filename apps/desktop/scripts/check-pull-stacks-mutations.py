#!/usr/bin/env python3
"""Prove item 159's head match and settle-once guards are live; restore the source on every exit.

Each mutant is compiled and run on its own. It counts as caught only when the named test runs and fails: a compile error, a
missing test or a timeout does not count. Do not build or edit pull_stacks.rs while this runs."""
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1] / "src-tauri"
SOURCE = ROOT / "src/pull_stacks.rs"
PREFIX = "pull_stacks::tests::"
ONCE = PREFIX + "item159_merges_bottom_first_once_with_exact_head_pinned_argv"
HEAD = PREFIX + "item159_changed_upper_head_merges_nothing"
AFTER = PREFIX + "item159_a_request_that_changes_after_the_first_merge_stops_there"
QUEUE = PREFIX + "item159_queue_is_an_exact_enqueue_and_stops_dependent_layers"
MOVED = PREFIX + "item159_each_request_above_the_first_merges_onto_the_trunk_once_github_has_moved_it"

HEAD_PRE = '!same_head(n, layer) || n["headRefName"] != layer.branch || n["baseRefName"] != layer.base'
HEAD_LOOP = '!same_head(n, layer) || n["baseRefName"] != *want'
MERGE = 'mergePullRequest(input:{pullRequestId:$id,expectedHeadOid:$head,mergeMethod:$method})'
ENQUEUE = 'enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$head})'
HEAD_FIELD = 'field(&mut a, "id", &layer.node); field(&mut a, "head", &layer.head);'
BASE_FINAL = '|| n["baseRefName"] != *want || n["headRefName"] != layer.branch'
WAIT = 'if i == 0 || n["baseRefName"] == *want || n["baseRefName"] != layer.base { break snap; }'

MUTANTS = [
    # The head match: before the first write, before each write, in the mutation itself and in the fields sent.
    ("head-before-first-write", HEAD_PRE, 'n["headRefName"] != layer.branch || n["baseRefName"] != layer.base', HEAD),
    ("head-before-each-write", HEAD_LOOP, 'n["baseRefName"] != *want', AFTER),
    ("head-pinned-in-merge", MERGE, MERGE.replace("expectedHeadOid:$head,", ""), ONCE),
    ("head-pinned-in-enqueue", ENQUEUE, ENQUEUE.replace(",expectedHeadOid:$head", ""), QUEUE),
    ("head-sent", HEAD_FIELD, 'field(&mut a, "id", &layer.node);', ONCE),
    # Settle once: the claim itself, and the check that refuses a claimed ask.
    ("claim-once", 'e.claimed = true;\n            if d["optionId"]', 'e.claimed = false;\n            if d["optionId"]', ONCE),
    ("claimed-ask-refused", 'if e.claimed { return Err("already_decided".into()); }', 'if false { return Err("already_decided".into()); }', ONCE),
    # The base a request above the first is merged onto.
    ("base-before-each-write", BASE_FINAL, '|| n["headRefName"] != layer.branch', AFTER),
    ("wait-for-github-to-move-it", WAIT, "if true { break snap; }", MOVED),
]


def main():
    original = SOURCE.read_bytes()
    text = original.decode()
    env = dict(os.environ)
    env["CARGO_BUILD_JOBS"] = "2"
    env.setdefault("CARGO_TARGET_DIR", str(Path.home() / "Library/Caches/manut-ai-cargo-target"))
    logs = Path(tempfile.mkdtemp(prefix="item159-mutations-"))
    print(f"Mutation logs: {logs}", flush=True)

    def run(label, test, mutated=False):
        log = logs / f"{label}.log"
        with log.open("w") as out:
            result = subprocess.run(["cargo", "test", "--locked", "--lib", test, "--", "--exact"], cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT, timeout=900)
        output = log.read_text()
        expected = "FAILED" if mutated else "ok"
        if "running 1 test" not in output or f"test {test} ... {expected}" not in output:
            raise RuntimeError(f"{label}: no named assertion result; inspect {log}")
        if result.returncode != (101 if mutated else 0):
            raise RuntimeError(f"{label}: unexpected exit {result.returncode}; inspect {log}")
        print(f"{label}: {'CAUGHT' if mutated else 'PASS'}", flush=True)

    tests = list(dict.fromkeys(m[3] for m in MUTANTS))
    try:
        for test in tests:
            run("baseline-" + test.removeprefix(PREFIX), test)
        for name, before, after, test in MUTANTS:
            if text.count(before) != 1:
                raise RuntimeError(f"{name}: anchor must occur exactly once")
            if before == after:
                raise RuntimeError(f"{name}: the mutant changes nothing")
            try:
                SOURCE.write_text(text.replace(before, after, 1))
                run(name, test, mutated=True)
            finally:
                SOURCE.write_bytes(original)
        for test in tests:
            run("restored-" + test.removeprefix(PREFIX), test)
    finally:
        SOURCE.write_bytes(original)
    print(f"{len(MUTANTS)}/{len(MUTANTS)} mutants caught; original source restored.", flush=True)


if __name__ == "__main__":
    main()
