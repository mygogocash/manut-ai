#!/usr/bin/env bash
# Gives each Paradev workspace of Manut AI a block of ports of its own, so two workspaces can run the dev servers and the
# browser tests at the same time (docs/decisions/2026-12-04-paradev-ports.md). Paradev assigns no ports itself
# (https://docs.paradev.com/ports), so this keeps a slot per worktree in a folder shared by every checkout on this Mac.
#
#   ports.sh claim     setup runs it (.paradev/config.toml), and run.sh when a workspace made earlier has no slot yet
#   ports.sh release   [archive] runs it, before Paradev deletes the worktree
#
# A slot is a folder, $MANUT_PORT_SLOTS/<n>, made with mkdir, which either makes it or fails, so two workspaces made at
# the same moment can never take the same slot without a lock. The folder holds the worktree's path. A slot whose
# worktree is gone, or no longer names that slot, is stale (a workspace removed without its archive step) and is taken
# again. Slot n's block starts at 20000 + 100n: far from every default port (5173, 5207, 5307, 5417, 8787) and below
# macOS's ephemeral range (49152 up), so a block meets neither the main checkout's servers nor a random outgoing port.
# The worktree's own ports are written to .paradev/ports.env (ignored by git), which run.sh reads and a shell can load
# with `set -a; . .paradev/ports.env; set +a`.
#
# The main checkout gets no slot: it keeps the default ports that the README, the desktop's Connected setting and the
# tests' own defaults name. It is told apart by git, whose folder is the common one only in the main checkout.
set -euo pipefail

cd "$(dirname "$0")/.."
here="$(pwd -P)"
store="${MANUT_PORT_SLOTS:-$HOME/.paradev/manut-ai-port-slots}"
env_file=".paradev/ports.env"
# 99 slots, 20100 to 29999; more workspaces than that at once on one Mac is far past what its memory holds.
max_slot=99

# The slot this worktree's ports.env names, or nothing.
own_slot() {
  [[ -f "$env_file" ]] || return 0
  sed -n 's/^MANUT_SLOT=\([0-9][0-9]*\)$/\1/p' "$env_file" | head -n 1
}

# True when slot n's folder names this worktree.
slot_is_mine() {
  [[ -f "$store/$1/worktree" && "$(cat "$store/$1/worktree")" == "$here" ]]
}

# True when slot n is held by nobody: its worktree is gone, or no longer names it in its ports.env. A folder with no
# worktree file is a claim being made this moment, and is left alone.
slot_is_stale() {
  local file="$store/$1/worktree" owner
  [[ -f "$file" ]] || return 1
  owner="$(cat "$file")"
  [[ ! -d "$owner" ]] && return 0
  ! grep -qx "MANUT_SLOT=$1" "$owner/$env_file" 2>/dev/null
}

write_env() {
  local n=$1 base=$((20000 + 100 * $1))
  # Each name is the one the program that uses it already reads: vite.config.ts (desktop), run.sh (web and api), and
  # the two playwright.config.ts files. Desktop browser tests take MANUT_PORT and MANUT_MOCK_PORT and two more ports for
  # each further worker, up to 16 workers, so they sit last in the block with room to +41.
  cat > "$env_file" <<EOF
MANUT_SLOT=$n
MANUT_DESKTOP_PORT=$base
MANUT_API_PORT=$((base + 1))
MANUT_API_INSPECTOR_PORT=$((base + 2))
MANUT_WEB_DEV_PORT=$((base + 3))
MANUT_WEB_PORT=$((base + 4))
MANUT_PORT=$((base + 10))
MANUT_MOCK_PORT=$((base + 11))
EOF
}

claim() {
  if [[ "$(git rev-parse --path-format=absolute --git-dir 2>/dev/null)" == "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" ]]; then
    echo "ports: this is the main checkout (or no git checkout), which keeps the default ports."
    return 0
  fi
  mkdir -p "$store"
  local n
  n="$(own_slot)"
  if [[ -n "$n" ]] && slot_is_mine "$n"; then
    echo "ports: kept slot $n, ports from $((20000 + 100 * n)) (.paradev/ports.env)."
    return 0
  fi
  for ((n = 1; n <= max_slot; n++)); do
    if [[ -d "$store/$n" ]] && slot_is_stale "$n"; then
      rm -rf "${store:?}/$n"
    fi
    if mkdir "$store/$n" 2>/dev/null; then
      printf '%s\n' "$here" > "$store/$n/worktree"
      write_env "$n"
      echo "ports: took slot $n, ports from $((20000 + 100 * n)) (.paradev/ports.env)."
      return 0
    fi
  done
  echo "ports: all $max_slot slots in $store are taken, so this workspace uses the default ports." >&2
  return 0
}

# Never fails: Paradev's archive goes ahead whatever this step says, and a slot left behind is taken again as stale.
release() {
  local n
  n="$(own_slot)"
  if [[ -n "$n" ]] && slot_is_mine "$n"; then
    rm -rf "${store:?}/$n"
    echo "ports: gave back slot $n."
  else
    echo "ports: this workspace held no slot."
  fi
  rm -f "$env_file"
  return 0
}

case "${1:-}" in
  claim) claim ;;
  release) release || true ;;
  *) echo "usage: ports.sh claim|release" >&2; exit 2 ;;
esac
