# Item 147: lanes from branches, requests and kept branches

## The lead's design, 29 Nov 2026

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | New lane offers From a branch, listing local and remote branches through the git runner. The lane checks out the local branch itself; if another worktree holds it, make a usual lane branch from its tip and say so. A remote branch gets a local branch of the same name tracking it | Commits belong on the selected branch, while git protects work another folder has checked out | the lead | Remove the explicit branch source in `lane_source.rs` and the From a branch picker |
| 29 Nov 2026 | Tasks > Pull requests offers Start lane on this request. Fetch GitHub `refs/pull/<n>/head` into `refs/heads/manut/pr-<n>`, GitLab `refs/merge-requests/<n>/head` into `refs/heads/manut/mr-<n>`, through the runner within `FETCH_LIMIT`, with no password prompt, using the request's remote and only a positive integer of at most nine digits from its list | A fork's head is available through the request ref; arbitrary branch text or a pasted URL never becomes a refspec | the lead | Remove the pull source in `lane_source.rs` and the request's Start lane action |
| 29 Nov 2026 | A kept lane offers Make again on its kept branch, by the same rules as From a branch | Closing a lane need not lose the way back to its committed work | the lead | Remove `KeptLanes.tsx`'s Make again action |
| 29 Nov 2026 | Every source goes through `make_with`, preserving item 114's unattended config checks and item 118's check out alone. Validate branch names as `check-ref-format --branch`, refuse leading `-`, and use `--` wherever git accepts it. Start the agent through `draftChat` in its Ask mode; branch files run no setup by themselves | One worktree path and one approval path preserve the app's existing safety rules | the lead | Remove the source option from `Start` and `draftChat` |

## Implementation calls, newest first

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Preserve Tasks' exact selected remote URL when choosing a request's fetch remote, including its host | Two GitLab hosts can have the same repository slug; a matching slug alone can fetch another request | Codex, for the lead | Change `pull_remote` in `lane_source.rs` |
| 29 Nov 2026 | Existing lane consumers accept git-valid branch names: review, cleanup results and remote counts. Use qualified branch refs for commit counts; explicit-source drafts offer only Chat | The old generated-name checks rejected valid selected branches; raw `@` resolves as HEAD and can undercount commits before deletion; Terminal in a draft disagreed with the chat start path | Codex, for the lead | Restore the generated-name guards and raw count ranges in the affected modules |
| 29 Nov 2026 | Keep the exact request refspec non-forcing. A checked-out request branch or a non-fast-forward update refuses; From a branch can copy its already-fetched tip | Updating a branch held by a worktree would leave its index and files on an older commit. Fetching somewhere else would change the lead's specified destination | Codex, for the lead | Change `fetch_pull` with a separately reviewed destination and update policy |
| 29 Nov 2026 | Refuse an unused same-named local branch that differs from the selected remote tip or tracks another ref. A busy local branch gets a copy of the selected remote tip | Never repoint or reset existing local work to make a remote selection fit | Codex, for the lead | Change the remote branch conflict check in `resolve` |
| 29 Nov 2026 | Keep folders named with the lane's normal first-message words even when its selected branch contains slashes, Unicode or punctuation. Write version 2 records for explicit sources and retain version 1 validation | Branch names are data, not folder paths; existing records remain readable without broadening their old contract | Codex, for the lead | Change folder candidates and record version handling in `lane.rs` |
| 29 Nov 2026 | Keep the picker read-only, skip symbolic remote HEADs, show loading, empty and retry states, and open a fresh unsent Ask-mode chat for each explicit source. Refuse the agent start if its lane cannot be made | Selecting work should not run an agent or silently fall back to the developer's folder | Codex, for the lead | Change `FromBranch`, `NewSessionMenu`, `draftChat` and `refuseLaneless` |

## Verification

The earlier commit already supplied the entry points, the Rust branch and request implementation and the first unit tests.
The continuation adds the browser spec, docs, mutation checks and regressions for the compatibility and identity boundaries.
All repositories and fetches in tests are temporary local fixtures or stand-in programs; no real remote is used.

Run the focused Rust checks in `apps/desktop/src-tauri` with
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked --lib item147`.
From the repository root, `python3 apps/desktop/scripts/check-lane-source-mutations.py` runs the guard tests on the unchanged
source, then separately removes the lower integer bound, the upper integer bound and the leading-dash refusal. Each mutant
must compile and fail its named assertion test; the script restores the source and checks the unchanged guard tests again.
Compiler failures, timeouts and zero matching tests do not count as caught mutants.

`e2e/lane-from-branch.spec.ts` covers the menu, local and remote branches, busy-branch notice, GitHub and GitLab request
actions, Make again, unsent drafts and both Claude Code's and Codex's Ask modes. It is deliberately left for CI, per the
brief. The current i18n test suite has no snapshot directory or `UPDATE_I18N_SNAPSHOT` handler; its dictionary, area and
literal checks validate the four existing area dictionaries instead.
