You are a Claude helper (Sonnet) building plan item 153i of Manut AI for the lead (Claude Opus). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item153i-daemon-health (branch `feat/daemon-health`, made from 153e's branch (`feat/daemon-terminals`), not yet merged; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder. This Mac has 18 cores and 64 GB.

Row 153i in `docs/plan.md` (read it whole): health and the machine: the trust probe and `health` in `hello-ack`, the
degraded card, `machine_status`'s helper field, 108a's consent line, the notify rules once for each request id, and 108's
update rule left as it is.

Design: `docs/terminal-daemon.md` ("Health" and "What Paradev's trustd lesson means here", "How it fits item 108a's hidden
machine", "Safety rules", and "What 153b built" to "What 153e built"); `docs/multi-machine.md` part 1 for `machine_status`;
the daemon's code in `apps/desktop/src-tauri/src/term_daemon/`.

## The rules

- Everything stays behind the daemon's switch, which is off: with it off nothing a person sees today changes.
- S9: no health result, version mismatch or degraded state ends a session; the degraded card offers a restart only as a
  press that names the count (`docs/terminal-daemon.md`, S9).
- A notification is sent once for each request id, never twice for one.
- S12: the page gets no path, key, frame or descriptor of the daemon; the health it shows is a read-only status.

## Finish

Unit tests beside what you change; the browser specs that assert what you change (`grep -rl` in `apps/desktop/e2e`), from
`apps/desktop` with `MANUT_E2E_WORKERS=4 pnpm exec playwright test <files>`; the desktop unit suite and the type check; the
whole `cargo test --locked` once if you touch Rust (`CARGO_TARGET_DIR=$HOME/Library/Caches/manut-ai-cargo-target-153i`,
`CARGO_BUILD_JOBS=8`). Words in all four dictionaries, English first, in the area file named after the key's prefix
(`apps/desktop/src/i18n/README.md`). Mutation-check the rules above and name the mutants.

Commit (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5
<noreply@anthropic.com>`), `git fetch origin && git merge --no-edit origin/pilot/week-1`, run `pnpm install
--frozen-lockfile --offline` if the lockfile changed, run again what the merge touched, push with `git push -u origin
feat/daemon-health`, and wait for CI on that exact commit: `.claude/skills/lead-merge/scripts/ci-wait.sh feat/daemon-health "$(git rev-parse
HEAD)"` (the full SHA; exit 0 only when green; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is
yours. Never push to `main` or `pilot/week-1`, never merge into them, never force; never open the app's window or trigger a
macOS permission prompt.

Docs: what 153i built in the design document named above; rows in a new `docs/decisions/153i-daemon-health.md` (By "Claude
Sonnet, for the lead"). Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: what a person would see; what you built (files); how each rule is enforced and its test; the
mutants; the commands with counts; the CI run and its result; and what the lead should read closely.
