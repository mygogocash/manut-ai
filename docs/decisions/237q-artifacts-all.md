# Item 237q: Artifacts as everything the team made

## The design: where the runtime keeps what was made

Read first; the table below records each call.

| Kind | Practice: kept today | Connected: kept today | What this row adds |
| --- | --- | --- | --- |
| Post | A sample job's draft (`Job.draft`, `runtime/mock/seed.ts`, the teaser post) | A task's newest draft with job `post` (`ShopTask.draft`, `runtime/http/shop.ts`), already read for the activity log | Listed from those drafts, no new store |
| Page | Nothing a job made; public links are refused in Practice | Public links only (`artifacts.list`, `GET /v1/artifacts`), owner only; the API keeps no page a member made | Practice: `made` on two sample jobs (one page finished, one still being made). Connected: named missing; the links stay listed in their own section |
| Sheet | Nothing | Nothing: no draft job is a sheet, and no route keeps one | Practice: a sheet on the daily summary job. Connected: named missing |
| File | Nothing | The daily summary draft (`daily_summary`), a written document for the owner | Practice: a Markdown file on the daily summary job. Connected: the daily summary draft, listed as a file |

Nothing new is stored. One op, `made.list` (`src/runtime/made.ts`), answers a page of items of the workspace shown, and each
runtime builds it from what it already keeps of its jobs. Chat attachments are not listed: on Connected they are files the person
gave the team (item 238d2), not ones it made. What Connected misses (pages and sheets a member makes) needs an API record of
them, a later row; until then the page names them as not kept and lists the public links as before.

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | An item's tag is one of four: Being made, Draft (waits for the owner, nothing went out), Done (finished, kept in the app, for example a summary that went only to the owner) and Live (a post or page that went out to someone). Connected tags its drafts Draft, or Being made while the task still runs. | The board names Draft and Live; Done keeps a finished summary from reading as unsent work. Connected's members draft and never send, so nothing there is Live. | Claude | `MadeStatus` in `src/runtime/made.ts`, `madeItems` in `runtime/mock/host.ts`, `itemOf` in `runtime/http/made.ts` |
| 9 Dec 2026 | Share… on an item opens the existing publish ask (`askToShare`) with the item's own words: a post and a file as Markdown, a sheet as a Markdown table, a page as HTML. It is refused with words while publishing is off, nobody is signed in, the API does not publish, or the person only helps at the workspace, as Share a file is. In Practice the ask is shown, saying Practice publishes nothing, with its Yes off. | Sharing stays one road (CLAUDE.md, "Approvals settle once"). Showing the ask in Practice lets a person see exactly what would be published; a Yes that could only be refused would be a false offer. | Claude | `shareMade` in `src/pages/ArtifactsPage.tsx`, `sharePlanOf` in `src/runtime/made.ts`, `practice` on the share ask |
| 9 Dec 2026 | The list and the links must be one workspace's before a Share… opens its ask, and an ask opened while the workspace changed is withdrawn. | Rule 5: a page of one workspace is never published as another's. | Claude | `shareMade` in `src/pages/ArtifactsPage.tsx` |
| 9 Dec 2026 | Copy copies what the canvas shows: the words as written, a sheet as tab-separated rows. An HTML page is shown as its code, never drawn. | Copy gives only what the person can already see; drawing a member's HTML in the app would run what it holds. | Claude | `copyText` in `src/runtime/made.ts`, `Body` in `src/pages/MadeList.tsx` |
| 9 Dec 2026 | The list reads `MADE_PAGE` (50) at a time behind a Show more button, and the page holds at most `MADE_HELD_MAX` (1000), then stops and says it shows the newest only. A failed next page keeps the list and offers Show more again. | The board says 50 at a time on scroll; a button is reachable by keyboard and testable, and the cap bounds what the page holds (rule 6). | Claude | `MADE_PAGE`, `MADE_HELD_MAX` in `src/runtime/made.ts`, `MadeLoader` in `src/pages/made.ts` |
| 9 Dec 2026 | Each read takes the loader's generation, and a reload (workspace switch, sign-in or switch change) or the page going away drops every read on its way. A failed read is its own state with Try again, never the empty state. | Rules 1 and 2, and a sign-out never leaves a list shown. | Claude | `MadeLoader` in `src/pages/made.ts`, the effect on `viewing` and `blocked` in `ArtifactsPage.tsx` |
| 9 Dec 2026 | Practice lists the sample items only in the sample workspace; one the person helps at, or one they made, lists none. On Connected a helper sees the items from the tasks their own read of the workspace shows, as the activity log does; the links stay the owner's. | Rule 5, and a helper sees no more than they see today. | Claude | `made.list` in `runtime/mock/host.ts`, `madeOf` in `runtime/http/made.ts` |
| 9 Dec 2026 | Open chat opens the item's member's chat with its job beside it (Practice), or Manut's chat with the job beside it (Connected, where tasks' threads are Manut's). The job opens only if the workspace is still the same once the chat loaded. | The board's "traceable to its chat"; the job canvas already shows the draft beside the chat (item 325). | Claude | `onChat` in `src/pages/ArtifactsPage.tsx` |
| 9 Dec 2026 | The empty state's one button, Ask Manut, opens Manut's chat and sends nothing. The row menu (Rename, Download, Delete) is not built. | Nothing is sent without the person's own words. Rename, Download and Delete need a store of the items that Connected does not have; Delete would also need the removal ask. A later row. | Claude | `onAsk` in `src/pages/ArtifactsPage.tsx` |
