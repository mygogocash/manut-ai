# Item rfd1a: one copy of the Your Mac screens that send no asks

| Date | Decision | Why | By | Reversible |
|---|---|---|---|---|
| 7 Dec 2026 | Stop at the measurement. No screen moved, no code changed. | None of the five screens is ask-free, so the item's scope is empty (see the table below). The clones jscpd finds are in the screens that send asks, which the brief leaves for the later one-ask-path pull request. | Claude | Yes |
| 7 Dec 2026 | Leave the small ask-free pieces (`DraftState`, `RemoteFileView`, `MachineTelemetry`) where they are. | Each is 10 to 20 lines. The desktop draws them with `t()` keys and `mcs-*`/`rm-*` classes, the web with `MacStrings` objects (some words are functions) and inline styles. Words, classes and test ids must stay as they are in each app, so a shared copy would need a prop for every string and every class, which is more code than the 40 or so lines it removes. The two telemetry lists also differ in behaviour (the desktop has a "local" road and the phone page does not). | Claude | Yes |

## Measurement (7 Dec 2026, branch from alpha at 544303b9e)

Command (the baseline's, strict run; raw output in `/tmp/lead-cc/refactor/rfd1a/jscpd/`):

```sh
npx --yes jscpd apps packages --format "typescript,tsx,javascript" --min-lines 15 --min-tokens 120 \
  --ignore "<the baseline's ignore list>" --reporters json,console --output /tmp/lead-cc/refactor/rfd1a/jscpd --silent
```

Before: 37 clones, 866 of 298,808 lines (0.29%). The baseline of 6 Dec had 35 clones, 0.30%. After D2 (#743) the web's
copies moved to `packages/mobile-ui/src/mac/`, so the pairs are now desktop <-> mobile-ui: `Simulators` 57 lines,
`Preview` 45, `Management` 27. `Terminal` and `Files` have no clone at 15 lines. After: unchanged, since nothing moved.
Bundle sizes are unchanged for the same reason.

## Which screens send an ask

| Screen | Judged | Why |
|---|---|---|
| `Simulators` | sends asks | Start and Shut down (`powerSimulator`) run something on the Mac, with Work's passkey. Its card also hosts `PreviewScreen`. |
| `Preview` | sends asks | Take control, taps and typed text (`preview.control`, `input`) act on the Mac's screen. |
| `Management` | sends asks | `setRole`, `setLevel`, `revoke`, `pairAllow` and `update` change the Mac. |
| `Terminal` | sends asks | Every typed slice goes to the Mac through `terminal.input`. |
| `Files` | sends asks in part | The list and read-only view are reads, but the same module holds `RemoteFileEditor`, whose Save, Overwrite and Look again write to the Mac. |

## What is left

The five screens share a file each between the two apps, so the work is for the pull request that applies the one-ask-path
rule to them. If the owner wants the ask-free fragments shared first, they would need a words/class adapter in
`packages/mobile-ui`, and the desktop would take a new dependency on a package whose `package.json` says it is "never the
desktop app".
