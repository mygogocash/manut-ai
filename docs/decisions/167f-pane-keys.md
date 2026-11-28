# Item 167f: the lane pane and terminal panel by keys

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 28 Nov 2026 | New words are English first and copied into `ja`, `ko` and `zh` in the `key`, `lane`, `ss` and `termpanel` area files. No i18n snapshot is written because this repository has no snapshot directory or snapshot test, as decisions 146 and 167d record | This follows the brief and the existing dictionary checks rather than claiming a snapshot check that does not exist | Claude | Translate the added keys in their four area files |
| 28 Nov 2026 | Return is handled on a terminal host's keydown, only for an ended login shell, never by the app-wide shortcut registry or by xterm's data stream. Repeated, modified, consumed and composing presses are left alone. An ended agent and a GitHub login never qualify. The panel's retry discards old callbacks and history subscriptions | Paste and program replies are not key presses; shell identity is required even when a terminal is ended. Changing a panel's run number keeps late callbacks from an old shell away from the new one. Normal exit and Control+D still close the shell pane | Claude | `sessions/shellReturn.ts` and its two callers in `sessions/terminals.ts` and `terminal/terms.ts` |
| 28 Nov 2026 | The panel's Split right and Split down are separate settable actions, retaining Command+D and Command+Shift+D (Control+Shift+D and Alt+Shift+D elsewhere), with a button for each and their current keys in tooltips. Session splits keep their fixed keys | This gives the bottom panel the requested keys without changing the other split view. Removing or changing a panel key must stop its old default working there | Claude | `terminal/panelKeys.ts`, the two buttons in `Panel.tsx`, and their entries in `keys.ts` |
| 28 Nov 2026 | The pane's show/hide key is Command+L (Control+L elsewhere); Diff, Preview and Tests use Command+Option+D/P/T (Control+Alt+D/P/T elsewhere). All four are settable, shown on their actions and in the sheet, and act only in an open lane's chat, outside text fields, terminals, the code pane and modal surfaces | Command+L adopts Paradev's toggle and the three chip chords are available in this registry. A key that shows Preview starts no server or agent | Claude | The six 167f actions in `app/keys.ts`, their groups in `app/keyList.ts`, and the pane branch in `shortcuts.ts` |
| 28 Nov 2026 | The width and visibility belong to this Mac, and the selected chip to each lane's chat key, kept under `manut.lane.pane`. Showing a chip also reveals a hidden pane. With unusable or unavailable storage the defaults or this run's choices hold | Moving between lanes must not lose the chosen chip or force the same chip on another lane; a global width keeps the layout steady. Hiding stops no running preview | Claude | `code/paneState.ts` and its consumers |
| 28 Nov 2026 | The pane reuses item 137's pointer capture and keyboard edge pattern: 240 to 880px, capped by the current column to leave the chat 360px. Double click or Return on its edge forgets the width and restores the original flex layout, including item 146's wider split diff. Below 820px it remains below the chat, full width, with no vertical handle | A saved pixel width must not squeeze typing out of a narrow column. Resetting to the original layout preserves the Code board's proportions and its split-diff exception. No new dependency or external module is needed | Claude | `code/PaneEdge.tsx`, the sizing rules in `code/lanepane.css` and `LaneSplit` in `SessionView.tsx` |

Boards touched: Code and BrandLayout, with their Dark twins. The lead updates the canvas.


## Verification in this worktree

- PASS: 208 tests in 17 focused files:

  ```sh
  pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/app/keys.test.ts src/app/keyList.test.ts src/app/shortcuts.test.ts src/code/LanePane.test.tsx src/code/paneState.test.ts src/code/laneFolder.test.tsx src/sessions/shellReturn.test.ts src/sessions/shells.test.ts src/sessions/termEnd.test.ts src/terminal/panelKeys.test.ts src/terminal/terms.test.ts src/terminal/state.test.ts src/settings/KeysRows.test.tsx src/keysheet/KeySheet.test.tsx src/i18n/i18n.test.ts src/i18n/areas.test.ts src/i18n/literals.test.ts
  ```

- PASS: `pnpm --config.verify-deps-before-run=false typecheck` across the repository.
- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop build` (frontend only).
- PASS: `git diff --check`.
- PASS: removing `!state.shell` from `shellReturn.ts` made `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/sessions/shellReturn.test.ts` fail its agent safety case (one failed, two passed). The guard was restored; that same file passed afterwards.
- PASS: Playwright collected 49 cases across the six primary specs with `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec playwright test e2e/pane-keys.spec.ts e2e/lane-pane.spec.ts e2e/terminal-panel.spec.ts e2e/panel-split.spec.ts e2e/term-exit.spec.ts e2e/term-resume-fail.spec.ts --list`.
- BLOCKED: the Chromium run below stopped after three browser launch failures, with 46 cases not run. macOS denied `MachPortRendezvousServer` registration before any page opened. A headless WebKit attempt of the new spec also aborted before opening a page. No screenshots were generated or inspected, so layout and browser behavior still need verification by the lead. The same launch blocker prevents the additional related specs found by `grep -rlE 'lane-pane|termpanel' apps/desktop/e2e --include='*.spec.ts'`.

  ```sh
  MANUT_PORT=5641 MANUT_MOCK_PORT=5642 MANUT_SHOTS="$PWD/output/playwright" pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec playwright test e2e/pane-keys.spec.ts e2e/lane-pane.spec.ts e2e/terminal-panel.spec.ts e2e/panel-split.spec.ts e2e/term-exit.spec.ts e2e/term-resume-fail.spec.ts --reporter=line --max-failures=3
  MANUT_PORT=5641 MANUT_MOCK_PORT=5642 MANUT_SHOTS="$PWD/output/playwright" pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec playwright test e2e/pane-keys.spec.ts --browser=webkit --reporter=line --max-failures=1
  ```

- BLOCKED: `git fetch origin && git merge --no-edit origin/pilot/week-1` could not write this worktree's `FETCH_HEAD` (`Operation not permitted`); the merge did not run. Staging the 47 intended paths likewise could not create `index.lock`. No commit or push was made. The lead must sync, rerun checks and commit with the brief's `Co-Authored-By: Codex gpt-6.1-sol <noreply@openai.com>` footer.
- SKIPPED: Rust tests, because no Rust changed. No new dependency, secret or external configuration was added. `docs/plan.md` and `docs/handoff.md` are unchanged.
