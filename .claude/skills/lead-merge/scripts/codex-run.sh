#!/bin/bash
# Runs one Codex helper in an item's worktree, in Codex's workspace-write sandbox with the network on, writable only in
# the worktree, the clone's git folder, the shared cargo target and cargo's home.
# Usage: codex-run.sh <worktree> <brief file> <name> [codex home: ~/.codex (info@) or ~/.codex-work (fronk.kunanon@)]
set -u
wt=${1:?worktree}; brief=${2:?brief}; name=${3:?name}; home=${4:-$HOME/.codex}
export CODEX_HOME="$home"
out=/tmp/lead-cc/codex; mkdir -p "$out"
exec /opt/homebrew/bin/codex exec \
  --ignore-user-config \
  -m gpt-6.1-sol \
  -c model_reasoning_effort='"xhigh"' \
  -c service_tier='"fast"' \
  -c approval_policy='"never"' \
  -s workspace-write \
  -c sandbox_workspace_write.network_access=true \
  --add-dir "$HOME/Developer/manut-ai/.git" \
  --add-dir "$HOME/Library/Caches/manut-ai-cargo-target" \
  --add-dir "$HOME/.cargo" \
  -C "$wt" \
  -o "$out/$name.last.md" \
  --json \
  - < "$brief" > "$out/$name.events.jsonl" 2> "$out/$name.stderr"
# Learned 28 Nov from item 167f: Codex's workspace-write sandbox keeps .git read-only (no commit, no fetch) and cannot
# launch Playwright's browsers, so a Codex helper leaves its work uncommitted and the lead commits it and lets CI run the
# browser specs.
