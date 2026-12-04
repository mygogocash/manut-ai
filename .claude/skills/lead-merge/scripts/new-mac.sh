#!/bin/bash
# Sets up a Mac to run Manut AI's lead and helpers, as the Mac Studio did until 4 Dec 2026, when the owner moved the
# whole operation to the MacBook Pro ("Move everything to the MacBook Pro"). Safe to run again: each step checks before
# it makes anything, and nothing here reads, prints or writes a secret. What needs a person (signing in to GitHub, to
# each Claude account, to Cloudflare) it lists at the end; docs/moving-to-another-mac.md walks through it.
#
# Usage: bash new-mac.sh          (from anywhere; it clones the repository if this Mac has none)
#
# Layout, the same as the Mac Studio's, so every script and brief path holds:
#   ~/Developer/manut-ai                 the clone that holds the worktrees
#   ~/.t3/worktrees/manut-ai/lead        the lead's worktree, on alpha
#   ~/.t3/worktrees/manut-ai/<item>      one worktree per item in flight, on its own branch
#   ~/.claude-<account>                  one Claude config folder per helper account, projects shared
#   /tmp/lead-cc                         briefs, merge messages, and helpers' reports (/tmp/lead-cc/claude); a reboot clears
#                                        it, so nothing kept there is the only copy (the scripts live in this skill)
set -u
REPO=mygogocash/manut-ai
CLONE=$HOME/Developer/manut-ai
WT=$HOME/.t3/worktrees/manut-ai
LEAD=$WT/lead
ACCOUNTS=${ACCOUNTS:-"sub2 sub20 sub5"}
missing=()
say() { printf '%s\n' "$*"; }
have() { command -v "$1" > /dev/null 2>&1; }

say "1. Tools"
have brew || missing+=("Homebrew: https://brew.sh (then open a new Terminal)")
have git || missing+=("git: xcode-select --install")
have gh || missing+=("GitHub CLI: brew install gh")
if have node; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" -ge 26 ] || missing+=("Node 26 or later (this Mac has $(node --version)): brew upgrade node")
else missing+=("Node 26 or later: brew install node"); fi
if have pnpm; then
  [ "$(pnpm --version)" = "12.23.0" ] || say "   note: pnpm $(pnpm --version) here; the repository asks for 12.23.0 (package.json's packageManager)"
else missing+=("pnpm 12.23.0: brew install pnpm"); fi
have cargo || missing+=("Rust: brew install rustup && rustup-init -y (then open a new Terminal)")
xcode-select -p > /dev/null 2>&1 || missing+=("Xcode's command line tools: xcode-select --install (the full Xcode from the App Store for the iPhone app)")
have claude || missing+=("Claude Code: install Paradev and sign in once (on the Mac Studio, Paradev's ~/.paradev/bin/claude was the one on PATH)")
have python3 || missing+=("Python 3: xcode-select --install")
if [ ${#missing[@]} -gt 0 ]; then
  say "   Missing, install these and run this script again:"; for m in "${missing[@]}"; do say "   - $m"; done; exit 1
fi
say "   all present: node $(node --version), pnpm $(pnpm --version), $(cargo --version | cut -d' ' -f1-2), gh, claude"

say "2. GitHub"
if ! gh auth status > /dev/null 2>&1; then say "   Sign in first: gh auth login (GitHub.com, HTTPS, the browser), then run this again."; exit 1; fi
say "   signed in"

say "3. The clone and the lead's worktree"
if [ ! -d "$CLONE/.git" ]; then mkdir -p "$(dirname "$CLONE")" && gh repo clone "$REPO" "$CLONE" || exit 1; fi
git -C "$CLONE" fetch -q origin || exit 1
mkdir -p "$WT"
if [ ! -d "$LEAD" ]; then
  git -C "$CLONE" show-ref -q --verify refs/heads/alpha || git -C "$CLONE" branch -q --track alpha origin/alpha
  git -C "$CLONE" worktree add -q "$LEAD" alpha || exit 1
fi
git -C "$LEAD" pull -q --ff-only origin alpha
( cd "$LEAD" && pnpm install --frozen-lockfile > /tmp/new-mac-install.log 2>&1 ) || { say "   pnpm install failed: /tmp/new-mac-install.log"; exit 1; }
say "   $LEAD on alpha at $(git -C "$LEAD" rev-parse --short HEAD), dependencies installed"

say "4. One worktree per item in flight (each open pull request into alpha from a branch of this repository)"
gh api "repos/$REPO/pulls?state=open&base=alpha&per_page=100" \
  --jq '.[] | select(.head.repo.full_name == "'"$REPO"'") | "\(.number) \(.head.ref)"' |
while read -r num branch; do
  case "$branch" in dependabot/*) continue;; esac
  dir="$WT/pr$num-$(printf '%s' "$branch" | tr '/' '-')"
  existing=$(git -C "$CLONE" worktree list --porcelain | awk -v b="refs/heads/$branch" '$1=="worktree"{w=$2} $1=="branch" && $2==b {print w}')
  if [ -n "$existing" ]; then say "   #$num $branch: already at $existing"; continue; fi
  if git -C "$CLONE" show-ref -q --verify "refs/heads/$branch"; then git -C "$CLONE" worktree add -q "$dir" "$branch"
  else git -C "$CLONE" worktree add -q --track -b "$branch" "$dir" "origin/$branch"; fi || { say "   #$num $branch: could not make its worktree"; continue; }
  ( cd "$dir" && pnpm install --frozen-lockfile > /dev/null 2>&1 ) && say "   #$num $branch: $dir" || say "   #$num $branch: $dir (pnpm install failed; run it there)"
done

say "5. Claude accounts for helpers ($ACCOUNTS), each sharing ~/.claude/projects so a session moves between them"
mkdir -p "$HOME/.claude/projects"
for a in $ACCOUNTS; do
  d=$HOME/.claude-$a; mkdir -p "$d"; [ -e "$d/projects" ] || ln -s "$HOME/.claude/projects" "$d/projects"
  if CLAUDE_CONFIG_DIR=$d claude auth status 2>/dev/null | grep -q '"loggedIn": *true'; then say "   $a: signed in"
  else say "   $a: sign in with: cd $CLONE && CLAUDE_CONFIG_DIR=$d claude   (then /login, trust the folder, /exit)"; fi
done

say "6. The lead's working folder"
mkdir -p -m 700 /tmp/lead-cc/claude && chmod 700 /tmp/lead-cc /tmp/lead-cc/claude
say "   /tmp/lead-cc ready; the lead's scripts are in $LEAD/.claude/skills/lead-merge/scripts"

say ""
say "Left for you (docs/moving-to-another-mac.md says each in full):"
say "  - Cloudflare, for dev deploys: cd $LEAD/apps/api && ./node_modules/.bin/wrangler login"
say "  - the helper accounts above that are not signed in"
say "  - then start the lead: cd $LEAD && claude   and give it the first message in docs/moving-to-another-mac.md"
