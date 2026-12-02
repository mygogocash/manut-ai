#!/bin/bash
# Runs one Codex helper in an item's worktree, in Codex's workspace-write sandbox with the network on, writable only in
# the worktree, the clone's git folder, cargo's home, the shared cargo target, and any other folder named after the home.
# Usage: codex-run.sh <worktree> <brief file> <name> [codex home] [another writable folder ...]
# The codex home is any signed-in Codex folder (~/.codex or a sibling such as ~/.codex-work): each is one ChatGPT account
# with its own credits. Another writable folder is, for example, an item's own cargo target, so two Rust items build at
# once without waiting on one target's lock, or pnpm's store and cache for an item that adds a dependency.
set -u
wt=${1:?worktree}; brief=${2:?brief}; name=${3:?name}; home=${4:-$HOME/.codex}
shift $(( $# < 4 ? $# : 4 ))
export CODEX_HOME="$home"
# Whichever codex this machine has: Homebrew's on the first Mac, Paradev's on the one the owner moved to on 30 Nov 2026.
codex=$(command -v codex || true)
for candidate in "$HOME/.paradev/bin/codex" /opt/homebrew/bin/codex; do
  [ -n "$codex" ] || { [ -x "$candidate" ] && codex=$candidate; }
done
[ -n "$codex" ] || { echo "codex-run.sh: no codex on this machine" >&2; exit 1; }
# Codex runs its commands with launchd's soft limit of 256 open files, and the API suite's file watchers need more (item
# 178 stopped on EMFILE). The hard limit allows it, so no privilege is needed.
ulimit -n 65536 2>/dev/null || true
# Briefs and reports are owner-only (claude-run.sh says why).
out=/tmp/lead-cc/codex; mkdir -p -m 700 /tmp/lead-cc "$out"; chmod 700 /tmp/lead-cc "$out"
# Only folders that exist are handed to the sandbox: a new machine may have no cargo yet.
dirs=(--add-dir "$HOME/Developer/manut-ai/.git")
for dir in "$HOME/Library/Caches/manut-ai-cargo-target" "$HOME/.cargo" "$@"; do
  [ -d "$dir" ] && dirs+=(--add-dir "$dir")
done
exec "$codex" exec \
  --ignore-user-config \
  -m gpt-6.1-sol \
  -c model_reasoning_effort='"xhigh"' \
  -c service_tier='"fast"' \
  -c approval_policy='"never"' \
  -s workspace-write \
  -c sandbox_workspace_write.network_access=true \
  "${dirs[@]}" \
  -C "$wt" \
  -o "$out/$name.last.md" \
  --json \
  - < "$brief" > "$out/$name.events.jsonl" 2> "$out/$name.stderr"
# Learned 28 Nov from item 167f: Codex's workspace-write sandbox keeps .git read-only (no commit, no fetch) and cannot
# launch Playwright's browsers, so a Codex helper leaves its work uncommitted and the lead commits it and lets CI run the
# browser specs. Learned 30 Nov: the sandbox cannot reach the keychain, so about 24 keychain and system tests of the whole
# Rust suite fail inside it and pass in CI; and OpenAI's filter can stop a run whose work looks like attack tooling (item
# 177's fuzzer of the dial's command reader), which a Claude helper then finishes.
