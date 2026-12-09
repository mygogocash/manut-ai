# Item 237q2: what 237q left, Connected keeps what members made, and an item's Rename, Download and Delete

## The design: where Connected's pages and sheets come from

Read first; the table below records each call.

- **Who makes them today.** Nothing on Connected. The API's four worker jobs (`apps/api/src/workers.ts`, `JOBS`) are a reply,
  a post, the daily summary and a books append. The append writes rows into the owner's own Google sheet (item 102), which is
  the owner's file in Google, not a sheet the app keeps. The 238-series items made chat files the person gives the team (238d,
  238j), not things the team made. So the store is the record ready for the first producer.
- **Where they are kept.** In the workspace's TenantObject beside its artifact links (`apps/api/src/made-store.ts`), so tenant
  export reads them and tenant deletion wipes them, with the same synchronous-transaction pattern: a record, a body and, per
  attempt, a source key that makes a second keep answer the first.
- **How Connected lists them.** `made.list` merges the API's pages (`GET /v1/made`) with the task drafts it already lists, on
  one cursor of time and id.

| Kind | Kept on Connected after this row | Rename and Delete |
| --- | --- | --- |
| Post, file (a task's draft) | The task's newest draft, as in 237q | No: the draft is the task's record; Download only |
| Page, sheet | `made-store.ts`, once a job keeps one through `keepMade` | The owner's, Delete through the removal ask |
| Practice's samples | In memory, the sample workspace only | Yes, the same ask, the sample only |

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | Delete on a Live item takes it off the app's list only, and never takes down what went out. The ask says so: "This takes it off this list only. What went out stays where it went: take it down there if you need to." The note after it says the same. On Connected nothing is Live yet (its members draft and never send), so this is Practice's today. | Taking a post down from where it went is a public act with its own approval, not a side effect of tidying a list (CLAUDE.md, "Approvals settle once"). Saying it in the ask means nobody believes a deleted row unpublished anything. | Claude | `made.ask.deleteLive` and `made.removedLive` in `src/i18n/*/made.ts`, `live` in `ChangeState` (`src/pages/madeChanges.ts`) |
| 9 Dec 2026 | Rename and Delete are offered only for an item marked `changeable`: every Practice sample, and on Connected an item the API keeps in a workspace the person owns. A task's draft (post, daily summary) is never renamed or deleted from here; a helper never changes anything, and the API refuses them `owner_only`. | A draft is part of its task's record and history; deleting it from a list would leave the job pointing at nothing. 237q's rule is that a helper sees and does not change. | Claude | `changeable` in `src/runtime/made.ts`, `keptItem` in `src/runtime/http/made.ts`, `madeRoute` in `apps/api/src/made.ts` |
| 9 Dec 2026 | The menu sits on the open item (a "⋯" button in the canvas's header), not on the row. | A row is an option of a listbox, which may hold no button of its own; the board's hover ⋯ on a row would break the list's keyboard and screen-reader use. Opening a row is one click or Enter, so the menu is one step away. | Claude | `ItemMenu` in `src/pages/MadeList.tsx` |
| 9 Dec 2026 | A name is the artifact links' title rule: 1 to 120 characters once trimmed, on one line. The API (`isMadeName`), the desktop (`madeNameRefusal`) and Practice check the same rule, on a keep and a rename. | One rule for a name, and any item can then be shared under its own name without a second check failing. | Claude | `isMadeName` in `apps/api/src/made-store.ts`, `madeNameRefusal` in `src/runtime/made.ts` |
| 9 Dec 2026 | A rename sends `was`, the name the person saw, and is refused `made_changed` if the item is now named otherwise; a removal ask names the item's exact name and its delete is refused `made_changed` after a rename. | Rule 4: a decision is bound to the exact thing it covered, and a late rename never undoes a newer one. | Claude | `rename` and `remove` in `apps/api/src/made-store.ts` |
| 9 Dec 2026 | Limits: a body at most 128 KiB as JSON (`MAX_MADE_BYTES`), at most 100 items a workspace (`MAX_MADE`, a keep past it refused `too_many`, nothing dropped), a list page at most 50 items (`MADE_PAGE`) and 1 MiB of bodies (`MADE_PAGE_BYTES`), a sheet at most 1,000 rows of 50 cells. | Rule 6. 128 KiB is an artifact page's size, so any item can be shared; 100 items of that size bound one workspace to 12.5 MiB and keep the export one answer; 1 MiB a page stays far inside the shell's 16 MiB answer. Refusing at the cap keeps every item the owner's to delete. | Claude | The constants in `apps/api/src/made-store.ts` |
| 9 Dec 2026 | A keep is once per attempt: the attempt's id is kept with the item's id, a second keep answers the first item, and a keep of an attempt whose item was deleted answers `item: null` and makes nothing. | Rule 3: a retried or replayed job never makes a second item, and never brings back one the owner deleted. | Claude | `keep` in `apps/api/src/made-store.ts` |
| 9 Dec 2026 | A helper reads `GET /v1/made` only once the owner lets them see chats, as `GET /v1/tasks`; otherwise 403 `owner_only`, which the desktop lists as nothing kept (that helper sees no task either). | An item is a job's, and a helper sees the jobs that switch shows them (237q's rule). | Claude | `madeRoute` in `apps/api/src/made.ts`, `readKept` in `src/runtime/http/made.ts` |
| 9 Dec 2026 | Connected pages both sources with one cursor, `<ms>:<id>` of the last item listed, which the API takes as `at` and `id`; a page stops at the API page's last item while the API has more. The API takes any id of `[A-Za-z0-9._:-]` as a cursor, since a draft's id is only compared. | Nothing listed twice and nothing skipped whichever source a page ends on (tested with pages of 1, 2, 3 and 50). | Claude | `madePage` in `src/runtime/http/made.ts`, `cursorOf` in `apps/api/src/made-store.ts` |
| 9 Dec 2026 | An API older than this item answers `GET /v1/made` 404: pages and sheets are then named as kept nowhere, as in 237q. Any other failure fails the read in words, never an empty list. | Rule 2: "the read failed" and "there is nothing" are two states. | Claude | `readKept` in `src/runtime/http/made.ts` |
| 9 Dec 2026 | Download saves what Copy gives, as a txt, md, html or tsv file, through a second shell command beside the CSV one (`save_text_file`, `csv_save.rs`), which refuses any other kind before its dialog opens. A plain browser says Download works in the app. | 237q's decision: never draw a member's HTML; a page is saved as its code. A second command keeps the CSV command's suggested `.csv` as it is, and the page still sends no path and holds no save permission. | Claude | `save_text_with` in `src-tauri/src/csv_save.rs`, `saveText` in `src/pages/saveFile.ts` |
| 9 Dec 2026 | A rename or a delete whose answer was lost says "We couldn't confirm this", reads the list again, and keeps the form or the ask; Delete pressed again uses the same approval. | Rule 7: a lost answer is unknown, not "nothing changed". | Claude | `saveRename` and `confirm` in `src/pages/madeChanges.ts` |
| 9 Dec 2026 | The consumed removal marker keeps no name (`madeRemoval`'s `blank`). | A deleted item's name should not outlive it in storage; the audit entry names the id only. | Claude | `madeRemoval` in `apps/api/src/removal-approval.ts` |
