# Item 158: exact approvals for pull request replies and state changes

## The lead's calls, 29 Nov 2026

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Add reply, resolve and unresolve, a comment on file lines, close and reopen to item 151's GitHub review. Each action uses one approval-core ask naming the action, repository, request, thread or file and lines, and whole exact words, masked where the app masks. Kit may draft but never sends | Public writes must follow "Approvals settle once", as item 75's Put up for review and Merge do | the lead | Remove the new action controls and the three `pull_action_*` commands |
| 29 Nov 2026 | Run fixed `gh api` arguments only, with text in a field value, typed positive request numbers of at most nine digits, checked returned IDs, a deadline and no prompts. Match and consume the settled approval once, refusing a second press, retry or changed words. Explain permission, closed-request and gone-thread refusals without consuming work that did not happen | No command-string or unapproved write path; a refusal cannot authorize another action | the lead | Replace the action ledger and retain its safety contract tests |
| 29 Nov 2026 | Leave the helper's work uncommitted. Write browser specs without running Playwright; the lead commits, merges the lead branch, and runs CI. Use only stand-in `gh` writes in tests. Do not change plan status or handoff | This helper's explicit scope and the shared Mac's constraints | the lead | The lead decides the next integration step |

## Implementation calls, newest first

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Reuse item 75's 15-minute shell lifetime and fresh ID generator. Keep at most 200 entries, discarding terminal or expired entries before refusing excess pending asks. Keep the selected CLI executable with the immutable plan | Waiting asks are bounded; removing an old record never makes its ID reusable, and changing PATH after the ask cannot select another executable | Codex, for the lead | `ASK_LIFE`, `Entry` and the ledger bound in `pull_replies.rs` |
| 29 Nov 2026 | Keep the selected request detail when a refresh removes its open-list row. Offer Reopen on the retained request, including when another person closed it. The server checks actual state for every ask and again before writing | Closing a request must not immediately remove the place where the person can reopen it. The list remains open-only | Codex, for the lead | `retainedPull` in `PullsView.tsx` and request controls in `PullReviewPane.tsx` |
| 29 Nov 2026 | Choose a file from the displayed diff, its before/after side and inclusive first/last line in a small form; bind line comments to the head SHA read at ask creation and refuse a moved head. Text-free actions open their ask immediately; text actions draft before their ask | Both diff layouts share the same explicit location fields. GitHub validates that the chosen range is commentable. No new diff-selection machinery or dependency is needed | Codex, for the lead | `PullReplyEditor.tsx` and line-comment REST fields |
| 29 Nov 2026 | Reuse item 75's approval-core store and yes/no options. Send the settled record to a new private-plan ledger, which compares its entire detail, kind, option effects, revision, owner and decision binding before atomically claiming it. Claiming blocks concurrent answers and retries; consumption is recorded only after a validated successful response. No, withdrawal, changed state, a refusal or an uncertain response consumes no successful write. An attempted approval never retries | A settled Yes names exactly one immutable plan. Losing a response must not duplicate a public comment. A new ask after checking GitHub is the recovery path | Codex, for the lead | `answerPullActionAsk` in `code/reviewAsk.ts` and `pull_replies::Ledger` |
| 29 Nov 2026 | Reply and resolve/unresolve use fixed GraphQL documents with separate variables. The thread read checks both repository/request membership and the first comment ID returned by item 151. Line comments use REST with raw `-f body=...`, path and commit plus typed line numbers; close/reopen PATCH only `state`. Pin calls to `--hostname github.com` and reuse Tasks' closed-stdin, prompt-free 20-second runner with a 4 MiB cap | Opaque IDs are checked for bounded safe shape and verified by the typed node read; request text never enters a query document, endpoint or shell command. Raw fields do not interpret `@file` as file input | Codex, for the lead | `THREAD`, mutation constants, `write_argv` and checks in `pull_replies.rs` |
| 29 Nov 2026 | Mask whole messages before storing and sending, reject empty messages, control characters and messages over 16,384 bytes, and never trim or truncate accepted words. Reject paths the masker would change. Show immutable approved text whole as escaped plain text. Put English keys in each language's `prs.ts` area | The actual transmitted words equal the words shown. Truncation cannot silently approve a different message; no new language translation was requested | Codex, for the lead | `words`, `checked`, `PullActionWords` and `prs.action.*` |

## Sources and verification boundaries

Reused this repository's item 75 ask store, shell-ledger pattern and ID generator, item 151's request-number check,
Tasks' repository check and bounded runner, the existing diff view and shared secret masker. No dependency was added.

Checked the official [GitHub GraphQL pull request reference](https://docs.github.com/en/graphql/reference/pulls),
[REST review-comment reference](https://docs.github.com/en/rest/pulls/comments#create-a-review-comment-for-a-pull-request),
[REST request update reference](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request), and
[`gh api` manual](https://cli.github.com/manual/gh_api). No real GitHub write was made.

GitHub does not make the preflight state read and a comment/thread write atomic together. A simultaneous host-side
state change is ultimately accepted or refused by GitHub. Line comments pin the reviewed head commit; replies bind the
verified thread. A timeout or unreadable success is uncertain: inspect GitHub before making a fresh ask. No automatic
retry, standing permission, agent-send capability, force, branch deletion or merge was added.

The existing open-only list does not become a closed-request browser. A request closed while its detail is retained can
be reopened there; after dismissing it, a request absent from the list must be opened on GitHub. No application window,
screenshot or Playwright execution is authorized in this helper's run.

The helper skill's snapshot command has no snapshot directory or handler in this checkout. The dictionary, area,
literal and bundled-module tests remain the repository's i18n checks, as item 151 recorded.


## Local receipts, 29 Nov 2026

- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/tasks/pullReply.test.tsx src/tasks/PullReviewPane.test.tsx src/tasks/PullsView.test.tsx src/tasks/pullReview.test.ts src/tasks/tasks.test.ts src/tasks/pulls.test.ts src/code/reviewAsk.test.ts src/i18n/i18n.test.ts src/i18n/areas.test.ts src/i18n/literals.test.ts src/i18n/oneModule.test.ts`: 113 tests in 11 files.
- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/approval-core test`: 63 tests in three files.
- PASS: `pnpm --config.verify-deps-before-run=false typecheck`: all workspace packages.
- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop build`: TypeScript and Vite. Existing large-chunk and ineffective-dynamic-import warnings remain.
- PASS: `pnpm --config.verify-deps-before-run=false exec oxlint --type-aware apps/desktop/src/tasks/pullReply.ts apps/desktop/src/tasks/PullReplyEditor.tsx apps/desktop/src/tasks/PullReviewPane.tsx apps/desktop/src/tasks/PullsView.tsx apps/desktop/src/tasks/host.ts apps/desktop/src/code/reviewAsk.ts`: no errors, two existing set-state-in-effect warnings in unchanged effects. New hook-dependency warnings were corrected.
- PASS: `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec tsc --noEmit -p /tmp/item158-e2e-tsconfig.json`: the new six-case `pull-replies.spec.ts` and updated `pull-review.spec.ts`, without running Playwright. The temporary config extends the desktop config and supplies its installed Node types.
- PASS: `CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib pull_replies::tests`: 10 tests. Each action's exact argv is recorded through the stand-in `gh`, with separate field boundaries, literal shell-like text, closed stdin and prompts disabled. Additional cases cover typed integer/ID/path/line checks, immutable target and words, Cancel, withdrawal, expiry, concurrent answers, permission/closed/gone-thread refusals, malformed success and moved heads.
- PASS: `python3 apps/desktop/scripts/check-pull-replies-mutations.py`: both baselines and both restored-source tests pass; 3/3 separately compiled mutants caught by their named assertions (second claim, successful-consumption marking, exact approved words). Compile errors, missing tests and timeouts do not count. The original source bytes are restored. Do not build or edit `pull_replies.rs` during this command.
- PASS: `git diff --check` and a whitespace/final-newline check of all seven new files.
- RED, then GREEN: an unreadable response with exit zero was initially accepted as done. The regression now refuses it and records no consumption. The first Rust invocation from the repository root failed because it lacked a manifest path; subsequent invocations use the manifest above.
- FAIL: `CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked`, in `apps/desktop/src-tauri`: 1,297 passed, 17 failed, 18 ignored. All ten item 158 tests pass in this full run. The failures match item 151's unchanged macOS checks: 15 scratch-Keychain tests fail creating a keychain with OSStatus `-25294` ("The specified keychain could not be found"), the system-shortcut read returns no entries, and the `sysctl -n hw.memsize` comparison has no number. No failed test was disabled or weakened. The full local Rust gate is NOT READY; the lead needs CI's complete gate before merging.
- SKIPPED: Playwright execution, real GitHub writes and application-window inspection, as the brief requires. CI must execute both browser specs after the lead commits. No credentials, dependencies, plan status, handoff, GitHub settings or deployments changed. Work stays uncommitted on `feat/pull-replies`.
