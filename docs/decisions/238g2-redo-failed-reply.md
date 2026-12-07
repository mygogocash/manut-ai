# Item 238g2: redo for a reply job that failed before any draft

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | A reply's task keeps the id of the message it answers in its objective (`Draft a reply to a customer's message for the owner to read. Message id: <id>`), and `jobToRedo` reads it from there first, then from the newest draft's `about` for a task made earlier. | A job that failed before any draft left nowhere else to read the id, so redo answered `not_redoable`. The objective is the place Pim's topic already lives, needs no new field on the task object and no migration, and holds an id, never the customer's words. | Claude | Drop `REPLY_ID_HEAD` in `workers.ts` (`createTask` and `jobToRedo`) and the "failed before any draft" block of `apps/api/test/jobs-redo.test.ts`. |
| 7 Dec 2026 | A reply task made before this, with no draft naming its message, stays `not_redoable`. | Its id was never stored, so there is nothing to rebuild from; guessing one could answer the wrong customer. | Claude | Not undoable: the id does not exist for those tasks. |
