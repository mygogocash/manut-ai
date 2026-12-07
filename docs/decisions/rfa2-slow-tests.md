# Item rfa2: the slowest test files run in seconds

Measured with the baseline's own command (`pnpm test` in `apps/phone`, wall clock around it) on a Mac running other sessions' work (load average 18 to 29), so every number is a snapshot. Before and after ran back to back at about the same load.

| Run | Package wall | `PhoneFrame.test.tsx` + `PhoneShell.test.tsx` | Tests |
| --- | ---: | ---: | ---: |
| Before (alpha at da876f7b2) | 39.9 s | 40.4 s together, about 950 ms in almost every test | 229 |
| After | 13.0 s | 2.8 to 3.1 s together | 229 |

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | `PhoneFrame.test.tsx` and `PhoneShell.test.tsx` give the pretend Mac `timers: quick` (each wait runs as `setTimeout(run, 0)`) and hand the phone's own backend normal timers (`timers: normal`), so the phone keeps its 3 s slow mark and 5 s list read. As `grantFloor.test.tsx` and the web's `MacTab.test.tsx` already do. | Profiled: a render takes 1 to 22 ms and the first sheet came 950 to 1000 ms later, which is the practice Mac's own pace (connect 300 ms, a request 200 ms, its journal 150 ms) run in real time for each of 58 tests. Those waits are not what these files prove. The Mac's answers can come sooner than a test's next step, so a test that needs an order waits for it. The one test that depends on the Mac's own time (the loading lines, with fake timers) keeps real practice timers. | Claude | In both files, remove `timers: quick` from the `show` helper, `timers: normal` from the rendered backend, and the `quick` and `normal` constants (lint rejects them unused) |
| 7 Dec 2026 | In "hands the focus to Back when the drawer closes over a page that has Back", the test closes the approval sheet (`dismissSheet`) before the swipe. | With the Mac answering at once, the Needs you card's approval can be up before the swipe, and then the sheet holds the focus. Before, the swipe could come first. A person would close it first. The assertion (focus returns to Back) is unchanged. | Claude | Delete the `await dismissSheet()` line and the comment above it, once the undo above is done |
| 7 Dec 2026 | `boxView.test.ts` was left to item rf2 (#668), which had already split it. | The baseline's 34 s was that item's target. | Claude | n/a |
| 7 Dec 2026 | `shop-feed.test.ts` (about 20 s, 43 tests) is left as it is. | Its time is real waits inside workerd on purpose: a ticket's expiry (400 ms and 2.1 s), a silent socket's turn (1.7 s), the coalesced ping's second, a task's quiet window (1.5 s), the hour limit (200 ms). The object's alarms run on workerd's clock, which a test cannot fake, and the statics are already shortened. Cutting them further would race the load on a busy Mac (load 29 here) and risks a flaky test for a few seconds. | Claude | n/a |
| 7 Dec 2026 | The other files in the baseline's 15 (`helperRuns`, `attach`, `notLooked`, `runner`, the web's) were not touched. | No easy cause was found within a small pull request; each is a few seconds and would be its own measurement. | Claude | n/a |
