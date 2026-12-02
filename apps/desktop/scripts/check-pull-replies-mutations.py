#!/usr/bin/env python3
"""Prove replay prevention, success consumption and exact approved words; restore source on every exit."""
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1] / "src-tauri"
SOURCE = ROOT / "src/pull_replies.rs"
PREFIX = "pull_replies::tests::"
ONCE = PREFIX + "item158_each_action_sends_only_the_asked_argv_once"
WORDS = PREFIX + "item158_changed_words_alone_authorize_nothing"
MUTANTS = [
    ("claim-once", 'e.claimed = true;\n            if d["optionId"]', 'e.claimed = false;\n            if d["optionId"]', ONCE),
    ("success-consumption", '.get_mut(id).unwrap().consumed = true;', '.get_mut(id).unwrap().consumed = false;', ONCE),
    ("exact-words", 'r["detail"] != json!(e.ask)', 'false', WORDS),
]


def main():
    original = SOURCE.read_bytes()
    text = original.decode()
    env = dict(os.environ)
    env["CARGO_BUILD_JOBS"] = "2"
    env.setdefault("CARGO_TARGET_DIR", str(Path.home() / "Library/Caches/manut-ai-cargo-target"))
    logs = Path(tempfile.mkdtemp(prefix="item158-mutations-"))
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

    try:
        run("baseline-once", ONCE)
        run("baseline-words", WORDS)
        for name, before, after, test in MUTANTS:
            if text.count(before) != 1:
                raise RuntimeError(f"{name}: anchor must occur exactly once")
            try:
                SOURCE.write_text(text.replace(before, after, 1))
                run(name, test, mutated=True)
            finally:
                SOURCE.write_bytes(original)
        run("restored-once", ONCE)
        run("restored-words", WORDS)
    finally:
        SOURCE.write_bytes(original)
    print("3/3 mutants caught; original source restored.", flush=True)


if __name__ == "__main__":
    main()
