# Item rfc7a: `apps/api/src/task-object.ts` in modules, moved and not changed

`docs/perf-baseline.md` section 9.4, row 7. The rule of the item is **move, never change**: every constant, type and
function keeps its body, name and comments word for word; only the file it lives in changes. The class `TaskObject`
stays in `task-object.ts` and the file re-exports every name it exported before, so no other file's import changes.

## The grouping (3,163 lines before)

Lines 1 to 807 are not the class: they are types, limits, the state table, the action-proposal checks and a few
pure helpers. Lines 808 to 3,163 are the class `TaskObject`. The top part moves in five groups, one commit each:

| New file | Holds | From |
| --- | --- | --- |
| `task-types.ts` | every type the object stores or answers with (`TaskDocJSON`, `AttemptJSON`, `ActionProposalJSON`, `DraftJSON`, `OutpostRowJSON`, `Settled`, `SyncAnswer`, ...) | the types |
| `task-limits.ts` | every named limit, id pattern and storage-key prefix | the constants |
| `task-state.ts` | the state table, the command table, `canTransition`, `isSettled`, `notBeginReason`, `effectiveActionState` | the state machine |
| `task-proposal.ts` | request hashing, the reply claim and allowance checks, `proposalFields`, `newProposal`, and the approval-core request each action opens (`replyRequest`, `openReply`, `REQUEST_KINDS`) | the approval side |
| `task-reports.ts` | what a worker reports and drafts: agent-event checks, outpost row helpers, `isDraft`, and the feed routes | the report checks |

Approvals move whole: `proposalFields`, `replyRequest`, `openReply` and `REQUEST_KINDS` are in one file, untouched, and
`packages/approval-core` is not touched.

## What stays, and why

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 10 Dec 2026 | The class `TaskObject` (about 2,350 lines) stays whole in `task-object.ts`, so that file is still over the 1,500-line aim. | Its methods are `private` and reach each other, the storage and `this.ctx` through `this`. Moving them to other files needs a pattern (functions taking the object, a base class per group, or mixins), and that is a change of structure, not a move, against this item's rule. A follow-up item (rfc7b) should choose the pattern with the owner's word and measure it. | Claude | Not applicable: nothing to undo; rfc7b decides. |
| 10 Dec 2026 | Names that were file-private and are now shared across the new files gain `export`, and nothing else about them changes. | A move across files needs it; the new files are internal to the Worker (no route or Durable Object binding names them). | Claude | Merge the file back and drop the `export`s. |
| 10 Dec 2026 | `task-object.ts` re-exports every name it exported before (`export { ... } from`). | Eleven other files and the tests import them from `./task-object`; the item's rule is that the public surface stays. | Claude | Point those imports at the new files, then drop the re-export. |

## Noticed and not fixed (for a later item)

- The API's tests print `uncaught exception ... TypeError: prior is not iterable` from `appendEventsSync` (reached from
  `claimAttempt`) while passing, before and after this item. It is the same on the unmoved file, so it was left alone.
- `canonical` (`requestHash`) and `stableStringify` (`payloadHash`) are the same function under two names. They are moved
  as they are; merging them is a change.

## Checks

Before and after numbers are in the pull request's body (test count, built Worker size, `madge` cycles).
