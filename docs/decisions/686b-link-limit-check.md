# Item 686b: the limit-plus-one boundary check for the link snapshot's hideDetails

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 8 Dec 2026 | The check is a test alone: `hideDetails` has no limit of its own, and the test reads `MAX_ANSWER_CHARS` and `MAX_TEXT_CHARS` from `chat-store.ts`. It keeps an answer and an owner's text at exactly those lengths with an amount at the last character, and shows both hidden through a link; one character more in either is refused 400 by the store, so a link made after copies only the two kept messages. No gap was found, so no code changed. | The store's limits are what bound the text that reaches `hideDetails`, so the boundary is tested where the limit lives, and a change to either constant moves the test. Checked by breaking the hiding on purpose: the test failed. | Claude | Delete the test "hides an amount at the last character..." in `apps/api/test/chat-links.test.ts`. |
