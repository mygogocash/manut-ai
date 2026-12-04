You are a Claude helper (Opus) building plan item 324 of Manut AI: The chat column and the full box. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-chat`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item324-redesign-chat -b feat/redesign-chat origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: 323 and 321 (use 321's controls; you also move the sidebar that 323 built onto them if 323 merged before 321). Row 324 in `docs/plan.md` and issue #452 are yours.

## The spec

`docs/design/redesign/flows/chat.md` (all of it), `docs/design/redesign/design-system/components/Composer/`, `Message/`, and `docs/design/redesign/screens/chat-first-redesign.html`. The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

The chat is one centred column (720px at most) with the full box: + (Files, Folder, Teammate @, Skills $, Actions /), the "Asks first" chip, the model and effort picker, the mic, and Send that becomes Stop while a member works. Answers are plain text with no bubble; the person's message is a soft bubble on the right. A face shows only when a member says something: on the empty greeting, while working, and when a teammate steps in. The Chat / Make with Kit strip sits above the new-chat box. Starter cards under the greeting. Queued messages, drafts kept per chat, attach by drop and paste, the action row under an answer (copy, redo, cost). Item 306 (#443) and 301 (#438) are open on this area: read them and build on them.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot every step of "Start a new chat" and "Write and send a message". Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/324-redesign-chat.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-chat`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-chat 452 "[324] The chat column and the full box" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
