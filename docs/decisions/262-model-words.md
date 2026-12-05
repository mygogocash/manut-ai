# Item 262: titles and words by a model, the rest of row 96

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | Agents other than Claude Code are not added to the title run yet. `AGENTS` stays `["claude"]`. | A no-tools, no-project start has to be read from each agent's own `--help`, and `codex` here is only a Paradev wrapper that fails with "not found in PATH", so no flag could be checked. A guessed flag could start an agent with tools. | Claude | Add the agent to `AGENTS` and `claude_argv`'s sibling once its flags are read |
| 4 Dec 2026 | The commit message is a proposal in the Diff's "Not committed" scope, with Suggest and Copy, and nothing commits. | The app has no commit button, and a commit made by the app would be a second way to change a repository beside the ask path. Copy keeps the person's own hand on it. | Claude | Remove `CommitWords` from `PaneDiff` |
| 4 Dec 2026 | The commit run is the same `title_run` (purpose `commit`), so it has the same bounds, masking, plain-words cleaning and the same off-by-default switch. Subject at most 72 characters, body at most 1,000. | One run path to keep safe. 72 is what `git log` shows whole. | Claude | `COMMIT_SUBJECT_MAX`, `COMMIT_BODY_MAX` in `title_run.rs` |
| 4 Dec 2026 | The proposal shows only for a lane (worktree), not the developer's own folder. | A lane's folder is the one the Diff already reads by worktree; the own folder has no key to cancel by. | Claude | `commitWords` in `LanePane.tsx` |
| 4 Dec 2026 | New strings are English in ja, ko and zh. | No translation available here. | Claude | `i18n/*/titles.ts` |
