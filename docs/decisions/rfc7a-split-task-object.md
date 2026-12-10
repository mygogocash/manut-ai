# Item rfc7a: `apps/api/src/task-object.ts` in modules, moved and not changed

`docs/perf-baseline.md` section 9.4, row 7. The rule of the item is **move, never change**: a constant, type or function
that moved keeps its body, name and comments word for word. What changes is the file it lives in, and a name gains
`export` when a second file uses it. The class `TaskObject` stays in `task-object.ts`, which exports the same 20 names as
before, so the 43 files that import from it (16 in `apps/api/src`, 27 in `apps/api/test`) did not change.

## The modules

The original was 3,163 lines. Lines 808 to 3,163 are the class `TaskObject` (2,356 lines). Lines 1 to 807 were imports,
types, limits, tables and helper functions, and they moved in six groups found from what calls what. Each group is one
commit; the first two were made on another Mac before the rest.

| File | Lines | Holds | Why it is a group |
| --- | ---: | --- | --- |
| `task-types.ts` | 242 | Every type the object stores or answers with: `TaskDocJSON`, `AttemptJSON`, `ActionProposalJSON`, `DraftJSON`, `OutpostRowJSON`, `Settled`, `SyncAnswer` and the others | A type calls nothing and the other modules read it, so the new modules and the class take the shapes from one file. |
| `task-limits.ts` | 84 | The named limits, id patterns and storage-key prefixes: `MAX_BODY_BYTES`, `LEASE_SECONDS`, `MAX_OUTPOST_ROWS`, `PRESS_ID`, `ALLOWANCE_ID`, `OUTPOST_ROW` and the others | Each limit is named once, here, whichever of the class and the checks reads it. `task-object.ts` still exports the five that other files import. |
| `task-state.ts` | 91 | `TRANSITIONS`, `KNOWN_STATES`, `KNOWN_FUNDING`, `canTransition`, `isSettled`, the client `COMMANDS`, `notBeginReason` and `effectiveActionState` | Constant tables and plain functions of a task document or of an action's state. Many routes of the class call them, and so do `workers.ts` and `task-list.ts`. None of them reads storage. |
| `task-hash.ts` | 72 | `requestHash` (a request bound to its idempotency key) and `payloadHash` over `actionHashable` (an approval bound to its exact action), with the two serializations under them | Each is a serialization and a SHA-256. The write routes call `requestHash`; the proposal checks, two ask routes and the begin gate call the other two. |
| `task-proposal.ts` | 238 | The approval side: `proposalFields`, `newProposal`, `replyClaimOf`, `standingAllowanceOf`, `isRole`, and the approval-core request each operation opens (`REQUEST_KINDS`, `WORKER_OPERATIONS`, `JOB_REQUEST_OPTIONS`, `REPLY_REVISION`, `replyRequest`, `openReply`) | What a person is asked to approve, and how its request opens through `approval-core`, read in one file. `packages/approval-core` is not touched, and no second way to open or settle a request was added. |
| `task-reports.ts` | 80 | What a worker or the control plane reports: `isAgentEvent`, `toolEventId`, `endsCall`, `closingEnd`, `isDraft` and `isPlainObject` | The checks call nothing in the class and read only the limits and the types. |
| `task-object.ts` | 2,503 | The class `TaskObject` (2,356 lines), the feed-route test (`FEED_ROUTES`, `touchesFeed`), the imports, and the re-exports | The class is not moved, and neither is the feed-route test beside it. See the decisions below. |

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 10 Dec 2026 | Each group was checked against the original text by a script kept outside the repository, as well as by the tests. For each of the original's 3,027 non-blank lines it looks for the line in the new files, with a leading `export ` ignored: none is missing, and the 144 lines that are new are import and export statements, the header comment of each file and the braces that close them. The built Worker (`wrangler deploy --dry-run`) has the same 1,860 named functions as the original's. | The tests assert behaviour, not text, so they cannot tell a changed line from an unchanged one. | Claude | Not applicable: the script is not in the repository and nothing depends on it. |
| 10 Dec 2026 | The two hashes are a file of their own, `task-hash.ts`, and `ALLOWANCE_ID` is in `task-limits.ts` with the other id patterns. This replaces the first plan in this file, which put request hashing in the proposal file. | `requestHash` binds an idempotency key to a request and only the write routes call it, so in the proposal file it would have sat among the approval rules. `payloadHash` and `actionHashable` bind an approval to its action. Side by side, `canonical` and `stableStringify` show they are one function (below). `ALLOWANCE_ID` is read by one check and by the class, and it is an id pattern like `PRESS_ID` and `ABOUT_ID`. | Claude | Revert this pull request (what it touches is in the last row). |
| 10 Dec 2026 | `FEED_ROUTES` and `touchesFeed` stay in `task-object.ts`, above the class. This replaces the first plan, which put the feed routes in the reports file. | The pattern lists the routes that `route()` handles, so a route added to the class and its line in the pattern change in one file. It is 13 lines, its one caller is the class's `fetch`, and `shop-feed.test.ts` imports it from `./task-object`. | Claude | Cut the 13 lines into a new file and import `touchesFeed` in `task-object.ts`, which keeps re-exporting it. |
| 10 Dec 2026 | `isRole` is in `task-proposal.ts` and `isPlainObject` is in `task-reports.ts`. | `isRole` checks the role a decision names against approval-core's `ROLES`, so it sits with the approval-core vocabulary. `isPlainObject` is read by `isDraft` and by two ask routes in the class, so it went with the check that needs it and is exported. | Claude | Move the function to the other file and change its import line in `task-object.ts`. |
| 10 Dec 2026 | A name gains `export` only when a second file uses it. `TRANSITIONS`, `ACTION_ALLOWLIST`, `replyRequest`, `canonical` and `stableStringify` stay private to their new files. | A move across files needs the export and no more than that. The new files are internal to the Worker: no route or Durable Object binding names a file, only the class. | Claude | Revert this pull request. |
| 10 Dec 2026 | `task-object.ts` still exports every name it exported before (20: nine types, five limits, `KNOWN_STATES`, `effectiveActionState`, `JOB_REQUEST_OPTIONS`, `REPLY_REVISION`, `TaskObject` and `touchesFeed`), so no importer changed. | Re-exporting keeps this pull request out of the 43 files that import from it, so it cannot conflict with other work in them, and each test still runs against the names it ran against. | Claude | Point each importer at the new file for its name (`grep -rn 'from ".*task-object"' apps/api` lists them), then drop the re-export lines at the top of `task-object.ts`. |
| 10 Dec 2026 | The class `TaskObject` (2,356 lines) stays whole in `task-object.ts`, so that file is still 2,503 lines, over the 1,500-line aim. | Its methods are `private` and reach each other, the storage and `this.ctx` through `this`. Of its 75 methods, 15 (130 of their 1,956 lines) never mention `this`, so moving those alone would not shrink it. Moving the rest needs a pattern (functions that take a context object, a base class per group, or mixins), and that is a change of structure, not a move, against this item's rule. A follow-up item (rfc7b) should choose the pattern with the owner's word and measure it. | Claude | Not applicable: nothing to undo; rfc7b decides. |
| 10 Dec 2026 | Comments in other files that name `task-object.ts` for a name that moved are left as they are (the list is below). | A comment is not code that moved, and the files are ones other work changes. A reader who follows a pointer finds the name with one `grep`. | Claude | Edit each comment to name the new file. |
| 10 Dec 2026 | Undoing this item is reverting its pull request. | It restores `task-object.ts` and deletes the six new files. It touches no other source file, test or fixture, because only `task-object.ts` and the new files import the new files (checked with `grep` on 10 Dec 2026), and the four doc lines named below go back to naming `task-object.ts`. | Claude | `git revert` of the pull request's merge commit; run the API's tests after. |

## Docs that named a moved item's file

`docs/connected-writes.md` (`isSettled`, now `task-state.ts`), `docs/phase-0-spikes.md` (`DraftJSON`, now `task-types.ts`)
and `docs/browser-control.md` (`OutpostRowJSON`, now `task-types.ts`; `alarm` and the outpost-close route stay in
`task-object.ts`). The earlier decision files keep their rows as they were written.

## Noticed and not fixed (for a later item)

- The API's tests print `uncaught exception ... TypeError: prior is not iterable` twice, from `appendEventsSync` (reached
  from `claimAttempt`), while passing. The log is the same on the original file, so it was left alone.
- `canonical` (`requestHash`) and `stableStringify` (`payloadHash`) are the same function under two names, now in one file.
  Merging them is a change.
- Three methods of the class write the same log compaction (`appendEvent`, `appendEventsSync` and `commit`), two write the
  rate-limit stamps (`takeWriteStamp` and `takeWriteStampSync`), and two apply the five-minute rule that turns an
  orphaned `dispatching` action into `unknown` (`readAction` and `beginDispatch`). They are candidates for rfc7b.
- The comment above `pruneExpired` begins with the comment `load` should have (the versioned document and its migration),
  so `load` has none. Its last sentence ("Storage keys are listed, not scanned by prefix") no longer describes the code,
  which lists the keys by prefix.
- `docs/connected-writes.md` cites `task-object.ts:1573` for where an attempt is closed `cancelled`. Line 1573 of the
  original is inside `askSubmit`, so the number was wrong before this item. The code it means is `endAttempt` and
  `closeAttemptSync`.
- Comments that still name `task-object.ts` for a name that moved: `job-flow.ts` (lines 133 and 194, `DraftJSON` and
  `REQUEST_KINDS`), `workers.ts` (12, `DraftJSON`), `approvals.ts` (28, `REQUEST_KINDS`), `jobs-next.ts` (52, `PRESS_ID`),
  `task-listing.ts` (11, `MAX_EXPORT_ATTEMPTS`), `made-store.ts` (119, the draft's `member` code),
  `apps/desktop/src/runtime/http/testkit.ts` (424 and 430, `JOB_REQUEST_OPTIONS` and `replyRequest`), `shop.ts` (31, an
  attempt) and `apps/web/test/appKit.ts` (16, `replyRequest`).

## Checks

Run on 10 Dec 2026 on the Mac Studio, before merging `alpha`; the original is `1dbeabff4`, the parent of the first commit.

| Check | Original | This branch |
| --- | --- | --- |
| `pnpm --filter @manut/api test` | 147 files, 2,620 tests, and the 9 Access/admin and 41 one-origin contract checks | The same, at the unfinished second commit and after each commit that followed |
| `pnpm --filter @manut/api typecheck` and `pnpm lint` | Exit 0 | Exit 0 |
| Built Worker (`wrangler deploy --dry-run`) | 936.97 KiB, 269.11 KiB gzip (959,458 bytes), 1,860 named functions | 936.91 KiB, 269.01 KiB gzip (959,394 bytes), the same 1,860 |
| Import cycles among `apps/api/src` (a script over the imports, because `madge` is not installed on this Mac and `pnpm dlx` would download it) | 4 groups counting type-only imports, 1 counting runtime imports only | The same members; none of the six new files is in one |
