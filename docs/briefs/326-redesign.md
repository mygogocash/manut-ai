You are a Claude helper (Sonnet) building plan item 326 of Manut AI: Settings as one window. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-settings`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item326-redesign-settings -b feat/redesign-settings origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: 321. Row 326 in `docs/plan.md` and issue #454 are yours.

## The spec

`docs/design/redesign/flows/account.md` sections "The Settings window", "How Manut answers", "Appearance, text size and motion", "Updates", "Budget and spending", "Sharing a chat or an artifact", "Agents and tools"; `docs/design/redesign/design-system/components/SettingsWindow/`. The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

Settings opens as one centred window over the app (a dialog that traps focus; Esc, ✕ or a click outside closes; focus returns to the person's name). Left: groups You, Shop or Workspace, App. Right: the page. Every change saves at once with a small "Saved"; a failed save puts the old value back with the reason under the row. Developer pages (Agents, MCP and Skills) sit under an "Under the hood" group. Helpers see only their pages (nothing greyed). No setting is removed or renamed in meaning: this is a move and a restyle. Item 307 (#445) tidies these pages now: build after it.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot each page of the window in light and dark, and the helper's shorter window. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/326-redesign-settings.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-settings`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-settings 454 "[326] Settings as one window" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
