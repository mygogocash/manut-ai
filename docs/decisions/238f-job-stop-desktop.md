# Item 238f: stopping a job, the desktop

The design is `docs/connected-writes.md`, section 4; the API is item 238e (`POST /v1/jobs/stop`). Each call below is one this
slice made inside that design.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | `jobs.stop` answers `{ job, already }`, and the API's `not_running` is `already: true`, not an error | The job had stopped before the stop reached it, so the owner's wish is met. The screen says "It had already stopped" and reads the job again instead of showing a failure | Claude | Throw `not_running` from `stopJob` (`runtime/http/host.ts`) |
| 4 Dec 2026 | The host sends only a task the newest read lists, with the owner session of the shop viewed, exactly `{ taskId }`; the shop is read again and waited for before it answers | A client never names an attempt (238e); the screen's next `jobs.get` must read the stopped job, not the one before | Claude | Drop the `refresh` after the change in `stopJob` |
| 4 Dec 2026 | Stop is drawn only while the job's stage is `working`, and not at all in a shop the person helps at | A stop on any other stage is `not_running`; a helper's is a 403, so drawing it would offer what is always refused | Claude | Remove the `stage` and `helpedShop` conditions in `JobPage.tsx` |
| 4 Dec 2026 | After a stop the note ("Stopped by you" or "It had already stopped") stays on the page; a refusal shows the runtime's own words, or "No reply from the API. Checking whether it stopped." when it gave none | The read that follows may show the job cancelled with no word of who did it (`work.ts` reads one the same for a declined request); the note says it was the owner's. A stop that got no answer is never sent again from here, as every change | Claude | Clear `stopNote` when the job is read again |
| 4 Dec 2026 | `chat.interrupt` on a session that is a task of the shop is `jobs.stop` and answers `{}`, also when the task had already stopped; in Buddy's chat, or with no session, it answers `{}` and sends nothing | The thread asked for a stop and it is stopped. Nothing runs between Buddy's messages, and one on its way is never taken back (the design) | Claude | Return `notYet` for it again |
| 4 Dec 2026 | Practice's `jobs.stop` ends a working demo job as `cancelled` at once, with the clock's time; a job done or held by Pause everyone answers `already`. Its `chat.interrupt` is unchanged | Practice's demo jobs are data, so the stop is a change of its own record, as Pause everyone is | Claude | Remove the handler in `mock/host.ts` |
| 4 Dec 2026 | The four new words are English in `ja`, `ko` and `zh` | No translator yet (the helper skill) | Claude | Translate the four `job.stop*` keys |
