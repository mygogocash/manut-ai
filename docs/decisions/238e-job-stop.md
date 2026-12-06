# Item 238e: stopping a job, the API

The design is `docs/connected-writes.md`, section 4, and the 238 decisions (`238-connected-writes.md`) that settled no
approval for a stop. Each call below is one this slice made inside that design.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | The stop reads neither the kill switches nor the shop's consent | They hold work back; a stop ends work, and must work most of all while they are off. Every other step of a job reads them again, so nothing starts because of a stop | Claude | Call `workGate` in `jobsStopRoute` (`apps/api/src/jobs-stop.ts`) |
| 4 Dec 2026 | An attempt past its lease or deadline that no sweep has closed yet is `not_running`, and is not ended by the stop | It no longer holds the task (`runningAttemptSync`), its requests are already refused, and the sweep records its end as `silent` or `deadline`, which is truer than `cancelled` by the owner | Claude | Drop the lease and deadline from `running` in `currentAttempt` (`task-object.ts`) |
| 4 Dec 2026 | The newest attempt is read and then ended in two calls (`GET /attempts/current`, then `cancelAttempt`), not one new transaction in the task object | The row asks for `cancelAttempt`, whose recording (the owner as actor, each superseded request logged) is the one every end goes through. A claim landing between the two calls leaves the new attempt running and the job view shows it so, where the owner can stop it in turn; the old attempt ends as asked | Claude | Add a control path that ends `current-attempt` in one transaction and record it as `endAndRecord` does |
| 4 Dec 2026 | The task object's read of its newest attempt answers only the control plane (`x-control`), only the task's own shop (a task with no tenant answers 404 too), and leaves the fence out | A shop session must not stop an operator's task by guessing its id, and the fence is the worker's alone | Claude | Use `foreign` in `currentAttempt` (`task-object.ts`) |
| 4 Dec 2026 | Any query on the route is refused `invalid_request`, and the body is at most 4 KiB with a task id of at most 512 characters | The session alone names the shop, as `queryNamesSession` keeps it elsewhere; 512 is the longest task id the approval index keeps (`approval-index.ts`) | Claude | Relax the checks at the top of `jobsStopRoute` |
