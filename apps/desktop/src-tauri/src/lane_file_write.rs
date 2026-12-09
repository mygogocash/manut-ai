//! Local file edits share item 149's lane boundary. No shell, hook, filter, staging or approval is involved.
use super::*;
use sha2::{Digest, Sha256};
use std::sync::Mutex;

// Serialize this app's edits; other editors are checked again immediately before the atomic replacement.
static WRITES: Mutex<()> = Mutex::new(());
pub const MAX_WRITE: usize = MAX_TEXT;

// Tests use this to play a local writer that lands in the window just before the replacement.
#[cfg(test)]
thread_local! {
    static BEFORE_REPLACE: std::cell::RefCell<Option<Box<dyn Fn(&Path)>>> = std::cell::RefCell::new(None);
}
#[cfg(test)]
fn before_replace(real: &Path) {
    BEFORE_REPLACE.with(|h| {
        if let Some(f) = h.borrow().as_ref() {
            f(real)
        }
    });
}

// Tests use this to play a local writer that lands after the exchange, just before the rollback swaps back.
#[cfg(test)]
thread_local! {
    static BEFORE_ROLLBACK: std::cell::RefCell<Option<Box<dyn Fn()>>> = std::cell::RefCell::new(None);
}

#[derive(Debug, Serialize)]
pub struct Saved {
    pub status: &'static str,
    pub hash: String,
}

pub fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub(super) fn tracked(git: &Git, dir: &Path, path: &str, began: Instant) -> Result<bool, String> {
    let got = git
        .run_with(
            dir,
            &["ls-files", "--cached", "-z", "--", path],
            left(began)?,
            ENV,
        )
        .map_err(|_| "unread")?;
    if got.code != Some(0) {
        return Err("unread".into());
    }
    Ok(got.out.split_terminator('\0').any(|p| p == path))
}

fn allowed(git: &Git, dir: &Path, path: &str, real: &Path, began: Instant) -> Result<(), String> {
    let target = relative_name(dir, real)?;
    if !plain(path)
        || !plain(&target)
        || mask_secrets(path) != path
        || mask_secrets(&target) != target
    {
        return Err("path_refused".into());
    }
    // --no-index applies ignore rules even to a tracked file. Both an alias and its target must be allowed.
    let got = git
        .run_with(
            dir,
            &["check-ignore", "--no-index", "--", path, &target],
            left(began)?,
            // check-ignore takes literal names already and rejects the literal pathspec magic used by ls-files.
            &[
                ("GIT_LITERAL_PATHSPECS", "0"),
                ("GIT_NOGLOB_PATHSPECS", "0"),
                ("GIT_GLOB_PATHSPECS", "0"),
                ("GIT_ICASE_PATHSPECS", "0"),
                ("GIT_PAGER", "cat"),
            ],
        )
        .map_err(|_| "unread")?;
    if got.code != Some(1) {
        return Err("path_refused".into());
    }
    Ok(())
}

fn existing(git: &Git, dir: &Path, path: &str, began: Instant) -> Result<PathBuf, String> {
    let real = listed_path(git, dir, path, began)?;
    allowed(git, dir, path, &real, began)?;
    Ok(real)
}

fn destination(git: &Git, dir: &Path, path: &str, began: Instant) -> Result<PathBuf, String> {
    if !plain(path) || mask_secrets(path) != path {
        return Err("path_refused".into());
    }
    let joined = dir.join(path);
    let parent = joined
        .parent()
        .ok_or("path_refused")?
        .canonicalize()
        .map_err(|_| "path_refused")?;
    let real = parent.join(joined.file_name().ok_or("path_refused")?);
    allowed(git, dir, path, &real, began)?;
    match fs::symlink_metadata(&real) {
        Ok(_) => return Err("already_exists".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return Err("path_refused".into()),
    }
    Ok(real)
}

pub fn save(
    home: &Path,
    worktree: &str,
    path: &str,
    content: &str,
    expected: &str,
) -> Result<Saved, String> {
    let _lock = WRITES.lock().map_err(|_| "unwritten")?;
    if content.len() > MAX_WRITE {
        return Err("too_large".into());
    }
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("bad_hash".into());
    }
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let real = existing(&git, &dir, path, began)?;
    let parent = disk::Parent::open(&dir, &real)?;
    let current = parent.read()?;
    let latest = hash(&current);
    if latest != expected {
        return Ok(Saved {
            status: "conflict",
            hash: latest,
        });
    }
    if view_of(path, &current).hash.is_none() {
        return Err("not_editable".into());
    }
    let temp = parent.prepare(content.as_bytes())?;
    // Recheck the path, ignore rules and bytes after preparing the temporary file, before replacing the entry.
    if existing(&git, &dir, path, began)? != real {
        return Err("path_refused".into());
    }
    parent.revalidate(&dir, &real)?;
    let latest = hash(&parent.read()?);
    if latest != expected {
        return Ok(Saved {
            status: "conflict",
            hash: latest,
        });
    }
    #[cfg(test)]
    before_replace(&real);
    // The check above and the replacement are two steps, so a local writer can land between them. The replacement
    // therefore exchanges the two entries and reads the bytes it displaced: only if they are the opened version does
    // the save stand.
    if let Some(latest) = temp.replace_if(&expected.to_ascii_lowercase())? {
        return Ok(Saved {
            status: "conflict",
            hash: latest,
        });
    }
    Ok(Saved {
        status: "saved",
        hash: hash(content.as_bytes()),
    })
}

pub fn create(home: &Path, worktree: &str, path: &str) -> Result<(), String> {
    let _lock = WRITES.lock().map_err(|_| "unwritten")?;
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let real = destination(&git, &dir, path, began)?;
    let parent = disk::Parent::open(&dir, &real)?;
    let temp = parent.prepare(b"")?;
    if destination(&git, &dir, path, began)? != real {
        return Err("path_refused".into());
    }
    parent.revalidate(&dir, &real)?;
    temp.create()
}

pub fn rename(home: &Path, worktree: &str, path: &str, to: &str) -> Result<(), String> {
    let _lock = WRITES.lock().map_err(|_| "unwritten")?;
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let source = existing(&git, &dir, path, began)?;
    // Renaming or deleting a link's target would leave the named link dangling. These actions take regular entries only.
    if fs::symlink_metadata(dir.join(path))
        .map_err(|_| "path_refused")?
        .file_type()
        .is_symlink()
    {
        return Err("path_refused".into());
    }
    let dest = destination(&git, &dir, to, began)?;
    let from = disk::Parent::open(&dir, &source)?;
    let into = disk::Parent::open(&dir, &dest)?;
    from.regular()?;
    if existing(&git, &dir, path, began)? != source || destination(&git, &dir, to, began)? != dest {
        return Err("path_refused".into());
    }
    from.revalidate(&dir, &source)?;
    into.revalidate(&dir, &dest)?;
    from.rename(&into)
}

pub fn remove(home: &Path, worktree: &str, path: &str, untracked: bool) -> Result<(), String> {
    let _lock = WRITES.lock().map_err(|_| "unwritten")?;
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let real = existing(&git, &dir, path, began)?;
    if fs::symlink_metadata(dir.join(path))
        .map_err(|_| "path_refused")?
        .file_type()
        .is_symlink()
    {
        return Err("path_refused".into());
    }
    if !tracked(&git, &dir, path, began)? && !untracked {
        return Err("untracked".into());
    }
    let parent = disk::Parent::open(&dir, &real)?;
    parent.regular()?;
    if existing(&git, &dir, path, began)? != real {
        return Err("path_refused".into());
    }
    parent.revalidate(&dir, &real)?;
    parent.remove()
}

#[cfg(unix)]
mod disk {
    use super::*;
    use std::{
        ffi::CString,
        io::Write,
        os::{
            fd::{AsRawFd, FromRawFd},
            unix::{ffi::OsStrExt, fs::MetadataExt},
        },
    };
    fn name(path: &Path) -> Result<CString, String> {
        CString::new(path.as_os_str().as_bytes()).map_err(|_| "path_refused".into())
    }
    fn directory(path: &Path) -> Result<fs::File, String> {
        let mut file = fs::File::open("/").map_err(|_| "path_refused")?;
        for part in path
            .components()
            .filter(|p| matches!(p, Component::Normal(_)))
        {
            let part = name(Path::new(part.as_os_str()))?;
            let fd = unsafe {
                libc::openat(
                    file.as_raw_fd(),
                    part.as_ptr(),
                    libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                )
            };
            if fd < 0 {
                return Err("path_refused".into());
            }
            file = unsafe { fs::File::from_raw_fd(fd) };
        }
        Ok(file)
    }
    pub struct Parent {
        folder: fs::File,
        leaf: CString,
    }
    impl Parent {
        pub fn open(dir: &Path, real: &Path) -> Result<Self, String> {
            real.strip_prefix(dir).map_err(|_| "path_refused")?;
            Ok(Self {
                folder: directory(real.parent().ok_or("path_refused")?)?,
                leaf: name(Path::new(real.file_name().ok_or("path_refused")?))?,
            })
        }
        pub fn revalidate(&self, dir: &Path, real: &Path) -> Result<(), String> {
            let other = Self::open(dir, real)?;
            let a = self.folder.metadata().map_err(|_| "path_refused")?;
            let b = other.folder.metadata().map_err(|_| "path_refused")?;
            if a.dev() != b.dev() || a.ino() != b.ino() {
                return Err("path_refused".into());
            }
            Ok(())
        }
        fn file(&self) -> Result<fs::File, String> {
            self.file_named(&self.leaf)
        }
        fn file_named(&self, leaf: &CString) -> Result<fs::File, String> {
            let fd = unsafe {
                libc::openat(
                    self.folder.as_raw_fd(),
                    leaf.as_ptr(),
                    libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
                )
            };
            if fd < 0 {
                return Err("path_refused".into());
            }
            let file = unsafe { fs::File::from_raw_fd(fd) };
            if !file.metadata().map_err(|_| "unread")?.is_file() {
                return Err("path_refused".into());
            }
            Ok(file)
        }
        pub fn regular(&self) -> Result<(), String> {
            self.file().map(|_| ())
        }
        pub fn read(&self) -> Result<Vec<u8>, String> {
            self.read_leaf(&self.leaf)
        }
        fn read_leaf(&self, leaf: &CString) -> Result<Vec<u8>, String> {
            let mut bytes = Vec::new();
            self.file_named(leaf)?
                .take((MAX_SOURCE + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|_| "unread")?;
            if bytes.len() > MAX_SOURCE {
                return Err("too_large".into());
            }
            Ok(bytes)
        }
        pub fn prepare(&self, bytes: &[u8]) -> Result<Temp<'_>, String> {
            // O_EXCL refuses a precreated entry; 0600 protects a draft until it replaces the original.
            for _ in 0..16 {
                let mut random = [0u8; 16];
                fs::File::open("/dev/urandom")
                    .and_then(|mut f| f.read_exact(&mut random))
                    .map_err(|_| "unwritten")?;
                let suffix: String = random.iter().map(|b| format!("{b:02x}")).collect();
                let leaf = CString::new(format!(".manut-edit-{suffix}")).unwrap();
                let fd = unsafe {
                    libc::openat(
                        self.folder.as_raw_fd(),
                        leaf.as_ptr(),
                        libc::O_WRONLY
                            | libc::O_CREAT
                            | libc::O_EXCL
                            | libc::O_NOFOLLOW
                            | libc::O_CLOEXEC,
                        0o600,
                    )
                };
                if fd < 0 {
                    if std::io::Error::last_os_error().kind() == std::io::ErrorKind::AlreadyExists {
                        continue;
                    }
                    return Err("unwritten".into());
                }
                let temp = Temp {
                    parent: self,
                    leaf,
                    draft: hash(bytes),
                };
                let mut file = unsafe { fs::File::from_raw_fd(fd) };
                file.write_all(bytes).map_err(|_| "unwritten")?;
                // Preserve executable/read permissions, without carrying setuid or setgid bits into newly authored code.
                if let Ok(old) = self.file() {
                    if unsafe {
                        libc::fchmod(
                            file.as_raw_fd(),
                            (old.metadata().map_err(|_| "unread")?.mode() & 0o777) as libc::mode_t,
                        )
                    } != 0
                    {
                        return Err("unwritten".into());
                    }
                }
                file.sync_all().map_err(|_| "unwritten")?;
                return Ok(temp);
            }
            Err("unwritten".into())
        }
        pub fn rename(&self, into: &Self) -> Result<(), String> {
            exclusive(&self.folder, &self.leaf, &into.folder, &into.leaf)
        }
        pub fn remove(&self) -> Result<(), String> {
            if unsafe { libc::unlinkat(self.folder.as_raw_fd(), self.leaf.as_ptr(), 0) } != 0 {
                return Err("unwritten".into());
            }
            Ok(())
        }
    }
    pub struct Temp<'a> {
        parent: &'a Parent,
        leaf: CString,
        // The hash of the draft this entry was made from, so a rollback can tell whether what it swapped out of the
        // destination is still the draft or a newer version some other writer put there.
        draft: String,
    }
    impl Temp<'_> {
        // Exchange the draft with the entry, then read what the exchange displaced. If those bytes are not the version
        // the person opened, a writer got in after the last check: exchange back, so their bytes are the file again,
        // and report what they wrote. Where the platform cannot exchange, fall back to a plain rename, which keeps
        // the check done just before it as the only guard.
        pub fn replace_if(self, expected: &str) -> Result<Option<String>, String> {
            self.replace_if_using(expected, Self::swap)
        }
        // Separate the exchange call so tests can drive the unsupported-errno fallback without altering production dispatch.
        pub(super) fn replace_if_using(
            self,
            expected: &str,
            swap: impl FnOnce(&Self) -> Result<(), i32>,
        ) -> Result<Option<String>, String> {
            match swap(&self) {
                Ok(()) => {}
                // Only a kernel or volume that cannot exchange falls back. Any other failure (the file removed or
                // renamed by a local writer, an interrupted call) must not turn into an unconditional rename that
                // would discard that writer's change.
                Err(errno) if cannot_exchange(errno) => {
                    return self.replace().map(|_| None);
                }
                Err(_) => return Err("unwritten".into()),
            }
            let displaced = match self.parent.read_leaf(&self.leaf) {
                Ok(bytes) => bytes,
                Err(e) => {
                    self.rollback()?;
                    return Err(e);
                }
            };
            let latest = hash(&displaced);
            if latest != expected {
                self.rollback()?;
                return Ok(Some(latest));
            }
            // The displaced original is now the temporary entry, which dropping `self` unlinks.
            Ok(None)
        }
        // Exchange back so the other writer's bytes are the file again. If that fails after retries, the draft
        // stays at the destination, so the displaced bytes must stay recoverable: the temporary entry is kept on
        // disk (its drop is skipped) and the word says so, instead of claiming nothing was written.
        //
        // A successful exchange back moves whatever was at the destination into the temporary entry. Normally that
        // is the draft, which dropping `self` unlinks. If a local writer replaced the destination meanwhile, it is
        // their newer edit instead, and unlinking it would lose it: the entry is kept and the same word is given.
        fn rollback(self) -> Result<(), String> {
            #[cfg(test)]
            BEFORE_ROLLBACK.with(|h| {
                if let Some(f) = h.borrow().as_ref() {
                    f()
                }
            });
            for _ in 0..3 {
                if self.swap().is_ok() {
                    let moved = self.parent.read_leaf(&self.leaf);
                    if matches!(&moved, Ok(b) if hash(b) == self.draft) {
                        return Ok(());
                    }
                    break;
                }
            }
            std::mem::forget(self);
            Err("displaced_kept".into())
        }
        fn swap(&self) -> Result<(), i32> {
            let (fd, a, b) = (
                self.parent.folder.as_raw_fd(),
                self.leaf.as_ptr(),
                self.parent.leaf.as_ptr(),
            );
            #[cfg(target_os = "macos")]
            let result = unsafe { libc::renameatx_np(fd, a, fd, b, libc::RENAME_SWAP) };
            #[cfg(target_os = "linux")]
            let result = unsafe {
                libc::syscall(libc::SYS_renameat2, fd, a, fd, b, libc::RENAME_EXCHANGE) as i32
            };
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let result = {
                let _ = (fd, a, b);
                -1
            };
            if result == 0 {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error().raw_os_error().unwrap_or(libc::EIO))
            }
        }
        fn replace(&self) -> Result<(), String> {
            if unsafe {
                libc::renameat(
                    self.parent.folder.as_raw_fd(),
                    self.leaf.as_ptr(),
                    self.parent.folder.as_raw_fd(),
                    self.parent.leaf.as_ptr(),
                )
            } != 0
            {
                return Err("unwritten".into());
            }
            Ok(())
        }
        pub fn create(self) -> Result<(), String> {
            exclusive(
                &self.parent.folder,
                &self.leaf,
                &self.parent.folder,
                &self.parent.leaf,
            )
        }
    }
    /// Whether an exchange failed only because the kernel or volume cannot do it. These are compared one by one and not
    /// written as one pattern because `ENOTSUP` and `EOPNOTSUPP` are the same number on Linux and two on macOS: a
    /// pattern of both is a lint on Linux, and dropping one would lose a real case on macOS.
    fn cannot_exchange(errno: i32) -> bool {
        errno == libc::ENOSYS || errno == libc::EINVAL || errno == libc::ENOTSUP || errno == libc::EOPNOTSUPP
    }
    impl Drop for Temp<'_> {
        fn drop(&mut self) {
            unsafe {
                libc::unlinkat(self.parent.folder.as_raw_fd(), self.leaf.as_ptr(), 0);
            }
        }
    }
    fn exclusive(from: &fs::File, a: &CString, into: &fs::File, b: &CString) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        let result = unsafe {
            libc::renameatx_np(
                from.as_raw_fd(),
                a.as_ptr(),
                into.as_raw_fd(),
                b.as_ptr(),
                libc::RENAME_EXCL,
            )
        };
        #[cfg(target_os = "linux")]
        let result = unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                from.as_raw_fd(),
                a.as_ptr(),
                into.as_raw_fd(),
                b.as_ptr(),
                libc::RENAME_NOREPLACE,
            ) as i32
        };
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        let result = -1;
        if result != 0 {
            return Err(if std::io::Error::last_os_error().kind()
                == std::io::ErrorKind::AlreadyExists
            {
                "already_exists"
            } else {
                "unwritten"
            }
            .into());
        }
        Ok(())
    }
}

// Until a handle-relative Windows implementation is available, fail closed instead of racing a reparse point.
#[cfg(not(unix))]
mod disk {
    use super::*;
    pub struct Parent;
    impl Parent {
        pub fn open(_: &Path, _: &Path) -> Result<Self, String> {
            Err("write_unsupported".into())
        }
        pub fn revalidate(&self, _: &Path, _: &Path) -> Result<(), String> {
            Err("write_unsupported".into())
        }
        pub fn regular(&self) -> Result<(), String> {
            Err("write_unsupported".into())
        }
        pub fn read(&self) -> Result<Vec<u8>, String> {
            Err("write_unsupported".into())
        }
        pub fn prepare(&self, _: &[u8]) -> Result<Self, String> {
            Err("write_unsupported".into())
        }
        pub fn replace_if(self, _: &str) -> Result<Option<String>, String> {
            Err("write_unsupported".into())
        }
        pub fn create(self) -> Result<(), String> {
            Err("write_unsupported".into())
        }
        pub fn rename(&self, _: &Self) -> Result<(), String> {
            Err("write_unsupported".into())
        }
        pub fn remove(&self) -> Result<(), String> {
            Err("write_unsupported".into())
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::lane::{
        self,
        tests::{names, repo, sh},
    };
    use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};
    fn lane(name: &str) -> (PathBuf, PathBuf) {
        let (home, project) = repo(name).expect("git is installed");
        let made = lane::make(&home, &project, &names(&["kit/editor"])).unwrap();
        (home, PathBuf::from(made.worktree))
    }
    #[test]
    fn item165_hash_check_refuses_a_changed_file_without_writing() {
        let (home, wt) = lane("edit-hash");
        let old = read(&home, wt.to_str().unwrap(), "a.txt")
            .unwrap()
            .hash
            .unwrap();
        fs::write(wt.join("a.txt"), "agent's new words").unwrap();
        let result = save(&home, wt.to_str().unwrap(), "a.txt", "my draft", &old).unwrap();
        assert_eq!(result.status, "conflict");
        assert_eq!(
            fs::read_to_string(wt.join("a.txt")).unwrap(),
            "agent's new words"
        );
        assert_eq!(result.hash, hash(b"agent's new words"));
        // Overwrite acknowledges exactly the version the conflict saw. A further change conflicts again.
        fs::write(wt.join("a.txt"), "changed again").unwrap();
        assert_eq!(
            save(
                &home,
                wt.to_str().unwrap(),
                "a.txt",
                "my draft",
                &result.hash
            )
            .unwrap()
            .status,
            "conflict"
        );
        let now = read(&home, wt.to_str().unwrap(), "a.txt")
            .unwrap()
            .hash
            .unwrap();
        assert_eq!(
            save(&home, wt.to_str().unwrap(), "a.txt", "my draft", &now)
                .unwrap()
                .status,
            "saved"
        );
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "my draft");
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item278m_a_writer_landing_just_before_the_replacement_is_not_overwritten() {
        let (home, wt) = lane("edit-race");
        let dir = wt.to_str().unwrap();
        let old = read(&home, dir, "a.txt").unwrap().hash.unwrap();
        // Two writers: one that replaces the entry, one that writes the same inode in place.
        for (n, in_place) in [(1, false), (2, true)] {
            fs::write(wt.join("a.txt"), "opened").unwrap();
            let opened = hash(b"opened");
            let theirs = format!("their words {n}");
            let words = theirs.clone();
            BEFORE_REPLACE.with(|h| {
                *h.borrow_mut() = Some(Box::new(move |real: &Path| {
                    if in_place {
                        fs::write(real, &words).unwrap();
                    } else {
                        fs::write(real.with_extension("new"), &words).unwrap();
                        fs::rename(real.with_extension("new"), real).unwrap();
                    }
                }));
            });
            let got = save(&home, dir, "a.txt", "my draft", &opened).unwrap();
            BEFORE_REPLACE.with(|h| *h.borrow_mut() = None);
            assert_eq!(got.status, "conflict");
            assert_eq!(got.hash, hash(theirs.as_bytes()));
            assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), theirs);
            let temps = fs::read_dir(&wt)
                .unwrap()
                .filter(|e| {
                    e.as_ref()
                        .unwrap()
                        .file_name()
                        .to_string_lossy()
                        .starts_with(".manut-edit")
                })
                .count();
            assert_eq!(temps, 0);
        }
        let _ = old;
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item278m_a_rollback_keeps_an_edit_that_landed_after_the_exchange() {
        let (home, wt) = lane("edit-after-exchange");
        let dir = wt.to_str().unwrap();
        fs::write(wt.join("a.txt"), "opened").unwrap();
        let real = wt.join("a.txt");
        BEFORE_REPLACE.with(|h| {
            let real = real.clone();
            *h.borrow_mut() = Some(Box::new(move |_: &Path| fs::write(&real, "first writer").unwrap()));
        });
        BEFORE_ROLLBACK.with(|h| {
            let real = real.clone();
            *h.borrow_mut() = Some(Box::new(move || fs::write(&real, "second writer").unwrap()));
        });
        let got = save(&home, dir, "a.txt", "my draft", &hash(b"opened"));
        BEFORE_REPLACE.with(|h| *h.borrow_mut() = None);
        BEFORE_ROLLBACK.with(|h| *h.borrow_mut() = None);
        assert_eq!(got.err().as_deref(), Some("displaced_kept"));
        // The first writer's bytes are the file again, and the second writer's edit survives in the kept entry.
        assert_eq!(fs::read_to_string(&real).unwrap(), "first writer");
        let kept: Vec<String> = fs::read_dir(&wt)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with(".manut-edit"))
            .map(|p| fs::read_to_string(p).unwrap())
            .collect();
        assert_eq!(kept, vec!["second writer".to_string()]);
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item278m_a_file_removed_before_the_exchange_is_not_recreated_from_the_draft() {
        let (home, wt) = lane("edit-removed");
        let dir = wt.to_str().unwrap();
        fs::write(wt.join("a.txt"), "opened").unwrap();
        BEFORE_REPLACE.with(|h| {
            *h.borrow_mut() = Some(Box::new(|real: &Path| fs::remove_file(real).unwrap()));
        });
        let got = save(&home, dir, "a.txt", "my draft", &hash(b"opened"));
        BEFORE_REPLACE.with(|h| *h.borrow_mut() = None);
        assert_eq!(got.err().as_deref(), Some("unwritten"));
        assert!(!wt.join("a.txt").exists());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_writes_refuse_each_bad_path_and_ignored_targets() {
        let (home, wt) = lane("edit-paths");
        fs::write(home.join("outside"), "outside").unwrap();
        fs::create_dir_all(wt.join("node_modules")).unwrap();
        fs::write(wt.join("node_modules/hidden"), "ignored").unwrap();
        symlink(home.join("outside"), wt.join("out")).unwrap();
        symlink(wt.join("node_modules"), wt.join("alias")).unwrap();
        symlink(wt.join("node_modules/hidden"), wt.join("alias.txt")).unwrap();
        symlink(wt.join(".git"), wt.join("metadata")).unwrap();
        symlink(&home, wt.join("outdir")).unwrap();
        let absolute = wt.join("a.txt").to_string_lossy().into_owned();
        for bad in [
            "../outside",
            "x/../a.txt",
            ".git/config",
            ".GIT/config",
            "/absolute",
            "C:/outside",
            "C:outside",
            "C:\\outside",
            "./a.txt",
            "a.txt/",
            "~/a.txt",
            "",
            "bad\0name",
            "out",
            "node_modules/hidden",
            "alias.txt",
            "alias/new.txt",
            "outdir/outside",
            "metadata/config",
            &absolute,
        ] {
            assert!(
                save(&home, wt.to_str().unwrap(), bad, "draft", &hash(b"x")).is_err(),
                "save {bad:?}"
            );
            assert!(
                create(&home, wt.to_str().unwrap(), bad).is_err(),
                "create {bad:?}"
            );
            assert!(
                rename(&home, wt.to_str().unwrap(), "a.txt", bad).is_err(),
                "rename {bad:?}"
            );
            assert!(
                remove(&home, wt.to_str().unwrap(), bad, true).is_err(),
                "delete {bad:?}"
            );
        }
        assert_eq!(fs::read_to_string(home.join("outside")).unwrap(), "outside");
        assert!(save(
            &home,
            home.to_str().unwrap(),
            "outside",
            "draft",
            &hash(b"outside")
        )
        .is_err());
        // A tracked file can subsequently become ignored. Writes still refuse it.
        fs::write(wt.join(".gitignore"), "a.txt\nnode_modules/\n").unwrap();
        let old = fs::read(wt.join("a.txt")).unwrap();
        assert_eq!(
            save(&home, wt.to_str().unwrap(), "a.txt", "draft", &hash(&old)).unwrap_err(),
            "path_refused"
        );
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_atomic_save_replaces_the_inode_preserves_mode_and_leaves_no_temp() {
        let (home, wt) = lane("edit-atomic");
        let path = wt.join("a.txt");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        let before = fs::File::open(&path).unwrap();
        let bytes = fs::read(&path).unwrap();
        let result = save(
            &home,
            wt.to_str().unwrap(),
            "a.txt",
            "new full contents\n",
            &hash(&bytes),
        )
        .unwrap();
        assert_eq!(result.status, "saved");
        assert_eq!(result.hash, hash(b"new full contents\n"));
        assert_ne!(
            before.metadata().unwrap().ino(),
            fs::metadata(&path).unwrap().ino()
        );
        let mut old_bytes = Vec::new();
        (&before).read_to_end(&mut old_bytes).unwrap();
        assert_eq!(old_bytes, bytes);
        assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o755);
        assert_eq!(fs::read_to_string(path).unwrap(), "new full contents\n");
        assert!(!fs::read_dir(&wt).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".manut-edit-")));
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_caps_bytes_and_never_saves_a_masked_partial_or_binary_view() {
        let (home, wt) = lane("edit-cap");
        let path = wt.join("a.txt");
        let old = fs::read(&path).unwrap();
        assert_eq!(
            save(
                &home,
                wt.to_str().unwrap(),
                "a.txt",
                &"文".repeat(MAX_WRITE / 3 + 1),
                &hash(&old)
            )
            .unwrap_err(),
            "too_large"
        );
        assert_eq!(fs::read(&path).unwrap(), old);
        assert_eq!(
            save(
                &home,
                wt.to_str().unwrap(),
                "a.txt",
                &"x".repeat(MAX_WRITE),
                &hash(&old)
            )
            .unwrap()
            .status,
            "saved"
        );
        for bytes in [
            vec![b'x'; MAX_WRITE + 1],
            b"\0binary".to_vec(),
            format!("ghp_{}", "x".repeat(36)).into_bytes(),
        ] {
            fs::write(&path, &bytes).unwrap();
            assert!(read(&home, wt.to_str().unwrap(), "a.txt")
                .unwrap()
                .hash
                .is_none());
            assert_eq!(
                save(&home, wt.to_str().unwrap(), "a.txt", "draft", &hash(&bytes)).unwrap_err(),
                "not_editable"
            );
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_create_rename_move_delete_never_replace_an_existing_file() {
        let (home, wt) = lane("edit-operations");
        let dir = wt.to_str().unwrap();
        create(&home, dir, "new.txt").unwrap();
        assert_eq!(fs::read(wt.join("new.txt")).unwrap(), b"");
        assert!(!read(&home, dir, "new.txt").unwrap().tracked);
        assert!(read(&home, dir, "a.txt").unwrap().tracked);
        assert_eq!(create(&home, dir, "new.txt").unwrap_err(), "already_exists");
        fs::write(wt.join("new.txt"), "my words").unwrap();
        assert_eq!(
            rename(&home, dir, "new.txt", "a.txt").unwrap_err(),
            "already_exists"
        );
        rename(&home, dir, "new.txt", "renamed.txt").unwrap();
        rename(&home, dir, "renamed.txt", "apps/web/moved.txt").unwrap();
        assert_eq!(
            fs::read_to_string(wt.join("apps/web/moved.txt")).unwrap(),
            "my words"
        );
        assert_eq!(
            remove(&home, dir, "apps/web/moved.txt", false).unwrap_err(),
            "untracked"
        );
        remove(&home, dir, "apps/web/moved.txt", true).unwrap();
        assert!(!wt.join("apps/web/moved.txt").exists());
        remove(&home, dir, "a.txt", false).unwrap();
        assert!(!wt.join("a.txt").exists());
        assert!(remove(&home, dir, "apps/web", true).is_err());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_links_inside_are_checked_and_swapped_parents_and_leaves_are_refused() {
        let (home, wt) = lane("edit-swap");
        let dir = wt.to_str().unwrap();
        symlink("a.txt", wt.join("link.txt")).unwrap();
        let old = fs::read(wt.join("a.txt")).unwrap();
        save(&home, dir, "link.txt", "safe link save", &hash(&old)).unwrap();
        assert_eq!(
            fs::read_to_string(wt.join("a.txt")).unwrap(),
            "safe link save"
        );
        assert!(rename(&home, dir, "link.txt", "moved.txt").is_err());
        assert!(remove(&home, dir, "link.txt", true).is_err());
        let real = wt.join("apps/web/b.txt");
        let parent = disk::Parent::open(&wt, &real).unwrap();
        fs::rename(wt.join("apps/web"), wt.join("apps/old")).unwrap();
        fs::create_dir_all(home.join("outside-dir")).unwrap();
        fs::write(home.join("outside-dir/b.txt"), "outside").unwrap();
        symlink(home.join("outside-dir"), wt.join("apps/web")).unwrap();
        assert!(parent.revalidate(&wt, &real).is_err());
        assert!(save(&home, dir, "apps/web/b.txt", "bad", &hash(b"outside")).is_err());
        fs::remove_file(wt.join("a.txt")).unwrap();
        symlink(home.join("outside-dir/b.txt"), wt.join("a.txt")).unwrap();
        assert!(disk::Parent::open(&wt, &wt.join("a.txt"))
            .unwrap()
            .read()
            .is_err());
        assert_eq!(
            fs::read_to_string(home.join("outside-dir/b.txt")).unwrap(),
            "outside"
        );
        // The index was read only: no operation stages the person's changes.
        assert_eq!(sh(&wt, &["diff", "--cached", "--name-only"]), "");
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_abandoned_temporary_files_are_removed_and_new_entries_are_exclusive() {
        let (home, wt) = lane("edit-temp");
        let parent = disk::Parent::open(&wt, &wt.join("new.txt")).unwrap();
        {
            let _temp = parent.prepare(b"never committed").unwrap();
        }
        assert!(!fs::read_dir(&wt).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".manut-edit-")));
        let temp = parent.prepare(b"do not replace").unwrap();
        fs::write(wt.join("new.txt"), "created underneath").unwrap();
        assert_eq!(temp.create().unwrap_err(), "already_exists");
        assert_eq!(
            fs::read_to_string(wt.join("new.txt")).unwrap(),
            "created underneath"
        );
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn item165_exchange_fallback_renames_only_on_unsupported_errnos() {
        let (home, wt) = lane("edit-fallback");
        let path = wt.join("a.txt");
        let parent = disk::Parent::open(&wt, &path).unwrap();
        let has_temp = || {
            fs::read_dir(&wt).unwrap().any(|entry| {
                entry
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".manut-edit-")
            })
        };
        for errno in [libc::ENOSYS, libc::EINVAL, libc::ENOTSUP, libc::EOPNOTSUPP] {
            let before = format!("before-{errno}");
            let draft = format!("fallback-draft-{errno}");
            fs::write(&path, &before).unwrap();
            let temp = parent.prepare(draft.as_bytes()).unwrap();
            assert_eq!(
                temp.replace_if_using(&hash(before.as_bytes()), |_| Err(errno))
                    .unwrap(),
                None
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), draft);
            assert!(!has_temp());
        }
        for errno in [libc::ENOENT, libc::EACCES, libc::EINTR] {
            fs::write(&path, "keep-original").unwrap();
            let temp = parent.prepare(b"must not overwrite").unwrap();
            assert_eq!(
                temp.replace_if_using(&hash(b"keep-original"), |_| Err(errno))
                    .unwrap_err(),
                "unwritten"
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), "keep-original");
            assert!(!has_temp());
        }
        fs::remove_dir_all(home).unwrap();
    }
}

#[cfg(all(test, unix))]
mod mutation_tests {
    use super::*;
    #[test]
    fn item165_write_rule_refuses_a_tracked_file_that_became_ignored() {
        let (home, project) = crate::lane::tests::repo("edit-ignored-mutation").unwrap();
        let made = crate::lane::make(
            &home,
            &project,
            &crate::lane::tests::names(&["kit/edit-ignored"]),
        )
        .unwrap();
        let wt = Path::new(&made.worktree);
        let old = fs::read(wt.join("a.txt")).unwrap();
        fs::write(wt.join(".gitignore"), "a.txt\n").unwrap();
        assert_eq!(
            save(
                &home,
                &made.worktree,
                "a.txt",
                "must not write",
                &hash(&old)
            )
            .unwrap_err(),
            "path_refused"
        );
        assert_eq!(fs::read(wt.join("a.txt")).unwrap(), old);
        fs::remove_dir_all(home).unwrap();
    }
}
