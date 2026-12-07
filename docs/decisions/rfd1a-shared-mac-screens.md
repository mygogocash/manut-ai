# Item rfd1a: one copy of the Your Mac screens that send no asks

| Date | Decision | Why | By | Undo by |
|---|---|---|---|---|
| 7 Dec 2026 | Stop at the measurement. No screen moved, no code changed. | None of the five screens is ask-free, so the item's scope is empty (see the table below). The clones jscpd finds are in the screens that send asks, which the brief leaves for the later one-ask-path pull request. | Claude | Nothing to undo in code. To move an ask-free piece later, edit the desktop's `apps/desktop/src/machines/` screen and `packages/mobile-ui/src/mac/` together and run both apps' tests for those screens, then `pnpm typecheck`. |
| 7 Dec 2026 | Leave the small ask-free pieces (`DraftState`, `RemoteFileView`, `MachineTelemetry`) where they are. | Each is 10 to 20 lines. The desktop draws them with `t()` keys and `mcs-*`/`rm-*` classes, the web with `MacStrings` objects (some words are functions) and inline styles. Words, classes and test ids must stay as they are in each app, so a shared copy would need a prop for every string and every class, which is more code than the 40 or so lines it removes. The two telemetry lists also differ in behaviour (the desktop has a "local" road and the phone page does not). | Claude | Move `DraftState`, `RemoteFileView` or `MachineTelemetry` into `packages/mobile-ui` with a words/class adapter, and run the desktop's `apps/desktop/src/machines/` tests, `packages/mobile-ui`'s tests, the browser specs that assert these screens, and `pnpm typecheck`. |

## Measurement (7 Dec 2026, branch from alpha at 544303b9e)

Command (the baseline's, strict run, with jscpd 5.4.3 from `npx`, the ignore list as in `/tmp/lead-cc/refactor/baseline.md` section 6; raw output in `/tmp/lead-cc/refactor/rfd1a/jscpd/`):

```sh
npx --yes jscpd@5.4.3 apps packages --format "typescript,tsx,javascript" --min-lines 15 --min-tokens 120 \
  --ignore "**/node_modules/**,**/*.test.*,**/*.spec.*,**/test/**,**/e2e/**,**/i18n/**,**/snapshot/**,**/*.gen.ts,**/dist/**,**/src-tauri/**,**/spike/**,**/__fixtures__/**,**/strings*.ts,**/*.d.ts" --reporters json,console --output /tmp/lead-cc/refactor/rfd1a/jscpd --silent
```

Before: 37 clones, 866 of 298,808 lines (0.29%). The baseline of 6 Dec had 35 clones, 0.30%. After D2 (#743) the web's
copies moved to `packages/mobile-ui/src/mac/`, so the pairs are now desktop <-> mobile-ui: `Simulators` 57 lines,
`Preview` 45, `Management` 27. `Terminal` and `Files` have no clone at 15 lines. After: unchanged, since nothing moved.
Bundle sizes are unchanged for the same reason.

## Which screens send an ask

| Screen | Judged | Why |
|---|---|---|
| `Simulators` | sends asks | Start and Shut down (`powerSimulator`) ask the Mac to run something, with Work's passkey, and the Mac can refuse. Its card also hosts `PreviewScreen`. |
| `Preview` | sends asks | Take control, taps and typed text (`preview.control`, `input`) ask the Mac to act on its screen, and the Mac can refuse. |
| `Management` | sends asks | `setRole`, `setLevel`, `revoke`, `pairAllow` and `update` ask the Mac to change its settings. The Mac can refuse, and a save whose answer is lost is unconfirmed, not unchanged. |
| `Terminal` | sends asks | Each typed slice goes to `terminal.input`, which returns `false` for a slice it refuses (an empty one, or one above the part limit), and then nothing was sent. It also returns `false` when the Mac may have written the slice but the link changed and `#ask` dropped the reply, so `false` means refused or not confirmed, and only the first is known to have changed nothing. The desktop stops the batch at the first refused slice without a message; `mobile-ui` shows an error and closes the terminal. |
| `Files` | sends asks in part | The list and read-only view are reads, yet they are still asks (`listFiles` sends `files_list`, `openFile` sends `file_read`), so they go through the one ask path too. The same module holds the same module holds `RemoteFileEditor`, whose Save and Overwrite write to the Mac. Look again is a read (`lookAgain` calls `openFile`, which asks for `file_read`) and writes nothing. |

## What is left

The desktop and `mobile-ui` each have their own file for each of the five screens (nothing is shared yet), so the work is for the pull request that applies the one-ask-path
rule to them. If the owner wants the ask-free fragments shared first, they would need a words/class adapter in
`packages/mobile-ui`, and the desktop would take a new dependency on a package whose `package.json` says it is "never the
desktop app".
