---
name: stacked-items
description: Building plan items whose branches stack on unmerged pull requests, and handing each to the merge queue only when its bases have merged - launch a helper on a stack, hold the pull request outside the queue, run the heartbeat, tell when everything is done. Use when an orchestrator runs several dependent items at once and never merges itself.
---

# Stacked items

For an orchestrator (a session that builds many items but does not merge: the merge lead does) running items that depend
on each other. Item B needs item A's code, A's pull request is open and unmerged, so B's branch is made from `alpha` with
A's branch merged in. This skill is how to start such a helper, keep B out of the merge queue until A has merged, and
know when the whole set is finished. It sits on top of `lead-merge` (`start-item.sh`, `claude-run.sh`, `open-pr.sh`,
`ci-wait.sh`) and the `helper` skill; read both first. Scripts are in `scripts/` beside this file, and they take their
paths from their own place, from `LEAD_STATE` (the state folder, `/tmp/lead-cc` by default, which `claude-run.sh` also
needs) and from `MANUT_REPO`. Written for macOS's bash 3.2: no associative arrays, no `case` pattern inside `$( ... )`.

## The files they share (`$LEAD_STATE`)

| File | What it holds |
| --- | --- |
| `mine.txt` | The orchestrator's pull request numbers, one a line (add each when its helper opens it). |
| `mine-worktrees.txt` | The folder names (or paths) of the worktrees whose helpers it started, one a line. |
| `pending-stacks.txt` | `<base>,<base>\|<cr-wait line>`: a finished stacked pull request waiting for its bases (numbers). |
| `cr-wait.txt` | The merge lead's list of finished pull requests (`<worktree>:<pr>:<item>:<title>`); `cr-sweep.sh` takes it from there. |
| `merge-held.txt`, `merge-queue.txt` | The merge queue's own files, read only. |
| `claude/<name>.json` | A helper's report, left by `claude-run.sh` (the name is `item<id>`). |

## The scripts

- `launch-helper.sh --item 341c --name phone-cloud --branch feat/phone-cloud --part <brief> --account <claude config dir>
  --model sonnet --title "[341c] ..." --base feat/phone-api --base feat/mobile-shell`: makes the worktree, merges each
  base branch (`origin/<base>`, so each must be pushed), writes the brief (the item's own `--part`, then
  `templates/stacked-common.md`; `templates/part-example.md` shows what a part holds) and starts the helper detached. When
  a base's merge conflicts, the merge is aborted so the worktree is clean, and the brief gets a "The merges" section naming
  the conflicted files, so the helper resolves them knowing what they are.
- `pending-stacks.sh`: moves a `pending-stacks.txt` line into `cr-wait.txt` once every base pull request shows MERGED (a
  failed read keeps it waiting). Run by the heartbeat every 5 minutes; safe to run by hand.
- `heartbeat.sh [minutes]`: waits up to N minutes (default 30), ends early when one of the orchestrator's pull requests
  becomes held, then prints the holds, the state of each pull request, the helpers by account and the queue's head.
- `done-check.sh`: prints DONE (exit 0) only when every pull request in `mine.txt` is merged, nothing is pending and no
  helper runs in a listed worktree (resumed ones count); otherwise what is left. Check on every wake.
- `watch-any.sh <pid>:<name> ...`: waits until any helper ends, then prints each ended one's report (the session id too,
  for an error).

## Rules learned

- **Held entries are the merge lead's to fix.** When the queue holds one of your pull requests, send the merge lead a
  diagnosis (what the red job says, what you think is wrong). Never start a second fixer on the same branch: two helpers
  pushing one branch undo each other.
- **A stacked pull request waits outside the queue.** It carries its bases' commits, so CI would test commits that are
  not on `alpha`. Put it in `pending-stacks.txt` (not `cr-wait.txt`) with its base numbers; `pending-stacks.sh` moves it.
- **Tell the merge lead each chain pull request**, as soon as it exists, so it can move it up the queue as its bases
  merge (an A to B to C chain waits for each in turn).
- **A usage-limited helper is resumed in its own session**, not replaced: after the reset, `lead-merge/scripts/claude-resume.sh
  <worktree> <prompt file> <name> <config dir> <session id> [model]`, with the session id `watch-any.sh` printed. It keeps
  what it learned. Pushed work is kept either way.
- Pick the account and model by the work (`lead-merge`'s table): Opus for unsettled design or a safety rule, Sonnet for a
  clear plan. Spread helpers over the accounts.
- You do not merge. A finished helper's pull request goes to `cr-wait.txt` (or `pending-stacks.txt` while it has bases).

## Tests

`node --test .claude/skills/stacked-items/scripts/stacked-items.test.mjs`: against a temporary state folder, a local
bare repository and stand-ins for `gh`, `sleep`, `claude` and the lead-merge scripts; the root `pnpm test` runs it.
