You are a Claude helper (Sonnet) finishing plan item 108k of Manut AI for the lead (Claude Opus). Read
`.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, and read only what you need
after that.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item108k-web-terminal (branch `feat/web-terminal`, tracking origin).
Run every command from it, with absolute paths or `git -C`; never run git in another folder. This Mac has 18 cores and 64 GB,
so the helper skill's 8 GB limits do not bind. Playwright's Chromium is installed in the user cache; install WebKit from
`apps/web` with `pnpm exec playwright install webkit` if the phone specs need it.

## State

Codex built 108k (`108k-codex.md` beside this brief lists the rules the terminal must keep) without being able to run
Playwright. CI run 46337560579 on its commit 6c66dc0e failed in "Web on phones", Chromium and WebKit alike, only on two tests
of its own new spec `apps/web/e2e/machine-terminal.spec.ts`, retries included, each after about 10 seconds:
- line 52: "fits the phone, sends typing and bounded pastes, and discards scrollback at Close and at page leave"
- line 77: "refuses a program's clipboard sequences and link clicks, then closes when permission is withdrawn"

## Do

1. Run that spec locally the way CI runs the web phone projects, find why each test fails, and fix the cause: the spec when
   the spec is wrong, or `apps/web/src/app/mac/Terminal.tsx`, `apps/web/e2e/machine-terminal.tsx` or
   `packages/machine-client` when the terminal is. Never weaken what a test asserts: the Terminal permission, a passkey at
   each opening, the clipboard sequence (OSC 52) refused, no printed link opened by a click, the paste cap, the scrollback in
   memory only and gone at Close and page leave, the terminal closing when the machine closes it or permission is withdrawn,
   and 44px buttons on a phone.
2. Every web phone spec, the web unit tests, `@manut/machine-client`'s tests and the type check.
3. Commit (`Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), `git fetch origin && git merge --no-edit
   origin/pilot/week-1`, run again what the merge touched, push `feat/web-terminal`, and wait for CI on that exact commit with
   `.claude/skills/lead-merge/scripts/ci-wait.sh feat/web-terminal "$(git rev-parse HEAD)"` (the full SHA). A red job is yours.

Docs: rows at the top of `docs/decisions/108-multi-machine.md` (By "Claude Sonnet, for the lead"); `docs/multi-machine.md`
part 6 if what was built changes. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

Report under 300 words: why each test failed and what you changed, what you could not check, the commands with counts, the
CI run and its result, and what the lead should read closely (the passkey and permission checks, the clipboard refusal).
