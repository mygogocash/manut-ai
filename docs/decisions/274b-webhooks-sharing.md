# Item 274b: the webhook-only link on Settings › Sharing and access

The rest of item 274 (its pull request's "Left"). Each row is a call made under the standing permission of 23 Nov 2026, so each can be undone.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | The page shows the webhook-only link as a note under the phone switch, only while `snapshot.hooksOnly` holds, with a Turn off that calls `turnHooksOnlyOff`, the very function the webhook card calls | One turn-off means one way the choice is kept and the link ended (`remote/state.ts`); a second path would be a second place to get it wrong. The phone switch itself is not changed: it still means phones, and 274 already made it win while it holds | Claude | The `remote-hooks-only` block in `RemoteView` and `onHooksOnlyOff` in `apps/desktop/src/settings/RemotePage.tsx` |
| 4 Dec 2026 | The page has its own two strings (`rm.hooks.on`, `rm.hooks.off`) in `i18n/*/rm.ts`, worded as the card's, with English copied into ja, ko and zh | Each area file holds the keys of its prefix, and a page does not borrow another area's keys. The words stay the same so a person sees one promise in both places | Claude | The two keys in the four `rm.ts` files |
| 4 Dec 2026 | No offer to turn the mode on is added here | Turning it on needs its own consent sheet, which lives on the webhook card where the need is found (274's decision); this page only shows and ends it | Claude | Add an offer in a later item |
