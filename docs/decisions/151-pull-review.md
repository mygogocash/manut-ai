# Item 151: pull request review

## The lead's calls, 29 Nov 2026

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Read a request's whole diff with `gh pr diff` and its review threads and comments with read-only `gh api` calls. Mask and cap every answer, use the pane's own diff view, put open threads first, fold resolved threads, and offer Next and Previous comment. Check the request number as a positive integer of at most nine digits, as item 147 does. Use Tasks' repository, fixed arguments, a deadline and no prompt. Post, resolve and merge nothing through the review | Reading must not create another path around approval-core; item 158 adds replies later | the lead | Remove the new review reader and its two Tauri commands |
| 29 Nov 2026 | Fix checks with Kit and Address comments with Kit fill the request's lane box with masked, unsent repair text in Paradev's shape and caps. A request without a lane offers Start lane through item 147 first. Add English words to each key's area in all four languages | The person reads and sends the repair request; merely reading a review starts no agent | the lead | Remove the repair buttons and the draft fill |

## Implementation calls, newest first

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | After Start lane chooses an agent, its explicit request draft can receive repair text before a worktree exists. The person can send the repair as that lane’s first message; no preliminary agent turn is required | Item 147 already supplies the Ask-mode box and makes the checkout on its first send. Match the exact request source and recheck the target before filling it | Codex, for the lead | Draft matching in `reviewLane` and `reviewBoxKey` |
| 29 Nov 2026 | Bound repair text to 12 findings, each quoted field to 800 characters, and the whole prompt to less than 18,000 characters. Append to the lane's existing draft only if the combined text fits the composer's 20,000-character limit; otherwise say why and keep the draft intact. Reuse `ui.draft` to update a box already mounted | Paradev's shape and caps fit this app's smaller composer without losing someone's existing words. A repair action has no send capability | Codex, for the lead | `repairPrompt`, `fillRepairDraft` and the handler in `PullReviewPane.tsx` |
| 29 Nov 2026 | Match a lane in the selected project by its explicit request source when it has one, including a fork; otherwise require the host's same-repository flag and matching head branch. A terminal cannot receive a box draft | A fork's same-named branch must not target an unrelated lane; item 147 records the request source even if git made a copy branch | Codex, for the lead | `reviewLane` in `tasks/pullReview.ts` |
| 29 Nov 2026 | Use a fixed GraphQL query for thread resolution, replies, conversation comments and review summaries: at most 100 threads, 50 replies per thread, 50 conversation comments and 50 reviews. Cap a body at 16,384 characters, mask before cutting, and show when any connection or body has more. GraphQL uses HTTP POST but the fixed document contains only `query` | REST review comments lack the resolved flag. No cursor or query comes from the page, no mutation is supported, and truncation is visible | Codex, for the lead | `QUERY` and `parse_comments` in `pull_review.rs` |
| 29 Nov 2026 | Cap each raw CLI answer at 4 MiB before parsing, each file diff at 256 KiB, all shown diff text at 1 MiB and the file list at 100. A raw answer past its cap is not partially displayed. Reuse the pane's binary, too-large, left-out, generated-file folding, viewed marks and layout controls | Masking a cut credential can miss it; full bounded fields are masked before any cut. The per-file and total budgets match the existing pane | Codex, for the lead | Diff constants and `parse_diff` in `pull_review.rs` |
| 29 Nov 2026 | Add this review for GitHub requests. Keep GitLab's existing detail reader. Read the diff and comments independently, retaining the last answer on retry failure. Align the older request-detail number ceiling with item 147's nine-digit maximum | The lead names `gh` for this item; an unavailable comments read must not hide the diff or description. A valid item 147 request number must also open its detail | Codex, for the lead | `PullReviewPane.tsx`, the GitHub condition in `PullsView.tsx`, and `pulls.rs`'s detail guard |

## Source and verification

Read Paradev (MIT, Copyright (c) 2025-2026 Superset Inc.) at
`3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` through `gh api`: `buildPullRequestRepairPrompts.ts`, its tests,
`ReviewTabContent.tsx`, and `CommentsSection.tsx`. The repair shape, quoting, untrusted-data warning and caps are adapted;
thread rendering is written for this app's existing components. `CREDITS.md` records the source.

`pull_review.rs` tests the actual argv through a stand-in `gh`, no stdin and no prompt, the number's JSON type and bounds,
diff parsing, caps and masking. `python3 apps/desktop/scripts/check-pull-review-mutations.py` proves both integer bounds:
the baseline must pass, each separately compiled mutant must fail its named assertion, and restored source must pass.
A compile error, timeout or missing test does not count as a caught mutant. Do not build or edit `pull_review.rs` during it.

Desktop unit tests cover ordering, folding, comment stepping, masked fields, bounded repair text, project/request lane
matching and preserved unsent drafts. `e2e/pull-review.spec.ts` is written for CI, including both repair actions, Start lane,
comment navigation and retry. It was not run by this helper, as the brief requires. No application window was opened.

## Local receipts, 29 Nov 2026

- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/tasks/pullReview.test.ts src/tasks/PullReviewPane.test.tsx src/tasks/PullsView.test.tsx src/tasks/pulls.test.ts src/tasks/tasks.test.ts src/code/LanePane.test.tsx src/i18n/i18n.test.ts src/i18n/areas.test.ts src/i18n/literals.test.ts src/i18n/oneModule.test.ts`: 161 tests in 10 files.
- PASS: `pnpm --config.verify-deps-before-run=false typecheck`, across the workspace.
- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop build`, including the final shared diff styles. Vite reports its existing large-chunk and dynamic-import warnings.
- PASS: `git diff --check`, plus a whitespace check of every new file.
- PASS: `CARGO_BUILD_JOBS=4 CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" cargo test --locked --lib pull_review::tests`, in `apps/desktop/src-tauri`: six tests on the final reader.
- PASS: `python3 apps/desktop/scripts/check-pull-review-mutations.py`: baseline and restored tests pass, both separately compiled integer-bound mutants caught. The original source is restored.
- FAIL: `CARGO_BUILD_JOBS=4 CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" cargo test --locked`, in `apps/desktop/src-tauri`: 1,287 passed, 17 failed, 18 ignored. The failures are in unchanged OS-dependent tests: 15 scratch-Keychain tests fail creating the temporary keychain with OSStatus `-25294` ("The specified keychain could not be found"), the macOS symbolic-shortcut read gives no entries, and the `sysctl -n hw.memsize` comparison receives no number. No test was disabled or changed to hide these failures. The full local Rust gate is not green in this harness.
- PASS: the exact fixed GraphQL query and `gh pr diff 10298 --repo paradevai/paradev --color=never` against a public Paradev request. Only counts were printed: an 18,554-byte diff, one thread, one conversation comment and one review. No response content was printed or saved.
- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec tsc --noEmit -p /tmp/item151-e2e-tsconfig.json`. The temporary config extends the desktop's config, includes only `e2e/pull-review.spec.ts` and supplies the installed Node type root. This checks the spec without running Playwright.
- SKIPPED: Playwright execution and application-window screenshots, as the helper's brief requires. The spec contains five cases, with both repair buttons and the first unsent box covered. CI must run them after the lead's commit.

No plan status, handoff, dependency, credential, GitHub setting or deployment was changed. Work stays uncommitted on
`feat/pull-review`. The helper skill's i18n snapshot step has no handler or snapshot directory in this checkout; dictionary,
area, literal and bundled-module checks above are the existing verification, as items 146 and 147 recorded.
