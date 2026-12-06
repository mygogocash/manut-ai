You are a Claude helper (Sonnet) building plan item 329 of Manut AI: First run: a link, one question, the chat. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-first-run`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item329-redesign-first-run -b feat/redesign-first-run origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: 324. Row 329 in `docs/plan.md` and issue #457 are yours.

## The spec

`docs/design/redesign/flows/account.md` "Sign up and sign in" and "Name your workspace". The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

First run is: ask for a sign-in link (or code, as item 305 built it), one question (the workspace's name, with what you do and where people write to you as skippable chips), then the first chat with Manut's hello and two starter cards. Build on items 300 (#439) and 305 (#440): general onboarding with no "shop" wording.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot each step and each error state from the flow. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/329-redesign-first-run.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-first-run`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-first-run 457 "[329] First run: a link, one question, the chat" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
