#!/bin/bash
# The lead's full gate on one worktree: install, every package's tests, type checks, and the whole Rust suite.
# Usage: gate.sh <worktree> [--no-rust]
# Prints one short line a step and exits non-zero when any step failed. The full logs go to a temporary folder it names.
#
# Why each step is here:
# - install: a branch merged in may have added a dependency, and without it every desktop test fails on a missing package.
# - cargo test, not cargo check: a helper once compiled its Rust tests without running them, and two were failing.
# - $HOME, never ~, in CARGO_TARGET_DIR: an unexpanded ~ once put a 3 GB build cache inside a worktree and a commit.
set -u
wt=${1:?usage: gate.sh <worktree> [--no-rust]}
rust=1; [ "${2:-}" = "--no-rust" ] && rust=0
logs=$(mktemp -d "${TMPDIR:-/tmp}/manut-gate.XXXXXX")
cd "$wt" || exit 2
fail=0

# One gate at a time on this Mac, whoever runs it (the lead or any helper): two at once swap an 8 GB Mac and time tests
# out that are not wrong. A lock left by a run that died is taken over when its process is gone.
lock="$HOME/Library/Caches/manut-ai-gate.lock"
waited=0
until mkdir "$lock" 2>/dev/null; do
  holder=$(cat "$lock/pid" 2>/dev/null || true)
  if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then rm -rf "$lock"; continue; fi
  [ $waited -eq 0 ] && echo "waiting for another gate to finish (pid ${holder:-?})"
  waited=1; sleep 10
done
echo $$ > "$lock/pid"
trap 'rm -rf "$lock"' EXIT

if [ -n "$(git status --porcelain)" ]; then echo "note: uncommitted files in $wt (the gate runs on what is on disk)"; fi

pnpm install --frozen-lockfile --prefer-offline > "$logs/install.log" 2>&1 || { echo "install: FAILED ($logs/install.log)"; exit 1; }

# Every package's tests run to the end even when one fails (the root script stops at the first failing package, which once
# hid that another package's run had been cut short), then the scripts' own tests, as the root `test` script lists them.
pnpm --config.verify-deps-before-run=false -r --no-bail --if-present test > "$logs/test.log" 2>&1; code=$?
node --test .github/scripts/*.test.mjs >> "$logs/test.log" 2>&1 || code=1
counts=$(grep -E "^apps/[a-z]+ test: +Tests " "$logs/test.log" | sed -E 's/^apps\/([a-z]+) test: +Tests +/\1 /' | tr '\n' ';')
scripts=$(grep -E "^ℹ (pass|fail)" "$logs/test.log" | tr '\n' ' ')
if [ $code -eq 0 ]; then echo "test: ok  $counts scripts: $scripts"; else
  echo "test: FAILED  $counts"
  grep -E " FAIL | × |Cannot find package|Error: " "$logs/test.log" | cut -c1-200 | sort -u | head -15
  # A file that failed in the whole run is run once more by itself: under a loaded Mac a test can pass its five seconds
  # and be right (docs/handoff.md, "Known flaky tests"). Only a run where every failed file passes alone, and at most
  # five files failed, counts as passed, and the files are named so one that needs this too often is seen.
  files=$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$logs/test.log" | grep -E "^(apps|packages)/[a-z-]+ test: +FAIL +[^ ]+" | sed -E 's/^((apps|packages)\/[a-z-]+) test: +FAIL +([^ ]+).*/\1 \3/' | sort -u)
  n=$(printf '%s\n' "$files" | grep -c . || true)
  alone=1
  if [ "$n" -ge 1 ] && [ "$n" -le 5 ]; then
    while read -r dir file; do
      [ -z "$dir" ] && continue
      if ( cd "$dir" && pnpm --config.verify-deps-before-run=false exec vitest run "$file" ) > "$logs/alone-$(basename "$file").log" 2>&1; then
        echo "test: $dir $file failed in the whole run and passed alone"
      else
        alone=0; echo "test: $dir $file FAILED again alone ($logs/alone-$(basename "$file").log)"
      fi
    done <<EOF_FILES
$files
EOF_FILES
  else
    alone=0
  fi
  if [ $alone -eq 1 ]; then echo "test: ok after running $n failed file(s) alone"; else fail=1; fi
fi

pnpm --config.verify-deps-before-run=false typecheck > "$logs/types.log" 2>&1; code=$?
if [ $code -eq 0 ]; then echo "typecheck: ok"; else fail=1; echo "typecheck: FAILED"; grep -E "error TS" "$logs/types.log" | cut -c1-220 | head -10; fi

# oxlint, as CI's lint job runs it (items 211 and 208): it takes a few seconds over the whole tree, so the gate runs it
# whatever changed, as the helper skill has every helper run it before a push.
pnpm --config.verify-deps-before-run=false lint > "$logs/lint.log" 2>&1; code=$?
if [ $code -eq 0 ]; then echo "lint: ok"; else fail=1; echo "lint: FAILED ($logs/lint.log)"; grep -E ": (error|warning) " "$logs/lint.log" | cut -c1-220 | head -10; fi

if [ $rust -eq 1 ]; then
  # The keychain tests are left to CI's Mac: beside a helper's cargo they failed on 26 Nov, and on 1 Dec they put a
  # keychain password dialog on the owner's screen (docs/decisions/2026-12-01-keychain-tests-locally.md). Every
  # scratch-keychain test has "keychain" in its name. Left out, the suite no longer has to wait for other cargo runs.
  # It runs once more when it failed, since a failure a quiet second run repeats is a real one. The first run's
  # failures are named either way, so a test that needs a second run too often is seen.
  for attempt in 1 2; do
    ( cd apps/desktop/src-tauri && CARGO_BUILD_JOBS=4 CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" cargo test --locked -- --skip keychain ) > "$logs/rust.log" 2>&1; code=$?
    [ $code -eq 0 ] && break
    if [ $attempt -eq 1 ]; then
      cp "$logs/rust.log" "$logs/rust-first.log"
      echo "rust: first run failed, running once more. It failed: $(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$logs/rust-first.log" | grep -E "^test .* \.\.\. FAILED" | sed -E 's/^test (.*) \.\.\. FAILED/\1/' | tr '\n' ' ' | cut -c1-600)"
    fi
  done
  results=$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$logs/rust.log" | grep -E "^test result" | awk '{p+=$4; f+=$6} END {print p " passed, " f " failed"}')
  if [ $code -eq 0 ]; then echo "rust: ok  $results"; else
    fail=1; echo "rust: FAILED  $results"
    sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$logs/rust.log" | grep -E "^error|FAILED|panicked at" | cut -c1-200 | head -10
  fi
fi

echo "logs: $logs"
exit $fail
