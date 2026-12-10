# rfc2: the node --test step waits on nothing real

Source: `docs/perf-baseline.md` section 9.4, row 2. CI's "Desktop tests" job ran a `node --test` step of 54 to 58 s.

## What was measured (10 Dec 2026, this Mac, 18 cores, load average 2.7 to 5.8)

Each file of the step alone (`node --test --test-reporter=spec`), before any change:

| File | Seconds |
| --- | --- |
| `lead-merge.test.mjs` (with the six suites it imported) | 190 |
| `auto-merge.test.mjs` | 34 |
| `ci-result.test.mjs` | 4 |
| `playwright-summary.test.mjs`, `ci-rust-halves.test.mjs` | 2 each |
| `release-desktop.test.mjs`, `e2e-timings.test.mjs`, `.paradev/setup.test.mjs` | 1 each |
| `promote-alpha`, `merge-risk`, `lockfile-floors` | under 1 |

The whole step, as CI runs it: 174 s (`node --test` runs files in parallel, so it is the slowest file, and everything
`lead-merge.test.mjs` imports runs one after another inside that one process). The imported suites alone: `item-pr` 32 s,
`merge-queue` with the train 82 s, `stacked-items` 9 s, `coderabbit-standard` 7 s, `qa-pass` 2 s, `codex-review` 1 s.

A `sleep` that logs its argument, put first on `PATH` for the whole file, found the real waits: five sleeps of 5 s in
one test, and the rest were a stand-in `gh` that hangs for 30 s and is killed after 1 s on purpose. Nothing else slept
for more than 0.2 s. Every other poll (`ITEM_PR_POLL`, `AUTO_MERGE_POLL`, `CI_WAIT_POLL`, `TRAIN_POLL`) was already set
to 0 by its tests. The 34 s of `auto-merge.test.mjs` is spawned bash, git and jq (about 3 s a case), not waiting.

The slowest leaf tests before: "goes on one entry at a time, as before, when no train could start" 26.8 s, then 2.1 to
3.4 s for each train case, `pipeline-q.sh` pass case and `finish-item.sh` case (spawned git, about 700 calls for the
train file alone).

## Decisions

| Date | Decision | Why | By | Undo |
| --- | --- | --- | --- | --- |
| 10 Dec 2026 | The test of a refused dispatch sets `TRAIN_DISPATCH_WAIT=0` (the script already reads it, default 5). | `merge-train.sh` tries a refused dispatch 6 times, 5 s apart, and that test did not shorten it: 26.8 s became 1.7 s. The case is the same and asserts the same text (I did not run it against a script with the tries removed, so that it can fail is read from its assertions, not watched). | Claude | Drop the variable from `twoGreen` in `merge-queue.test.mjs` |
| 10 Dec 2026 | `lead-merge.test.mjs` no longer imports the item-pr, merge-queue, merge-train and orchestrator-skill suites. A file of its own beside it starts each (`lead-merge-item-pr`, `-queue`, `-train`, `-skills`), and `package.json` and `ci.yml` list them. | The rest was spawn cost, not waiting, so the lever is concurrency. `node --test` runs listed files in separate processes, and the suites already keep their own scratch folders (each calls `mkdtempSync`), so they do not collide. 416 tests before, 416 after, none dropped. The step went from 174 s to 65 s locally. | Claude | Put the six imports back and the old list |
| 10 Dec 2026 | `ci.yml` is changed (one line). | A change to `ci.yml` runs every CI job once, which is the price of the gain on the Desktop tests job. `gate.sh` needs no change: its glob `.github/scripts/*.test.mjs` finds the new files. | Claude | Revert the line |
| 10 Dec 2026 | The two edits to `.claude/skills/lead-merge/scripts/merge-queue.test.mjs` (the stand-in wait and the removed `import "./merge-train.test.mjs"`) are a patch, `docs/handoff-patches/rfc2-merge-queue-test.patch`, for the lead to apply. | A helper cannot edit under `.claude/`. Until it is applied the train suite runs twice (once inside the queue's file, once in its own) and the 26.8 s test still waits, so applying it is part of the gain. | Claude | Do not apply it |

## Not done

- A shared set-up repository across a suite's cases, or `describe` concurrency inside `merge-queue.test.mjs` (1,600
  lines, the longest file left at about 60 s): the cases build their own repositories and stand-ins, and sharing one
  would let a case see another's pushes. Splitting that file by suite is the next step if the step is still long.
- `--test-concurrency`: it only bounds files at once, and the default (cores minus one) already runs every file of the
  list together on the job's 4 cores.
