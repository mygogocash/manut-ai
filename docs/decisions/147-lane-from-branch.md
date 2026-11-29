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
| 29 Nov 2026 | The + menu's source step is brought into view when it opens, and again whenever the page moves it out of view, for five seconds at most and until the person scrolls | The menu hangs from the Terminals header, which an 820px window leaves below the fold, and the step is only a few rows tall, so a press in Tasks or on Make again showed nothing; the Code page also fills in after the menu is placed (measured: the menu was 568px down, then 1027px), so one call was too early | Claude | The IntersectionObserver in `NewSessionMenu`'s effect on `source` |
| 29 Nov 2026 | Start lane on this request opens the Code page first when Tasks is showing, then asks for the + menu with the request as its source | The + menu lives on the Code page and `openNewSessionMenu` only keeps a press until a menu mounts, so from Tasks the button did nothing the person could see; the browser spec found it | Claude | `onStartLane` in `PullsView.tsx` |
| 29 Nov 2026 | The + menu's source step shows the chosen branch or request in a row of its own in the case it was written, with its full name on hover in the list; the draft says "The lane starts on {branch} with your first message"; a lane that takes the chosen branch itself says what Kit commits there goes on it and measures the files that stayed behind against it (`lane.from.made`), instead of "made from {base}" | The label style is capitals, which turns `feature/Existing` into `FEATURE/EXISTING` for a name that git keeps case-sensitive; "Choose an agent" in a draft read oddly once an agent was chosen; "made from main" is wrong for a branch that already existed, and so is "starts from the last commit on main" for a lane that starts from the chosen branch | Claude | `SessionsSection.tsx`, `SessionView.tsx`, `startLane` in `sessions.ts`, `.ss-from` in `sessions.css` |
| 29 Nov 2026 | A failed read of the branch list says "Could not read this project's branches" (`lane.from.listFailed`), not the start failure's words | Nothing is started when the list cannot be read (a folder that is not a repository, git missing); the start sentence told the person something untrue | Claude | Use `lane.from.failed` in `FromBranchView` |
| 29 Nov 2026 | Each row of the list is checked by `branch_name` alone, with no `git check-ref-format` process per row; the chosen branch still goes through git's own check in `resolve` | A process per row cost about 16 ms on this loaded Mac (3.3 s for 200 names), so a project with hundreds of remote branches would keep the person on "Reading branches"; `for-each-ref` only returns names git itself accepts as refs, `branch_name` drops the ones an option could be read from, and a name only the stricter check refuses fails with `bad_name` at the start, before any git command is built from it | Claude | Call `branch_ok` instead of `branch_name` in `branches` |
| 29 Nov 2026 | The browser stand-in keeps the developer's branch as a reused lane's base, copies from the chosen branch when a folder holds it, and refuses a source in a folder that is no repository | The shell does (`make_with`); a browser walk then reads the same top bar and notes as the app | Claude | `MockHost.laneWorktree` |
| 29 Nov 2026 | Preserve Tasks' exact selected remote URL when choosing a request's fetch remote, including its host | Two GitLab hosts can have the same repository slug; a matching slug alone can fetch another request | Codex, for the lead | Change `pull_remote` in `lane_source.rs` |
| 29 Nov 2026 | Existing lane consumers accept git-valid branch names: review, cleanup results and remote counts. Use qualified branch refs for commit counts; explicit-source drafts offer only Chat | The old generated-name checks rejected valid selected branches; raw `@` resolves as HEAD and can undercount commits before deletion; Terminal in a draft disagreed with the chat start path | Codex, for the lead | Restore the generated-name guards and raw count ranges in the affected modules |
| 29 Nov 2026 | Keep the exact request refspec non-forcing. A checked-out request branch or a non-fast-forward update refuses; From a branch can copy its already-fetched tip | Updating a branch held by a worktree would leave its index and files on an older commit. Fetching somewhere else would change the lead's specified destination | Codex, for the lead | Change `fetch_pull` with a separately reviewed destination and update policy |
| 29 Nov 2026 | Refuse an unused same-named local branch that differs from the selected remote tip or tracks another ref. A busy local branch gets a copy of the selected remote tip | Never repoint or reset existing local work to make a remote selection fit | Codex, for the lead | Change the remote branch conflict check in `resolve` |
| 29 Nov 2026 | Keep folders named with the lane's normal first-message words even when its selected branch contains slashes, Unicode or punctuation. Write version 2 records for explicit sources and retain version 1 validation | Branch names are data, not folder paths; existing records remain readable without broadening their old contract | Codex, for the lead | Change folder candidates and record version handling in `lane.rs` |
| 29 Nov 2026 | Keep the picker read-only, skip symbolic remote HEADs, show loading, empty and retry states, and open a fresh unsent Ask-mode chat for each explicit source. Refuse the agent start if its lane cannot be made | Selecting work should not run an agent or silently fall back to the developer's folder | Codex, for the lead | Change `FromBranch`, `NewSessionMenu`, `draftChat` and `refuseLaneless` |

## Verification

Codex built the Rust branch and request implementation, the entry points, the first unit tests, the browser spec, the docs
and the mutation script in two sessions and could not run Playwright or finish its checks. Claude finished the item on 29 Nov:
one Rust test started its lane with nobody there while its stand-in GitHub address is an `insteadOf` rewrite, which item 114
refuses, so it now starts the person's own lane; `laneHost.test.ts` still expected `main` to be refused as a branch name; and
the browser spec found that Start lane on this request did nothing from Tasks (the + menu lives on the Code page).

All repositories and fetches in tests are temporary local fixtures or stand-in programs; no real remote is used.

Run the focused Rust checks in `apps/desktop/src-tauri` with
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked --lib item147`.
From the repository root, `python3 apps/desktop/scripts/check-lane-source-mutations.py` runs the guard tests on the unchanged
source, then separately removes the lower integer bound, the upper integer bound and the leading-dash refusal. Each mutant
must compile and fail its named assertion test; the script restores the source and checks the unchanged guard tests again.
Compiler failures, timeouts and zero matching tests do not count as caught mutants. It edits `lane_source.rs` in place for
the length of the run, so nothing else may build or edit that file meanwhile.

`e2e/lane-from-branch.spec.ts` covers the menu, local and remote branches, the busy-branch notice, the lane's own start
note, GitHub and GitLab request actions from Tasks, Make again, unsent drafts and both Claude Code's and Codex's Ask modes.
The i18n test suite has no snapshot directory or `UPDATE_I18N_SNAPSHOT` handler, so its dictionary, area and literal checks
validate the four area dictionaries instead.
