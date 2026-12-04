# Item 237a: the job page's three buttons that answered "not yet"

The short design the row asks for first, then the calls made building the first slice of each.

## The design, in Practice and on Connected

- **Something was wrong.** The owner types what was wrong; Tell {member} sends it to the member who did the job, naming the
  job, in a new thread through `sendAsk` (the path the job's ask box uses). Then the page offers to keep it as something the
  team knows, in words the owner can change first, with Remember and Not now. Remember is `memory.remember`, which applies
  `@manut/shop-memory`'s rules in the runtime. In Practice both steps work. On Connected the message to a member is refused
  `not_yet` today (only Buddy's chat writes), in the runtime's words, and nothing is offered; `memory.remember` works for a
  shop the person owns.
- **Do this whenever {when}.** Customize's own New routine form, on the job's page, filled in from the job. The press opens
  the form and nothing else; Add routine is `routine.create`, whose package decides that a reply or a send asks first. Practice
  makes it; Connected makes it for a shop the person owns. Connected's jobs have no rule to keep (`again: null`), so the
  button shows only in Practice until the API says which tasks repeat.
- **Replay as a test.** A new op, `jobs.replay`, does the job again as a new job that only drafts: no recipients, no rule to
  keep, nothing spent in Practice, refused while Pause everyone holds the member. The page then offers Open the test run.
  Connected answers `not_yet` until the API has a route that runs a task again as a draft.

## Decisions

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | A correction counts as sent only when the thread was made and the store reported no send error; a request that finishes after the page moved to another job, or after a newer correction began, is not applied (`answerGuard`) | The store swallows a refused send and reports it only through lastError, and one JobPage instance serves every job, so a late answer would otherwise show as sent, added or remembered on the wrong job (CodeRabbit, #401) | Claude | `tellStep` and `answerGuard` in `apps/desktop/src/pages/jobActions.ts` |
| 4 Dec 2026 | The job page's routine is named "When {when}: {goal}", cut to 80 characters, its kind a reply when the job wrote to customers and a draft otherwise, and its timing left at the form's own start for the owner to choose | A rule such as "parcels are late" is not a time `@manut/routine-rules` can run at, so the form never guesses one; the kind follows what the job did, and a reply always asks first by the package's rule | Claude | `routineFormFor` in `apps/desktop/src/pages/jobActions.ts` |
| 4 Dec 2026 | Do this whenever draws Customize's `RoutineFormView` (now exported) on the job page instead of sending the owner to Customize | The row says "through Customize's routine form": the same form and the same `routineDo` step make the routine, so the two places cannot disagree, and the owner keeps the job in view while choosing a time | Claude | `apps/desktop/src/pages/JobPage.tsx`; a store action that opens Customize with the form filled in would replace it |
| 4 Dec 2026 | Something was wrong keeps the correction in the job's conversation (a new thread with the member, naming the job) rather than as a field on the job | No runtime holds a correction on a job, and a new field would need both runtimes and the API; the thread is where the member reads it and where the owner finds it again. A stored correction is left for a later row | Claude | `tellStep` in `apps/desktop/src/pages/jobActions.ts` |
| 4 Dec 2026 | The offer to remember starts with the owner's own correction as its words, editable, and keeps nothing unless Remember is pressed; Not now ends the offer | "Never learned without the owner's OK": `memory.remember` is the owner's own fact, so it is used only on their press, and a correction such as "Tuesday was wrong" is rarely the fact itself, so they can reword it first | Claude | `WrongPanel` in `JobPage.tsx`, `wrongReduce` in `jobActions.ts` |
| 4 Dec 2026 | `jobs.replay` is a new Mission Control op: Practice makes a drafted test job with no recipients, `again: null`, cost 0 and one trace step, and refuses `paused` while the member is held; the connected runtime answers `not_yet` | A replay that only asks the member to "send nothing" would rest on the member's words; a runtime op that cannot write to anyone makes "sends nothing" a property of the job. Pause everyone promises nothing new starts | Claude | `apps/desktop/src/runtime/mission.ts`, `mock/host.ts` `replayJob`, `http/host.ts` |
| 4 Dec 2026 | A replay adds nothing to the activity log | The log records what reached the shop or its accounts, and a test that drafted touches neither | Claude | `replayJob` in `apps/desktop/src/runtime/mock/host.ts` |
