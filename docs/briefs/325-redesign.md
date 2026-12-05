You are a Claude helper (Opus) building plan item 325 of Manut AI: The canvas beside the chat, for drafts and jobs. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-canvas`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item325-redesign-canvas -b feat/redesign-canvas origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: 324, and items 238f and 238g (Stop and Do it again; if they are not in alpha when you start, stop and report instead of building a second copy). Row 325 in `docs/plan.md` and issue #453 are yours.

## The spec

`docs/design/redesign/flows/team.md` "Watch a job" and "Stop, do it again, something was wrong, replay"; `docs/design/redesign/flows/chat.md` "Read and use an answer"; `docs/design/redesign/design-system/components/Canvas/`. The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

There is no standing right panel. A draft card in an answer opens the draft in a canvas beside the chat; a member's job opens as a canvas with its steps (done, current, later), Stop, and after it ends Do it again, Something was wrong and Replay. The divider drags, 320px minimum each side; Esc closes and returns focus. Posting or sending from the canvas opens the approval that exists; it never sends directly. Build on items 238f, 238g and the jobs code in `apps/desktop/src/jobs/`.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot a job at each state from the flow, and a draft open beside its chat. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/325-redesign-canvas.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-canvas`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-canvas 453 "[325] The canvas beside the chat, for drafts and jobs" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
