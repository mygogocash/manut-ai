You are a Claude helper (Opus) building plan item 321 of Manut AI: The approved tokens and controls in ui-kit. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-tokens`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item321-redesign-tokens -b feat/redesign-tokens origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: none. Row 321 in `docs/plan.md` and issue #449 are yours.

## The spec

`docs/design/redesign/design-system/tokens.json`, `docs/design/redesign/design-system/README.md`, every `docs/design/redesign/design-system/components/*/README.md` with its `preview.html`, and `docs/design/redesign/flows/states.html` (the control matrix: 17 controls by default, hover, focus, pressed, disabled, loading; the nine state patterns; timing). The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

Bring `packages/ui-kit` to the approved design system, as the base every other redesign item builds on. Tokens: the 51 colour tokens under the CSS variable names `packages/ui-kit` already uses (`--main`, `--side`, `--aui-*`, `--rad-*`), light and dark, each text token at 4.5 to 1 (item 303's test must keep passing; build on it, do not replace it). Controls, as React components with tests, exported from ui-kit and used nowhere new yet: Button (primary, secondary, quiet, danger, icon, send; busy state keeps its width), Field (with the error line), Switch (28px, item 281b's is the base), Chip, Segmented, Tag, Menu, Toast (4s, 8s with Undo, pauses on hover and focus), Banner (info, warn, bad, ok), EmptyState, Skeleton (starts after 0.2s). Each has all six states from the matrix; focus rings on keyboard focus only; motion follows `docs/motion.md` (nothing bounces for approvals, money or errors; reduced motion turns it off).

Reuse what `apps/desktop/src/ui/` already has (Popover, Spinner, IconButton, ConfirmDialog): move or wrap, do not write a second one. Do not restyle any page in this item: the items after it adopt the controls. Add a gallery route or story page in the browser build that shows the matrix, for the lead and the owner to look at.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot your gallery in light and dark and compare each row with `flows/states.html#controls`. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/321-redesign-tokens.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-tokens`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-tokens 449 "[321] The approved tokens and controls in ui-kit" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
