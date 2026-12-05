# Shared by the stacked-items scripts (sourced, never run). Written for macOS's bash 3.2: no associative arrays, no
# `case` pattern inside `$( ... )` (3.2 reads its closing parenthesis as the end of the substitution), and no empty array
# under `set -u`.

# The orchestrator's state folder: briefs, helpers' reports, the queue's files. claude-run.sh adds /tmp/lead-cc to a
# helper's readable folders and checks that it is mode 700 and this user's own, so the default is the one that works end
# to end; LEAD_STATE exists so the tests can run in a temporary folder.
LEAD_STATE=${LEAD_STATE:-/tmp/lead-cc}
REPO=${MANUT_REPO:-mygogocash/manut-ai}

# The pids of every headless Claude helper, started by claude-run.sh or resumed by claude-resume.sh: both end as
# `claude -p ...`, and a resumed one has `--resume <id>` after the -p, so the pattern asks only for a -p argument.
helper_pids() { pgrep -f 'claude( .*)? -p( |$)' 2>/dev/null; }

# The working folder of a process. /proc where there is one, lsof's machine-readable output elsewhere (macOS).
proc_cwd() {
  if [ -e "/proc/$1/cwd" ]; then readlink "/proc/$1/cwd" 2>/dev/null
  else lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1; fi
}

# The name of the Claude config folder a process runs on (its account), or "default" when it has none set.
proc_account() {
  local env a
  if [ -r "/proc/$1/environ" ]; then env=$(tr '\0' '\n' < "/proc/$1/environ" 2>/dev/null)
  else env=$(ps -E -p "$1" -o command= 2>/dev/null | tr ' ' '\n'); fi
  a=$(printf '%s\n' "$env" | grep -m1 '^CLAUDE_CONFIG_DIR=' | sed 's|.*/||')
  printf '%s\n' "${a:-default}"
}

# True when folder $1 is, or is inside, a worktree named $2 (a case pattern, so kept out of any $( ... )).
in_worktree() {
  case "$1/" in */"$2"/*) return 0 ;; esac
  return 1
}

# Starts a command detached from this shell (a new session, no input), appending its own output to log $1, so the
# helper outlives the orchestrator's shell and a closed terminal does not stop it.
launch_detached() {
  local log=$1; shift
  perl -MPOSIX=setsid -e 'fork and exit; setsid; open STDIN,"<","/dev/null"; open STDOUT,">>",shift; open STDERR,">>&STDOUT"; exec @ARGV' "$log" "$@"
}

# Escapes a value for the replacement side of a sed `s|..|..|` (the delimiter, & and the backslash).
sed_esc() { printf '%s' "$1" | sed 's/[&|\\]/\\&/g'; }
