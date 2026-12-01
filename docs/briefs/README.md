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
| 163p, the second window's remaining review points | `feat/window-review-points` | `163p-sonnet.md` | A Claude Sonnet helper on `sub4` |
| 108n, 108m's probe test isolated | `fix/probe-test` | `108n-sonnet.md` | A Claude Sonnet helper, queued for the next free account |
| 163m, the second window's lifecycle | `feat/window-lifecycle` | `163m-opus.md` | A Claude Opus helper on `sub2` |
