# 8 Dec 2026: the desktop's review against AI IDEs, and the bugs it fixed

The owner asked for the desktop app's screens to be reviewed and its bugs hunted, measured against AI IDEs (Cursor, Windsurf,
Zed, Conductor). The review walked Practice in the browser harness at 1440 and 1024 wide, light and dark. The layout bugs it found
are fixed here; the larger changes it suggests are listed in the pull request for the owner to choose from.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 8 Dec 2026 | When the chat box is narrower than its chips, the agent's name in a started lane gives way first (down to its mark), then the model and Helpers share what is left; the approval level never shrinks | The agent's mark is on the model chip too, so its name is the least lost. The approval level is the one chip that says what the agent may do without asking, so it is never cut. Before, every chip kept its width and they were drawn over one another | Claude | The rules above `.bx-gap` in `apps/desktop/src/chat/box/box.css`, with the test "beside the pane in a narrow window the box's chips never paint over one another" in `apps/desktop/e2e/lane-pane.spec.ts` |
| 8 Dec 2026 | Board takes the Code room's whole width while it is shown, and a column with no lane is 112px wide | Seven columns of 280px in the 736px reading column showed two and a half, and a lane in Checked or later was hidden behind a scroll macOS draws only while it moves. At 1440 wide all seven now show; narrower windows still scroll sideways | Claude | The two rules after `.lane-board-empty` in `apps/desktop/src/code/kit.css`, with the test "Board takes the page's width" in `apps/desktop/e2e/lane-board.spec.ts` |
| 8 Dec 2026 | A chat's timeline stays at its bottom when the timeline itself gets shorter, as it already did when a row grew | Opening the terminal (⌃`), a growing box or a shorter window left the newest lines under the box. A person who scrolled up is left where they are | Claude | `ro.observe(el)` in `apps/desktop/src/chat/parts/Timeline.tsx`, with the test "at the bottom, a column that gets shorter keeps the newest line in view" in `apps/desktop/e2e/chat-jump.spec.ts` |
