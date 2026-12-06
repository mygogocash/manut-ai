# Flake: the JoinPage focus test

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 5 Dec 2026 | `ActionLink` puts the focus on itself in a layout effect, not a passive one, and the JoinPage focus test waits for the focus with `waitFor` on every ending that has something to press | React focuses an autoFocus button in the commit that draws it, but a link was focused in a passive effect that runs after the commit, so the test (which read `document.activeElement` as soon as the heading appeared) could win the race on a loaded CI runner (runs 47501661203 and 47464637153, the "Continue in the browser" link). It did not reproduce on this Mac in 100 runs before the fix, so the cause is read from the code, not caught. The test still checks the same buttons, links and the none on an expired invite | Claude | `ui/link.tsx` `ActionLink`, `test/JoinPage.test.tsx` `focused` |
