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
# Briefs go in and reports come out here: owner-only, so another account on this Mac can neither read a report nor
# rewrite a brief (a brief is a helper's instructions).
out=/tmp/lead-cc/claude; mkdir -p -m 700 /tmp/lead-cc "$out"; chmod 700 /tmp/lead-cc "$out"
# The folder must be this user's own and closed to everyone else before a brief is read from it or a report written:
# a brief is a helper's instructions, and /tmp is shared, so a folder someone else made first could hand a helper
# words of theirs (the security review of 4 Dec). chmod cannot fix another user's folder, so check and stop.
# A folder's permission bits in octal. BSD stat (macOS, where the lead runs these) spells it `-f %Lp`; GNU stat (Linux, where
# CI runs these scripts' tests) reads `-f` as "the file system's" and needs `-c %a`, so ask which one this is first.
mode_of() {
  if stat -c %a / >/dev/null 2>&1; then stat -c %a "$1"; else stat -f %Lp "$1"; fi
}
for dir in /tmp/lead-cc "$out"; do
  [ -O "$dir" ] && [ ! -L "$dir" ] && [ "$(mode_of "$dir")" = 700 ] || { echo "$dir is not this user's own, mode 700: not starting" >&2; exit 1; }
done
cd "$wt" || exit 1
# The API suite's file watchers need more open files than launchd's soft limit of 256 (item 178).
ulimit -n 65536 2>/dev/null || true
# A helper is its own session, not a child of the lead's. Started from inside a Claude Code session it would inherit that
# session's variables (CLAUDECODE, CLAUDE_PID, CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_CHILD_SESSION, the messaging socket and
# its token, T3 Code's thread id), which tie it to the lead's process and hand it a way to message the lead's session. On
# 8 Dec 2026 two helpers started that way stopped with no report when the lead's session restarted, though perl's setsid
# had detached them (the likeliest tie; whatever it was, a helper has no use for the lead's identity or its token). An API
# key or endpoint of the parent's (ANTHROPIC_*) goes too, so the helper runs on its own config folder's account alone.
for v in $(compgen -e); do
  case "$v" in
    CLAUDECODE | CLAUDE_* | T3CODE_* | ANTHROPIC_*) unset "$v" ;;
  esac
done
export CLAUDE_CONFIG_DIR="$cfg"
# A permission prompt would wait for a person who is not there (the owner, 30 Nov 2026: run every command without asking),
# so every tool is allowed by name and dontAsk refuses, rather than asks about, anything else. This is not
# --dangerously-skip-permissions: the repository's deny rules in .claude/settings.json still hold (checked on 1 Dec 2026: under
# these flags `gh repo delete --help` was refused and `echo` ran). The briefs in /tmp/lead-cc are the only folder outside the
# worktree its file tools need; cargo's crate sources are read through Bash. No web tools: a helper works from its brief,
# the repository and installed tools' own help, and WebFetch would be the easiest road out for anything a page told it.
# Bash stays whole, as the owner asked (every command without asking); narrowing it to patterns, or a sandbox with its own
# network and folder rules, is the next step if the owner wants one.
exec "$claude" -p --model "$model" --permission-mode dontAsk \
  --allowedTools "Bash,Read,Edit,Write,NotebookEdit,Glob,Grep" \
  --add-dir /tmp/lead-cc --output-format json \
  < "$brief" > "$out/$name.json" 2> "$out/$name.stderr"
