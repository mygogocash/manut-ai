#!/bin/bash
# Resumes one Claude helper's headless session with a follow-up prompt: the same account (config folder), the same
# worktree and the session id from its report, so it keeps everything it learned about its item instead of a new helper
# reading it all again. Same tools and permission flags as claude-run.sh, whose comments say why.
# Usage: claude-resume.sh <worktree> <prompt file> <name> <claude config dir> <session id> [model alias, default opus]
# The report goes to /tmp/lead-cc/claude/<name>.json, as claude-run.sh's do.
set -u
wt=${1:?worktree}; prompt=${2:?prompt file}; name=${3:?name}; cfg=${4:?claude config dir}; sid=${5:?session id}
model=${6:-opus}
claude=$(command -v claude || true)
for candidate in "$HOME/.local/bin/claude" "$HOME/.paradev/bin/claude"; do
  [ -n "$claude" ] || { [ -x "$candidate" ] && claude=$candidate; }
done
[ -n "$claude" ] || { echo "claude-resume.sh: no claude on this machine" >&2; exit 1; }
out=/tmp/lead-cc/claude; mkdir -p -m 700 "$out"; chmod 700 /tmp/lead-cc "$out"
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
ulimit -n 65536 2>/dev/null || true
# A resumed helper is its own session too: none of the lead's session variables, as claude-run.sh says why.
for v in $(compgen -e); do
  case "$v" in
    CLAUDECODE | CLAUDE_* | T3CODE_* | ANTHROPIC_*) unset "$v" ;;
  esac
done
export CLAUDE_CONFIG_DIR="$cfg"
exec "$claude" -p --resume "$sid" --model "$model" --permission-mode dontAsk \
  --allowedTools "Bash,Read,Edit,Write,NotebookEdit,Glob,Grep" \
  --add-dir /tmp/lead-cc --output-format json \
  < "$prompt" > "$out/$name.json" 2> "$out/$name.stderr"
