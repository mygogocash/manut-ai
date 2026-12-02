# Item 153g: hand-over across a desktop update

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 1 Dec 2026 | Use the compiled Tauri configuration version, including `TAURI_CONFIG`, and order stable and repository-format nightly versions | The nightly workflow overrides Tauri's version without editing Cargo.toml. Cargo's version would treat successive nightlies as the same build. Unknown labels and newer versions fail closed | Codex, for the lead | `term_daemon::app_version` and `handover::compatible` |
| 1 Dec 2026 | Freeze a v1 terminal/tombstone compatibility fixture for baseline 153e; retain 153b's original golden unchanged | No terminal daemon has shipped yet. The existing pure golden has lane records and opaque empty mode payloads, so claiming a real previous signed release would be false. The fixture README states this boundary; the next released layout must keep the prior reader and golden | Codex, for the lead | `test-data/term-daemon/handover-0.1.1-v1.json` and its README |
| 1 Dec 2026 | Confine SCM_RIGHTS receipt to the successor before launchers start; isolate receipt tests in CLOEXEC_DEFAULT subprocesses | Darwin's receipt/fcntl gap is real. A parallel test run exposed descriptors to unrelated test launchers. Production's successor has no such launchers; isolated tests preserve and assert the same invariant without weakening the fd checks | Codex, for the lead | `os::receive_rights`, `os::test_process`, `handover::isolate` |
| 1 Dec 2026 | Keep the original session objects until a complete `adopted`, then drop their descriptor copies without teardown | This makes every precommit error preserve ownership, attachments and the ability to serve. Reconstruction has no input authority and never signals. The old event loop freezes on the transfer stack for at most the token's remaining ten seconds | Codex, for the lead | `handover::transfer_snapshot` and `terminals::{snapshot,adopt,release}` |
| 1 Dec 2026 | Return Busy for ephemeral or closing terminals, live grants and lane pipes; retry a failed app update only at next launch | Transferring ephemeral connection ownership or half-closed work would be ambiguous, and pipes need 153h's owner. Failure preserves all work and marks native status update pending | Codex, for the lead | `door::Peer::tick`, `terminals::snapshot`, `client::Backend::get` |
| 1 Dec 2026 | Use `hello-ack` as preparation acknowledgement and the prepared bootstrap pipe for key plus token | Reuses the pinned v1 message set and Darwin launch-race solution. No additional protocol message, dependency, persistent secret, environment entry or command argument is needed | Codex, for the lead | `handover::upgrade`, `door::main`, `os::spawn_successor` |
| 1 Dec 2026 | Enable handover only for an Apple-signed process with this app identifier; use stand-ins for signed tests | The owner accepted giving up the daemon across ad hoc updates. This capability gate is distinct from 153j's peer audit-token and Team ID requirement; real signed-update verification remains the owner's check | Codex, for the lead | `os::signed_handover` and 153j |

## Verification

All commands run from the assigned worktree. Rust commands use `CARGO_BUILD_JOBS=10` and
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-153g"`, one cargo at a time. `pgrep -alf cargo` was attempted
but the sandbox cannot obtain the process list. The dedicated target avoids the other helpers' target lock.

The 54-test daemon baseline passed before implementation. The compatibility test then caught a real safe-line restore
bug: setting the absolute dropped offset without seeding its known safe boundary discarded the first retained line.
The fix preserves that boundary; the same fixture test covers it. Parallel receipt tests also reproduced Darwin's
descriptor inheritance window; the test launcher now uses the production successor's close-on-exec spawn policy.

PASS commands:

- `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib term_daemon`: 67 passed after restoring
  both mutants.
- `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib sessions`: 75 passed, 2 ignored.
- `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --test terminal_daemon`: 36 passed, including
  actual ad hoc successor refusal, 30-second credit expiry and 60-second empty idle exit.
- `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/sessions/term/daemon-attach.test.ts`:
  1 file, 12 tests passed.
- `pnpm --config.verify-deps-before-run=false typecheck`: all 23 workspace typechecks passed.
- `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec tsc --ignoreConfig --noEmit --target ES2022 --module ESNext --moduleResolution bundler --resolveJsonModule --allowSyntheticDefaultImports --skipLibCheck --types node e2e/daemon-handover.spec.ts`:
  the new browser spec typechecked without starting Playwright or a browser.
- `rustfmt --check --edition 2021 --config skip_children=true` over the eleven touched Rust files: passed.
- `git diff --check`: passed.

SKIPPED: executing `e2e/daemon-handover.spec.ts`, any app/window check and a real signed handover. The brief forbids
starting browsers or the app; the unsigned binary correctly refuses successor mode. The page spec is for CI, and
153j owns the real signed builds and Team ID check. No new public keychain operation or signature stand-in is exposed
in the production CLI or environment.

Required mutation checks, each run with `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib <test>`:

| Mutant | Change | Test | Observed result |
| --- | --- | --- | --- |
| `S13_RELEASE_BEFORE_ADOPTED` | Release the old session objects immediately after transmitting, before reading `adopted` | `term_daemon::handover::tests::s13_successor_dies_before_manifest_after_manifest_retained_rights_or_adoption_old_still_serves` | KILLED: exit 101, old-owner session/attachment assertion failed; 0 passed, 1 failed |
| `ADOPT_IGNORE_START_TIME` | Remove `Terminal::adopt`'s pid/start-time equality guard | `term_daemon::os::session_tests::adoption_refuses_changed_start_time_and_receipt_sets_cloexec_before_nonblocking_adoption` | KILLED: exit 101, adoption accepted a recycled pid; 0 passed, 1 failed |

Both source edits were restored immediately after their individual check. The restored 67-test daemon suite passed.
No dependency, lockfile, secret, plan row or handoff note changed. No commit, fetch, merge, push, app window or browser
was attempted. The helper skill was used with the lead's brief overriding its normal commit/push and browser steps.

FAIL, expected sandbox boundary: `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml`, run once on
the final source, finished with **1,487 passed, 24 failed, 19 ignored**. The failure-name set exactly matches
[153d's documented sandbox failures](153d-daemon-door.md#whole-rust-failures-outside-153d): 22 throwaway-keychain tests
and `computer::mac::tests::this_macs_own_shortcuts_are_read_without_asking` plus
`machine::tests::is_what_sysctl_says_on_a_mac`. There is no additional failure. The whole invocation stops at the library
failure, so later integration targets/doctests are not reached; the affected real-binary integration suite passed
separately above. No assertion, test, coverage threshold or production fallback was changed to turn this gate green.
The local whole gate remains red; the lead must use CI for the complete gate.

Review closely: the compiled nightly-version source; `hello-ack` as the preparation acknowledgement; the sole
`adopted` ownership commit point and its crash boundary; the receipt/close-on-exec process-isolation invariant;
the fixture's previous-implementation provenance; and the signed capability gate's distinction from 153j's peer
audit-token/Team ID requirement. Kept-work rollback before `adopted` is automatic resumption of the old loop. After
that frame, recovery is the design's ordinary daemon-crash/Resume path. No recurring cost is added.
