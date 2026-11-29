#!/usr/bin/env python3
"""Prove item 147's integer bounds and leading-dash guard are asserted, restoring source after every run."""
import os
from pathlib import Path
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1] / "src-tauri"
SOURCE = ROOT / "src/lane_source.rs"
PREFIX = "lane_source::tests::"
INTEGER = PREFIX + "item147_request_number_is_a_positive_json_integer_of_at_most_nine_digits"
DASH = PREFIX + "item147_leading_dash_is_refused_before_the_runner_even_if_it_would_accept_it"
MUTANTS = [
    ("integer-lower-bound", "!(1..=999_999_999).contains(&number)", "!(0..=999_999_999).contains(&number)", INTEGER),
    ("integer-upper-bound", "!(1..=999_999_999).contains(&number)", "!(1..=u32::MAX).contains(&number)", INTEGER),
    ("leading-dash", "!branch.starts_with('-') && ", "", DASH),
]


def main():
    if os.name != "posix":
        raise SystemExit("The stand-in git regression requires a Unix host.")
    original = SOURCE.read_bytes()
    text = original.decode()
    env = dict(os.environ)
    env["CARGO_BUILD_JOBS"] = "2"
    env.setdefault("CARGO_TARGET_DIR", str(Path.home() / "Library/Caches/manut-ai-cargo-target"))
    logs = Path(tempfile.mkdtemp(prefix="item147-mutations-"))
    print(f"Mutation logs: {logs}", flush=True)

    def run(label, test, mutated=False):
        cmd = ["cargo", "test", "--locked", "--lib", test, "--", "--exact"]
        log = logs / f"{label}.log"
        with log.open("w") as out:
            # Cargo's own lock waits for another helper; the timeout bounds a stuck build or test too.
            result = subprocess.run(cmd, cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT, timeout=600)
        output = log.read_text()
        expected = "FAILED" if mutated else "ok"
        if f"running 1 test" not in output or f"test {test} ... {expected}" not in output:
            raise RuntimeError(f"{label}: missing assertion result; inspect {log}")
        if result.returncode != (101 if mutated else 0):
            raise RuntimeError(f"{label}: unexpected exit {result.returncode}; inspect {log}")
        print(f"{label}: {'CAUGHT' if mutated else 'PASS'}", flush=True)

    try:
        run("baseline-integer", INTEGER)
        run("baseline-dash", DASH)
        for name, before, after, test in MUTANTS:
            if text.count(before) != 1:
                raise RuntimeError(f"{name}: mutation anchor must occur exactly once")
            try:
                SOURCE.write_text(text.replace(before, after, 1))
                run(name, test, mutated=True)
            finally:
                SOURCE.write_bytes(original)
        run("restored-integer", INTEGER)
        run("restored-dash", DASH)
    finally:
        SOURCE.write_bytes(original)
    print("3/3 mutants caught; source restored.")


if __name__ == "__main__":
    main()
