# Item rf2: `runs/boxView.test.ts` made cheap

Measured with the baseline's own command (`docs/perf-baseline/time-tests.sh`'s line for `apps/desktop`: `vitest run
--reporter=json` from the package, wall clock around it), on a Mac running other sessions' work, so every number is a
snapshot. The two runs marked "same load" ran back to back at a load average of about 24.

| Run | Package wall | `boxView.test.ts` | Tests |
| --- | ---: | ---: | ---: |
| Before, first run (load about 11) | 62 s | 45.7 s | 13,774 |
| After, first run (load about 20) | 67 s | longest of the three files 17.2 s | 13,774 |
| After, same load (about 24) | 34 s | | 13,774 |
| Before, same load (about 24) | 47 s | | 13,774 |

The 85 s of the baseline is the same file under a load average of 18 to 36. Alone it takes 16 s. The package wall is
set by the total work of 888 files and by the longest file, so under heavy load the gain is smaller than the file's.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | The three seeded layout checks and the 80-run generator moved out of `boxView.test.ts` into `boxView.seeded.test.ts` (two tests) and `boxView.generated.test.ts` (four tests and the test that reads their count). Every case and assertion is the same text; the file's 84 cases are now 77, 2 and 5. | The cost is not a timer, a render or an import: profiled, 13 of the file's 15.8 s are `layoutBoxes` itself (about 450 seeded layouts of 10 to 60 nodes, each a ladder of trials), and 2 s are `faults`. That work is the test's subject, so the sizes and the seeds stay. What can change is where it runs: vitest runs a file on one worker and the files in parallel, so a file of 85 s held the whole package's tail. Split, the longest is 17 s and the 77 quick cases take 1.3 s. | Claude | Put the three blocks back after "gives a dense run" in `boxView.test.ts` and delete the two new files |
| 7 Dec 2026 | The helpers the files share (`node`, `dag`, the font-less measure, `lay`, `pieces`, `faults`, `kinks`, `sharesOnlyAtTwoToARow`, `edgesOf`, `breathe`) moved unchanged into `boxViewKit.ts`. | Three test files need them and a test file cannot be imported by another without running its tests twice. | Claude | Inline them again |
| 7 Dec 2026 | Fake timers were not used, and `boxView.ts` was not touched. | `breathe` is a `setTimeout(0)` per run (146 in all), well under 1 s in total, and it exists so vitest's worker keeps answering on a slow runner. The layout does not recompute inside one call: `layoutBoxes` already caches the frontiers, the facts and the boxes' heights across its trials, and the brief was that behaviour must not change. A faster layout is a product change of its own. | Claude | n/a |
| 7 Dec 2026 | The 120 s limits and the `checkShared <= 18` bound stay. | No assertion is weakened. The bound counts the four generator tests, so they stay in one file with the test that reads it. | Claude | n/a |
