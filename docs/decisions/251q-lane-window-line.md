# Item 251q: the owner's view of a lane, the rest (the lane's own window)

The design is `docs/code-editor.md`, "The owner's view of Kit's work (item 251)", and "Row 251c, built" left this: the lane's own
window drew 251b's snapshot with no activity line. This row adds the line and the two browser cases 251c asked for.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | An ended turn's line rides in the snapshot's existing text row, first, with the turn's answer under it after a newline ("Worked for 2m 41s · 6 steps\nAll checks passed."). No new row kind and no new field | The snapshot's decoder in `windows/protocol.ts` and the shell's in `src-tauri/src/windows.rs` both refuse any key they do not list, so a new kind would be a change to the wire in two languages and a protocol version. One activity item is one row, and an ended turn's answer is cleared, so the line is usually the whole row | Claude | Remove `finishedLine` from the `activity` case in `windows/laneProjection.ts` |
| 7 Dec 2026 | The words come from `finishedLine` in `chat/activity/turnLine.ts`, which calls the same `turnSummary` the main window's line does, with the same step count (`stepCount`, now shared). Row 250 changes the words in that one place and the window follows | One function says what a turn did, in both windows | Claude | Inline the call again |
| 7 Dec 2026 | A turn that is still working has no line in the window, and a turn with neither an end time nor an outcome counts as working | The window has no clock to tick an elapsed time, and a frozen "Worked for 0s" would say something untrue. The main window keeps the ticker | Claude | Add a ticker to the window in a later row |
| 7 Dec 2026 | The line is the same in the owner's and the developer's views of the window, and is plain text with nothing to open | The window holds no steps to open in either view, so there is nothing for the developer's view to add. A failure's reason is masked with the rest of the row's words | Claude | Not needed |
| 7 Dec 2026 | The line is drawn in the language when the row is first projected and is kept with the row, as every text row is | A language change redraws the next time the turn changes. An ask is not kept for this reason, but a finished turn's line is not an ask | Claude | Skip the `built` cache for activity rows |
