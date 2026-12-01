# Briefs for items in flight

The lead's briefs for the items being built now. Each names its worktree on the Mac that runs it
(`~/.t3/worktrees/manut-ai/cc-item…`): on another machine, make your own worktree from the item's branch and read the rest as
the spec. The item's row in `docs/plan.md` and the design section the brief names stay the source of truth; a brief only adds
the lead's calls for that item. An item restarted by another helper keeps its first brief, and the new helper is told what
changed (what was left, why the first one stopped). Remove an item's briefs once it merges.

| Item | Branch | Brief | State (30 Nov 2026, midnight) |
| --- | --- | --- | --- |
| 163f, the second window | `feat/second-window` | `163f-sonnet.md`, then `163f-sonnet-finish.md` | Six checkpoints by a Sonnet helper on the old Mac; a second Sonnet helper finishing it on the new Mac |
| 177, the dial's fuzzer | `test/command-fuzzer` | `177-codex.md` | Codex built most of it, then OpenAI's filter stopped it as possible attack tooling; a Claude Opus helper finishing it from its uncommitted work |
| 108j, the local network road | `feat/local-road` | `108j-codex.md` | Codex started it and its account ran out of credits; a Claude Sonnet helper finishing it from its uncommitted work |
| 108g, the preview as pictures | `feat/preview-pictures` | `108g-codex.md` | Codex started it and its account ran out of credits; a Claude Sonnet helper finishing it from its uncommitted work |
| 153c, screens and modes | `feat/daemon-modes` | `153c-codex.md` | Codex building, from train 13's head; Paradev's files it lifts are copied read-only to `/tmp/lead-cc/paradev-3b7eb11e/` on the new Mac |
| 153d, the daemon's process and door | `feat/daemon-door` | `153d-codex.md` | Codex building, from train 13's head |
