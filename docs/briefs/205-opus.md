You are a Claude helper (Opus) building plan item 205 of Manut AI for the lead (Claude Opus): secret masking in the desktop's Rust core. The owner, 2 Dec 2026, agreed to move the parts that guard secrets into the trusted core. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item205-mask-in-rust (branch `fix/mask-in-rust`, made from `alpha`; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. `alpha` is the one working branch, and your item merges through its own pull request into it.

Row 205 in `docs/plan.md` is your spec (issue #166). Today `packages/mask-secrets` (404 lines of TypeScript) masks secrets, and the desktop's page applies it after a file's contents have already crossed into the page (`apps/desktop/src/code/fileRead.ts`, `LaneFiles.tsx`, `lib/secrets.ts`); the API uses the same package on Cloudflare Workers.

1. Port the masking to Rust in the desktop's core (`apps/desktop/src-tauri`), with exactly the TypeScript version's behaviour. Reuse first: if a Rust crate with fitting secret patterns and a permissive licence exists in the registry copy on this machine, say whether lifting it is better than a port, and credit anything lifted in `README.md`.
2. Apply it in the core where file contents leave for the page (the commands `fileRead.ts` and `LaneFiles.tsx` call), so a raw secret never enters the page; then the page stops masking those, and the API keeps the TypeScript package. For terminal output, do not change the stream in this item: say in the decisions file whether masking it in the terminal daemon is safe (escape sequences, chunks split mid-secret, speed) and what it would take.
3. One behaviour for both: a Rust test runs every case in `packages/mask-secrets/test/secrets.cases.json` and expects what the TypeScript tests expect. Item 203 may change how that file holds its values (no secret-shaped literal in the source); merge `origin/alpha` at the end and follow whatever form it has then.

Never print, log or copy a secret-shaped value, not even in your report.

## Tests

The shared cases in Rust and TypeScript; a test that a file read through the core reaches the page masked, which fails without the change; mutation-check the port (a pattern dropped, a mask that keeps the secret's end) and name the mutants. Run the whole Rust suite with `CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-110 CARGO_BUILD_JOBS=8 cargo test --locked -- --skip keychain`, the desktop unit suite, the mask-secrets package's tests and the type check (`pnpm --config.verify-deps-before-run=false typecheck`). Never start the app.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/205-mask-in-rust.md` (By "Claude Opus, for the lead"), then `git fetch origin && git merge --no-edit origin/alpha`, push with `git push -u origin fix/mask-in-rust`, open your pull request with `.claude/skills/lead-merge/scripts/open-pr.sh fix/mask-in-rust 166 "205: secret masking in the desktop's Rust core" <body file>` (it opens a draft into alpha through REST, adds `Closes #166` and asks CodeRabbit; end the body file with a line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/mask-in-rust "$(git rev-parse HEAD)"` (the full SHA). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main` or `alpha`, never merge, never mark your pull request ready, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 300 words): what moved into Rust, where it now masks, the terminal finding, the tests and mutants, the commands with counts, the pull request's number, the CI run, and what the lead should read closely.
