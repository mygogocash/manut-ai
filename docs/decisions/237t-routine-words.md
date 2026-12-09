# Item 237t: a routine said in the owner's own words, and each routine's last run

The design is `docs/design/redesign/flows/more.md`, "Automations: routines" (steps 1 to 4, the Error state, and "Run now on a
routine that sends still asks"), and the canvas's Brain and StatesCustomize boards (237d).

## The design

**The words become a card, never a routine.** Customize's routines half has a words box under the list. Enter sends the words to
the runtime as `routine.propose` (`src/runtime/routines.ts`), which answers a proposal: the name, the kind of work, the timing, the
timing in words and whether it asks first, all through `@manut/routine-rules`' own `createRoutine`, so a proposal is always a
routine the package would make, and one that replies, sends, pays or deletes always asks first. The page shows it as a card in the
list's place for new things: When, What, and either "It asks you before each send" or "It only drafts: nothing leaves without
you", with Add this routine and Cancel. Nothing is saved until Add this routine, which is the same `routine.create` the New routine
form sends, with no `asksFirst` (the package decides). Cancel closes the card and leaves the list exactly as it was; the words
stay in the box so the owner can change them. Confirming saves the routine only: it grants no allowance (row 237j's night replies
stay off until the owner turns them on in their own confirm), so every send of every run still asks through
`packages/approval-core`.

**Practice reads the words itself; Connected says it needs a model.** Practice has no model either, so its runtime reads the
words with a small reader of its own (`src/runtime/mock/routineWords.ts`): a time ("at 9", "9:30", "9pm", "morning", "evening",
"night"), how often ("every day", "weekdays", "every Monday", "on the 1st", "last day of the month", "every night") and what
kind of work ("reply", "post", "send", "remind", "pay", "delete", "summary", "draft"), in English. What it cannot read it says it
cannot ("I could not tell when it should run. Try: every day at 9"), never a guess. The connected runtime answers
`routine.propose` with `needs_model` and the honest line the page has said until now ("Not yet: this needs a model, and none is
connected"); no card is ever made up there. Row 304b gives it a model, and only then a card.

**Last run.** The API's `RoutineView.lastRun` is kept through the HTTP view (`src/runtime/http/view.ts`) into `RoutineRow.lastRun`.
A row says Ran (with when, in the viewer's own zone), Failed or Skipped with the reason in plain words, Missed, or Running. Three
states are kept apart: a run (the line), `null` (never ran: "Not run yet"), and `"unknown"` (the runtime could not read it, an
older API that sends no `lastRun` or one this build cannot read: "Could not read the last run"). A shop schedule, which has no
runs the API reports, has no `lastRun` at all and no line. See the run opens the run's job in the job canvas when the run started
one (`taskId`); a run that never started a job has nothing to open and says all there is in its line.

**Run it again uses a new owner route, `POST /v1/routines/run`.** No existing route fits: `POST /v1/jobs/redo` runs a task
again and needs a note, and a routine's run may have no task (a reply routine with nothing to answer, a run that failed before its
job). The new route takes exactly `{ routineId, press }` from the owner's own session (a helper is refused `owner_only` in the
handler), and claims the run through the clock's own transaction (`POST /routines/claim`, routine-store.ts), with the press as its
idempotency key: the same press twice is one run, a second press while the routine's run is still running is refused `running`,
and a run that would not start (paused, the team paused, a switch off) is refused with its reason and nothing written. Its job is
any run's job, started by the owner, and it never uses a standing allowance, so what it drafts that would reply, send, post, pay
or delete waits for the owner. Practice's `routine.run` makes a Practice job, and a routine that asks first puts its ask in Needs
you through the same Practice ask every job's send uses.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | After 237p merged, a routine row, a connected routine read, the store's actions and the mock's routine all carry both items' fields side by side: `lastRun` (237t) and `allowanceOffer` (237p). Neither changes the other: Run it again never uses an allowance, and an offer's Allow still opens 237j's own confirm | The two items touch different questions (what a run did, and whether night replies are offered), so the merge keeps both and the tests of both | Claude | The merge commit on `feat/routine-words` |
| 9 Dec 2026 | The Automations page and a member's Schedule tab get a team routine's last run only when it ended done or failed; skipped, missed and running runs leave them as before | Those pages read any status but a done one as a failure (`statusOf` in `src/pages/Automations.tsx`), and a run skipped while paused is not one | Claude | `teamRoutineOf` in `src/runtime/http/view.ts` |
| 9 Dec 2026 | Practice gives a routine's run to the member the API would (reply to Nam, a send or draft to Pim, the rest to Ton), and a run of work that asks first raises a Practice ask worded "From a routine: {name}"; No ends its job cancelled | The run is then the same thing the job canvas and Needs you already show, and its send waits for the owner | Claude | `runRoutine` and `RUN_MEMBER` in `src/runtime/mock/host.ts` |
| 9 Dec 2026 | The card's safe answer, Cancel, holds the focus when it opens, and Cancel or Escape gives the focus back to the words box | As the page's other confirms: nothing is kept by a stray Enter, and the owner returns to the words they may want to change | Claude | `WordsBox` in `src/pages/CustomizePage.tsx` |
| 9 Dec 2026 | Practice's reader takes the first work word it finds ("draft a post" is a draft), except that delete and pay win wherever they stand | A routine that pays or deletes must be said so even when it also sends, so it asks; otherwise the owner's first verb is what they meant | Claude | `WEIGHTY` and `firstWork` in `src/runtime/mock/routineWords.ts` |
| 9 Dec 2026 | Practice's words reader reads English only; ja, ko and zh words get its "could not tell" answer | It stands in for a model on a demo, and a reader of four languages is a model's work. The screen's own words are in all four | Claude | Add patterns to `src/runtime/mock/routineWords.ts` |
| 9 Dec 2026 | The words box takes at most 80 characters, counted as the package counts a name (code points), and refuses more on Enter with words, never cutting them | The owner's words become the routine's name, and `createRoutine` refuses a name over 80 | Claude | `MAX_WORDS` in `src/runtime/routines.ts` |
| 9 Dec 2026 | The proposed routine's name is the owner's words as typed, trimmed | "A routine said in the owner's own words": the row then reads as the owner said it | Claude | `proposeFromWords` in `src/runtime/mock/routineWords.ts` |
| 9 Dec 2026 | Run it again is offered only on a routine that is on, and is called Run now until the routine has run once | A paused routine's run is refused anyway; the canvas's "Run now" before any run, "Run it again" after | Claude | `RoutineLine` in `src/pages/CustomizePage.tsx` |
| 9 Dec 2026 | A Run it again whose answer was lost says "We could not confirm it started" and keeps its press id, so pressing again is the same press | Rules 3 and 7: a lost answer is not "nothing happened", and a retried press must not start a second run | Claude | `runRoutine` in `src/pages/CustomizePage.tsx` |
| 9 Dec 2026 | Run it again never uses the night-replies allowance, even inside its window | The item's rule: Run it again's sends ask as any run's do, and an owner pressing a button is not the night the allowance covers | Claude | `allowance` argument of `runClaimed` in `apps/api/src/routines.ts` |
| 9 Dec 2026 | A new owner route, `POST /v1/routines/run` with `{ routineId, press }`, rather than `POST /v1/jobs/redo` | Redo needs a task and a note, and a routine's run may have neither | Claude | Remove the route from `SESSION_ROUTES` in `apps/api/src/routines.ts`, and with it its callers, tests and stand-ins, or they fail on the 404: `routine.run` in `apps/desktop/src/runtime/http/host.ts` and its button in `CustomizePage.tsx`, the in-process `runRoutine` in `runtime/mock/host.ts`, the fake route in `runtime/http/testkit.ts`, and the run tests in `apps/api/test/routines.test.ts`, `runtime/http/owned.test.ts`, `pages/routineWords.test.ts` and `pages/CustomizePage.test.tsx` |
