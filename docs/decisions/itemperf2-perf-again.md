# Item itemperf2: performance measured again after the refactor series

| Date | Decision | Why | By | Undo |
|---|---|---|---|---|
| 10 Dec 2026 | Section 9 is added to `docs/perf-baseline.md`; sections 1 to 8 stay as the 7 Dec baseline. | Section 8 says to update the file when a whole series has merged, and the baseline must keep saying where it was. | Claude | Delete section 9. |
| 10 Dec 2026 | The release binary was not rebuilt; its size is quoted from item 1's own title (#667) and marked as not re-measured. | The brief named sections 1, 2, 4 and 5; a cold release build costs about 3 minutes of every core on a shared Mac. | Claude | Run section 3's commands into a scratch `CARGO_TARGET_DIR` and fill the row. |
| 10 Dec 2026 | CI figures use the three newest runs in which every job ran (48505492406, 48501427774, 48498423902), not the newest three green runs. | The newest green runs on a branch are often scoped by `changed-areas.mjs` and skip jobs, so they cannot give a mean for every job. | Claude | n/a |
| 10 Dec 2026 | The ranking drops "shard Web on phones" and adds a language-preload change, the `node --test` step's 54 to 58 s, a second `timings.json` refresh and the twelve ineffective dynamic imports. | Web on phones is now 328 s and finished 36 s before the Rust job in run 48505492406, so halving it would not shorten that run at all (the ranked plan says "None on the run's wall time"); the other four come from the new numbers. | Claude | n/a |
