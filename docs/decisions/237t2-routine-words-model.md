# Item 237t2: a routine in the owner's own words on Connected, through the allowance

What 237t (`237t-routine-words.md`) left: on Connected, `routine.propose` answered `needs_model`. It now asks the workspace's free
allowance (304b, 304c) for the reading, and the card, Add this routine and every ask after it are 237t's, unchanged.

## The design

**Where the model call is made: a new allowance route that holds the instruction, `POST /v1/buddy/hosted/routine`.** The other
choice was the desktop sending a fixed instruction through the existing whole-answer route, `POST /v1/buddy/hosted/chat`.

| | The desktop through `/chat` | A route of its own (chosen) |
| --- | --- | --- |
| The instruction's place | In the page, sent with every call | In the Worker (`ROUTINE_INSTRUCTION`), never sent |
| A tampered page | Can send any instruction and get any text back, and the model's raw text reaches the page | Can only choose 80 code points of words; it gets back only a reading the package's strict reader passed, or which part was unclear |
| A second delivery | `/chat` takes no `requestId`, so a second post spends again | `requestId` is the meter's `requestKey`, claimed in the hold's own transaction: 409 `already_sent` |
| Cost per call | The page sets the system text; the output bound is chat's 1,024 tokens | A fixed short instruction and 120 output tokens, a fraction of a chat message's worst case |

A page that can call `/chat` at all could already spend the allowance on any text, so the new route gives a tampered page
nothing it did not have. What it adds is that the routine feature cannot be turned into something else, that the model's
text never leaves the Worker, and that a retried Enter is spent once.

**The model proposes; the package decides.** The model's answer is untrusted: `readRoutineAnswer` in `@manut/routine-rules`
(`src/answer.ts`) takes exactly the shapes listed at its top (a kind of work and a daily, weekly, monthly or window timing, or
`{ unclear: "when" | "what" }`) and refuses everything else, with no repair. The API checks the reading with `createRoutine`
and answers only the reading. The desktop reads that answer again with the same package (`routineAnswerOf`) and makes the card
through `proposalOf` (`src/runtime/routines.ts`), which is `createRoutine` with the owner's words as the name, the same function
Practice's reader now ends in. So `asksFirst` is the package's answer for the kind of work: the answer has no field for it, and
an answer that carries one is refused.

**One request per Enter.** The page makes the id (`WordsReads` in `src/pages/routineWords.ts`) before the call. A second Enter
while one is on its way for that workspace sends nothing. A new Enter after any answer is a new request, since the owner asked
again; nothing asks again by itself.

## Calls

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | Practice's ja, ko and zh "could not tell" words say that Practice reads English only, so Connected's model readings use words of their own (`routines.words.modelWhen`, `routines.words.modelWhat`, and `routines.words.unclear` for an answer the reader refused) | A model reads any language, so Practice's words would be untrue on Connected | Claude | `unclear` in `src/runtime/http/routineWords.ts` and the keys in the four `i18n/*/routines.ts` |
| 9 Dec 2026 | Each state of the allowance has its own words. `not_enabled` is off ("the free AI allowance is off for this workspace"), 402 is spent, `consent_required` asks for the Permission setting, and 503 with a code or 429 is unreachable. A lost answer, a 5xx with no code, a 409 `already_sent` and a wait past the limit are each "we could not confirm" (`unconfirmed`). `needs_model` is kept only for a 404 that is not the allowance's (an API that has no such route) | Rule 7: say only what is known. Off and spent are not "no model", and a lost answer may have been made and counted | Claude | `proposeThroughAllowance` in `src/runtime/http/routineWords.ts` |
| 9 Dec 2026 | The desktop waits at most 45 seconds for the reading (`PROPOSE_WAIT_MS`). Past it the page says we could not confirm, a request that has not left is stopped, and a late answer is dropped | Rule 6. The call is one small answer that takes a few seconds; the session layer has no time limit of its own, and the box must not stay busy forever. It is "could not confirm" because the call may still be made and counted | Claude | `PROPOSE_WAIT_MS` |
| 9 Dec 2026 | The answer is at most 400 characters (`MAX_ROUTINE_ANSWER_CHARS`, UTF-16 units). Past it, the whole answer is refused as unclear, never cut. The call may make at most 120 output tokens (`ROUTINE_MAX_OUTPUT_TOKENS`), and the body at most 2 KB | Rule 6. The longest valid answer is under 120 characters. A cut JSON object is not one, and the token bound keeps each call's worst case small on the allowance | Claude | the constants in `packages/routine-rules/src/answer.ts` and `apps/api/src/buddy-hosted.ts` |
| 9 Dec 2026 | The reader takes no stock trigger, monthly days 1 to 28 or `last` only, weekdays with none named twice, and clocks as exactly `HH:MM` | The package's own ranges (`checkTrigger`). Words cannot be checked against a shop's stock, and Practice's reader never proposes one. A day named twice is an answer that went wrong | Claude | `triggerOf` in `packages/routine-rules/src/answer.ts` |
| 9 Dec 2026 | The night-window rule (a window only for a reply, any other night work daily at its start) moved into the package as `proposedTiming`, used by Practice's reader, the API's check and the connected runtime | One rule in one place, so the same reading makes the same routine on both runtimes | Claude | `proposedTiming` in `packages/routine-rules/src/answer.ts` |
| 9 Dec 2026 | `callModelNamed` in the gateway: a whole-answer call that passes a `requestKey` to the meter. `callModel` is unchanged for its other callers | The meter's claim already existed for the stream (304c). The whole-answer road only needed to pass the key on and say `already_sent` | Claude | `callModelNamed` in `apps/api/src/model-gateway.ts` |
| 9 Dec 2026 | A proposal on Connected has the package's default zone, as Practice's does | `routine.create` sends no zone, and the API then makes the routine in the package's default zone. The card shows when it runs in that zone | Claude | `proposalOf`'s `timeZone` argument |
| 9 Dec 2026 | The call is a new allowance route, `POST /v1/buddy/hosted/routine` with `{ requestId, words }`, holding a fixed instruction, and not the desktop calling `/v1/buddy/hosted/chat` with one | The table above: the instruction cannot be changed by a page, the model's text never leaves the Worker, a second delivery is spent once, and each call costs less. The gateway's one model, no model menu | Claude | Remove the route (`BUDDY_HOSTED_ROUTINE_PATH` in `apps/api/src/buddy-hosted.ts`, its rate-limit line in `index.ts`, `test/buddy-hosted-routine.test.ts`), and make `routine.propose` in `src/runtime/http/host.ts` answer `needs_model` again, with its tests in `owned.test.ts` |
