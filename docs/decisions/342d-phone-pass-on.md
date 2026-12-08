# Item 342d: Pass on in the phone's `CloudAsk`

The part of 342 left over: the web's `ManutThread.tsx` offers Pass on when a helper cannot decide an ask, and the phone's
`CloudAsk` (`packages/mobile-ui/src/cloud/CloudPages.tsx`) only said it waits for the owner.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | Pass on's words are in `strings/cloudReads.ts` beside the card's other words, English only. | That file is where `CloudAsk` takes its words and it carries English alone until the language item moves it into the dictionaries (its header says so); the meaning is the web's `companion.passOn*`. No word says "shop". | Claude | Move the nine keys with the rest of `cloudReads.ts` |
| 9 Dec 2026 | A pass-on whose answer was lost is shown as "We couldn't confirm this was passed on" while the requests are read again, and is never posted again by itself; the read is quiet (the list stays on screen). | Rule 7: a lost answer may have been taken. The re-read says whether the request now carries a pass-on; a loading state would blank the card and the sentence with it. | Claude | Drop `quiet` in `readAsks` and the `unclear` branch of `passOn` |
| 9 Dec 2026 | A 409 `already_passed` is shown as the ask's real state (who passed it on, and the note) after a re-read, not as a failure. | Another device decided first; the server's record is the truth, as in the web's `PassOn`. | Claude | `passOnInCloud` in `useWorkspaceReads.ts` |
| 9 Dec 2026 | The phone's conditions for showing Pass on are `passableHere` in `useWorkspaceReads.ts`, the same five the web's `passable` checks (a helper, not answerable here, a known kind a helper may not decide, not passed on, open). | Copy what the web does, with no second way to decide an ask: the route and approval-core decide, the phone only asks. | Claude | Delete `passableHere` and the `passOn` prop of `CloudAsk` |
