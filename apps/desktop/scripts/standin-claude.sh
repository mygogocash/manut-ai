#!/bin/sh
# A stand-in for `claude -p` that waits on an ask (item 212, docs/session-core-rust.md "Row 212's steps"). Manut AI starts it as it
# starts Claude Code, with the same arguments (all ignored), and speaks to it in stream-json both ways. For each message the person
# sends it says what a real Claude Code did in a recording (src-tauri/tests/fixtures/claude-approve.jsonl: one Write that needs
# permission, then "done"), stops at the ask, and goes on only when the person's answer comes back.
#
# What it is for: the steps that need an agent held on an ask while the page reloads, the app's process is measured or a phone's
# Allow is timed, without spending a model's time or money. Set Claude Code's Program path (Settings, Providers) to this file, start a
# chat in a scratch folder and send anything. It never writes to the folder: an allowed Write is only told as done, as the
# recording tells it.
#
# What it keeps, one line each in $STANDIN_CLAUDE_NOTE (default: manut-standin-claude.log in the temporary folder; the name does not
# start with MANUT_ because Settings > Providers refuses a variable of the person's that does), so the steps
# can read what the agent saw and nothing is inferred from the page: when it started and its process id (the same process after
# a reload shows the same id), each message it took or held, each ask it sent, each answer it got and whether it allowed, an
# answer that came when no ask waited (the app answered twice), and when its input closed.
#
# Each turn's ask has an id of its own (and its tool call's and its messages'), so a second turn's ask is never taken for the
# first one's, as two real asks never are. The recording's folder, `/w/t14`, is made the folder this process runs in.
#
# A message with `fill 2000` in it is another kind of turn: 2000 short messages of text, each as the recording's "done" is told,
# and then the turn's end, with no ask. It is for the steps that need chats with a long history (at most 20000 a message).
#
# Only sh and the programs every Mac and Linux has: the Rust tests start it through the app's own Claude Code adapter, and CI's
# Rust jobs have no Node.

case "${1:-}" in
  --version | -v)
    # Settings > Providers reads this to say which version is found; the recording is of this one
    printf '%s\n' '2.1.319 (Claude Code stand-in for Manut AI item 212)'
    exit 0
    ;;
esac

here=$(cd "$(dirname "$0")" && pwd -P)
run=${STANDIN_CLAUDE_RUN:-$here/../src-tauri/tests/fixtures/claude-approve.jsonl}
note=${STANDIN_CLAUDE_NOTE:-${TMPDIR:-/tmp}/manut-standin-claude.log}
if [ ! -r "$run" ]; then
  printf '%s\n' "standin-claude: no recorded run at $run (set STANDIN_CLAUDE_RUN)" >&2
  exit 2
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/manut-standin.XXXXXX") || exit 2
# a signal ends the process through its exit, so the folder of working files is removed whatever ends it
trap 'rm -rf "$work"' EXIT
trap 'exit 0' HUP INT TERM
# a note that cannot be written is left unwritten: the agent must work whether or not anyone reads it. The probe runs in a subshell
# because a redirection that fails on `:`, a special builtin, ends a POSIX shell such as dash (Ubuntu's sh) before the fallback runs.
( : >> "$note" ) 2> /dev/null || note=/dev/null
queue=$work/queue
: > "$queue"

# what the recording holds that is its own: made this process's
REC_CWD=/w/t14
REC_SID=c2033aa5-0507-4da6-afc2-1de5f8330c1a
REC_TOOL=toolu_01EZYFHNK89rNYDP34XoUJoG
REC_MSG_A=msg_011CgsKTa2i9P9ZNJxAZgV3N
REC_MSG_B=msg_011CgsKTstztVou984VvdRCr

cwd=$(pwd -P)
# the folder as it reads inside a JSON string (a quote or a backslash in it is escaped, or the recording's lines would not parse),
# and then as a sed replacement (a bar, an ampersand or a backslash in that would mean something else)
cwd_json=$(printf '%s' "$cwd" | sed 's/\\/\\\\/g; s/"/\\"/g')
cwd_sed=$(printf '%s' "$cwd_json" | sed 's/[|&\\]/\\&/g')
# one session id for the whole process, in the shape of a uuid
sid=$(printf '%08x-5a1d-4000-8000-%012x' "$$" "$(date +%s)")
turns=0

note() {
  printf '%s pid=%s %s\n' "$(date +%s)" "$$" "$*" >> "$note"
}

# the first request id of a line
id_of() {
  printf '%s' "$1" | grep -o '"request_id": *"[^"]*"' | head -n 1 | sed 's/.*: *"\(.*\)"/\1/'
}

# Every control request the app makes is answered with success, as Claude Code answers them; `initialize` lists no models.
reply() {
  case $1 in
    *'"subtype":"initialize"'*) body='{"models":[]}' ;;
    *) body='{}' ;;
  esac
  printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":%s}}\n' "$(id_of "$1")" "$body"
}

# The recording's line number of its ask, and the ask's own id there.
ask_at=$(grep -n '"can_use_tool"' "$run" | head -n 1 | cut -d: -f1)
if [ -z "$ask_at" ]; then
  printf '%s\n' "standin-claude: $run holds no ask (a can_use_tool request)" >&2
  exit 2
fi
rec_ask=$(id_of "$(sed -n "${ask_at}p" "$run")")

# `fill` repeats the recording's second request, the one that ends in text only, from its `requesting` status to the line before
# the result. A recording without one cannot fill.
total=$(wc -l < "$run" | tr -d ' ')
fill_from=$(grep -n '"status": "requesting"' "$run" | sed -n 2p | cut -d: -f1)
FILL_MAX=20000

# A sed script that makes the recording this turn's own.
make_turn() {
  turns=$((turns + 1))
  tag="$$-$turns"
  {
    printf 's|%s|%s|g\n' "$REC_CWD" "$cwd_sed"
    printf 's|%s|%s|g\n' "$REC_SID" "$sid"
    printf 's|%s|%s|g\n' "$rec_ask" "standin-ask-$tag"
    printf 's|%s|%s|g\n' "$REC_TOOL" "toolu_standin_$tag"
    printf 's|%s|%s|g\n' "$REC_MSG_A" "msg_standin_${tag}_a"
    printf 's|%s|%s|g\n' "$REC_MSG_B" "msg_standin_${tag}_b"
  } > "$work/turn.sed"
  # an ask the person denied: the tool says so, and the recording's closing words say it did not run
  cat > "$work/deny.sed" << 'EOF'
s|"content": "File created successfully[^"]*"|"content": "The person denied this in Manut AI.", "is_error": true|
s|"text": "done"|"text": "Not written: the ask was denied."|g
s|"result": "done"|"result": "Not written: the ask was denied."|
EOF
}

# The turn waits here, reading what the app writes: the answer to its ask, a message (held until the turn ends, as Claude Code
# holds one sent mid-turn), Stop, and any other request.
wait_for_answer() {
  verdict=
  while IFS= read -r l; do
    # Each kind of line is told by its type, and not by words that a message's text can hold. A message whose whole text is
    # control_request is written as "text":"control_request", and one whose whole text is the ask's id as "text":"standin-ask-...":
    # both have the words a looser match looked for, and were taken for what they name (the first as a request, which dropped a
    # message that should be held and, in the main loop below, kept a first message from beginning a turn; the second as the answer
    # to the ask, which was denied). No text can make "type":"control_request", "type":"control_response" or "request_id":"..." as the
    # app writes them with nothing between their parts, since a quote inside a text is escaped.
    case $l in
      *'"type":"control_response"'*)
        # the answer to the ask that waits names its id as the request_id; an answer to any other ask is nobody's now
        case $l in
          *"\"request_id\":\"standin-ask-$tag\""*)
            case $l in
              *'"behavior":"allow"'*) verdict=allow ;;
              *) verdict=deny ;;
            esac
            note "answered standin-ask-$tag $verdict"
            return 0
            ;;
        esac
        ;;
      *'"subtype":"interrupt"'*)
        reply "$l"
        verdict=stopped
        note "stopped while waiting on standin-ask-$tag"
        return 0
        ;;
      *'"type":"control_request"'*) reply "$l" ;;
      *'"type":"user"'*)
        printf '%s\n' "$l" >> "$queue"
        note "held a message while waiting on standin-ask-$tag"
        ;;
    esac
  done
  note "input closed while waiting on standin-ask-$tag"
  exit 0
}

# How many messages a `fill 2000` in this line asks for, or nothing when it asks for none: kept to FILL_MAX, and only where the
# recording has a text-only request to repeat.
fill_count() {
  [ -n "$fill_from" ] || return 0
  n=$(printf '%s' "$1" | sed -n 's/.*[^A-Za-z0-9]fill \([0-9]\{1,9\}\).*/\1/p' | head -n 1)
  if [ -n "$n" ] && [ "$n" -gt "$FILL_MAX" ]; then n=$FILL_MAX; fi
  printf '%s' "$n"
}

# The turn of `fill`: $1 messages, each its own with an id and a number in its text, then the recording's result.
fill() {
  sed -n "${fill_from},$((total - 1))p" "$run" | sed -f "$work/turn.sed" | awk -v n="$1" -v from="msg_standin_${tag}_b" -v pre="msg_standin_${tag}_f" '
    function lit(s, a, b,   out, at) {
      out = ""
      while ((at = index(s, a)) > 0) { out = out substr(s, 1, at - 1) b; s = substr(s, at + length(a)) }
      return out s
    }
    { unit[NR] = $0 }
    END {
      for (i = 1; i <= n; i++)
        for (j = 1; j <= NR; j++) print lit(lit(unit[j], from, pre i), "\"text\": \"done\"", "\"text\": \"filler " i "\"")
    }'
  sed -n "${total}p" "$run" | sed -f "$work/turn.sed"
}

# A message the app wrote: it is taken (echoed back, as `--replay-user-messages` has Claude Code do), the recording runs to its ask,
# and the turn waits there. A message that asks to fill is the other kind of turn: the messages, and its end.
take() {
  make_turn
  note "took message $turns"
  printf '%s\n' "$1" | sed 's/^{/{"isReplay":true,/'
  count=$(fill_count "$1")
  if [ -n "$count" ]; then
    note "filling $count messages"
    fill "$count"
    note "ended turn $turns"
    return 0
  fi
  sed -n "2,${ask_at}p" "$run" | sed -f "$work/turn.sed"
  note "sent standin-ask-$tag"
  wait_for_answer
  case $verdict in
    allow) sed -n "$((ask_at + 1)),\$p" "$run" | sed -f "$work/turn.sed" ;;
    deny) sed -n "$((ask_at + 1)),\$p" "$run" | sed -f "$work/turn.sed" | sed -f "$work/deny.sed" ;;
    stopped) printf '%s\n' '{"type":"result","subtype":"error_during_execution","is_error":true,"terminal_reason":"aborted_tools"}' ;;
  esac
  note "ended turn $turns"
}

# A message held while a turn waited runs once that turn has ended, in the order it was sent.
drain() {
  while [ -s "$queue" ]; do
    next=$(head -n 1 "$queue")
    tail -n +2 "$queue" > "$queue.next" && mv "$queue.next" "$queue"
    take "$next"
  done
}

note "started in $cwd"
while IFS= read -r line; do
  # told by its type, as in wait_for_answer
  case $line in
    *'"type":"control_request"'*) reply "$line" ;;
    *'"type":"user"'*)
      take "$line"
      drain
      ;;
    *'"type":"control_response"'*) note "an answer came when no ask waited: $(id_of "$line")" ;;
  esac
done
note "input closed"
