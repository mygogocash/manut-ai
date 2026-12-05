You are a Claude helper (Opus) building plan item 323 of Manut AI: The sidebar: five links, chats, More and the account menu. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-sidebar`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item323-redesign-sidebar -b feat/redesign-sidebar origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: none (takes 321's controls when they land; until then use what the app has; if you merge first, item 324 moves the sidebar onto them). Row 323 in `docs/plan.md` and issue #451 are yours.

## The spec

`docs/design/redesign/flows/chat.md` sections "Rename, pin, share or delete a chat", "Search everything", "Shortcuts, find in chat and the sidebar"; `docs/design/redesign/flows/more.md` "Open More"; `docs/design/redesign/flows/account.md` "Switch workspace" and "The Settings window" step 1; `docs/design/redesign/design-system/components/SidebarRow/` and `CommandMenu/`; screens P3 and P13 in `docs/design/redesign/screens/platform-screens.html`. The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

The sidebar becomes: workspace name (opens the switcher), New chat, Manut, Search, Needs you (with its count), My team, then chats grouped by day, then at the bottom More, Code and the person's name (the account menu: Settings, Language, Help, Sign out). A chat row is a link; hover shows "···" with Rename, Pin, Share…, and Delete… in red after a divider (delete goes through the shared removal approval that exists). A live dot on a chat with a working member; an amber dot when it waits for the person. More opens a menu: Artifacts, Customize, Activity, Automations, Machines. History as a page goes away: ⌘K Search finds chats, members, artifacts and pages (item 302 already searches every word; build on it).

Keep every route and feature that exists reachable; this item moves entries, it removes no feature. Read `apps/desktop/src/sidebar/` and `palette/` first. Items 301, 302, 306 and 307 are open pull requests on the same area: read their diffs (`gh pr diff 438`, 437, 443, 445) and build so that you merge cleanly after them.

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot the sidebar at rest, a row hovered, the row menu, the More menu, the account menu and ⌘K, in light and dark. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/323-redesign-sidebar.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-sidebar`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-sidebar 451 "[323] The sidebar: five links, chats, More and the account menu" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
