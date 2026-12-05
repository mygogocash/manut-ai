# Item 272b: a run's step that asked, the rest

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | "Go on from the next step" goes on from the step after the one left, never the one that asked, and is offered only when a step is after it | The step that asked may have sent, posted or paid, and the person's choice is to go on, not to send it again. A left step that was the last has nothing after it, so there is no button | Claude | `canGoOn` in `history.ts` |
| 4 Dec 2026 | The same run goes back to running (its record cleared of its end, why and stop request, `done` set to the step left) and goes through `resumeLeftovers` and `resumePlan`, not a second path | One way to pick a run up keeps the checks (Workflows on, exact text allowed, agent offered, project allowed) and the lane's Resume the same; a stale file or moved project ends it with its own reason | Claude | `goOnFrom` in `runner.ts` |
| 4 Dec 2026 | The button shows only on the newest run of a workflow, while Workflows is on, the workflow is allowed and no run goes; a run barred for a marker storage did not keep is refused | An older run's lane may be reused, and a barred run was marked unsafe on purpose | Claude | the `i === 0` condition in `WorkflowsPage.tsx`, `barredIds` in `goOnFrom` |
| 4 Dec 2026 | "Go on from the next step" is English in ja, ko and zh | I cannot translate it | Claude | the `wf.goOn` lines in `i18n/{ja,ko,zh}/wf.ts` |
| 4 Dec 2026 | No `src/i18n/snapshot/` was written | This tree has none (as in 272) | Claude | Nothing to undo |
