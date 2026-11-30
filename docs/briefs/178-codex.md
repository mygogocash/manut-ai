You are a Codex helper building plan item 178 of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item178-property-tests (branch `test/property-tests`, from the newest
`pilot/week-1`). Run every command from it. Your sandbox keeps `.git` read-only and cannot start Playwright's browsers: do not
commit, fetch or merge, run no Playwright spec, and leave your work uncommitted. Dependencies are installed. This Mac has 18
cores and 64 GB: run whole suites whenever useful.

Row 178 in `docs/plan.md` and its section in `docs/backlog-notes.md` (read both whole): property tests for the fixes of the
security reads and of the `fix/` branches, each failing-first example test turned into a property.

The owner allowed fast-check as a dev dependency on 30 Nov 2026. Add it only to the workspaces whose tests use it, as a
devDependency at its newest stable version (read it with `pnpm view fast-check version`), written exactly as the other
devDependencies beside it are (they pin exact versions, for example `"vitest": "5.1.1"`). `pnpm add -D` run in that
workspace updates the lockfile; pnpm's store and cache are writable for this run. If pnpm's supply-chain policy refuses it,
stop and say what it said: never override a policy. No other new dependency, and nothing the apps ship imports it.

## Build

1. Find the examples: the failing-first tests of the security reads (items 41, 42, 86 to 92, 112 to 120 and 141; their rows
   in `docs/plan.md`, and `git log --oneline --grep`) and of the `fix/` branches (`git log --oneline --merges` and the branch
   names in merge messages). List each with the property it stands for.
2. Turn them into properties, starting where the notes say: `packages/mask-secrets` (no secret survives masking, for any
   string), `packages/member-grants` (no grant widens), `packages/approval-core` (an approval settles once, whatever the
   order of events). Leave Kit's dial reader (`apps/desktop/src/code/command/`) to item 177, which another helper is
   building at the same time. Rust's `move_project.rs` path rules only with hand-written generators (no new crate), and only
   if time allows: Rust is installed (cargo 1.100.1), and `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target` is
   writable for you.
3. Seeded and fast: each property file runs in a few seconds in CI, prints its seed when it fails so a person can replay it,
   and has a bigger run behind an environment variable.
4. A property that finds a real bug: first a failing example test with the shrunk case, then the smallest right fix; name
   each in the report and in the decisions file. Every existing test passes untouched.

## Tests

Every test file you add or touch, each touched workspace's whole suite, and `pnpm --config.verify-deps-before-run=false
typecheck`. Mutation-check two properties: put back the bug a security read fixed, show the property catches it, restore it,
and name both.

Docs: rows in a new `docs/decisions/178-property-tests.md` in the form `docs/decisions/README.md` gives (By "Codex, for the
lead"), including fast-check's version and where it was added. Do not touch `docs/plan.md`, `docs/handoff.md` or
`docs/backlog*.md`.

Report under 300 words: the examples found and the property each became; fast-check's version and where; any real bug found
and fixed; the mutants; the commands with counts; and what the lead should read closely.
