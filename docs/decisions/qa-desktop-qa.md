# Item qa-desktop: QA pass of the desktop redesign

Found by hand in Practice mode on 5 Dec 2026; the report is `/tmp/lead-cc/qa/qa-desktop.md`. Each fix is a row here.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 5 Dec 2026 | When a question on My team is answered without settling anything (Keep working, Keep, Esc), the keyboard goes back to the button that asked: Pause everyone, the member's More button, the helper's Remove. When the answer settled (a pause, a removal) there is no such button and nothing is moved. A focus the person already placed elsewhere is left alone. | The safe answer held the focus and left the page with the question, so the focus fell to the page's top and a keyboard user began again from the sidebar. Esc on the invite dialog and on the member editor already returned it; these three did not. | Claude | `useFocusBack` in `src/pages/focusBack.ts` and its three calls in `TeamPage.tsx` and `TeamPeople.tsx` |
