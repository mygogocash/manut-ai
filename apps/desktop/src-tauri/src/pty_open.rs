//! Making a pseudo-terminal (item 295): portable-pty's `openpty`, made again when macOS asks for it, and its error given as
//! the system's own. Two callers start a terminal and both come here: the app's own (`sessions.rs`) and the helper's
//! (`term_daemon/os.rs`).
//!
//! **Why it is made again.** Opening `/dev/ptmx` fails now and then, on macOS only, with errno **-6**, a negative number
//! that no program ever means to see. It is XNU's `EREDRIVEOPEN`, "redrive open" (`bsd/sys/errno.h`), a pseudo-error the
//! kernel uses inside itself to say that the open must be done again. `ptmx_get_ioctl` (`bsd/kern/tty_ptmx.c`) returns it
//! when two opens raced for the same terminal number ("Special error value so we know to redrive the open, we've been
//! raced", with the comment "XXX Can this still occur?") and `ptcopen` (`bsd/kern/tty_dev.c`) passes it on. The system is
//! meant to redo the open itself, and under many opens at once it lets the number out instead, some 0.4 s after the call
//! began. It is not a limit of ptys or of open files: nothing is short, and the next open goes through.
//!
//! Measured on this Mac (18 cores, Darwin 27.2, 3 Dec 2026): eight programs opening and closing ptys as fast as they could
//! (up to 20 held at a time) met it 4 to 11 times in 12,000 to 22,000 opens each over 15 seconds, and again 1 to 4 times in
//! 9,000 to 14,000 opens each over 8 seconds. It was always in `posix_openpt` (never in the grant, the unlock, the name or
//! the open of the terminal's other end), always some 405 to 466 ms after the call began, and the next try went through
//! every time (87 of 87). One program alone did not meet it in 29,000 opens. CI's macOS runner most probably met the same in
//! the tombstones test's first open (run 46936179345, which printed no number): the whole library suite never held more than
//! 149 descriptors here (the limit is 256 unless the runner raises it) nor more than some 60 ptys above the Mac's own (the
//! most there may be is 511), while three test threads there start and end terminals at once. That is not proved, since the
//! runner's log named no number; the refusal now does. Under the same load here, the open made once was refused with -6 in
//! 5 of 100 runs of the test group, and with the redrive in none.
//!
//! The helper opens one terminal at a time, so its own opens never race each other, but every other program on the Mac that
//! opens a terminal (a shell, an editor, the app's own local terminals) can race one of its opens.
//!
//! Every other failure is given up on at once: a limit of descriptors or of ptys is still there on the next try, and a wait
//! longer than a real failure needs would only hide it.
use std::error::Error;
use std::io;
use std::ops::Deref;

use portable_pty::{native_pty_system, PtyPair, PtySize};

/// XNU's `EREDRIVEOPEN`: the kernel's own request to open again (see above).
const REDRIVE: i32 = -6;
/// How many times a terminal is opened before its last error is given: the first and three more. The next try went through
/// every time in the measurement above, and a call that is redriven costs about 0.4 s, so four is a wait of under two seconds
/// only if the system keeps answering so, which it did not once.
const TRIES: usize = 4;

/// What `open` waits between tries when the machine's pool of pseudo-terminals is full, in milliseconds. The pool
/// (`kern.tty.ptmx_max`) is shared by every process on the machine, so on a CI host that is shared between jobs, or a Mac
/// that is busy, it can be full for a moment because of other programs and not because of anything this process holds.
/// `/dev/ptmx` then fails with ENXIO (macOS and Linux both say "no such device" when no terminal number is left) or EAGAIN,
/// and a terminal that another program closes a few milliseconds later makes the next try go through. The waits add up to
/// under two seconds, which is long enough to ride out a passing peak and short enough that a pool that stays full is still
/// reported, with its number, before a person wonders whether the app froze.
const POOL_FULL_BACKOFF_MS: [u64; 8] = [25, 50, 100, 200, 400, 400, 400, 400];

/// A pseudo-terminal, as portable-pty makes it. Where the system's own request to open again is met, it is opened again at
/// once; where the machine's pool of terminals is full, it is opened again after a short wait, a few times; any other error is
/// the system's own, with its number (`os_error`), or the error's words where there is no number.
pub(crate) fn open(size: PtySize) -> io::Result<PtyPair> {
    open_pacing(TRIES, std::thread::sleep, || native_pty_system().openpty(size))
}

/// Whether the system's `errno` for a failed open means "try again": the kernel's own request to open again, or the pool
/// being full for now. Every other number (too many open files, too many in the system, a permission) is still true on the
/// next try, so it is not retried: waiting would only hide a real limit. (The numbers are libc's, so they are right for each
/// system: ENXIO is 6 on both macOS and Linux, EAGAIN is 35 on macOS and 11 on Linux.)
fn retry_reason(errno: i32) -> Option<Retry> {
    if errno == REDRIVE {
        return Some(Retry::Redrive);
    }
    // This module also builds on Windows, where libc is not a dependency and a pseudo-terminal is never `/dev/ptmx`.
    #[cfg(unix)]
    if errno == libc::ENXIO || errno == libc::EAGAIN {
        return Some(Retry::PoolFull);
    }
    None
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(unix), allow(dead_code))]
enum Retry {
    /// Open again at once: the kernel redoes it itself in all but a lost race.
    Redrive,
    /// Open again after a wait: another program holds the last terminal numbers.
    PoolFull,
}

/// `open` with the way of opening and the number of tries given, so that a test can show the redrive without the system.
/// A full pool waits as `POOL_FULL_BACKOFF_MS` says, with the real clock.
#[cfg(test)]
fn open_with<T, E>(tries: usize, open: impl FnMut() -> Result<T, E>) -> io::Result<T>
where
    E: Deref<Target = dyn Error + Send + Sync + 'static>,
{
    open_pacing(tries, std::thread::sleep, open)
}

/// The same with the waiting given too, so that a test can see the waits without making them. `tries` counts the redrives
/// (made at once); the waits for a full pool count apart, by `POOL_FULL_BACKOFF_MS`.
fn open_pacing<T, E>(
    tries: usize,
    mut pause: impl FnMut(std::time::Duration),
    mut open: impl FnMut() -> Result<T, E>,
) -> io::Result<T>
where
    E: Deref<Target = dyn Error + Send + Sync + 'static>,
{
    let mut tried = 0;
    let mut waited = 0;
    loop {
        tried += 1;
        match open() {
            Ok(opened) => return Ok(opened),
            Err(failed) => {
                let system = os_error(&*failed);
                match system.as_ref().and_then(io::Error::raw_os_error).and_then(retry_reason) {
                    Some(Retry::Redrive) if tried < tries => continue,
                    Some(Retry::PoolFull) if waited < POOL_FULL_BACKOFF_MS.len() => {
                        pause(std::time::Duration::from_millis(POOL_FULL_BACKOFF_MS[waited]));
                        waited += 1;
                        continue;
                    }
                    _ => {}
                }
                return Err(system.unwrap_or_else(|| io::Error::other(failed.to_string())));
            }
        }
    }
}

/// The system's error inside an error portable-pty gave, if it holds one. It is an `io::Error` somewhere in the error's chain
/// of sources: what `Command::spawn` returns, and what a failed dup of the terminal's descriptors holds under filedescriptor's
/// own error (`Dup { source }`), which a plain `downcast::<io::Error>()` on the outer error never found. Or it is only text:
/// `openpty` (and its close-on-exec step) fails with a message that holds the debug text of `io::Error::last_os_error()`
/// ("failed to openpty: Os { code: 24, kind: Uncategorized, message: \"Too many open files\" }", portable-pty 0.9.0
/// `unix.rs`), not the error itself, so until item 295 its number was dropped, and a refused open said only "openpty". The
/// number is read back from that text, a negative one too: the redrive's is -6. An error of any other shape gives none, never a
/// number of some other call and never the error's own words, which can name the program.
pub(crate) fn os_error(error: &(dyn Error + 'static)) -> Option<io::Error> {
    let mut at = Some(error);
    while let Some(e) = at {
        if let Some(n) = e.downcast_ref::<io::Error>().and_then(io::Error::raw_os_error) {
            return Some(io::Error::from_raw_os_error(n));
        }
        at = e.source();
    }
    let text = error.to_string();
    let number = text.split("Os { code: ").nth(1)?;
    let (sign, rest) = match number.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", number),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    format!("{sign}{digits}").parse().ok().map(io::Error::from_raw_os_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    type Failure = Box<dyn Error + Send + Sync>;

    fn text(t: &str) -> Failure {
        t.into()
    }

    /// What portable-pty says when `open("/dev/ptmx")` fails with `code`, as 0.9.0's `openpty` words it.
    fn said_by_portable_pty(code: i32, meant: &str) -> Failure {
        text(&format!("failed to openpty: Os {{ code: {code}, kind: Uncategorized, message: \"{meant}\" }}"))
    }

    /// What filedescriptor's `Dup { fd, source }` is to a caller: words that name no number, and the system's error as the
    /// source behind them.
    #[derive(Debug)]
    struct Dup(io::Error);
    impl std::fmt::Display for Dup {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("failed to dup fd 7")
        }
    }
    impl Error for Dup {
        fn source(&self) -> Option<&(dyn Error + 'static)> {
            Some(&self.0)
        }
    }

    fn number_of(e: &(dyn Error + 'static)) -> Option<i32> {
        os_error(e).and_then(|e| e.raw_os_error())
    }

    #[test]
    fn the_systems_number_is_read_from_text_from_a_chain_of_sources_and_from_the_error_itself() {
        // text only, as `openpty` fails: a positive number and the redrive's negative one
        assert_eq!(number_of(&*said_by_portable_pty(24, "Too many open files")), Some(24));
        assert_eq!(number_of(&*said_by_portable_pty(REDRIVE, "Unknown error: -6")), Some(REDRIVE));
        // behind words that name no number, and at the top
        assert_eq!(number_of(&Dup(io::Error::from_raw_os_error(24))), Some(24));
        assert_eq!(number_of(&io::Error::from_raw_os_error(23)), Some(23));
        // what the number means is the system's own (its words differ by system, so they are the system's, not a literal): the
        // refusal reads them from the number
        assert_eq!(os_error(&*said_by_portable_pty(24, "x")).unwrap().to_string(), io::Error::from_raw_os_error(24).to_string());
        // an error that holds no number, or one that is not in that shape, gives none
        for message in [
            "failed to openpty: out of ptys",
            "failed to openpty: Os { code: , kind: Uncategorized }",
            "failed to openpty: Os { code: - }",
            "failed to openpty: Os { code: --6 }",
            "",
            "Os { code: 99999999999999999999 }",
            "unable to run /Users/someone/secret-tool",
        ] {
            assert_eq!(number_of(&*text(message)), None, "{message:?}");
        }
        assert_eq!(number_of(&Dup(io::Error::other("no number here"))), None);
    }

    #[test]
    fn an_open_the_kernel_asks_to_redrive_is_made_again_and_any_other_failure_is_given_at_once() {
        // the kernel's request, twice, then the open goes through: three calls, one terminal
        let mut calls = 0;
        let opened = open_with(TRIES, || {
            calls += 1;
            if calls <= 2 { Err(said_by_portable_pty(REDRIVE, "Unknown error: -6")) } else { Ok("a terminal") }
        });
        assert_eq!((opened.unwrap(), calls), ("a terminal", 3));
        // the request every time: the last try's error is given, after exactly the tries there are, and it names the number
        let mut calls = 0;
        let failed = open_with(TRIES, || -> Result<(), Failure> {
            calls += 1;
            Err(said_by_portable_pty(REDRIVE, "Unknown error: -6"))
        })
        .unwrap_err();
        assert_eq!((calls, failed.raw_os_error()), (TRIES, Some(REDRIVE)));
        assert!(failed.to_string().contains("-6"), "{failed}");
        // a limit is still there on the next try: given at once, with its number (too many open files, too many open files in
        // the system: written as numbers, as libc is not on every system). No such device and "try again" are not here since
        // item 299: they mean the machine's pool of terminals is full for now, and `a_full_pool_is_waited_for...` shows them.
        for code in [24, 23] {
            let mut calls = 0;
            let failed = open_with(TRIES, || -> Result<(), Failure> {
                calls += 1;
                Err(said_by_portable_pty(code, "whatever the system says"))
            })
            .unwrap_err();
            assert_eq!((calls, failed.raw_os_error()), (1, Some(code)), "error {code}");
        }
        // an error with no number is given at once, with its words
        let mut calls = 0;
        let failed = open_with(TRIES, || -> Result<(), Failure> {
            calls += 1;
            Err(text("out of ptys"))
        })
        .unwrap_err();
        assert_eq!((calls, failed.raw_os_error(), failed.to_string().as_str()), (1, None, "out of ptys"));
        // one try is no redrive at all (what a start did before item 295)
        let mut calls = 0;
        let failed = open_with(1, || -> Result<(), Failure> {
            calls += 1;
            Err(said_by_portable_pty(REDRIVE, "Unknown error: -6"))
        })
        .unwrap_err();
        assert_eq!((calls, failed.raw_os_error()), (1, Some(REDRIVE)));
    }

    #[cfg(unix)]
    #[test]
    fn only_the_redrive_and_a_full_pool_are_worth_trying_again() {
        assert_eq!(retry_reason(REDRIVE), Some(Retry::Redrive));
        assert_eq!(retry_reason(libc::ENXIO), Some(Retry::PoolFull));
        assert_eq!(retry_reason(libc::EAGAIN), Some(Retry::PoolFull));
        for errno in [libc::EMFILE, libc::ENFILE, libc::EACCES, libc::ENOMEM, libc::EINTR, 0, -1] {
            assert_eq!(retry_reason(errno), None, "errno {errno}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_full_pool_is_waited_for_a_bounded_time_and_then_given_with_its_number() {
        // full for three tries, then a terminal: three waits, in order, and the open goes through
        let mut calls = 0;
        let mut waits = Vec::new();
        let opened = open_pacing(TRIES, |w| waits.push(w), || {
            calls += 1;
            if calls <= 3 { Err(said_by_portable_pty(libc::ENXIO, "Device not configured")) } else { Ok("a terminal") }
        });
        assert_eq!((opened.unwrap(), calls), ("a terminal", 4));
        let ms: Vec<u128> = waits.iter().map(|w| w.as_millis()).collect();
        assert_eq!(ms, [25, 50, 100]);
        // EAGAIN is the same, and a pool that never empties is given up on after the waits there are, with ENXIO's number
        for code in [libc::ENXIO, libc::EAGAIN] {
            let mut calls = 0;
            let mut waited = std::time::Duration::ZERO;
            let failed = open_pacing(TRIES, |w| waited += w, || -> Result<(), Failure> {
                calls += 1;
                Err(said_by_portable_pty(code, "full"))
            })
            .unwrap_err();
            assert_eq!((calls, failed.raw_os_error()), (POOL_FULL_BACKOFF_MS.len() + 1, Some(code)));
            assert!(waited < std::time::Duration::from_secs(2), "{waited:?}");
        }
        // any other error is given at once, with no wait
        let mut waits = 0;
        let failed = open_pacing(TRIES, |_| waits += 1, || -> Result<(), Failure> {
            Err(said_by_portable_pty(libc::EMFILE, "Too many open files"))
        })
        .unwrap_err();
        assert_eq!((waits, failed.raw_os_error()), (0, Some(libc::EMFILE)));
    }

    #[cfg(unix)]
    #[test]
    fn the_real_system_makes_a_terminal() {
        let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
        let pair = open(size).expect("a pty");
        assert_eq!(pair.master.get_size().unwrap().cols, 80);
    }

    /// The measurement behind this module, kept to be run by hand: `cargo test --lib pty_open -- --ignored --nocapture`. It
    /// opens ptys from threads (eight, or as many as `MANUT_PTY_STRESS_THREADS` says) as fast as they can, which makes the
    /// ptys of other tests fail the same way, so it is not run with them. Half of each thread's opens are made once and half
    /// with the redrive: the first count is what the helper and the app did before item 295, and the second must be none. It
    /// also shows that the kernel's number is read from portable-pty's own words: a failure made once must read as -6.
    ///
    /// One copy rarely meets the kernel's request (none in 14,000 opens made once on 3 Dec 2026); eight copies side by side
    /// do (once in 3,500, with none of the 3,500 made with the redrive). Each copy holds at most 3 terminals a thread, so
    /// eight copies of eight threads hold 192 of the 511 the Mac allows, whose "Device not configured" (6) is a real limit and
    /// fails this test for its own reason. `docs/decisions/295-mac-flakes.md` has the faster way to see the request, which
    /// does not go through portable-pty (its `openpty` also looks up the terminal's name, which costs a millisecond or two).
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "opens ptys from eight threads as fast as it can, which fails other tests' ptys the same way: run alone"]
    fn eight_threads_opening_ptys_at_once_fail_without_the_redrive_and_never_with_it() {
        let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
        let started = std::time::Instant::now();
        let many = std::env::var("MANUT_PTY_STRESS_THREADS").ok().and_then(|n| n.parse().ok()).unwrap_or(8);
        let threads: Vec<_> = (0..many)
            .map(|_| {
                std::thread::spawn(move || {
                    let (mut once_ok, mut once_failed, mut redriven_ok, mut redriven_failed) = (0, 0, 0, 0);
                    let (mut held, mut turn) = (Vec::new(), 0usize);
                    while started.elapsed() < std::time::Duration::from_secs(15) {
                        turn += 1;
                        let once = turn % 2 == 0;
                        let opened = if once { open_with(1, || native_pty_system().openpty(size)) } else { open(size) };
                        match (opened, once) {
                            (Ok(pair), true) => {
                                once_ok += 1;
                                held.push(pair);
                            }
                            (Ok(pair), false) => {
                                redriven_ok += 1;
                                held.push(pair);
                            }
                            (Err(e), true) => {
                                once_failed += 1;
                                assert_eq!(e.raw_os_error(), Some(REDRIVE), "a failure that is not the redrive's: {e}");
                            }
                            (Err(_), false) => redriven_failed += 1,
                        }
                        if held.len() >= 3 {
                            held.clear();
                        }
                    }
                    (once_ok, once_failed, redriven_ok, redriven_failed)
                })
            })
            .collect();
        let mut total = (0, 0, 0, 0);
        for thread in threads {
            let (a, b, c, d) = thread.join().unwrap();
            total = (total.0 + a, total.1 + b, total.2 + c, total.3 + d);
        }
        println!("opened once: {} went through, {} failed with the kernel's request to redrive", total.0, total.1);
        println!("opened with the redrive: {} went through, {} failed", total.2, total.3);
        assert_eq!(total.3, 0, "an open that the kernel asked to be redriven was not made");
    }
}
