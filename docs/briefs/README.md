# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted on another machine keeps its first brief and adds a second that says what
changed. Remove an item's briefs once it merges.

| Item | Branch | Brief | State (30 Nov 2026, 23:00) |
| --- | --- | --- | --- |
| 163f, the second window | `feat/second-window` | `163f-sonnet.md`, then `163f-sonnet-finish.md` | Six checkpoints by a Sonnet helper on the old Mac; a second Sonnet helper finishing it on the new Mac |
| 153b, the daemon's protocol | `feat/daemon-protocol` | `153b-codex.md`, then `153b-codex-finish.md` | One WIP commit of Codex's work; Codex finishing it on the new Mac |
| 108k, the browser terminal | `feat/web-terminal` | `108k-codex.md`, then `108k-sonnet-fix.md` | Built by Codex; two of its own phone specs failed in CI; a Sonnet helper fixing them |
| 177, the dial's fuzzer | `test/command-fuzzer` | `177-codex.md` | Codex building |
| 178, property tests | `test/property-tests` | `178-codex.md` | Codex building, with fast-check (the owner's yes) |
| 179, dead code | `refactor/dead-code` | `179-codex.md` | Codex building |
