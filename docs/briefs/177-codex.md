You are a Codex helper building plan item 177 of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item177-command-fuzzer (branch `test/command-fuzzer`, from the newest
`pilot/week-1`). Run every command from it. Your sandbox keeps `.git` read-only and cannot start Playwright's browsers: do not
commit, fetch or merge, run no Playwright spec, do not run `pnpm install` or add any dependency, and leave your work
uncommitted. Dependencies are installed; `pnpm` here is `/tmp/manut-bin/pnpm`, first on PATH. This Mac has 18 cores and
64 GB: the helper skill's 8 GB limits do not bind, so run the desktop's whole unit suite whenever useful (about 25 s).

Row 177 in `docs/plan.md` and its section in `docs/backlog-notes.md` (read both whole): Kit's dial, the command reader in
`apps/desktop/src/code/command/` (`readCommand` in `whole.ts`, `classify` in `classify.ts`; tests in
`apps/desktop/src/code/command.test.ts` and `command.hostile.test.ts`), checked by a differential fuzzer: commands generated
at random and from a grammar (quotes, escapes, substitutions, pipes, redirections, here-documents, globs, variables), read by
the reader and by an oracle, and every disagreement that makes a command look safer than it is becomes a failing case. Read
`docs/code-editor.md` where it says how an ask is read and what the security reads fixed, and the rows of items 88 to 92,
112 to 115 and 120 in `docs/plan.md` (`git log --oneline --grep` finds their commits and failing-first tests).

## The one rule

The oracle must never run what it reads. No `eval`, no `bash -c "$cmd"`, no `sh -c`, no `source`, no generated string ever
executed in any form, and no parse step that can run code (command substitution, process substitution, arithmetic with side
effects, prompt expansion). A generated command reaches a shell only as data (an argument to a fixed script), never as code.
Choose the oracle in this item, write down why it cannot execute, and check every flag and expansion you use against the
tool's own manual on this Mac (`man zsh`, `man zshexpn`, `bash --help`). If no oracle can be shown safe, build the grammar
side alone (a generator that knows by construction what each generated command runs) and say so.

## Build

1. A seeded, deterministic generator, grammar-built and random, in a test helper beside the reader. No new dependency.
2. A vitest file that runs a fixed seed's corpus in CI time (under about 10 seconds), comparing the reader's programs, paths
   and verdict with the oracle's or the construction's; a longer run behind an environment variable for a person.
3. Each disagreement that makes a command look safer than it is: first a failing example test with that exact command, then
   the smallest right fix in the reader. A disagreement that only errs toward asking is recorded in the decisions file, not
   fixed.
4. Every existing reader test passes untouched.

## Tests

The fuzzer file, every test under `apps/desktop/src/code/`, the desktop type check. Mutation-check: weaken two rules the
security reads added (for example, a `$(` or backtick check, an option allow-list entry), show the fuzzer finds each, restore
them, and name them.

Docs: a short "Item 177: the fuzzer" section in `docs/code-editor.md`; rows in a new `docs/decisions/177-command-fuzzer.md`
in the form `docs/decisions/README.md` gives (By "Codex, for the lead"). Do not touch `docs/plan.md`, `docs/handoff.md` or
`docs/backlog*.md`.

Before you report: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/code` and
`pnpm --config.verify-deps-before-run=false --filter @manut/desktop typecheck`. Report under 300 words: the oracle and why it
cannot execute; each finding (the command, what the reader said, what is true, fixed or recorded); the mutants; the commands
with counts; and what the lead should read closely.
