# Item 153e: terminals in the daemon

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 1 Dec 2026 | Preserve kept work on refused replacement metadata and logging failures; refuse shutdown while a terminal runs | Neither a lock/socket confusion nor a log rotation failure grants authority to end work. Existing authenticated peers can still close it explicitly | Codex, for the lead | Change door::serve and the real-binary S9 tests together |
| 1 Dec 2026 | Keep foreground classification and Codex conversation discovery in the app; query only the attached terminal's foreground pid | The app no longer holds the master. A stale foreground poll returns None without disconnecting unrelated terminals | Codex, for the lead | Change sessions.rs's native branch and the foreground wire pair together |
| 1 Dec 2026 | Extend the unreleased v1 fixture with ack, foreground and foreground-reply | Credit must reach the PTY reader, and the master remains in the daemon. No page-facing command or arbitrary launch path is added | Codex, for the lead | Update messages.rs, both pinned message sets, the fixture and design together; release compatibility must be versioned |
| 1 Dec 2026 | Prepare two anonymous key pipes and eight client sockets once before app workers; runtime spawn/connect only consume them | Closes both Darwin pipe/flag and socket/flag windows without coordinating every existing process launcher. An inherited socket could become authenticated later, so protecting only the key pipe was insufficient. Costs twelve descriptors initially, including with the switch off; exhaustion falls local until the next app launch | Codex, for the lead | Replace main's preparation and os::spawn together with an equally isolated key bootstrap; keep flag, inheritance and exhaustion tests |
| 1 Dec 2026 | Select the native daemon lazily only for Shell and allow-listed agent terminals; default, unsupported builds and direct spawn callers stay local | Reuses the exact existing launch policy and Providers handling. Failure before open falls back; a lost open reply never starts a duplicate. Non-UTF-8 launch data falls back before transmission | Codex, for the lead | Change spawn_kept, Sessions::for_app and the two-backend launch tests together |
| 1 Dec 2026 | Use portable-pty in the daemon's one kqueue loop with a nonblocking duplicated master, bounded queued input and existing output marks | Preserves controlling-terminal and child setup without a new crate or a per-terminal daemon thread. Input queues are cleared on detach; the daemon synthesizes no byte | Codex, for the lead | Change os::Terminal and terminals.rs while retaining real PTY and S2/S10 tests |
| 1 Dec 2026 | Capture pid/start while the child is owned and keep it unreaped through the signal check; require its own group id before a negative-pid signal | A recycled identity or another terminal's pid cannot authorize a signal. Close uses hangup then two seconds of grace before checked kill; natural exit sends no signal | Codex, for the lead | Change Terminal::signal with both S8 mutation tests |
| 1 Dec 2026 | Keep the original line-cut ring and scanner, shrink ended terminals to 64 KiB, retain at most 20 tombstones, and enforce 64 total records | Bounds memory while retaining replay and terminal modes. The newest attachment owns input; ephemeral sessions belong to their connection, while kept sessions have no time ceiling | Codex, for the lead | Change terminals.rs and ring::shrink with replay, limit and ownership tests |
| 1 Dec 2026 | Forward only page acknowledgements as credit; detach a terminal after 30 seconds with outstanding unacknowledged bytes | Socket receipt cannot release the program. Detach resumes reading into the ring and never kills a kept terminal. Input, output and aggregate wire queues remain bounded | Codex, for the lead | Change ACK_WAIT and credit state with module, Sessions and real 30-second binary tests |

## Verification

Commands run from this worktree root, using `CARGO_BUILD_JOBS=10` and
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-153e"`. Final results are recorded below. No dependency, lockfile, plan, handoff, backlog or brief changes are part of this item. No app window,
Playwright spec, commit, fetch, merge or push is invoked.

| Command | Result | Receipt |
| --- | --- | --- |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib term_daemon::` | PASS | 54 passed, 0 failed, including real PTYs, mode-preserving tombstone shrink, 64-session/input limits and the framed client |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib sessions::` | PASS, then timing failure on final parallel rerun | Earlier run: 67 passed / 2 ignored. The final parallel rerun: 66 passed / 1 failed / 2 ignored, named below |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib sessions:: -- --test-threads=1` | PASS | Final source: 67 passed, 0 failed, 2 existing benchmarks ignored; six existing launch/Providers tests execute their assertions against both backends |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib sessions::tests::an_idle_session_is_probed_less_often_until_it_has_output -- --exact` | PASS | 1 passed when rerun alone |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --test terminal_daemon` | PASS | 35 passed, 0 failed; real 30-second credit expiry and 60-second empty idle exit included |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` | FAIL outside 153e | Run once: 1,474 passed, 24 failed, 19 ignored. All 24 names exactly match 153d's documented sandbox failures; no other failure |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS | All 23 workspace scripts |
| `git diff --check` | PASS | No whitespace errors |

The whole Rust command stops after the failed library gate, so later integration targets/doctests are not reached in
that invocation. The binary target was verified separately above. Twenty-two failures are throwaway-keychain creation
at `api_link.rs:542`, error -25294. The other two are
`computer::mac::tests::this_macs_own_shortcuts_are_read_without_asking` and
`machine::tests::is_what_sysctl_says_on_a_mac`. The exact 24 names and their baseline errors are in
[153d's failure list](153d-daemon-door.md#whole-rust-failures-outside-153d). A set comparison of that list against this
run found no extra failure. CI remains the full Rust readiness gate; the local whole gate is red.

One additional failure appeared only in a later targeted parallel Sessions run, not in the whole run:
`sessions::tests::an_idle_session_is_probed_less_often_until_it_has_output`, at the existing busy-output cadence
assertion, reported `18 looks for 38 wakes with output`. Its local-backend path is used. It passed alone unchanged,
and the final full Sessions module was run serially as shown above. No implementation, assertion, timeout or threshold
was changed to hide it. The lead should watch its cadence in CI; the concurrent helpers may affect timing, but that
cause was not proven. This is separate from the 24 sandbox failures and is not silently added to the frozen handoff.

The final diff review added a client-side check that rejects late input/resize/credit after its sink has detached and
makes repeated native detach idempotent. This prevents late xterm callbacks from sending a refused request on behalf
of another connection. Its existing framed-client test now checks late input/credit, double detach, foreground and
continued listing. That review also reproduced a missing/evicted tombstone close disconnecting another terminal
(0 passed / 1 failed in that same framed-client test), then made close of a missing id idempotent as local close is.
The unchanged regression passed after the fix. The daemon-module and Sessions checks above were rerun after these
changes; the one whole-suite run and the binary run precede them. Native spawn, wire layout and launch policy did
not change after the whole run. CI must supply the whole gate on the final commit.

Formatting was checked with this exact command. Existing formatting of the large `lib.rs` and `sessions.rs` files was
preserved; their focused changes were reviewed in the diff.

```sh
rustfmt --check --edition 2021 --config skip_children=true apps/desktop/src-tauri/src/main.rs apps/desktop/src-tauri/src/term_daemon/client.rs apps/desktop/src-tauri/src/term_daemon/terminals.rs apps/desktop/src-tauri/src/term_daemon/door.rs apps/desktop/src-tauri/src/term_daemon/os.rs apps/desktop/src-tauri/src/term_daemon/messages.rs apps/desktop/src-tauri/src/term_daemon/ring.rs apps/desktop/src-tauri/src/term_daemon/tests.rs apps/desktop/src-tauri/src/sessions/daemon.rs apps/desktop/src-tauri/tests/terminal_daemon.rs
```

Playwright, app-window and signed-release checks were SKIPPED by the brief. Process enumeration with `pgrep -fl cargo`
was refused by this sandbox (`sysmond service not found`); this helper ran one Cargo process at a time using its own
153e target directory. One targeted Cargo rerun was terminated by SIGTERM during compilation (exit 143); its unchanged retry passed. No cause for that termination was established. No real secret/configuration or recurring service cost changed. Branch `feat/daemon-terminals`
remains unstaged and uncommitted for the lead.

## Mutation checks

Each change below temporarily edits production `os.rs`, runs the unchanged test, then restores the original bytes in
a Python `finally` block. All four compiled and failed their intended assertion with exit 101, 0 passed / 1 failed.
The command prefix is `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` with the environment above.

| Mutant | Production change | Command suffix | Observed failure |
| --- | --- | --- | --- |
| M8-CrossTerminalPid | Remove the equality check between the requested identity and this terminal's owned identity | `--lib term_daemon::os::session_tests::s8_recycled_start_time_is_left_alone_and_only_the_owned_pid_can_be_signalled -- --exact` | The other live terminal is signalled |
| M8-IgnoreStartTime | Accept any readable start time instead of equality with the saved start time | Same S8 command suffix | The synthetic recycled start time is signalled |
| M10-ClearKqueueCloseOnExec | Clear FD_CLOEXEC after creating the kqueue | `--lib term_daemon::os::session_tests::s10_kqueue_is_close_on_exec_and_a_later_program_has_only_its_three_descriptors -- --exact` | The retained descriptor's flag is zero |
| M10-InheritClientSocket | Omit close-on-exec on prepared client sockets | `--test terminal_daemon posix_spawn_starts_the_real_binary_in_its_own_session_with_only_a_pipe_key -- --exact` | All four ordinary child probes inherit eight socket descriptors rather than only their own stdio |

An initial mutant that merely omitted the explicit kqueue setter survived: this Darwin kernel already returns the
kqueue close-on-exec. The stronger clear-flag mutant above verifies the stated invariant without relying on that
redundant setter. It fails the flag assertion; the independent real-PTY child test checks exactly three descriptors.
No test assertion was weakened or changed for a mutant. Every production edit was restored before final verification.

## Review and limits

A fresh read-only helper reviewed session authority, pid/start-time checks, credit, reply order, teardown and the
Darwin launch boundary. Findings corrected with tests: same-app attach deleting its new sink; fatal logging on a peer
close/proof pause; stale socket refusal before the daemon's own recovery boundary; foreground polling disconnecting
other sessions after a close; and a client socket inherited during socket/flag setup later becoming authenticated.
The socket pool closes the latter window, and its mutation test proves ordinary app launchers would otherwise inherit
it. The real binary test also caught close leaving its two-second marker on an exited tombstone; exit now clears it.
The final reviewer found no remaining critical/high issue. The reviewer ran no Cargo and edited no files.

The page must stage attach output until modes/replay initialization finishes, and wire Keep/adoption in 153f. Existing
quit behavior remains until that item. Signed peer identity, handover and lane pipes are still their planned later
items. No real coding-agent message, keychain prompt or signed-app/window check was used here. The named keychain setup
is implemented through the existing generic-password helpers but only exercised by stand-ins/switch-off paths in this
sandbox. The pool is a deliberate per-app-launch bound, not a background replenishment mechanism.
