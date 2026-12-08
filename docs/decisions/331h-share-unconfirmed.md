# Item 331h: the desktop's lost answer to a share's decision

Item 331f (#718) left the desktop saying "Couldn't create the link." when the answer to the share's decision was lost, though the
yes may have made a link. This item says what is known: it could not confirm, and where to look.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 8 Dec 2026 | A decision's yes whose answer is offline, unavailable or a 200 with no link the desktop can read says `shr.err.unconfirmed` (code `unconfirmed`), not "Couldn't create the link." Its words: Manut AI could not confirm whether the link was made, then Settings › Sharing for the open links and to stop it there. The English waits for the Codex wording review; ja, ko and zh are written to match | The request went out, so the API may have made the link (rule 7: confirmed, refused or unknown). The list of open links is the one place a person can see and stop it | Claude | `unconfirmed` and its `deciding` argument in `apps/desktop/src/runtime/http/chatLinks.ts`, the string in the four `i18n/*/shr.ts`, and the tests in `chatLinks.test.ts` and `ShareChat.test.tsx` |
| 8 Dec 2026 | Only a yes (`approve: true`) is unknown when lost. A lost no, a failure opening the ask, and every refusal with a reason keep their own words | A no cannot make a link, and an ask that never opened sent nothing that could | Claude | Pass `deciding` as true for every decision |
| 8 Dec 2026 | After an unconfirmed answer the dialog goes to its error phase and opens no fresh ask, so Create link is not offered again | A second press could make a second link; a person checks the list first. A known failure still keeps the dialog ready with a fresh ask | Claude | Remove the `unconfirmed` branch in `ShareChatFlow.confirm` in `apps/desktop/src/sidebar/shareFlow.ts` |
