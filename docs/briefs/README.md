# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted by another helper keeps its first brief and gains one that says what
changed (what was left, why the first one stopped). Remove an item's briefs once it merges.

Helpers run on another signed-in Claude account (Codex was retired by the owner on 1 Dec; a brief named `-codex` is history)
with `claude-run.sh` beside it, each with its brief on standard input.

| Item | Branch | Brief | State (2 Dec 2026, morning) |
| --- | --- | --- | --- |
| 99d | `fix/keys-review-2` | [99d-sonnet.md](99d-sonnet.md) | Sonnet on sub2, started 13:30 UTC |
| 109b | `fix/hooks-review-2` | [109b-opus.md](109b-opus.md) | Opus on sub2, started 13:30 UTC |
| 110a | `fix/sims-review` | [110a-opus.md](110a-opus.md), then [110a-opus-followup.md](110a-opus-followup.md) (item 110's ETXTBSY test flake, given when the first run reports) | Opus on sub4, started 09:55 UTC |
| The lead's routine: one pull request per ticket (the owner, 2 Dec) | `chore/one-pr-per-ticket` | [one-pr-per-ticket-opus.md](one-pr-per-ticket-opus.md) | Opus on sub4, started 10:07 UTC |
