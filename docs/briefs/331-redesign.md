You are a Claude helper (Sonnet) building plan item 331 of Manut AI: Web link pages as single cards. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-web-links`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item331-redesign-web-links -b feat/redesign-web-links origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: none. Row 331 in `docs/plan.md` and issue #459 are yours.

## The spec

`docs/design/redesign/flows/weblinks.md` sections "Join link", "Approve from a link", "Confirm a delete from a link", "A payment's receipt page", "Open in the web app". The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

The pages a link from an email or LINE opens (join, approve, delete, paid or receipt, open in the app) each become one centred card with one job: the Manut mark, one heading, the facts, one primary button, and a page per ending (expired, already used, cancelled, wrong account, checking). One message for "does not exist" and "not allowed", so nothing leaks. The approve page keeps the same single settlement through `packages/approval-core`; a link carries no power of its own. Find the pages under `apps/web` (and the API's HTML if any); restyle and complete their states, change no rule.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot every page and ending at 390px and 1280px, light and dark. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/331-redesign-web-links.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-web-links`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-web-links 459 "[331] Web link pages as single cards" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
