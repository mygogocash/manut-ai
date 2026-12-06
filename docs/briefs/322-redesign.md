You are a Claude helper (Opus) building plan item 322 of Manut AI: Faces from the logo, with a look editor. It is one part of the chat-first redesign the owner approved on 4 Dec 2026 ("ok good let's continue implement"). Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then `docs/design/redesign/README.md`, then only what you need.

Branch `feat/redesign-faces`, made from `alpha`, in a worktree of your own. If you were not handed one, make it: `git -C ~/Developer/manut-ai fetch -q origin && git -C ~/Developer/manut-ai worktree add ~/.t3/worktrees/manut-ai/cc-item322-redesign-faces -b feat/redesign-faces origin/alpha`, then `pnpm install --frozen-lockfile --prefer-offline` there. Run every command from your worktree; never run git in another folder, and never touch another worktree.

Depends on: none. Row 322 in `docs/plan.md` and issue #450 are yours.

## The spec

`docs/design/redesign/design-system/components/Face/` (README and preview), `docs/design/redesign/design-system/assets/Family/`, `docs/design/redesign/flows/team.md` section "Change a member's look and name", and `docs/design/redesign/flows/src/faces.js` (the generator the designs use: `fam()` and FACES). The `.md` files are the flows' text; the `.html` beside each is the drawn version, with a screen for every step and state. Look at the drawings: `node docs/design/redesign/shot.mjs flows/<page>.html <section id> /tmp/<name>.png`, then open the picture. Where the spec and the code disagree about what a feature does, the code's behaviour wins and the spec's look wins; say so in your report.

## What to build

A member's and a person's face is the Manut logo's own silhouette (`apps/desktop/src/assets/manut-mark.svg`, unchanged) in a colour pair with one role accessory, drawn as inline SVG. A new package `packages/faces` (no dependencies): `face(member, state, size)` returns the SVG, with the states idle, work, ask, done, join and paused as the generator in `flows/src/faces.js` draws them (lift it; it is ours). `apps/desktop/src/ui/face.ts` and `face.css` are today's faces: read them first and replace them through one component so every caller changes at once. Motion per `docs/motion.md`: only "work" loops; done and join play once in 0.6s; ask is a still raised hand; paused has closed eyes. A "Faces move" switch on Settings (Appearance or Look, where item 303 put text size), off and disabled with its reason when the system's Reduce Motion is on.

The look editor (team flow "Change a member's look and name"): colour swatches from a fixed set that passes contrast in both themes, accessory, name; Save and Cancel; unsaved changes ask once. Manut's own face cannot be changed. The phone app uses the same package (item 330 adopts it; do not touch `apps/phone` here beyond making the package importable).

Every state the flow names for your screens is part of the item: empty, loading, error, offline, no permission, partial, success, with the words the flow gives (English and Thai; Japanese, Korean and Chinese get the English meaning translated, as the dictionaries do today). Keyboard and screen-reader behaviour as the flow's last block says.

## Rules that do not bend

Approvals settle once, through `packages/approval-core`; never add a second way to send, post, pay or delete. Money is integer satang. No secret in source, logs, tests or a URL. No new UI library: React 19, `packages/ui-kit`, our own SVG icons. The brand mark is used unchanged. Do not skip, disable or weaken a test to get green.

## Tests and looking

Tests beside everything you add or change; the Playwright specs that assert what you moved, updated and run. Screenshot all six states at 18, 34 and 56px in light and dark, and the editor. Say in your report what you saw and what you changed because of it.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`). Decisions you made in a new `docs/decisions/322-redesign-faces.md`. Then `git fetch origin && git merge --no-edit origin/alpha`, run your checks again, `git push -u origin feat/redesign-faces`, and open the pull request from your worktree: `.claude/skills/lead-merge/scripts/open-pr.sh feat/redesign-faces 450 "[322] Faces from the logo, with a look editor" <body file>` (what is done, what is left, what needs the owner). After each later push run `open-pr.sh` again (it starts CI once on the head) and comment `@coderabbitai review`. Fix what CI and CodeRabbit find, with tests; answer on the thread what you will not change and why.

End with your report (under 250 words): what you built, what you ran with counts, what you saw in the screenshots, what you did not do or could not check, the pull request number and the CI run.
