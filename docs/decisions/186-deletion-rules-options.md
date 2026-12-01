# Item 186: Deletion rules for the pilot: options for the owner

**Decided on 1 Dec 2026: the owner chose 1B and 2A** (22:54 Bangkok), recorded in the table at the end. 1B is built on
the same branch (pull request #123): a shop leaves the pilot gate's count once its owner says yes to deleting it, and the
gate and the console's Pilot gate page name it and why (`docs/pilot-api.md`, "The pilot gate"). 2A needs no code. The
options are kept below as the owner weighed them, for the two questions of issue #114 (row 186 of `docs/plan.md`, left by
item 16) before the 7 Dec pilot (PRD E5, US5.2). Drafted by Claude on 1 Dec 2026 from the code on `pilot/week-1` at
`e0fd8e8e`.

## What the code did before the owner's choice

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

Newest first: Claude's calls in building 1B and in answering its review, then the owner's two answers.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 1 Dec 2026 | Row 186 of `docs/plan.md` moves from `owner` to `started (docs/deletion-rules-options)` on this branch, citing the owner's 1B and 2A, and `docs/backlog.md` is written again from it; the GitHub issue sync is left to the lead at merge | Qodo's first finding on pull request #123, which the owner, through the lead, asked fixed with every other finding, although a helper leaves the plan's status column to the lead. `started` is what the row is until it merges, when the lead marks it `done`. The sync publishes the plan to the issues and the project, so it runs from `pilot/week-1` | Claude | The lead's mark at merge |
| 1 Dec 2026 | The gate reads which owners said yes after it has read every shop, and that list decides; a shop on it whose read failed does not fail the gate. Replaces the part of the `GET /pilot-deletions/confirmed` row below that read the list first and skipped those shops' records | Qodo's review of pull request #123: a yes landing between the gate's read of the list and its read of that shop counted the shop after its yes, or, once the wipe had taken its records, dropped it from both `shops` and `leftOut`. A yes is stored before anything is wiped, so a list read after every shop holds every yes those reads could have seen. The three tests that land a yes in the middle of a gate request fail on the earlier code | Claude | Read the list before the shops again (`readGate`, `apps/api/src/pilot.ts`) |
| 1 Dec 2026 | The practice fake leaves the deletion page's demo links out of `leftOut`, telling them apart by their demo tokens rather than by a new field on the record | Those links are about copies of Khao Soi Nimman, a shop the console never lists. Their tokens also tell them apart in a practice world a browser saved before this, so the world's version stays 14 | Claude | Give the demo records a field of their own and raise the world's version |
| 1 Dec 2026 | A shop someone began to make in the app and never finished, deleted with their account, is named in `leftOut` too | The record does not say whether a shop was ever listed. Leaving it out would need a new fact on the record for a make that stopped, was never tried again, and was then deleted with an account | Claude | Stamp the record with whether the shop was listed when its confirmation opened, and filter on it |
| 1 Dec 2026 | A shop that never went live, which an operator deletes alone, is not named | Nobody said yes, and such a shop had no trial, so it never counted: naming it would explain no move in the shares | Claude | List records with no confirmation too, under a reason of their own |
| 1 Dec 2026 | The gate names left-out shops from the records of deletions their owners said yes to (`GET /pilot-deletions/confirmed` on AuthObject), finished ones included, and never reads a left-out shop's own records; a read of those records that fails answers 503 `gate_unavailable` | The usual yes runs the wipe at once and takes the shop off the list, so a gate that named only listed shops would almost never name one. A stopped wipe can leave a shop's records unreadable, which must not fail the gate | Claude | Name only shops still on the registry (`readGate`, `apps/api/src/pilot.ts`) |
| 1 Dec 2026 | Each `leftOut` entry carries `reason: "deletion_confirmed"`, `confirmedAt` and, once the record says so, `deletedAt`, oldest yes first. The console shows "Deleted (date)" or "Deletion not finished" beside each name, and reads a missing `leftOut` (an API from before) as none | One reason code, so a later reason needs no new field. The two marks are the console's own words for a finished and a stopped deletion | Claude | Drop `deletedAt` and the marks |
| 1 Dec 2026 | Question 2: 2A, closed as answered, no code | The owner picked 2A from the options above (22:54 Bangkok): item 175 retired the session route, and account deletion keeps the pilot deletion record (item 124) | Owner | A new answer from the owner |
| 1 Dec 2026 | Question 1: 1B, a shop leaves the pilot gate's count once its owner says yes to deleting it, and `GET /v1/admin/pilot/gate` and the console's Pilot gate page name it and why | The owner picked 1B from the options above (22:54 Bangkok), over A (today's silent drop) and C (keeping three trial facts after the deletion) | Owner | A new answer from the owner; C would add a snapshot to the deletion record |
