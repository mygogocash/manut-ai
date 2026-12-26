# Item 383c4a: a chat of Manut's own has what his main chat has

The first part of item 383c4 (`docs/design/team-first/README.md`, section 4), after [383c3c](383c3c-ask-in-the-chat.md). The approved design opens each request in a chat of its own, so such a chat must not be able to do less than Manut's main chat. Until now it took no file on Connected, did not say which AI answers, and did not say which character Manut talks as, though the character's words went with every message sent there. Paths are under `apps/desktop/src/` unless they name another folder.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 26 Dec 2026 | A chat of its own takes a file with a message, in Practice and on Connected, with the limits, the note and the refusals that the main chat has. In Practice that is any member's, as in their main chat | A picture of the stand or a price list is often what the question is about | Claude | `onSendFiles` in `threads/ThreadChat.tsx` |
| 26 Dec 2026 | The runtime says whether it can (`threadFiles`), and a person's own gateway cannot | A gateway's `chat.attach` names no chat. A file picked in one chat would go with the main chat's next message | Claude | `ALL_CAPABILITIES` in `runtime/adapter.ts`, once a gateway takes a file for a named chat |
| 26 Dec 2026 | On Connected the owner's menu that picks the AI is in each chat with Manut, and a pick is for all of them, as it was from the main chat. The line under a slow answer opens the menu of the chat it stands in | The service keeps one choice for the workspace (item 238i), and the menu already says that every chat with Manut uses it | Claude | `picksTeamModel` in `chat/model/teamModel.ts` |
| 26 Dec 2026 | The character Manut talks as is named beside the title of each chat of his own, with the card that says what they are good at. The card closes on Escape, which gives the keyboard back to the name, and when something else is pressed | The character goes with every message to Manut in every chat, and only the main chat said so. The card closed only by pressing the name again | Claude | `chat/parts/CharacterPill.tsx` |
| 26 Dec 2026 | In a narrow header a long name stays on one line and gives way together with the title, down to about a dozen letters. The card has all of it | A name may have 48 letters. In the smallest window one of several words broke into four lines and out of the header | Claude | `.head-char-wrap` in `chat/chat.css` |
| 26 Dec 2026 | The team's work, which Connected lists beside the chats, offers none of the three | It takes no message, so a file picked there could only be refused | Claude | `talks` in `threads/ThreadChat.tsx` |

Left out: skills by `$` and the list of plugins stay in the main chats. Connected has neither, Practice lists three samples for every member, and nothing says that a gateway takes a skill's name in another chat. A demo member's chat of its own in Practice still has no menu of made-up AIs.

Not built here: each request from Home in a chat of its own ([383c4b](383c4b-each-ask-its-own-chat.md)), Recents showing a request once (383c4c), and the header as the approved drawing has it (383c4d).
