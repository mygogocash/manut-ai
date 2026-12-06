You are a Claude helper (Sonnet) building plan item 320 of Manut AI: Manut, not Buddy, in every word a person reads. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-words`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item320-redesign-words -b feat/redesign-words origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: none. Row 320 in `docs/plan.md` and issue #448 are yours.

## The spec

`docs/design/redesign/flows/words.html` (the word list) and the Voice rules in `docs/design/redesign/README.md`. The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

Every string a person reads says **Manut**, never Buddy: the four dictionaries under `apps/desktop/src/i18n/`, the phone app's strings, the web pages' strings, notification texts, and model-facing prompts where the assistant names itself (`packages/agent-prompts`). Manut's own voice has no polite particle in Thai (no ค่ะ, no ครับ); "workspace" is พื้นที่ทำงาน; the placeholder is "ถาม Manut ได้เลย"; the brand stays in Latin letters in every language.

Out of scope, on purpose: identifiers, file names, test ids, storage keys, database columns and wire fields that say `buddy`. About forty pull requests are open on the same files, and a rename of identifiers would conflict with every one. Write that follow-up as a row in your decisions file (320b: identifiers, when the queue is quiet). Update the i18n snapshot the way `.claude/skills/lead-merge/SKILL.md` says, and every test and Playwright spec that asserts a visible "Buddy".

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot Home, a chat and Settings in the browser build and check no "Buddy" is visible. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/320-redesign-words.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-words`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-words 448 "[320] Manut, not Buddy, in every word a person reads" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
