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
# A permission prompt would wait for a person who is not there (the owner, 30 Nov 2026: run every command without asking),
# so every tool is allowed by name and dontAsk refuses, rather than asks about, anything else. This is not
# --dangerously-skip-permissions: the repository's deny rules in .claude/settings.json still hold (checked on 1 Dec 2026: under
# these flags `gh repo delete --help` was refused and `echo` ran). The briefs in /tmp/lead-cc are the only folder outside the
# worktree its file tools need; cargo's crate sources are read through Bash.
exec "$claude" -p --model "$model" --permission-mode dontAsk \
  --allowedTools "Bash,Read,Edit,Write,NotebookEdit,Glob,Grep,WebFetch,WebSearch" \
  --add-dir /tmp/lead-cc --output-format json \
  < "$brief" > "$out/$name.json" 2> "$out/$name.stderr"
