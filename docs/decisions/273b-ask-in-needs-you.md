# Item 273b: a waiting ask step in Needs you

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | A run waiting on an `ask` step is one row in Needs you, tagged "Workflow", with the step's question and when it began to wait. Its Look first opens the run's lane. Go on and End the run stay on the workflow's card. This replaces the 4 Dec call of item 273 that kept the ask off Needs you. | The owner's row asks for it. The row only points: no button on it settles the ask, so the ask still settles once, from `answerAsk`, and no second way round is added. | Claude | Drop `workflowNeedRows` from `src/pages/NeedsPage.tsx` |
| 7 Dec 2026 | A `wait` step is not listed. | A wait asks nothing of the person. | Claude | Add a row for `waiting.kind === "wait"` |
| 7 Dec 2026 | The waiting ask keeps its start time, `waiting.at`, in `LiveRun` (milliseconds from the runner's clock). | The row says "waiting since", and the live run had no time of its own. It is not kept across a restart: a run whose step asked ends as `resume_asked` (item 272). | Claude | `src/workflows/runner.ts` `advance` |
| 7 Dec 2026 | The sidebar's count and the app's badge still count approvals only. | They read the store's asks, and the workflow's ask is in the runner's state, not the store (the 4 Dec call's reason). Counting it is a change to the shared store. | Claude | Add the waiting runs to the count where `selectAsks` is counted |
