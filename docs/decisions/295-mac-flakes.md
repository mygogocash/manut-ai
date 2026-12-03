# Item 295: three flaky Rust tests on CI's macOS runner

Three tests of `apps/desktop/src-tauri` failed on CI's macOS runner on 2 Dec 2026 and passed on a re-run (issue #275,
`docs/handoff.md` "Known flaky tests"). Each is fixed at what it was found to be, and each row below says what a real
failure still looks like, since a wait made longer or a check made softer must not leave a test that cannot fail. How the
loads were made, and what each loop counted, is under the table.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 3 Dec 2026 | An open that macOS answers with errno -6 is made again, up to four tries in all, by one function, `pty_open::open`, that the helper's start (`term_daemon/os.rs`) and the app's own local terminal start (`sessions.rs`) both use. Every other error is given at once: a process out of files (24), a full file table (23), no such device (6, which is what the Mac answers when all 511 of its terminals are in use) and a resource that is short for now (35) are one call each | The tombstones test's refused open (`refused at Some("openpty")`, run 46936179345) is XNU's `EREDRIVEOPEN`, "redrive open" (`bsd/sys/errno.h`): a pseudo-error the kernel uses inside itself to say that an open raced another for the same terminal number must be done again, which it lets out to a program when ptys are opened and closed by several programs at once (`ptmx_get_ioctl` in `tty_ptmx.c`, with the comment "XXX Can this still occur?"). With the number kept, the same load read `openpty: Unknown error: -6 (os error -6)` in 6 of 6 failures, with 3 to 91 of the process's 256 descriptors in use, so it is no limit of files or of terminals. Made again at once, the open went through every time (87 of 87 in the hammer below). It costs a person too: a refused open makes the app's client mark its connection to the helper dead (`client.rs`, the `Message::Error` arm), and any shell, editor or local terminal of the app on the Mac can race the helper's open this way. Four tries: a redriven call takes about 0.4 s, so a helper that keeps being asked still answers in under two seconds. A real failure still looks like the system's own number in the refusal, at once | Claude Sonnet, for the lead | `TRIES` in `src/pty_open.rs` to 1 (the unit test of the redrive then fails); or call `native_pty_system().openpty` in the two callers again |
| 3 Dec 2026 | A refused start names its step and the system's own error: `openpty: Too many open files (os error 24)`. The number is read out of portable-pty's error in `pty_open::os_error`: from the text of `openpty`'s ("failed to openpty: Os { code: 24, ... }", negative numbers too) and from the chain of sources of a failed dup (`filedescriptor::Error::Dup`), where `e.downcast::<io::Error>()` found nothing. The tombstones test's open helper adds the process's descriptors to its message (`this process holds 66 of 256 descriptors`) | CI's log said only `refused at Some("openpty")`, so no one could tell a limit from a race. The words for a number are the system's fixed text, the same for everyone, never a launch plan's, which can be what a person typed (153m's rule for these messages is kept). Where a number is not found the step stands alone, as before | Claude Sonnet, for the lead | `refused_at` in `term_daemon/os.rs` and `os_error` in `pty_open.rs` |
| 3 Dec 2026 | The SIGTERM check of `no_app_or_session_exits_after_sixty_seconds_and_sigterm_cleans_the_socket` (`tests/terminal_daemon.rs`) waits 30 seconds, as the lane test did after 153l, instead of 3. The check beside it, that the daemon idles out within 63 seconds, is left as it is | The 3 seconds were a margin chosen in 153d, not a promise: `docs/terminal-daemon.md` promises two seconds of grace for sessions only, and this daemon holds none. An empty daemon ends within a pass of its 25 ms wake (some 3 ms on a quiet Mac, 4 to 7 ms with 40 stopped at once under load), so the limit only matters on a starved machine, and it was missed once on CI's runner (an earlier head of item 207, 2 Dec). Thirty seconds is under the sixty at which an idle daemon ends by itself, so a daemon that ignored SIGTERM still fails: only the signal ends it earlier. The 63 s check is a different claim (the idle limit holds, with its lower bound of 58 s beside it) and has not failed | Claude Sonnet, for the lead | The number in the `ended(30)` call |
| 3 Dec 2026 | The local door's test `a_failed_start_leaves_no_door_and_closes_the_old_one` asks `remote_door::nothing_listens(addr)` for its closed port, as its sibling does, instead of one connect of 300 ms. `nothing_listens` has a wait of its own (`nothing_listens_within`) so that a test can show in 300 ms that it still fails for a port whose listener stays, and a test holds a copy of a listener for 700 ms to show that it waits for one | A program another test forks holds a copy of every descriptor the process has until it runs its own program, a listener's too (it is close-on-exec, which acts at the exec), so a port the door has let go still answers for a moment. Commit 7a00aecc did this for the remote door's test and said why; the local door's test had been left with the one connect, and failed on items 204 and 241. A door that kept its listener keeps it for good, and still fails at five seconds | Claude Sonnet, for the lead | The assertion in `local_door.rs` |

## What a real failure still looks like

Each guard was removed or changed in the committed code, the tests run, and the file put back (`git checkout --`):

| Test | The mutation | Caught by | What it said |
| --- | --- | --- | --- |
| The local door's closed port | `Switch::on` lets the old door go without stopping it (`std::mem::forget(slot.take())`), so its listener stays | `a_failed_start_leaves_no_door_and_closes_the_old_one` | fails after 5.02 s: "the old door's port is closed" |
| The same | `nothing_listens_within` answers true at once | `nothing_listens_fails_for_a_listener_that_stays_and_passes_once_it_is_gone` and `nothing_listens_waits_out_a_copy_of_the_listener_that_a_forked_program_still_holds` | both fail |
| The SIGTERM check | the daemon ignores SIGTERM (`SIG_IGN` in `harden`) | `no_app_or_session_exits_after_sixty_seconds_and_sigterm_cleans_the_socket` | fails after its thirty seconds of waiting (91 s in all, after the 61 s idle check): "an empty daemon did not end within thirty seconds of SIGTERM" |
| The open at `openpty` | no redrive (`TRIES` is 1) | `an_open_the_kernel_asks_to_redrive_is_made_again_and_any_other_failure_is_given_at_once`; under load, the loops below | the tombstones test and its neighbours fail again, now saying `Unknown error: -6 (os error -6)` |
| The same | a limit is redriven too (any number, not only -6) | the same test | an open refused with EMFILE is made 4 times, not once |
| The same | the minus sign of a number is not read | that test and `the_systems_number_is_read_from_text_from_a_chain_of_sources_and_from_the_error_itself` | no number is found for -6 |
| The refusal's number | `openpty`'s error is dropped again (`refused_at("openpty", None)`) | `an_open_in_a_process_out_of_descriptors_is_refused_naming_the_step_and_the_limit` | the refusal says `openpty` and no number |
| The same | `spawn`'s error is read the old way (`downcast::<io::Error>()`) | the same test, at its `spawn` step | the refusal says `spawn` and no number |

What the longer waits would let through: a door that let go of its listener a few seconds late, which the remote door's test
has always allowed; a daemon that took four seconds, not three milliseconds, to end after SIGTERM (nothing promises it
sooner); and a start that met -6 four times in a row is still refused, after about 1.6 s, with the number in its message.

## How the loads were made, and what the loops counted

All of it on this Mac (18 cores, Darwin 27.2), which other sessions were also using: its load average ran from 16 to 157
over the hours. Every loop ran a copy of the test binary built at the base commit (8fd2a65f, "before") and one built here
("after"), with `ulimit -n 256` and three test threads, as CI's runner has them (`--skip keychain`). "Twelve busy loops" is
twelve shell loops that do nothing but spin until a time is up (a scratchpad script, not committed).

| Test | The load | Before | After |
| --- | --- | --- | --- |
| Door, `a_failed_start_leaves_no_door_and_closes_the_old_one` | twelve busy loops, beside the 11 `lane_scripts` tests, which start programs, 20 runs each | failed 0 of 20 | failed 0 of 20 |
| The same | twelve busy loops, beside some 270 tests of `lane_scripts::`, `sessions::`, `running::` and `term_daemon::`, 20 runs each | failed 0 of 20 (the neighbour `sessions::tests::an_idle_session_is_probed_less_often_until_it_has_output`, a timing test, failed in 3 of the 20) | failed 0 of 20, nothing else failed |
| The same | twelve busy loops, beside a temporary test (never committed) of two threads starting `/usr/bin/true` over and over with a 20 ms pause before each exec, so that each program holds a copy of every descriptor for that long, 20 runs each (for "before", a build of this tree with the old one-connect check put back) | failed 19 of 20: "the old door's port is closed" | failed 0 of 20 |
| SIGTERM, `no_app_or_session_exits_after_sixty_seconds_and_sigterm_cleans_the_socket` | twelve busy loops, 20 copies of the test side by side (each starts an empty daemon, waits for it to idle out at 60 s, starts another and sends it SIGTERM), so 20 daemons are stopped together | failed 0 of 20 | failed 0 of 20 |
| The same, the daemon alone | twelve busy loops, 40 empty daemons sent SIGTERM at the same moment, twice (`sigterm_latency.py`, scratchpad) | the daemon ended in 4 to 7 ms every time and none left its socket behind (the daemon is the same in both) | the same |
| Tombstones, `tombstones_are_bounded_replay_modes_and_never_signal_an_exited_process` | eight programs opening and closing terminals as fast as they could (the script below), twelve busy loops, the 6 tests of `term_daemon::terminals::tests::`, 20 runs each | the open was refused at `openpty` in 3 of 20 runs: the tombstones test itself in 2, and `session_and_input_limits_refuse_without_launching_or_writing_more` in 1 | failed 0 of 20, no open refused |
| The same, 100 runs each | the same load | the open was refused at `openpty` in 3 of 100 runs (the tombstones test in 1, a neighbour in 2), saying `refused at Some("openpty")`, as on CI | no open refused in 100 runs. With the redrive turned off and the number kept (a third binary): refused in 5 of 100 runs (the tombstones test in 2, a neighbour in 3), every time `openpty: Unknown error: -6 (os error -6)`, with 3, 3, 90, 91 and 91 of 256 descriptors in use |

A first set of 20 runs of the same load, made before the message showed its number, gave the same: the base binary was refused
in 2 of 20 (both in a neighbour of the tombstones test) and the new one in none. A second set of 20 with the redrive turned off
and the number kept refused one open, with `-6` and 66 of 256 descriptors in use. Over the 140 runs of each binary the base one
was refused at `openpty` in 8 (the tombstones test in 3) and the new one in none.

The door and SIGTERM failures are rare on CI (the door's twice and the SIGTERM's once, on 2 Dec), so loops of 20 on this Mac
did not show them on the base binary. The third door row did: it makes sure a copy of the listener is held, which is the
cause on CI. A slow daemon, the SIGTERM check's case, could not be made here (an empty daemon ended in 4 to 7 ms); that the
check still fails for a daemon that does not end on the signal is the mutation above.

## How to see the kernel's request

Eight programs opening and closing terminals as fast as they can meet it once in some 2,000 to 4,000 opens, on this Mac (18
cores, Darwin 27.2), always in `posix_openpt` (a C program that made the calls one by one said so) and after some 405 to 466
ms. One program alone did not meet it in 29,000 opens, nor eight threads of one program, opening through portable-pty, in
13,000. This script, run eight times at once (`python3 hammer.py 8 8 & ...`), counts the errors and how many tries a recovery
took (it recovered at the first retry in 87 of 87):

```python
#!/usr/bin/env python3
"""Like ptyhammer, but after an error it retries at once (and then after short pauses) and counts how many tries it took."""
import os, sys, time, errno, collections
secs, hold = float(sys.argv[1]), int(sys.argv[2])
errs = collections.Counter(); ok = 0; held = []; tries = collections.Counter(); worst = 0.0
end = time.time() + secs
while time.time() < end:
    n = 0; t0 = time.time()
    while True:
        try:
            m, s = os.openpty(); held.append((m, s)); ok += 1
            if n: tries[n] += 1; worst = max(worst, time.time() - t0)
            break
        except OSError as e:
            errs[e.errno] += 1; n += 1
            if n > 50: tries['gave up'] += 1; break
            if n > 1: time.sleep(0.005)
    if len(held) >= hold:
        for m, s in held: os.close(m); os.close(s)
        held.clear()
print(f"pid {os.getpid()}: ok={ok} errnos={dict(errs)} retries-needed={dict(tries)} slowest-recovery={worst*1000:.0f}ms")
```

It also wedged: a few of these programs stayed inside `openpty` at 90 percent of a core for minutes after their time was
up, until they were killed. That was not looked into; it is a reason to run the hammer for seconds, and to leave it out of
CI. The same request through portable-pty, which also looks up each terminal's name (a millisecond or two a call), shows up
about once in 3,500 opens: `MANUT_PTY_STRESS_THREADS=8 cargo test --lib pty_open -- --ignored --nocapture`, eight copies
at once, in `src/pty_open.rs`.
