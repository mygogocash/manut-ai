# Item 153l: the terminal daemon's startup under load

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 1 Dec 2026 | 153h's `term_daemon::lanes_tests::s10_lane_uses_real_pipes_and_child_inherits_no_other_session_descriptors` waits 30 s for its Python stand-in's output instead of 6 (`until_within`); its assertion is unchanged | CI's macOS runner, under the whole library suite, did not see Python's output within 6 s once (run 46682129394, this branch's merge of `pilot/week-1`; the isolated test ran 6.42 s). Nothing in this item reaches lane pipes, and the test passed in this branch's first run and in every local run. The ci-read skill's rule for a test a slow runner failed: give it thirty seconds, as the other heavy tests have. It belongs in `docs/handoff.md`'s "Known flaky tests", which the lead keeps | Claude Opus, for the lead | Call `until` there again |
| 1 Dec 2026 | Five tests wait on the daemon's own list (`until_none_runs` in `tests/terminal_daemon.rs`) instead of a fixed 100 or 150 ms between a terminal's `closed` and their `shutdown`, and `s9_replaced_socket_lock_and_log_never_end_kept_work` puts its lock and socket back before it waits rather than after | A closed terminal runs until its program has ended and the daemon has read the end of its output. Once in 30 loaded runs at the base commit `s9_failed_auth_newer_version_and_shutdown_busy_leave_kept_session_running` asked 150 ms after `closed`, was answered `busy`, and its daemon kept running, as S9 asks: the test's setup, not a product bug. Putting the originals back first leaves no moment in which an empty daemon's five-second check finds them replaced and ends, as it should | Claude Opus, for the lead | Put the fixed pauses back |
| 1 Dec 2026 | A peer whose other end has already closed holds no place among the daemon's two (`door::room`, with `os::closed`: a `recv` with `MSG_PEEK` that reads nothing). It is looked at only when both places are taken; peers that are still there keep the limit exactly as before | Once in 30 loaded runs at the base commit, `s2_real_pty_detach_wait_attach_shows_one_ask_and_accepts_only_attached_app_input` let go of its two connections and opened a third for its `shutdown` at once, and the daemon, which accepts before it reads its peers, counted the two that had gone and closed the third without a challenge ("read: peer closed the connection" after 18 ms). An app whose restart overlaps its old connection can meet the same. The flood test still holds the limit (mutation M7); `s11_a_connection_that_has_closed_holds_no_place` stops the daemon while all three happen, so it finds them together (M6) | Claude Opus, for the lead | `room` back to `clients.len() < CONNECTIONS` |
| 1 Dec 2026 | A daemon that takes a lock it first found busy writes nothing about it; only a step that ends the startup writes an event | Every test that polls for readiness can meet a busy lock, so an event for it would come and go from run to run in the event lists S6 and 153i's tests pin, and it tells a person nothing they could act on | Claude Opus, for the lead | Log an event when `take` waited, and allow it in those two lists |
| 1 Dec 2026 | The startup says why it ended. Once a daemon holds its lock it opens its log before anything else, and each later step that ends its startup writes one fixed event name first: `enter_failed`, `socket_refused`, `bind_fallback`, `bind_failed`, `record_failed`. Before the lock nothing is written, so a daemon another process's lock kept out leaves only `daemon.lock`; the tests' `Daemon::ready` prints the exit status, the folder's names and the log when a daemon ends early | The brief: an event in its own log, never a secret. A daemon without the lock touches nothing (S5: `s5_held_lock_without_socket_is_untouched` still finds no log, and mutation M5 writes one and fails it), and a refused folder, lock file or log stays as found, so those steps can say nothing themselves; the folder's names say it for them. The log used to open after the bind, so a refused log now ends the startup before any socket exists (`oversized_existing_log_is_refused_and_the_startup_socket_is_cleaned` passes as it did) | Claude Opus, for the lead | Open the log after the bind again and drop `gave_up` |
| 1 Dec 2026 | A starting daemon waits up to a second for its lock (`LOCK_WAIT`, `door::take`, trying every 10 ms; a SIGTERM ends the wait); a successor keeps its five (`SUCCESSOR_LOCK_WAIT`) | The cause of the flake. Anything that checks a daemon is there takes a free lock for a moment (`held`: the app's wait for a daemon it started, `Backend::reach`; Settings' status; the tests' `Daemon::ready`), and a check made between a starting daemon's creating `daemon.lock` and its locking it made the daemon take that holder for a live daemon and exit. At the base commit a lock held for 150 ms at the start ended 4 of 5 daemons, and the real check polling fast ended 5 of 1,920 starts under load; with the fix, 0 of 5 and 0 of 1,920. A live daemon holds its lock for its whole life, so the wait replaces nothing (S5), and the second with the trust probe's three fits the five an app waits for the socket | Claude Opus, for the lead | `LOCK_WAIT` back to zero |

## How the cause was found

The daemon's exit was reproduced before anything was changed, with the base commit's own binary (`pilot/week-1` at
6d58752e) and a scratch test that was never committed:

- **The lock held for a moment.** The test created `daemon.lock`, took its `flock`, started the daemon, and let go 150 ms
  later. 4 of 5 daemons exited with status 1 within 0.3 to 3 ms, leaving `daemon.lock` and no log, which is the flake's
  signature; the fifth reached its lock after the 150 ms under that load. With the fix all five came up, 20 to 72 ms after
  the lock was let go.
- **Nothing but the real check.** Three copies, each starting 320 daemons from eight threads, under 18 busy loops, each daemon
  awaited by the tests' own `Daemon::ready` loop (`door::inspect`). At the tests' 10 ms between looks, 0 of 960 starts exited
  (the lead saw the flake once in 27 runs of the file). Looking every 0.1 ms, 2 of 960 exited; with no pause, 3 of 960; each
  with status 1, `daemon.lock` alone and no log. With the fix, at 0.1 ms and with no pause, 0 of 960 each.
- **The other candidates.** The trust probe (153i) cannot end a startup: `health::run` returns a verdict whatever happens, and
  costs at most its three seconds. The check before the bind gives way only to a socket that answers or is not private, which
  a fresh test folder never has, and the bind itself to a file system that refuses Unix sockets, which no test folder is on.
  The five-failure pause stops new connections and ends nothing. The key read gives up only after three seconds without its
  32 bytes, which the tests write at once.

## Verification

Rust commands ran in `apps/desktop/src-tauri` with `CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-153l"` and
`CARGO_BUILD_JOBS=8`. Loaded runs used a script in the session's scratch folder: ten rounds of three copies of the test binary
side by side, beside 18 busy loops (one for each of the Mac's 18 cores) that end by themselves; other helpers were running too.

| Command | Result | Receipt |
| --- | --- | --- |
| Whole `tests/terminal_daemon.rs`, ten loaded rounds of three copies, base commit | 28 of 30 passed | The two failures were the races in the first two rows above (S2's third connection; `s9_failed_auth_...`'s `busy`) |
| The same, with this item | 30 of 30 passed | One-minute load averages 27 to 56 at the rounds' ends, against 34 to 65 at the base |
| Each of the three code commits, in a second target folder before it was made | PASS | `--test terminal_daemon`: 41, 42 and 42 passed; `--lib term_daemon::door` 8 passed (the first); `--lib term_daemon::os` with no failure (the second) |
| `cargo test --locked --test terminal_daemon` | PASS | 42 passed (40 before, and two new) |
| `cargo test --locked --lib term_daemon::` | PASS | 124 passed |
| `cargo test --locked -- --skip keychain` | PASS | 1,816 passed, 0 failed, 22 ignored: the library 1,694 (24 keychain tests left out, for CI), `terminal_daemon` 42, the tasks files 27, 25 and 26, the two relays 1 each |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS | All 23 workspace scripts done, no error |
| `rustfmt --check --edition 2021` on `door.rs`, `os.rs` and `tests/terminal_daemon.rs` | No new finding | The same 10 and 16 findings as at the base, all in lines this item did not write; `os.rs` none |

## Mutation checks

Each mutant is a temporary edit of production source, with the original bytes restored in a Python `finally` block before
the next. Tests were never changed for a mutant. Every one compiled and was killed.

| Mutant | Guard removed or broken | Tests that failed |
| --- | --- | --- |
| M1 | `LOCK_WAIT` is zero: a starting daemon gives up at the first refusal, as before | `s5_a_lock_a_check_holds_for_a_moment_at_the_start_is_waited_for`; `door::tests::a_lock_held_for_a_moment_is_waited_for_and_one_held_past_the_wait_is_left_alone` |
| M2 | `take` gives up at its first refusal, whatever the wait | `s5_a_lock_a_check_holds_for_a_moment_at_the_start_is_waited_for` |
| M3 | `take` waits a held lock out and then serves without it | `s5_held_lock_without_socket_is_untouched` |
| M4 | A refused socket ends the startup without its event | `s5_answering_socket_without_lock_is_never_replaced_or_sent_a_frame`; `s5_symlink_and_hardlinked_lock_log_and_socket_are_refused` |
| M5 | A daemon kept out by another's lock writes `lock_held` to the log | `s5_held_lock_without_socket_is_untouched` |
| M6 | A closed peer still holds a place | `s11_a_connection_that_has_closed_holds_no_place` |
| M7 | `os::closed` says every peer has gone, so the limit no longer holds | `s11_two_pending_peers_reject_a_flood_then_release_capacity`; `os::tests::a_peer_is_closed_only_once_its_other_end_is_gone_and_looking_reads_nothing` |

## Not checked

The app's own start of a daemon (`Backend::reach`) was not run against a busy lock: no test can start the app, and its
wait makes the same `held` check the tests' readiness poll makes, which is what was reproduced. `enter_failed`,
`bind_fallback`, `bind_failed` and `record_failed` were not made to happen for real: an `fchdir` on an open directory, a
file system that refuses Unix sockets, and an unreadable start time of the daemon's own process are not reachable from a
test; each is one `map_err` beside `socket_refused`, which is pinned.
