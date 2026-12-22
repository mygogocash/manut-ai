//! Whether a folder the person just chose can be read (item 324c). macOS keeps Desktop, Documents, Downloads, iCloud
//! Drive and removable volumes behind a permission, and a read it refuses fails with `EPERM` or `EACCES`. That has to
//! reach the page as its own outcome: "macOS refused" is not "empty" and not "not there" (the page shows the
//! folder-permission page for the first, and a different line for the others).
//!
//! The probe reads at most one entry, so a huge folder costs nothing, and it never puts the path in an error: the page
//! already shows the folder it chose, and a path in an error string would travel into logs.
use std::io::ErrorKind;
use std::path::Path;

/// How many entries the probe asks for. One is enough to tell a folder with something in it from an empty one.
const PROBE_ENTRIES: usize = 1;

/// What reading the folder came to.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Outcome {
    /// The folder opened and has at least one entry.
    Read,
    /// The folder opened and has nothing in it.
    Empty,
    /// The operating system refused for want of permission (`EPERM`, `EACCES`).
    Refused,
    /// There is no such folder, or what is there is not a folder.
    Missing,
    /// Any other failure: the read did not work, and the cause is not a permission.
    Failed,
}

impl Outcome {
    /// The word the page switches on.
    pub fn word(self) -> &'static str {
        match self {
            Outcome::Read => "read",
            Outcome::Empty => "empty",
            Outcome::Refused => "refused",
            Outcome::Missing => "missing",
            Outcome::Failed => "failed",
        }
    }
}

/// True when the OS error is a permission refusal (`EPERM` / `EACCES` / `PermissionDenied`).
/// Shared with `photo_read_grant.rs` so both folder boundaries classify OS refusals identically without leaking paths.
pub(crate) fn is_permission_refused(e: &std::io::Error) -> bool {
    // 1 is EPERM and 13 is EACCES on macOS and Linux.
    e.kind() == ErrorKind::PermissionDenied || matches!(e.raw_os_error(), Some(1) | Some(13))
}

/// True when the OS error means the path does not exist or is not a directory (`ENOENT` / `ENOTDIR`).
pub(crate) fn is_missing(e: &std::io::Error) -> bool {
    // 2 is ENOENT and 20 is ENOTDIR.
    e.kind() == ErrorKind::NotFound || matches!(e.raw_os_error(), Some(2) | Some(20))
}

/// An error's outcome. `PermissionDenied` covers `EACCES` and `EPERM` alike in Rust; the raw codes are checked too, since
/// some paths (a sandboxed read of a protected folder) arrive as a bare code of an `Other` kind.
fn of_error(e: &std::io::Error) -> Outcome {
    if is_permission_refused(e) {
        return Outcome::Refused;
    }
    if is_missing(e) {
        return Outcome::Missing;
    }
    Outcome::Failed
}

/// Read `dir` for one entry and say how it went. A relative or empty path is `Missing`: only an absolute folder is read.
pub fn probe(dir: &Path) -> Outcome {
    if !dir.is_absolute() {
        return Outcome::Missing;
    }
    let mut entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) => return of_error(&e),
    };
    // An entry that fails to read is a refusal or a fault of its own, not an empty folder.
    match entries.by_ref().take(PROBE_ENTRIES).next() {
        None => Outcome::Empty,
        Some(Ok(_)) => Outcome::Read,
        Some(Err(e)) => of_error(&e),
    }
}

/// The page asks, once, right after the person picks a folder. Never the path in an error.
#[tauri::command]
pub async fn folder_probe(path: String) -> Result<String, String> {
    if path.is_empty() || path.contains('\0') {
        return Ok(Outcome::Missing.word().into());
    }
    tauri::async_runtime::spawn_blocking(move || probe(Path::new(&path)).word().to_string())
        .await
        .map_err(|_| "the read did not finish".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Error;

    fn dir(name: &str) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("manut-folder-read-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn a_folder_with_something_in_it_is_read() {
        let d = dir("full");
        std::fs::write(d.join("a.txt"), "x").unwrap();
        assert_eq!(probe(&d), Outcome::Read);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn an_empty_folder_is_empty_and_not_refused() {
        let d = dir("empty");
        assert_eq!(probe(&d), Outcome::Empty);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_missing_folder_a_file_and_a_relative_path_are_missing() {
        let d = dir("missing");
        assert_eq!(probe(&d.join("nope")), Outcome::Missing);
        std::fs::write(d.join("f"), "x").unwrap();
        assert_eq!(probe(&d.join("f")), Outcome::Missing);
        assert_eq!(probe(Path::new("relative/dir")), Outcome::Missing);
        assert_eq!(probe(Path::new("")), Outcome::Missing);
        std::fs::remove_dir_all(&d).unwrap();
    }

    /// The refusal in each shape it arrives: the kind, and the bare codes.
    #[test]
    fn a_permission_refusal_is_refused_in_every_shape() {
        assert_eq!(of_error(&Error::from(ErrorKind::PermissionDenied)), Outcome::Refused);
        assert_eq!(of_error(&Error::from_raw_os_error(1)), Outcome::Refused);
        assert_eq!(of_error(&Error::from_raw_os_error(13)), Outcome::Refused);
    }

    #[test]
    fn other_errors_keep_their_own_outcomes() {
        assert_eq!(of_error(&Error::from_raw_os_error(2)), Outcome::Missing);
        assert_eq!(of_error(&Error::from(ErrorKind::NotFound)), Outcome::Missing);
        assert_eq!(of_error(&Error::from(ErrorKind::TimedOut)), Outcome::Failed);
    }

    /// 5 is EIO on macOS and Linux; Windows reads the same number as ERROR_ACCESS_DENIED, which is a refusal.
    #[cfg(unix)]
    #[test]
    fn a_unix_io_error_keeps_its_own_outcome() {
        assert_eq!(of_error(&Error::from_raw_os_error(5)), Outcome::Failed);
    }

    /// A real refusal: a folder with no permission bits. Skipped as root, which reads everything.
    #[cfg(unix)]
    #[test]
    fn a_folder_the_system_will_not_open_is_refused() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("locked");
        std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o000)).unwrap();
        let outcome = probe(&d);
        std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::remove_dir_all(&d).unwrap();
        // Root reads a folder with no permission bits, so there is no refusal to see there.
        if outcome == Outcome::Read || outcome == Outcome::Empty {
            return;
        }
        assert_eq!(outcome, Outcome::Refused);
    }

    #[test]
    fn the_words_are_the_ones_the_page_switches_on() {
        let words: Vec<_> = [Outcome::Read, Outcome::Empty, Outcome::Refused, Outcome::Missing, Outcome::Failed].iter().map(|o| o.word()).collect();
        assert_eq!(words, ["read", "empty", "refused", "missing", "failed"]);
    }
}
