You are a Claude helper (Sonnet) building plan item 99c of Manut AI for the lead (Claude Opus): the rest of the lead's review of item 99, the Shortcuts page. Read `.claude/skills/helper/SKILL.md` (your standing rules) and `CLAUDE.md` in your worktree first, then read only what you need.

Worktree: /Users/kunanonjarat/.t3/worktrees/manut-ai/cc-item99c-keys-review (branch `fix/keys-review`, made from `pilot/week-1` after train 22 merged item 99; dependencies installed). Run every command from it, with absolute paths or `git -C`; never run git in another folder.

Row 99c in `docs/plan.md` is your spec, with its section in `docs/backlog-notes.md` and the review it came from, `/tmp/lead-cc/reviews/r99-findings.md` (its first point, bare keys, is already fixed in `keys.ts`). The points, each a change with its own test:

1. ⌥ alone on macOS types a character (⌥3 is £, and # on a British Mac). A team key on ⌥ opens member 3 when £ is typed in the composer, and a script key runs script N from ⌥N in a field, the editor or a terminal. On macOS refuse ⌥ without ⌘ or ⌃ for those two families, in the setters and when a saved key is read back, as bare keys are refused now, and say so in the page's refusal and hint (`settings/ShortcutsPage.tsx`; today it says "Hold ⌘, ⌃ or ⌥"; the `needsDigit` and `needsMod` hint texts move with it). The AltGr rule in `keys.ts` is for Windows; keep it. `ShortcutsPage.test.tsx` sets ⌥4 for the team on macOS: move that test to a key that stays allowed and add the refusal's test; never weaken an assertion.
2. Esc is in `CODE`, so ⌘⌥Esc, Ctrl+Esc and Alt+Esc can be recorded. Refuse Esc with a modifier as a key; a bare Esc still cancels Change.
3. ⌘⇧3, ⌘⇧4 and ⌘⇧5 are macOS's screenshots, so a ⌘⇧ team key never reaches members 3 to 5. Refuse them on macOS with why, the way keys the system holds are refused today.
4. Taking Esc from Stop also takes Esc's restore of a maximised panel (`app/shortcuts.ts`), which `key.stopHint` does not say. Either keep the restore on Esc whatever Stop's key is, or say it in the hint; choose the one a shop owner would expect, and record why.
5. Two folders cloned from one repository share one Tasks row folder (`tasks/board.ts:155`), so `startFor` and `creditsFor` (`code/PullMerge.tsx:31-36`) read the first folder's choices, and a removed folder's choices pass to the next checkout at that path. Make each folder's source-control choices its own and forget them when the folder is removed; keep the ask showing the method and the message.

Words a person reads are in both of the app's languages, in their area files (`.claude/skills/lead-merge/scripts/place-keys.py` exists). Nothing here changes an approval or a safety rule.

## Tests

Each point with a test that fails without it. Mutation-check the ⌥ refusal and the Esc-with-modifier refusal (undo each, see its test fail, restore) and name the mutants. Run the desktop unit suite, the type check (`pnpm --config.verify-deps-before-run=false typecheck`) and the Playwright specs you add or change, with `MANUT_E2E_WORKERS=4`. Never start the app or open its window.

## Finish

Small commits (message in a file from `mktemp -d`, `git commit -F <file>`, ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`), rows in a new `docs/decisions/99c-keys-review.md` (By "Claude Sonnet, for the lead"), then `git fetch origin && git merge --no-edit origin/pilot/week-1`. Pilot will have main's commits by then (another session is syncing main into it): if `pnpm-lock.yaml` changed in the merge, run `pnpm install --frozen-lockfile --prefer-offline` and the tests again. Push with `git push -u origin fix/keys-review`, and wait for CI with `.claude/skills/lead-merge/scripts/ci-wait.sh fix/keys-review "$(git rev-parse HEAD)"` (the full SHA; if gh asks, export `GH_TOKEN=$(gh auth token --user KunanonJ)`). A red job is yours; if a macOS job is cancelled because no runner ever started, say so and stop. Never push to `main` or `pilot/week-1`, never merge into them, never force. Do not touch `docs/plan.md`, `docs/handoff.md`, `docs/backlog*.md` or `docs/briefs/`.

End with your report (under 250 words): each point, its change and its test, the mutants, the commands with counts, the CI run, and what the lead should read closely.
