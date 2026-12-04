# Item 278m: answering CodeRabbit on pull request 416

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | A rollback that finds something other than the draft in the entry it swapped out of the destination keeps that entry and answers `displaced_kept`, as a failed rollback does | A local writer that replaced the destination between the exchange and the exchange back would otherwise have its edit unlinked by the temporary entry's drop | Claude | `rollback` in `lane_file_write.rs` |
| 4 Dec 2026 | `displaced_kept` crosses to the client as its own refusal word, with a note in four languages and the browser page, instead of reading as `unwritten` | `unwritten` says nothing was written, which is false when the draft is at the destination | Claude | `saveWord`, `remote.ts`, `machines.note.displaced_kept` |
