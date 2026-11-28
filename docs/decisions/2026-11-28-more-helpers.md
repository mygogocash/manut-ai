# Helpers on the owner's other plans (the owner, 28 Nov 2026)

The owner said "you can spawn sub agent and maximize chatgpt sol model", then "I also have Antigravity, can we maximize
it as well". The account's Claude limit had stopped every helper five times in a day.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 28 Nov 2026 | Besides Claude subagents, the lead runs helpers through Codex (`/opt/homebrew/bin/codex exec`, `gpt-6.1-sol` at `xhigh` on the owner's ChatGPT plan) and Antigravity (`~/.local/bin/agy --print`, `gemini-4-hydrogen-xhigh`), each in its own item worktree, on the clear rows; design and safety work stays on Claude Opus | Work goes on while the Claude limit is spent; the owner pays for both plans already | Owner (the ask), Claude (how) | Stop launching them |
| 28 Nov 2026 | Each runs sandboxed and committing only: Codex in its `workspace-write` sandbox with the network on and writable only in the worktree, the clone's git folder and the cargo folders; Antigravity with `--sandbox` (the rest of the home folder unreadable) and the same folders added, in its default mode (`--mode auto` is not offered on the owner's account). Neither pushes; the lead reviews, pushes, waits for CI and merges as for any item. The real binaries are used, not Paradev's wrappers, which start agents in their skip-asks modes | Neither tool reads `.claude/settings.json`'s deny rules, so the sandbox and the lead's push keep them off `main`, deploys and secrets; a smoke test checked tests, a localhost listen, file writes and git in each before any item | Claude | Widen a sandbox only for a need a smoke test shows |
