# Item 237p: a member's allowance offer on the Manut page

## The short design (written before the code)

**What "approved unchanged" means.** One ask is counted when all of these hold, read from its approval-core record as it
settled: its kind is `reply`; it names a routine (the runner's claim, `claim.routineId`, item 237j); a person decided it
(its `decidedBy` does not start with `allowance:`); the option chosen approves; and the revision it was approved at is 1,
so nobody changed its words first (237n's Change revises an ask through approval-core's `reviseTransition`, which moves
it past 1). An ask approved after a change, or declined, is not counted and starts the count again: the owner had to step
in. An ask that expired or was withdrawn says nothing either way and leaves the count as it was. Each ask is counted once,
by its request id, however often its settle is reported (rule 3).

**When to offer.** The owner, never a helper, is offered the allowance for one routine when the routine's last
`OFFER_AFTER_UNCHANGED` (5) counted asks in a row were approved unchanged, and approval-core's `grantAllowance` would
take the routine (it replies, in a window crossing midnight), and the routine's member does that work as a reply
(`@manut/member-grants`' roster: a write of kind `reply`), and no allowance holds on it now.

**Never offered for.** A routine that sends, pays, deletes, briefs or drafts (`not_a_reply_routine`), a daytime window
(`not_a_night_window`), a member whose work there is money, a public post, a payment confirmation, a message or a
command (`not_a_reply_member`), and to anyone but the owner (`not_owner`). Asks of those kinds are never counted.

**How often.** Once the count is reached the card stays in the Manut page's updates until the owner answers it. Not now
records the decline on the routine and empties its count, and the card is not offered again for `OFFER_REST_MS` (30
days) and then only after another 5 unchanged approvals counted after the decline. Turning the allowance off later counts
as a Not now from that moment: the owner took it back on purpose.

**What the card does.** Nothing by itself. Allow for this routine reads the routines again and, only while the same
routine is still offered for the same workspace, opens row 237j's grant on Customize › Routines with its own confirm,
where Turn on is the one press that grants, by the same call as before. Not now writes only the decline.

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | The card says the routine's own name, the hours, and that money, refunds, posts and deletes still ask first, in the words 237j's confirm already uses ("where a customer's project stands") | The flow asks the card to name the routine and what it never covers; the routine's name is the owner's own words, read only by the owner (the routines read is owner-only), and the card's words should not promise something the confirm then words differently. The first screenshot showed "where an order is" above a confirm that said "project" | Claude | `src/i18n/*/alwoffer.ts` |
| 9 Dec 2026 | A routine read that fails shows no card, and the feed below is unchanged; Try again on the page reads the offers again with the feed | The offer is a suggestion, never a state the owner must see; an error banner for it would sit above a feed that is fine | Claude | The `offers` effect in `UpdatesPage.tsx` |
| 9 Dec 2026 | A Not now whose answer was lost keeps the card with "Couldn't confirm Not now" and reads the routines again, dropping the card if the decline did land; pressing again is safe | Rule 7: the outcome is unknown, so the card neither claims it closed nor that nothing changed | Claude | `declineOffer` in `UpdatesPage.tsx` |
| 9 Dec 2026 | The desktop also shows no card in a workspace the person only helps at, and reads no routines there for it | The API never offers one to a helper, and the routines read is the owner's; not asking at all is the plainer guarantee | Claude | `owner` in `UpdatesPage.tsx` |
| 9 Dec 2026 | The e2e runs on Practice's in-process runtime (`e2e/allowance-offer.spec.ts`), not the suite's mock bridge | The mock bridge has no routines; `memory-routines.spec.ts` does the same | Claude | Add routines to `e2e/mock-bridge.mjs` |
| 9 Dec 2026 | The count is taken where a person's decision on a claimed reply settles (the task object), and today's runner opens a claimed ask only while an allowance is on. So on a real workspace a routine with no allowance opens no counted asks yet, and the offer appears only once the runner also opens its claimed night replies as ordinary asks while the allowance is off. That change is the owner's (it sends the owner a LINE card a night) and is in the pull request's "Needs the owner" | Opening asks a routine did not open before changes what a pilot workspace's owner receives, which this row does not decide | Claude | Open claimed replies as asks in `runRoutineOccurrence` when no allowance holds |
| 9 Dec 2026 | The card is drawn from the routine list's `allowanceOffer` at the top of Updates, not posted to the feed | A feed post would stay after a grant or a decline made elsewhere; the routine's own record is the one place the offer is current, and the card goes the moment it is answered | Claude | Add an `allowance.offer` kind to `UPDATE_KINDS` |
| 9 Dec 2026 | Allow does not grant: it opens Customize › Routines with that routine's night confirm open (237j's `nightAsk`), after reading the routines again and finding the same routine still offered for the same workspace | The row: the card grants nothing by itself, and the grant keeps one path and one confirm (rule 4: an offer read before an await is checked again) | Claude | `allowOffer` in `pages/offers.ts` |
| 9 Dec 2026 | Not now is `POST /v1/routines/allowance/decline` with exactly `{ routineId }`, owner only, which records `declinedAt` and empties the count; the card goes only when it resolves, and says it could not when it fails | Rule 2: a failed decline leaves the card as it was, with a way to try again | Claude | `allowanceChange` in `routines.ts` |
| 9 Dec 2026 | The rule is `allowanceOffer` and `offerTally` in `@manut/member-grants` (`offer.ts`), which reads approval-core's `grantAllowance` and the roster | Both packages hold what decides it: what may be granted, and what the member's work is | Claude | Move it into approval-core with a roster argument |
| 9 Dec 2026 | Named limits: `OFFER_AFTER_UNCHANGED` 5, `OFFER_REST_MS` 30 days, `OFFER_SEEN_LIMIT` 50 request ids kept per routine (oldest dropped), `OFFERS_SHOWN` 3 cards at once | Rule 6. Fifty ids are ten times the count, so a report that arrives late still finds its id | Claude | The constants in `offer.ts` and `pages/offers.ts` |
| 9 Dec 2026 | Practice seeds its night-replies routine with five unchanged approvals, so the card shows there and the e2e can go from it through the grant's confirm | Practice has no asks of its own to count | Claude | `OFFER_SEED` in `runtime/mock/host.ts` |
