# Item 383c4c: Recents holds the chats alone

The third part of item 383c4 (`docs/design/team-first/README.md`, section 4), after [383c4b](383c4b-each-ask-its-own-chat.md), which made each thing asked of Manut on Home a chat of its own. Paths are under `apps/desktop/src/`.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 26 Dec 2026 | The list of chats in the side menu holds chats alone. The team's work, which the connected service gives beside them (its newest 50 tasks), is not in it, whether it goes on, waits for the person or is done | A request stood there twice, as the chat it was asked in and as the job it became, and the jobs of a busy team would bury the chats. The approved drawing lists only what was asked, and the list's own words speak of chats | Claude | `inRecent` in `sidebar/menu.ts` |
| 26 Dec 2026 | A job is found where its member is: in the team above the chats while it goes on, on the member's page, on Home, and in Needs you while it waits. History still lists jobs and chats together | These were there before, and did not change | Claude | The row above |
| 26 Dec 2026 | A job that the person pinned in the list stays there, until they unpin it. One under Done for now leaves the list with the rest | A pin is the person's own word on where a row stands. Done for now came mostly by itself, after quiet days | Claude | `inRecent` in `sidebar/menu.ts` |
| 26 Dec 2026 | Recent, which Search opens on, holds chats alone too, and a typed word still finds jobs. This narrows the 4 Dec row on the five newest chats in [323-redesign-sidebar.md](323-redesign-sidebar.md) | It is the same list, five rows long, and one request took two of them | Claude | The `recent` group in `palette/groups.ts` |
| 26 Dec 2026 | The team's work is not put under Done for now after quiet days any more | It is in no list that the mark would move it in. Marks are kept for 500 rows, and these would push out the chats' own | Claude | The filter in `sidebar/RowsWatcher.tsx` |

Left out:

- A dot on a chat's row while the work it started goes on. The approved drawing has none there. The member's row above has it.
- The way from a job back to the chat it was asked in. A job leads to its member's main chat. The service knows which chat holds a job, and would have to say so in the list of jobs.
- Right words for a person who only helps at a workspace. Their list is empty and says that a new chat starts one, as it did before, but only the owner chats with Manut there. That needs new words in five languages.

Not verified: the browser test runs over a stand-in for the service. Nobody has used it with the real one.
