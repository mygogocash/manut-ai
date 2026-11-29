#!/usr/bin/env python3
"""Mutation-check stale-hash refusal and the write-only ignore rule, always restoring the source."""
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1] / "src-tauri"
SOURCE = ROOT / "src/lane_file_write.rs"
HASH = "lane_files::write::tests::item165_hash_check_refuses_a_changed_file_without_writing"
PATH = "lane_files::write::mutation_tests::item165_write_rule_refuses_a_tracked_file_that_became_ignored"
MUTANTS = [
    # Both guards are one contract: the final guard intentionally backs up the first one.
    ("hash-bypass-both-checks", "if latest != expected {", "if false {", 2, HASH),
    ("write-ignore-rule-bypass", "if got.code != Some(1) {", "if false {", 1, PATH),
]


def main():
    if os.name != "posix":
        raise SystemExit("These file-operation tests require Unix.")
    original = SOURCE.read_bytes()
    source = original.decode()
    env = dict(os.environ)
    env["CARGO_BUILD_JOBS"] = "2"
    env.setdefault("CARGO_TARGET_DIR", str(Path.home() / "Library/Caches/manut-ai-cargo-target"))
    logs = Path(tempfile.mkdtemp(prefix="item165-mutations-"))
    print(f"Mutation logs: {logs}", flush=True)

    def run(label, test, mutated=False):
        log = logs / f"{label}.log"
        with log.open("w") as out:
            result = subprocess.run(["cargo", "test", "--locked", "--lib", test, "--", "--exact"], cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT, timeout=1200)
        output = log.read_text()
        expected = "FAILED" if mutated else "ok"
        if "running 1 test" not in output or f"test {test} ... {expected}" not in output or result.returncode != (101 if mutated else 0):
            raise RuntimeError(f"{label}: missing expected assertion result; inspect {log}")
        print(f"{label}: {'CAUGHT' if mutated else 'PASS'}", flush=True)

    try:
        run("baseline-hash", HASH)
        run("baseline-write-path", PATH)
        for label, before, after, count, test in MUTANTS:
            if source.count(before) != count:
                raise RuntimeError(f"{label}: mutation anchors changed")
            try:
                SOURCE.write_text(source.replace(before, after))
                run(label, test, True)
            finally:
                SOURCE.write_bytes(original)
        run("restored-hash", HASH)
        run("restored-write-path", PATH)
    finally:
        SOURCE.write_bytes(original)
    print("2/2 mutants caught; source restored.", flush=True)


if __name__ == "__main__":
    main()
