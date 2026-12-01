# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted by another helper keeps its first brief and gains one that says what
changed (what was left, why the first one stopped). Remove an item's briefs once it merges.

Helpers run on another signed-in Claude account (Codex was retired by the owner on 1 Dec; a brief named `-codex` is history)
with `claude-run.sh` beside it, each with its brief on standard input.

| Item | Branch | Brief | State (1 Dec 2026, evening) |
| --- | --- | --- | --- |
| 108m, three network points the reviews left | `feat/network-hardening` | `108m-opus.md` | A Claude Opus helper on `sub2` |
| 153m, the daemon's open under load | `fix/daemon-tombstones` | `153m-opus.md` | A Claude Opus helper, queued for the first free account |
| 163o, the second window's review follow-ups | `feat/window-review-fixes` | `163o-sonnet.md` | A Claude Sonnet helper on `sub2` |
| 153l, the daemon's startup under load | `fix/daemon-startup` | `153l-opus.md` | A Claude Opus helper on `sub4` |
