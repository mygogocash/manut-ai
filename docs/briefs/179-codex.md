You are a Codex helper building plan item 179 of Manut AI for the lead (Claude Opus), who reviews and commits your work.
Read `.claude/skills/helper/SKILL.md` (standing rules) and `CLAUDE.md` first. Read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item179-dead-code (branch `refactor/dead-code`, from the newest
`pilot/week-1`). Run every command from it. Your sandbox keeps `.git` read-only and cannot start Playwright's browsers: do not
commit, fetch or merge, run no Playwright spec, and leave your work uncommitted. Dependencies are installed; `pnpm` here is
`/tmp/manut-bin/pnpm`, first on PATH. You may run `pnpm dlx knip` and `pnpm dlx jscpd` (pnpm's cache and store are writable
for this run), but add no dependency to any `package.json` and do not change `pnpm-lock.yaml`. This Mac has 18 cores and
64 GB: run whole suites whenever useful.

Row 179 in `docs/plan.md` and its section in `docs/backlog-notes.md` (read both whole): dead code and duplicates. Give knip the
app's real entry points, then remove what it and the duplication scan find, about 2 to 4 percent of the code, behaviour
unchanged. Measured on 29 Nov: 11 unused files (mostly entry points knip cannot see), 498 unused exports, 422 unused types,
2.29 percent exact duplication (about 60 percent of it in tests).

## Build

1. A knip configuration at the repository root naming the real entry points, read from knip's own help and documentation
   (never guess an option): each workspace's `src/index.ts`, the apps' Vite entries, the desktop's Playwright mock bridge and
   e2e helpers (`apps/desktop/e2e/`), the API's Worker entries (its wrangler configs), scripts under `.github/scripts` and
   `.claude/skills/*/scripts`, and test files. Run it until its false positives are gone.
2. Remove what is truly unused: files, exports (often only the `export` keyword), types. Unused dependencies knip names are
   the owner's: list them in your report and leave them.
3. Duplicates: only exact duplicates in source, not tests, that have one obvious home (the desktop's `src/lib/`, as item 125a
   did). Leave duplication in tests.
4. Never remove anything reached by name from elsewhere: Tauri commands, `window` hooks the e2e specs call, i18n keys, CSS
   classes, anything `apps/desktop/e2e` or `apps/web/e2e` reads, anything under `apps/desktop/src-tauri` (Rust is not in this
   item), and exports of `packages/*` that another workspace imports. Grep for each name as a string before removing it.
5. Behaviour unchanged, in the merge classifier's sense (`.github/scripts/merge-risk.mjs`, the `Risk: refactor` rule): no
   dictionary, stylesheet, e2e spec, tauri capability, entitlement, plist or tauri config touched; no test file deleted unless
   it only tested code that was removed, and then say which; the test count does not fall otherwise.

## Tests

`pnpm --config.verify-deps-before-run=false test` (every package's tests), `pnpm --config.verify-deps-before-run=false
typecheck` and `pnpm --config.verify-deps-before-run=false lint` (its four errors in
`apps/desktop/src/code/useLaneFolder.test.ts` are older than this item; add none). Record before and after: knip's counts,
jscpd's percentage, lines removed.

Docs: rows in a new `docs/decisions/179-dead-code.md` in the form `docs/decisions/README.md` gives (By "Codex, for the lead").
Do not touch `docs/plan.md`, `docs/handoff.md` or `docs/backlog*.md`.

Report under 300 words: the knip configuration and why each entry point; before and after counts; what you removed by kind;
what you left and why (dependencies, names reached as strings); the commands with counts; and what the lead should read
closely.
