# Item 253: main moving under a lane, the rest

The note for a lane whose folder has left its branch, and a file both sides changed the same way no longer counted. What was
built is in `docs/code-editor.md`, "How the main branch moving is read". The merge's result shown as the app's own diff is
left (see the last row).

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | The merge's result shown as the app's own diff after Kit merges is not in this first slice | It needs the app to learn that a merge happened (a step of Kit's, not an event the page sees today) and a second read of the folder after it, and touches how the ask is sent; the other three parts stand alone and are built | Claude | Build it as its own row: read the lane's folder when a turn that ran `git merge` ends, and draw `readSides` of the result |
| 4 Dec 2026 | The row naming the other branch when Kit switched the folder was already there (`lane.moved`, `LaneBranchTag` kind `moved`); only a test was added for what the note now does for such a row (`laneNoteBase`) | The row text needed no change; the note follows it | Claude | None needed |
| 4 Dec 2026 | A lane whose folder is on another branch is read from the branch's own commits: `session_main_moved` takes `branch`, and the lane's own side is the diff from the fork to that commit. No staging area, work tree or untracked file is counted | Another branch's work tree is not the lane's, and reading it would count the wrong files. The cost is that the lane's uncommitted work is missed until Kit's folder is back on the branch | Claude | `main_moved_for`'s `at_head` branch in `git_moved.rs` |
| 4 Dec 2026 | "Same content" is found with `git diff --name-only` between the base's tip and the lane's side (the folder's work tree when it is on the branch), not by hashing files | `hash-object` runs the repository's clean filters, which the note refuses to run anywhere else; a diff against the work tree reads only. An untracked file is never called the same (it has no blob), which only keeps it counted | Claude | `same` in `git_moved.rs` |
| 4 Dec 2026 | `main_moved` keeps its signature as a wrapper of `main_moved_for`, and the answer gains `same`; the page reads a missing `same` as empty | Twenty call sites and an older shell stay as they were, and the fixture test pins the key | Claude | Pass `branch` through `main_moved` directly |
