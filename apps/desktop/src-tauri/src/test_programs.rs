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
    let mut sh = Command::new("/bin/sh").args(["-c", "cat > \"$0\""]).arg(&fresh).stdin(Stdio::piped()).spawn().unwrap();
    // The pipe closes as the handle drops, at the end of this line, so `cat` reads to its end and exits.
    sh.stdin.take().unwrap().write_all(contents.as_ref()).unwrap();
    assert!(sh.wait().unwrap().success(), "{} was not written", path.display());
    std::fs::set_permissions(&fresh, std::fs::Permissions::from_mode(mode)).unwrap();
    std::fs::rename(&fresh, path).unwrap();
}

#[cfg(test)]
mod tests {
    use super::write_program;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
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
        let held = std::fs::OpenOptions::new().write(true).open(&p).unwrap();
        write_program(&p, "#!/bin/sh\necho new\n", 0o755);
        assert_eq!(said(&p), "new");
        drop(held);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// The race itself: programs written here start every time while other threads start programs as fast as they can, as
    /// the suite's other tests do. Written with `fs::write`, a start failed now and then on Linux (ETXTBSY).
    #[test]
    fn programs_written_here_start_while_other_threads_start_programs() {
        let d = folder("race");
        let stop = Arc::new(AtomicBool::new(false));
        let starters: Vec<_> = (0..2)
            .map(|_| {
                let stop = stop.clone();
                std::thread::spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        let _ = Command::new("/bin/sh").args(["-c", "exit 0"]).status();
                    }
                })
            })
            .collect();
        for i in 0..40 {
            let p = d.join(format!("tool-{i}"));
            write_program(&p, format!("#!/bin/sh\necho {i}\n"), 0o755);
            assert_eq!(said(&p), i.to_string());
        }
        stop.store(true, Ordering::Relaxed);
        for s in starters {
            s.join().unwrap();
        }
        std::fs::remove_dir_all(&d).unwrap();
    }
}
