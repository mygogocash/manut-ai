# Item 153l: the terminal daemon's startup under load

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 2 Dec 2026 | `s11_a_connection_that_has_closed_holds_no_place` starts each case from a daemon that holds no peer (it counts the daemon's own `peer_closed` events), tries a refused case again, three times in all, and ends with a `shutdown` on a connection it holds instead of a new one | Under load a close can reach the daemon only as it runs again: a daemon instrumented on 2 Dec logged `refused clients=2 open=1 peers=[(1, 3, true), (2, 3, true)]`, two connections the test had closed before its SIGCONT open at its first look and closed within the same pass. That is the Mac's timing, not the daemon's; a daemon that keeps a closed peer's place is refused on every try (M6, M14). A new connection opened as two go meets the same, hence the end in band | Claude Opus, for the lead | One try each, and `shutdown()` at the end |
| 2 Dec 2026 | Tests that let go of a lock or a connection wait, with a bound, for the drop to land before they count on it: the `os::closed` and `room()` unit tests (ten seconds), the lock unit tests through `hold()` (ten seconds), 153d's `peer_uid_and_audit_identity_are_checked_before_every_exchange` (a ten-second read timeout for its refused stream), and the hand-over test's successor (every 10 ms for up to `SUCCESSOR_LOCK_WAIT`, as the real one) | On this Mac a drop does not always reach the other side at once. A sibling library test starts terminals through portable-pty, which forks (`pre_exec`, portable-pty 0.9.0 `unix.rs:238`), and a fork copies every descriptor until the child runs its own program: the first round's `os::closed` test failed 6 of 10 runs beside those tests and passed 20 of 20 alone, and two lock tests and 153d's test failed the same way. In the loaded runs of `tests/terminal_daemon.rs`, where nothing forks, a lock just let go of was still held at once 4 times in 48 runs while `lsof` showed no process with the file open. Nothing checked is loosened: a lock never let go of, a stream never closed and a successor kept out still fail, and nothing reads an unread byte while a test waits (M14) | Claude Opus, for the lead | Expect each drop to land at once again |
| 2 Dec 2026 | The docs and `Daemon::ready`'s comment no longer say that a folder with `daemon.lock` and no log means another process held the lock | The lead's review: a folder or lock file the checks refuse, an `flock` error, a lock file replaced once it was locked, a refused log and a key that never came end a start the same way. The log names the step only once the daemon holds its lock and has opened its log; the exit status and the folder's names narrow the rest down | Claude Opus, for the lead | Nothing to undo: the old sentence was not true |
| 2 Dec 2026 | `os::closed` asks `poll` for a hang-up instead of peeking, so a peer whose other end has closed holds no place whatever it sent last that the daemon has yet to read | The lead's review: an app that writes its last frame and quits kept its place for a tick, so the S2 refusal could come back. S11 holds: a closed peer can send nothing more, so it can never prove itself; its last frames are still read; each that leaves unproven still counts toward the pause; two that are still there keep both places whatever they have sent (`s11_a_connection_that_has_closed_holds_no_place`; M14, M15). `poll` was measured first: 20,000 closed sockets, half with a byte unread, and no hang-up missed | Claude Opus, for the lead | Peek again (`recv` with `MSG_PEEK`) |
| 2 Dec 2026 | A new daemon that finds its lock held waits only while the lock file names no running process (`door::waitable`: empty, or the record of a process that has ended). A record of a running process, of any version, or a file that is not a record, ends it at once, as before 153l. A successor waits for its predecessor whatever the file says. The file is read with `read_at` | The lead's review: a new daemon that arrived during a hand-over kept trying beside the successor for up to a second and won the lock about half the time, so the handed-over terminals ended while the app's `reconnect` reported success (S9, S13). Not `record()`, as the review put it: a hand-over begins only when the daemon's version is not the app's (`Backend::reach`, `client.rs:725`), so a predecessor's record never passes `record()` and the race would stay (M9). `read_at` keeps the offset the daemon writes its own record from at 0 (M13). The first round's race is still waited out: both an empty file and a record a daemon that ended left behind (M10, M11) | Claude Opus, for the lead | Wait whatever the file says (`take` without `waitable`) |
| 1 Dec 2026 | 153h's `term_daemon::lanes_tests::s10_lane_uses_real_pipes_and_child_inherits_no_other_session_descriptors` waits 30 s for its Python stand-in's output instead of 6 (`until_within`); its assertion is unchanged | CI's macOS runner, under the whole library suite, did not see Python's output within 6 s once (run 46682129394, this branch's merge of `pilot/week-1`; the isolated test ran 6.42 s). Nothing in this item reaches lane pipes, and the test passed in this branch's first run and in every local run. The ci-read skill's rule for a test a slow runner failed: give it thirty seconds, as the other heavy tests have. It belongs in `docs/handoff.md`'s "Known flaky tests", which the lead keeps | Claude Opus, for the lead | Call `until` there again |
| 1 Dec 2026 | Five tests wait on the daemon's own list (`until_none_runs` in `tests/terminal_daemon.rs`) instead of a fixed 100 or 150 ms between a terminal's `closed` and their `shutdown`, and `s9_replaced_socket_lock_and_log_never_end_kept_work` puts its lock and socket back before it waits rather than after | A closed terminal runs until its program has ended and the daemon has read the end of its output. Once in 30 loaded runs at the base commit `s9_failed_auth_newer_version_and_shutdown_busy_leave_kept_session_running` asked 150 ms after `closed`, was answered `busy`, and its daemon kept running, as S9 asks: the test's setup, not a product bug. Putting the originals back first leaves no moment in which an empty daemon's five-second check finds them replaced and ends, as it should | Claude Opus, for the lead | Put the fixed pauses back |
| 1 Dec 2026 | A peer whose other end has already closed holds no place among the daemon's two (`door::room`, with `os::closed`: a `recv` with `MSG_PEEK` that reads nothing). It is looked at only when both places are taken; peers that are still there keep the limit exactly as before | Once in 30 loaded runs at the base commit, `s2_real_pty_detach_wait_attach_shows_one_ask_and_accepts_only_attached_app_input` let go of its two connections and opened a third for its `shutdown` at once, and the daemon, which accepts before it reads its peers, counted the two that had gone and closed the third without a challenge ("read: peer closed the connection" after 18 ms). An app whose restart overlaps its old connection can meet the same. The flood test still holds the limit (mutation M7); `s11_a_connection_that_has_closed_holds_no_place` stops the daemon while all three happen, so it finds them together (M6) | Claude Opus, for the lead | `room` back to `clients.len() < CONNECTIONS` |
| 1 Dec 2026 | A daemon that takes a lock it first found busy writes nothing about it; only a step that ends the startup writes an event | Every test that polls for readiness can meet a busy lock, so an event for it would come and go from run to run in the event lists S6 and 153i's tests pin, and it tells a person nothing they could act on | Claude Opus, for the lead | Log an event when `take` waited, and allow it in those two lists |
| 1 Dec 2026 | The startup says why it ended. Once a daemon holds its lock it opens its log before anything else, and each later step that ends its startup writes one fixed event name first: `enter_failed`, `socket_refused`, `bind_fallback`, `bind_failed`, `record_failed`. Before the lock nothing is written, so a daemon another process's lock kept out leaves only `daemon.lock`; the tests' `Daemon::ready` prints the exit status, the folder's names and the log when a daemon ends early | The brief: an event in its own log, never a secret. A daemon without the lock touches nothing (S5: `s5_held_lock_without_socket_is_untouched` still finds no log, and mutation M5 writes one and fails it), and a refused folder, lock file or log stays as found, so those steps can say nothing themselves, and an empty log does not say which of them ended a start (corrected on 2 Dec; see that row). The log used to open after the bind, so a refused log now ends the startup before any socket exists (`oversized_existing_log_is_refused_and_the_startup_socket_is_cleaned` passes as it did) | Claude Opus, for the lead | Open the log after the bind again and drop `gave_up` |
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

The second round (2 Dec), the same way.

| Command | Result | Receipt |
| --- | --- | --- |
| Whole `tests/terminal_daemon.rs`, ten loaded rounds of three, the round's code before its tests waited for drops to land | 25 of 30 passed | One-minute load averages 43 to 96, heavier than the first round's. Two failures in 153i's degraded test, two in the S11 test, one in the hand-over test's successor lock: each a close that landed late |
| The same with a daemon instrumented to say why it refused each connection, and `lsof` of a lock that stayed held (never committed) | 13 of 18 passed | The evidence in "Closes that land late" (`docs/terminal-daemon.md`) |
| The same on the merge of `pilot/week-1` (63ffee4c) | 30 of 30 passed | One-minute load averages 34 to 54 at the rounds' ends |
| `cargo test --locked --lib -- term_daemon::door term_daemon::os`, both modules together, 15 times | 15 of 15 passed | Before the waits the first round's `os::closed` test failed 6 of 10 there (20 of 20 alone), and two lock tests and 153d's refused-stream test failed too |
| Each code commit's tree, before it was made | PASS | 04e8b262: `door` 9, `terminal_daemon` 43; 3323708a: `door` 10, `os` 9, `terminal_daemon` 43; 5adcb836: `door` and `os` together 19, `terminal_daemon` 43 |
| `cargo test --locked -- --skip keychain` on the merge | PASS | 1,837 passed, 0 failed, 22 ignored: the library 1,714 (24 keychain tests left out, for CI), `terminal_daemon` 43, the tasks files 27, 25 and 26, the two relays 1 each |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop typecheck` on the merge | PASS | `tsc -b --noEmit`, no error |
| `rustfmt --check --edition 2021` on the three files | No finding in this round's lines | `door.rs` 10 and the test file 16, as on `pilot/week-1`; `os.rs` 7, none in this round's lines |
| Scratch programs: a lock opened close-on-exec, let go of and taken again while other threads `posix_spawn` the daemon's 113 MB binary, from Python and from Rust's `Command` with the tests' own options | Never held, 0 of 6,000 | So the late releases in `tests/terminal_daemon.rs` are not a spawn's copy; a closed socket stayed open between 1 and 36 times a run (of 1,500 or 3,000), all from the gap between a socket's creation and its close-on-exec flag |
| Scratch program: `poll` on 20,000 accepted sockets whose other end had closed, half with a byte unread | No hang-up missed | Before `os::closed` was changed |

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

The second round (2 Dec, the lead's review), run the same way on the committed code (`scratchpad/mutants.py`). All ten were
killed, every named test failed for each, and the sources were restored byte for byte. M6 and M7 were run again on the new
`os::closed`.

| Mutant | Guard removed or broken | Tests that failed |
| --- | --- | --- |
| M8 | A new daemon waits whatever the lock file says (the first round) | `s5_a_new_daemon_that_finds_a_running_daemons_record_ends_at_once`; `door::tests::a_held_lock_is_waited_for_only_while_its_file_names_no_running_daemon` |
| M9 | A new daemon gives up at once only on a running record of its own version (what `record()` passes) | The same two: the hand-over stand-in's record is of an older version |
| M10 | A new daemon never waits (before 153l) | `s5_a_lock_a_check_holds_for_a_moment_at_the_start_is_waited_for`; `door::tests::a_lock_held_for_a_moment_is_waited_for_and_one_held_past_the_wait_is_left_alone`; `door::tests::a_held_lock_is_waited_for_only_while_its_file_names_no_running_daemon` |
| M11 | A record of a process that has ended is not waited for (only an empty file is) | `s5_a_lock_a_check_holds_for_a_moment_at_the_start_is_waited_for` (a daemon that ended before it); the `door` record test |
| M12 | A successor gives up at once on its predecessor's record | The `door` record test (no test can sign a successor) |
| M13 | The record is read through the file's own offset, so the daemon's own record lands after the old one's length | `s5_a_lock_a_check_holds_for_a_moment_at_the_start_is_waited_for` (its record does not parse); the `door` record test (the offset) |
| M14 | `os::closed` peeks again: closed only once nothing is unread | `s11_a_connection_that_has_closed_holds_no_place`; `os::tests::a_peer_is_closed_once_its_other_end_is_gone_whatever_it_left_unread`; `door::tests::a_closed_peer_holds_no_place_whatever_it_left_unread` |
| M15 | A peer with bytes waiting counts as closed (`POLLIN` beside the hang-up) | The same three: the excess connection gets a challenge, and two live peers give up a place |
| M6 | A closed peer still holds a place | `s11_a_connection_that_has_closed_holds_no_place` (refused on all three tries); the `room()` unit test |
| M7 | `os::closed` says every peer has gone | `s11_two_pending_peers_reject_a_flood_then_release_capacity`; the `os::closed` and `room()` unit tests |

## Not checked

The app's own start of a daemon (`Backend::reach`) was not run against a busy lock: no test can start the app, and its
wait makes the same `held` check the tests' readiness poll makes, which is what was reproduced. `enter_failed`,
`bind_fallback`, `bind_failed` and `record_failed` were not made to happen for real: an `fchdir` on an open directory, a
file system that refuses Unix sockets, and an unreadable start time of the daemon's own process are not reachable from a
test; each is one `map_err` beside `socket_refused`, which is pinned.

The second round. No test can run a real hand-over, which needs a signed build (`os::signed_handover`), so the hand-over
is played by a stand-in predecessor: a lock held under the record of a running process of an older version. The race the
review found needs a second app process to start a daemon during a hand-over; it was reasoned about and pinned by that
stand-in, not reproduced with two apps. The moment between the old daemon's letting go and the successor's next try (at
most 10 ms) is left as it was before 153l. Why a close lands late in `tests/terminal_daemon.rs`, where nothing forks, was
not found: `posix_spawn`, from Python and from Rust's `Command` with the tests' own options, never held a close-on-exec
lock in 6,000 tries, and the late closes were measured, not explained. 153i's
`s9_a_degraded_daemon_says_so_and_ends_nothing_because_of_it` failed twice in 30 loaded runs, in its reconnect right after
a `drop` (`connect_health`: "read: peer closed the connection"); it was not changed here, and it belongs in
`docs/handoff.md`'s "Known flaky tests", which the lead keeps.
