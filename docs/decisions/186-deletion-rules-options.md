# Item 186: Deletion rules for the pilot: options for the owner

**Awaiting the owner's choice.** Nothing in this file is decided yet. It covers the two questions of issue #114 (row 186
of `docs/plan.md`, left by item 16) before the 7 Dec pilot (PRD E5, US5.2), each with options and one recommendation.
Answer on the issue or to the lead with a letter per question, for example "1C, 2A"; the lead records it in the table at
the end, By `Owner`, and moves row 186 on. Drafted by Claude on 1 Dec 2026 from the code on `pilot/week-1` at `e0fd8e8e`.

## What the code does today

- **A deletion's steps.** An operator asks (`awaiting_owner`). The shop owner says yes, and the wipe runs at once
  (`deleting`, then `deleted`); or says no (`declined`), or lets the link expire. A wipe that stops part way stays
  `deleting` until the operator presses "Finish deleting" (item 16). A shop that never went live has no trial, so it
  never counts in the gate.
- **The gate** (`readGate`, `apps/api/src/pilot.ts:1693`) counts every shop still on the shop list, from the shop's own
  records. A shop whose owner said yes counts in full until the wipe reaches those records. If the wipe stops after
  that, the shop is still listed as "Deleting" but drops out of the gate without a word (`gateInput` reads it as
  `shop: null`). The Pilot gate page shows nothing about deletions. Only "a finished deletion leaves the gate" has a
  test (`apps/api/test/pilot-gate.test.ts:569`); the stopped case was never decided.
- **The session route deletes nothing now.** Item 175 retired `DELETE /v1/tenant/data` on 29 Nov: it answers 410
  `tenant_delete_retired` (`apps/api/src/index.ts:1177`, pinned by three tests), and its decision says never to bring it
  back. The one signed-in way to delete a shop is deleting your own account (item 124), which runs each shop through
  `ownerDeletesShop` (`apps/api/src/pilot.ts:1043`): the same pilot deletion record as the operator's, written before
  anything is wiped, with the owner's account as `askedBy` (`apps/api/test/account-deletion.test.ts:371`). Every wipe
  goes through `tenantDelete`; its only other caller wipes the person's own sign-in (`apple:` or `email:`), never a shop
  (`pilot:`).

## 1. Does a shop being deleted still count in the pilot gate?

Why it matters: the pilot has ten shops (`docs/turning-on.md`), so one shop is about ten points of each share. With ten
shops counted and two paid (20%, under the 25% line), two shops that never paid deleting themselves leave 2 of 8: 25%,
which meets it. A shop whose owner has only been asked counts in every option, since nothing is gone and they may say no.

| Option | Shop owner | Operator | Code |
| --- | --- | --- | --- |
| **A. Today's rule.** It counts until its records are wiped, then leaves the counts with no note | Everything goes, as the deletion page says | Nothing new. A stopped wipe keeps the shop counted until "Finish deleting", or drops it silently once its records are gone | None (one test to pin the stopped case) |
| **B. It leaves at the yes, and the page names it.** The counts move once, on the day of the yes, and a line under them names each shop that left and when | Everything goes | Sees "Left: deleted on (date)" on the Pilot gate page | Small: the gate reads the deletion state the shop list already reads (`readDeletionState`); the page and its practice fake show it |
| **C. It keeps counting.** Before the wipe, the deletion record, which already keeps the shop's name and what went, also keeps three facts: when the trial began, whether the shop had paid ฿499, and whether it was active on day 14 (no, if it left before day 14 ended). The gate counts the shop with them, marked "Deleted", so a shop leaving never helps the shares | Three facts about their trial outlive the yes, so the page's "Delete everything Manut AI stores" must say what stays. It touches the open legal question on keeping Manut AI's own billing records (`docs/handoff.md`, "The gate's rules") | Nothing new; a deleted shop stays on the Pilot gate page, marked | Large: the record, a new list of deletion records in AuthObject, the gate, its page and practice fake, the deletion page's words, tests. It must land before the pilot's first deletion, since facts not kept then cannot be got back |

**Recommendation: C**, because the gate decides whether the pilot passed, and in a ten-shop pilot two unhappy shops
deleting themselves could turn a fail into a pass.

## 2. Does a deletion through the session route keep a pilot deletion record?

Items 124 and 175 answered this after item 16 asked it (above): the old route deletes nothing, and the one signed-in way
to delete a shop keeps the record.

| Option | Shop owner | Operator | Code |
| --- | --- | --- | --- |
| **A. Close it as answered.** Every path that deletes a shop keeps the record: the operator's request with the owner's link, and the owner's own account deletion | Deletes a shop by asking an operator, or by deleting their whole account; either way the record keeps who asked and when | Nothing changes | None: the lead updates row 186 |
| **B. Add deleting one shop from the app.** A signed-in route on `ownerDeletesShop`, so the same record and the owner's own yes through approval-core (an owner-only `command`) | Can delete one shop and keep their account | Sees the shop go, with a record naming the owner's account | Large: the route is small, since `ownerDeletesShop` does the work; the app's screen, its words and its tests are most of it |

**Recommendation: A**, because items 124 and 175 already answered it, and tests pin both halves of the answer.

## Decisions

The owner's answers go here, newest first. None yet.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
