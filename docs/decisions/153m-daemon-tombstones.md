# Item 153m: the tombstones test's refused open, and a short command's terminal that would not start

The tombstones test (`term_daemon::terminals::tests`) failed under load five times on 1 Dec 2026, with only "open N
answered ["error"]". Each step of starting a program now refuses in its own words, and under load (36 busy loops on 18
cores, 16 copies of the test side by side) every failure named one step: "start time (the program was not described, and
its wait status did not come)". A probe on this Mac (Darwin 27.2) and XNU's source (`apple-oss-distributions/xnu` at
f6217f891ac0bb64f3d375211650a4c1ff8ca1ea, read only) show why: `proc_exit` marks a process dead (`P_REF_DEAD`) before it
closes its descriptors; from that mark the plain `proc_pidinfo` look (argument 0) refuses it; the last close of a pty's
terminal side (`ptsclose`) waits up to 60 ticks of 100 Hz for unread output to drain; and only then can its wait status
come. A program that printed and ended at once sat there for up to 600 ms, longer than the open's 250 ms
`ENDING_WAIT`, because the daemon reads a terminal only after its open. `proc_pidinfo` with argument 1 also finds a
process marked dead, with its own start time. Newest calls first.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 2 Dec 2026 | The new os test starts another program, at most five times, when a loaded machine lets the 600 ms pass before it looks | Such an attempt proves nothing about the window it tests, and its look would reap the program, turning a test of an ending program into one of an ended one; no assertion is loosened | Claude Opus, for the lead | The loop in `a_terminal_program_ending_with_its_output_unread_opens_with_its_own_start_time` (`term_daemon/os.rs`) |
| 2 Dec 2026 | The new look comes after the wait status, and `ENDING_WAIT` (250 ms) stays | A program whose status has come is still reaped at once, with the time before the spawn standing for its start, so the two existing tests for an ended child keep their assertions. XNU ends the plain look and begins the zombie look on one mark, so the wait is now only a margin | Claude Opus, for the lead | `started_or_ended` in `term_daemon/os.rs` |
| 2 Dec 2026 | An open reads the start time of a program that is already ending with `proc_pidinfo`'s look that also finds zombies (argument 1), records it unreaped, and lets the exit path reap it as any other. The look lives in `term_daemon/os.rs`, not `running.rs` | A product bug, not the test's setup: a person's short command (one that prints and ends at once) on a loaded machine made the open refuse, so the terminal failed to start. Only this daemon's own unreaped child keeps its pid while it is read that way, and a Stop keeps the plain look, so a program that is ending is never signalled (S8). Under the same load the test failed 13 times in 192 runs without the fix and none in 960 with it | Claude Opus, for the lead | `ending_start` and its call in `started_or_ended` |
| 1 Dec 2026 | A refused open names the step that refused it in fixed words with the system's error number, and the tombstones test prints it | "open 11 answered ["error"]" could not tell a descriptor limit, a pty that could not be made, a spawn's EAGAIN and the start-time look apart. A launch plan's words can be what a person typed, so they are never in it | Claude Opus, for the lead | `refused_at` in `term_daemon/os.rs` and `Terminals::refusal` |
