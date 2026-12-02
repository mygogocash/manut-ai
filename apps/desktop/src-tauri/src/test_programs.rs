// Programs the tests write and then run (item 110a), each written through `write_program`.
//
// Linux will not run a file that any process holds open for writing: `execve` fails with ETXTBSY, "Text file busy", error
// 26. A test that wrote its stand-in program with `fs::write` held it open for writing for a moment, and a process another
// test thread started in that moment inherited the descriptor and held it until its own exec closed it, since close-on-exec
// acts only then. Starting the program inside that window failed, now and then, on Linux: CI's run 46601107989 failed so in
// `pull_replies` (1 Dec 2026), which `pulls.rs` and `title_run.rs` then fixed for their own stand-ins, and pilot's run
// 46856036650 in `simulators::tests::the_real_runner_passes_a_pngs_bytes_through_and_leaves_a_started_program_running`
// ("could not start .../tool: Text file busy (os error 26)"), where the next run of the same commit passed. macOS starts a
// file held open for writing, so it never showed either.
//
// So, as those two did, a child `sh` writes the bytes to a new file, which is then renamed into place: no descriptor of the
// test process ever has the program open for writing, so nothing started from it can hold one, and the child has ended
// before anything runs it. Retrying a start that failed with ETXTBSY was the other way, but most of these programs are
// started by the code under test (a stand-in `gh`, `git` or `pnpm` it finds on a path), whose failures come back as its own
// words, where a retry cannot see them. The code under test is never changed for this: a person's real tool is never
// written and run at once.
//
// A program written again is written the same way, never in place: `fs::write` on the old file opens that same file, which
// a program forked meanwhile may still hold open for writing. `held_for_writing` stands in for such a program, so a test
// that rewrites one fails on Linux every time when the rewrite is in place, not once in a while (item 110a's review).
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

static FRESH: AtomicU64 = AtomicU64::new(0);

/// Writes `contents` to `path` as a program with `mode` (0o755, or 0o700 for one only its owner may run), ready to start at
/// once. One already there is replaced by a new file, so a descriptor still open for writing on the old one, or a copy of the
/// old one still running, holds nothing of the new one.
pub(crate) fn write_program(path: impl AsRef<Path>, contents: impl AsRef<[u8]>, mode: u32) {
    let path = path.as_ref();
    let name = path.file_name().unwrap_or_else(|| panic!("{} names no file", path.display())).to_string_lossy();
    let fresh = path.with_file_name(format!(".{name}.{}.{}.new", std::process::id(), FRESH.fetch_add(1, Ordering::Relaxed)));
    // `cat` by its full path: a test may point `PATH` at a folder holding only its stand-in (`tests/tasks_probes.rs` does).
    let mut sh = Command::new("/bin/sh").args(["-c", "exec /bin/cat > \"$0\""]).arg(&fresh).stdin(Stdio::piped()).spawn().unwrap();
    // The pipe closes as the handle drops, at the end of this line, so `cat` reads to its end and exits.
    sh.stdin.take().unwrap().write_all(contents.as_ref()).unwrap();
    assert!(sh.wait().unwrap().success(), "{} was not written", path.display());
    std::fs::set_permissions(&fresh, std::fs::Permissions::from_mode(mode)).unwrap();
    std::fs::rename(&fresh, path).unwrap();
}

/// Opens the program at `path` for writing and keeps it so while the file returned lives, as a program forked while a test
/// wrote it in place would until its own exec. Held across a rewrite and the start after it, it makes a rewrite in place
/// fail to start on Linux every time (ETXTBSY, error 26), where `write_program`'s new file starts. macOS starts either.
pub(crate) fn held_for_writing(path: impl AsRef<Path>) -> std::fs::File {
    std::fs::OpenOptions::new().write(true).open(path).unwrap()
}

#[cfg(test)]
mod tests {
    use super::write_program;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-test-programs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn said(program: &Path) -> String {
        let out = Command::new(program).output().unwrap_or_else(|e| panic!("{} did not start: {e}", program.display()));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// What it writes starts at once, with the mode it was given, and nothing else is left beside it.
    #[test]
    fn a_program_written_here_starts_at_once_with_its_mode() {
        let d = folder("starts");
        let p = d.join("tool");
        write_program(&p, "#!/bin/sh\necho ran\n", 0o700);
        assert_eq!(said(&p), "ran");
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A program written again is a new file. A descriptor held open for writing on the old one, as by a process started
    /// while the old one was being written, does not stop the new one starting; on Linux, written in place, it would (ETXTBSY,
    /// error 26). macOS starts either, so only Linux can show the difference.
    #[test]
    fn a_program_written_again_starts_while_the_old_one_is_held_open_for_writing() {
        let d = folder("again");
        let p = d.join("tool");
        write_program(&p, "#!/bin/sh\necho old\n", 0o755);
        let held = super::held_for_writing(&p);
        write_program(&p, "#!/bin/sh\necho new\n", 0o755);
        assert_eq!(said(&p), "new");
        drop(held);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// Threads that start programs as fast as they can, as the suite's other tests do, until this is dropped. Dropping it
    /// stops and joins them, so a test that fails while they run, which drops it as it unwinds, leaves none behind starting
    /// programs beside every test after it (CodeRabbit on #154).
    struct Starters {
        stop: Arc<AtomicBool>,
        threads: Vec<std::thread::JoinHandle<()>>,
        /// How many of the threads have not yet ended.
        alive: Arc<AtomicUsize>,
    }

    impl Starters {
        fn start(count: usize) -> Self {
            let (stop, alive) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicUsize::new(count)));
            let threads = (0..count)
                .map(|_| {
                    let (stop, alive) = (stop.clone(), alive.clone());
                    std::thread::spawn(move || {
                        while !stop.load(Ordering::Relaxed) {
                            let _ = Command::new("/bin/sh").args(["-c", "exit 0"]).status();
                        }
                        alive.fetch_sub(1, Ordering::SeqCst);
                    })
                })
                .collect();
            Starters { stop, threads, alive }
        }
    }

    impl Drop for Starters {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
            for t in self.threads.drain(..) {
                let _ = t.join();
            }
        }
    }

    /// The race itself: programs written here start every time while other threads start programs as fast as they can.
    /// Written with `fs::write`, a start failed now and then on Linux (ETXTBSY).
    #[test]
    fn programs_written_here_start_while_other_threads_start_programs() {
        let d = folder("race");
        let starters = Starters::start(2);
        for i in 0..40 {
            let p = d.join(format!("tool-{i}"));
            write_program(&p, format!("#!/bin/sh\necho {i}\n"), 0o755);
            assert_eq!(said(&p), i.to_string());
        }
        drop(starters);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// A test that fails while the starters run stops and joins them as it unwinds: none is still running once it has
    /// failed.
    #[test]
    fn starters_stop_and_are_joined_when_their_test_fails() {
        let mut alive = None;
        let failed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let starters = Starters::start(2);
            alive = Some(starters.alive.clone());
            // Long enough for both to be starting programs when the test fails.
            std::thread::sleep(std::time::Duration::from_millis(20));
            panic!("a fixture failed while the starters ran");
        }));
        assert!(failed.is_err());
        assert_eq!(alive.unwrap().load(Ordering::SeqCst), 0, "a starter was still running after its test failed");
    }
}
