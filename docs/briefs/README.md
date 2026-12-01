# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted by another helper keeps its first brief and gains one that says what
changed (what was left, why the first one stopped). Remove an item's briefs once it merges.

Codex helpers run with `.claude/skills/lead-merge/scripts/codex-run.sh`, Claude helpers on another signed-in Claude account
with `claude-run.sh` beside it, each with its brief on standard input.

| Item | Branch | Brief | State (1 Dec 2026, afternoon) |
| --- | --- | --- | --- |
| 153f, the page adopts kept terminals | `feat/daemon-page` | `153f-codex.md`, then `153f-sonnet.md` | Finished by a Claude Sonnet helper, CI green; the lead's review found a blocker (a live shell offered as kept); fixed in train 18 (`train18-opus.md`, a Claude Opus helper merging 153f, 153i and 163j and fixing what the reviews found) |
| 153i, health and the machine | `feat/daemon-health` | `153i-sonnet.md` | Finished by a Claude Sonnet helper, CI green; in train 18 |
| 163j, a terminal in the second window | `feat/terminal-display` | `163j-sonnet.md` | Finished by a Claude Sonnet helper, CI green; in train 18 |
| 108l, the preview window hardened | `feat/preview-hardening` | `108l-sonnet.md` | A Claude Sonnet helper, from 108g's review |
| 180, CI's run time | `ci/faster-runs` | `180-opus.md` | A Claude Opus helper; the owner's pick of the loops to make faster |
