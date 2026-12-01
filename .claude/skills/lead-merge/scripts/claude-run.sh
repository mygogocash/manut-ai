#!/bin/bash
# Runs one Claude helper headless in an item's worktree on another signed-in Claude account (its config folder), as
# codex-run.sh runs Codex, so helpers spread over the accounts and none of them uses up the lead's own five-hour limit
# (on 30 Nov 2026 one account's limit stopped three helpers at once). The helper reads the brief from standard input and
# leaves its final report in /tmp/lead-cc/claude/<name>.json (`result`; `is_error` when the account refused).
# Usage: claude-run.sh <worktree> <brief file> <name> <claude config dir> [model alias, default sonnet]
# Which config folders are signed in: CLAUDE_CONFIG_DIR=<dir> claude auth status. An organisation can turn Claude Code off
# for its subscriptions; that account then answers every request with an error and costs nothing.
set -u
wt=${1:?worktree}; brief=${2:?brief}; name=${3:?name}; cfg=${4:?claude config dir}; model=${5:-sonnet}
claude=$(command -v claude || true)
for candidate in "$HOME/.local/bin/claude" "$HOME/.paradev/bin/claude"; do
  [ -n "$claude" ] || { [ -x "$candidate" ] && claude=$candidate; }
done
[ -n "$claude" ] || { echo "claude-run.sh: no claude on this machine" >&2; exit 1; }
out=/tmp/lead-cc/claude; mkdir -p "$out"
cd "$wt" || exit 1
# The API suite's file watchers need more open files than launchd's soft limit of 256 (item 178).
ulimit -n 65536 2>/dev/null || true
export CLAUDE_CONFIG_DIR="$cfg"
# Permission prompts would wait for a person who is not there (the owner, 30 Nov 2026: run every command without asking);
# the repository's deny rules in .claude/settings.json still hold. Only folders that exist are added.
dirs=(--add-dir /tmp/lead-cc)
for dir in "$HOME/.cargo" "$HOME/Developer/manut-ai"; do [ -d "$dir" ] && dirs+=(--add-dir "$dir"); done
exec "$claude" -p --model "$model" --dangerously-skip-permissions "${dirs[@]}" --output-format json \
  < "$brief" > "$out/$name.json" 2> "$out/$name.stderr"
