#!/usr/bin/env python3
"""Prove the page-side guards of item 159 are live: settle-once through approval-core's store and the browser stand-in, the head
match in the stand-in, and the exact-approval compare. The shell's own guards are in check-pull-stacks-mutations.py.

Each file is copied aside before a mutant and copied back in a finally. A mutant is caught only when the tests ran and some
failed. Commit or copy aside your edits to these files first."""
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TESTS = ["src/tasks/pullStack.test.tsx", "src/code/reviewAsk.test.ts"]
HOST = "src/tasks/host.ts"
STACK = "src/tasks/pullStack.ts"
ASKS = "src/code/reviewAsk.ts"
MUTANTS = [
    ("stand-in-claimed-ask-refused", HOST, 'if (!entry || entry.decided) throw new Error("already_decided");', 'if (!entry) throw new Error("already_decided");'),
    ("stand-in-claim", HOST, 'entry.decided = true; this.log({ op: "pullStackSettle", approval });', 'this.log({ op: "pullStackSettle", approval });'),
    ("stand-in-head-match", HOST, 'return !n || n.headRefOid !== l.head || n.baseRefName !== l.base; });', 'return !n || n.baseRefName !== l.base; });'),
    ("approval-detail", STACK, "JSON.stringify(record.request.detail) === JSON.stringify(ask)", "true"),
    ("approval-decided-by", STACK, 'record.decision.decidedBy === "this-mac"', "true"),
    ("store-refusal-ignored", ASKS, 'if (!decided.ok) return { ok: false, refused: decided.refused };\n  const record = await store.get(id);\n  if (!host.pullStackSettle', "const record = await store.get(id);\n  if (!host.pullStackSettle"),
    ("store-withdraw-skipped", ASKS, "await store.withdraw(id);\n  await host.pullStackWithdraw?.(id);", "await host.pullStackWithdraw?.(id);"),
]


def run():
    r = subprocess.run(["pnpm", "--config.verify-deps-before-run=false", "exec", "vitest", "run", "--maxWorkers=2", *TESTS], cwd=ROOT, capture_output=True, text=True, timeout=300)
    out = r.stdout + r.stderr
    m = re.search(r"Tests\s+(?:(\d+) failed \| )?(\d+) passed", out)
    return r.returncode, (int(m.group(1) or 0) if m else -1), out


def main():
    code, failed, out = run()
    print(f"baseline: exit {code}, failed {failed}", flush=True)
    if code != 0 or failed != 0:
        print(out[-2000:])
        sys.exit(1)
    aside_dir = Path(tempfile.mkdtemp(prefix="item159-page-mutations-"))
    survived = []
    for name, rel, old, new in MUTANTS:
        path = ROOT / rel
        text = path.read_text()
        if text.count(old) != 1:
            print(f"{name}: BAD MUTATION (anchor occurs {text.count(old)} times)", flush=True)
            survived.append(name)
            continue
        aside = aside_dir / name
        shutil.copyfile(path, aside)
        try:
            path.write_text(text.replace(old, new, 1))
            code, failed, out = run()
        finally:
            shutil.copyfile(aside, path)
        caught = code != 0 and failed > 0
        print(f"{name}: {'CAUGHT' if caught else 'SURVIVED'} (exit {code}, failed {failed})", flush=True)
        if not caught:
            survived.append(name)
    code, failed, out = run()
    print(f"restored: exit {code}, failed {failed}", flush=True)
    if survived or code != 0 or failed != 0:
        print("survivors:", survived, flush=True)
        sys.exit(1)
    print(f"{len(MUTANTS)}/{len(MUTANTS)} mutants caught; original sources restored.", flush=True)


if __name__ == "__main__":
    main()
