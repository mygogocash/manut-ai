# Item 278n: what the review of 278k left

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | Item 278n adds no code and no replay or trusted-folder work: item 278l (#415, merged) already holds the replay test (`apps/desktop/src/remote/editors.test.ts`), the trusted-folder sentence (`278k-editor-open.md`) and the `search_dirs` filter. The only change is the PATH test, which now feeds an empty entry, ".", "bin", "./bin" and "../up" and checks that none finds a program planted in the current folder | The brief was written from the review before 278l landed; repeating the work would only add a second copy of each test. The one gap was that the test never fed "" or "./bin" | Claude | Revert `a_relative_path_entry_never_picks_a_program_from_the_current_folder` to its 278l form |
