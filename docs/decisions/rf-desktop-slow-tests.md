# Refactor: Speed up top slow desktop Vitest files

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Replace real wall-clock `setTimeout` waits in `apps/desktop/src/sessions/attach.test.ts`, `src/code/notLooked.test.ts`, `src/measures/sessionMarks.test.ts`, and `src/sessions/marks.test.ts` with `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync(...)` (restoring real timers and clearing pending timers in `afterEach`), and replace `setTimeout(r, 0)` in `apps/desktop/src/jobs/helperRuns.test.ts`'s `settle()` helper with `setImmediate` | All five files are among the top slowest non-conflicting desktop Vitest files on `origin/alpha` (excluding `boxView` and files touched by open PRs). In `attach.test.ts`, `notLooked.test.ts`, `sessionMarks.test.ts`, and `marks.test.ts`, `MockHost` schedules scripted reply and startup timers in `setTimeout`, so real waits spent 14.9 seconds of wall time sleeping; fake timers advance both timers and `Date.now()`/`performance.now()` deterministically with identical chronological ordering. In `helperRuns.test.ts`, the suite already uses an in-memory stand-in host and `SessionClock`, so 30 sequential `setTimeout(0)` macrotasks per `settle()` paid Node's 1 ms timer clamp across ~200 calls (7.3 seconds); `setImmediate` drains every chained microtask turn without the 1 ms clamp. Every test case, edge case, and assertion stays unchanged (86 of 86 tests). Tradeoff: if a future test in one of these files intentionally relies on real wall-clock timers or `vi.waitFor` without advancing fake timers, it will need `vi.advanceTimersByTimeAsync` or its own `vi.useRealTimers()` scope | Claude | Revert the timer helpers and `vi.useFakeTimers()`/`vi.useRealTimers()` hooks in `apps/desktop/src/jobs/helperRuns.test.ts`, `src/sessions/attach.test.ts`, `src/code/notLooked.test.ts`, `src/measures/sessionMarks.test.ts`, and `src/sessions/marks.test.ts` |

## Before and after measurements

Measured on `origin/alpha` at `8f77607cc`, median file wall time across 3 consecutive Vitest runs (`--reporter=json`, `(endTime - startTime)` per file).

| Test file (`apps/desktop/`) | Tests (before / after) | Before runs (ms) | Before median | After runs (ms) | After median | Speedup | Saved |
| --- | ---: | --- | ---: | --- | ---: | ---: | ---: |
| `src/jobs/helperRuns.test.ts` | 61 / 61 | 7905, 7215, 7317 | 7,317 ms | 267, 169, 159 | 169 ms | 43.3x | -7,148 ms (-97.7%) |
| `src/sessions/attach.test.ts` | 12 / 12 | 5308, 5302, 5304 | 5,304 ms | 50, 35, 33 | 35 ms | 151.5x | -5,269 ms (-99.3%) |
| `src/code/notLooked.test.ts` | 4 / 4 | 4830, 4835, 4838 | 4,835 ms | 36, 19, 19 | 19 ms | 254.5x | -4,816 ms (-99.6%) |
| `src/measures/sessionMarks.test.ts` | 4 / 4 | 2534, 2536, 2537 | 2,536 ms | 32, 25, 24 | 25 ms | 101.4x | -2,511 ms (-99.0%) |
| `src/sessions/marks.test.ts` | 5 / 5 | 2180, 2175, 2176 | 2,176 ms | 27, 22, 21 | 22 ms | 98.9x | -2,154 ms (-99.0%) |
| **Combined sum (5 files)** | **86 / 86** | | **22,168 ms (22.17 s)** | | **269 ms (0.27 s)** | **82.4x** | **-21,899 ms (-98.8%)** |
