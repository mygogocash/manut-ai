# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted by another helper keeps its first brief and gains one that says what
changed (what was left, why the first one stopped). Remove an item's briefs once it merges.

Codex helpers run with `.claude/skills/lead-merge/scripts/codex-run.sh`, Claude helpers on another signed-in Claude account
with `claude-run.sh` beside it (in train 15), each with its brief on standard input.

| Item | Branch | Brief | State (1 Dec 2026, morning) |
| --- | --- | --- | --- |
| 177, the dial's fuzzer | `test/command-fuzzer` | `177-codex.md` | Codex, then a Claude Opus helper; green and reviewed, in train 15 |
| 153c, screens and modes | `feat/daemon-modes` | `153c-codex.md` | Codex; reviewed, in train 15 |
| 153d, the daemon's process and door | `feat/daemon-door` | `153d-codex.md` | Codex; reviewed, in train 15 |
| 153e, terminals in the daemon | `feat/daemon-terminals` | `153e-codex.md` | Codex, from train 15's head |
| 108j, the local network road | `feat/local-road` | `108j-codex.md`, then `108j-sonnet-continue.md` | Codex ran out of credits, a Claude helper hit its limit; a Claude Sonnet helper on another account finishing it |
| 108g, the preview as pictures | `feat/preview-pictures` | `108g-codex.md`, then `108g-sonnet-continue.md` | The same as 108j |
| 163g, the lane in the second window | `feat/lane-view` | `163g-sonnet.md` | A Claude Sonnet helper on another account, from train 14's head |
| 163j, a terminal in the second window | `feat/terminal-display` | `163j-sonnet.md` | A Claude Sonnet helper on another account, from train 14's head |
