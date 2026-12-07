//! macOS system calls stay here so the protocol and serving loop can deny unsafe code.
use std::ffi::{CString, OsStr};
use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

pub fn refused() -> io::Error {
    io::Error::from(io::ErrorKind::PermissionDenied)
}
/// A program that could not be started, refused as any other, naming the step that failed in fixed words and, when there is
/// a system error number, that number and the system's own words for it ("openpty: Too many open files (os error 24)"). It
/// never holds a launch plan's words, which can be what a person typed, so a test can print why an open was refused (item
/// 153m); the system's words are the same fixed text for everyone (item 295).
fn refused_at(step: &'static str, error: Option<io::Error>) -> io::Error {
    match error.as_ref().and_then(io::Error::raw_os_error) {
        Some(n) => io::Error::new(io::ErrorKind::PermissionDenied, format!("{step}: {}", io::Error::from_raw_os_error(n))),
        None => io::Error::new(io::ErrorKind::PermissionDenied, step),
    }
}
pub fn uid() -> u32 {
    unsafe { libc::geteuid() }
}
fn c(s: &OsStr) -> io::Result<CString> {
    CString::new(s.as_bytes()).map_err(|_| refused())
}
fn owned(fd: RawFd) -> io::Result<OwnedFd> {
    if fd < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(unsafe { OwnedFd::from_raw_fd(fd) })
    }
}

pub fn private(meta: &Metadata, mode: u32) -> bool {
    meta.uid() == uid() && meta.mode() & 0o7777 == mode && meta.nlink() == 1
}

/// Walk without following links, and never repair an existing directory's permissions or owner.
/// File operations stay relative to the resulting descriptor, even if an ancestor is renamed.
pub struct Directory {
    fd: OwnedFd,
}
impl Directory {
    pub fn open(path: &Path, create: bool) -> io::Result<Self> {
        if !path.is_absolute() {
            return Err(refused());
        }
        let mut fd = owned(unsafe {
            libc::open(
                c"/".as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        })?;
        for component in path.components() {
            let Component::Normal(name) = component else {
                if component == Component::RootDir {
                    continue;
                }
                return Err(refused());
            };
            let name = c(name)?;
            let mut next = unsafe {
                libc::openat(
                    fd.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                )
            };
            if next < 0 && create && io::Error::last_os_error().kind() == io::ErrorKind::NotFound {
                if unsafe { libc::mkdirat(fd.as_raw_fd(), name.as_ptr(), 0o700) } != 0
                    && io::Error::last_os_error().kind() != io::ErrorKind::AlreadyExists
                {
                    return Err(io::Error::last_os_error());
                }
                next = unsafe {
                    libc::openat(
                        fd.as_raw_fd(),
                        name.as_ptr(),
                        libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                    )
                };
            }
            fd = owned(next)?;
        }
        let dir = Self { fd };
        let meta = File::from(dir.fd.try_clone()?).metadata()?;
        if !meta.is_dir() || meta.uid() != uid() || meta.mode() & 0o7777 != 0o700 {
            return Err(refused());
        }
        Ok(dir)
    }

    pub fn file(&self, name: &str, create: bool, write: bool) -> io::Result<File> {
        let name = c(OsStr::new(name))?;
        let flags = if write { libc::O_RDWR } else { libc::O_RDONLY };
        let flags = flags
            | libc::O_NOFOLLOW
            | libc::O_CLOEXEC
            | libc::O_NONBLOCK
            | if create { libc::O_CREAT } else { 0 };
        let file = File::from(owned(unsafe {
            libc::openat(self.fd.as_raw_fd(), name.as_ptr(), flags, 0o600)
        })?);
        let meta = file.metadata()?;
        if !meta.is_file() || !private(&meta, 0o600) {
            return Err(refused());
        }
        Ok(file)
    }

    pub fn unlink(&self, name: &str) -> io::Result<()> {
        let name = c(OsStr::new(name))?;
        if unsafe { libc::unlinkat(self.fd.as_raw_fd(), name.as_ptr(), 0) } == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        let from = c(OsStr::new(from))?;
        let to = c(OsStr::new(to))?;
        if unsafe {
            libc::renameat(
                self.fd.as_raw_fd(),
                from.as_ptr(),
                self.fd.as_raw_fd(),
                to.as_ptr(),
            )
        } == 0
        {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub fn same_file(&self, name: &str, file: &File) -> bool {
        self.file(name, false, false)
            .and_then(|f| f.metadata())
            .ok()
            .zip(file.metadata().ok())
            .is_some_and(|(a, b)| a.dev() == b.dev() && a.ino() == b.ino())
    }

    pub fn enter(&self) -> io::Result<()> {
        if unsafe { libc::fchdir(self.fd.as_raw_fd()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

pub fn lock(file: &File) -> io::Result<bool> {
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        return Ok(true);
    }
    let error = io::Error::last_os_error();
    if error.raw_os_error() == Some(libc::EWOULDBLOCK) {
        Ok(false)
    } else {
        Err(error)
    }
}

pub fn fallback() -> PathBuf {
    std::env::temp_dir()
        .canonicalize()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join(format!("manut-{}", uid()))
}
pub fn fits(path: &Path) -> bool {
    path.join("daemon.sock").as_os_str().as_bytes().len() <= 103
}

/// Called only in the headless, single-threaded process. The restrictive mask applies at creation, not afterwards.
pub fn bind() -> io::Result<UnixListener> {
    let mask = unsafe { libc::umask(0o177) };
    let result = UnixListener::bind("daemon.sock");
    unsafe {
        libc::umask(mask);
    }
    let listener = result?;
    listener.set_nonblocking(true)?;
    Ok(listener)
}

/// Connect without ever blocking on a foreign listener's full backlog.
pub fn connect(path: &Path, until: Instant) -> io::Result<UnixStream> {
    let bytes = path.as_os_str().as_bytes();
    if bytes.len() > 103 || bytes.contains(&0) {
        return Err(refused());
    }
    connect_fd(new_socket()?, bytes, until).map_err(|(error, _)| error)
}

fn new_socket() -> io::Result<OwnedFd> {
    let fd = owned(unsafe { libc::socket(libc::AF_UNIX, libc::SOCK_STREAM, 0) })?;
    set_cloexec(fd.as_raw_fd())?;
    if unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_SETFL, libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(fd)
}

/// App workers never create a socket in Darwin's non-atomic socket/flag window.
pub fn app_connect(path: &Path, until: Instant) -> io::Result<UnixStream> {
    let bytes = path.as_os_str().as_bytes();
    if bytes.len() > 103 || bytes.contains(&0) {
        return Err(refused());
    }
    let pool = APP_SPAWN.get().ok_or_else(refused)?;
    let fd = pool.lock().map_err(|_| refused())?.sockets.pop().ok_or_else(refused)?;
    match connect_fd(fd, bytes, until) {
        Ok(stream) => Ok(stream),
        // The pool is never refilled at runtime, and the lanes' reconnect (item 267) dials again and again while a helper
        // restarts or is at its connection limit. A socket whose connect was refused or found no socket file never joined a
        // connection, so it is put back for the next try; only one that did connect is spent (a stream socket cannot connect twice).
        Err((error, fd)) => {
            // not a time-out: a connect still in flight at the deadline may yet join one
            if [Some(libc::ENOENT), Some(libc::ECONNREFUSED)].contains(&error.raw_os_error()) {
                if let Ok(mut pool) = pool.lock() {
                    pool.sockets.push(fd);
                }
            }
            Err(error)
        }
    }
}
/// The socket comes back with the error, so a caller that may try again can keep it.
fn connect_fd(fd: OwnedFd, bytes: &[u8], until: Instant) -> Result<UnixStream, (io::Error, OwnedFd)> {
    let mut address: libc::sockaddr_un = unsafe { std::mem::zeroed() };
    address.sun_family = libc::AF_UNIX as _;
    address.sun_len = (bytes.len() + 3) as _;
    for (to, from) in address.sun_path.iter_mut().zip(bytes) {
        *to = *from as _;
    }
    loop {
        if Instant::now() >= until {
            return Err((io::Error::from(io::ErrorKind::TimedOut), fd));
        }
        let rc = unsafe {
            libc::connect(
                fd.as_raw_fd(),
                (&address as *const libc::sockaddr_un).cast(),
                address.sun_len as _,
            )
        };
        if rc == 0 {
            return Ok(UnixStream::from(fd));
        }
        let error = io::Error::last_os_error();
        match error.raw_os_error() {
            Some(libc::EISCONN) => return Ok(UnixStream::from(fd)),
            Some(libc::EINPROGRESS) | Some(libc::EALREADY) | Some(libc::EAGAIN) => {
                std::thread::sleep(Duration::from_millis(2))
            }
            _ => return Err((error, fd)),
        }
    }
}

/// Whether the other end of `stream` will send nothing more: it has closed the connection, or shut its sending side, and
/// `poll` says so with a hang-up (or an error) whatever the socket still holds unread (item 153l). A peek could tell only
/// once every byte had been read, so a peer that sent its last frame and closed at once looked present for a tick. Nothing
/// is read here: the bytes a peer sent stay for the daemon to read, and a peer that is still there, with bytes waiting
/// or none, is not closed.
pub fn closed(stream: &UnixStream) -> bool {
    let mut look = libc::pollfd {
        fd: stream.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    let ready = unsafe { libc::poll(&mut look, 1, 0) };
    ready > 0 && look.revents & (libc::POLLHUP | libc::POLLERR) != 0
}

pub fn random() -> [u8; 16] {
    let mut bytes = [0; 16];
    unsafe {
        libc::arc4random_buf(bytes.as_mut_ptr().cast(), bytes.len());
    }
    bytes
}

static STOP: AtomicBool = AtomicBool::new(false);
extern "C" fn stop(_: libc::c_int) {
    STOP.store(true, Ordering::Relaxed);
}
pub fn stopped() -> bool {
    STOP.load(Ordering::Relaxed)
}

/// How many descriptors this process holds, of the most it may. A refused open's "Too many open files" is this process's limit,
/// which every test thread shares, so a test that is refused says both and the next failure names the resource (item 295).
/// Here, with the other calls into the system, because only this module may use unsafe code.
#[cfg(test)]
pub(crate) fn descriptors_held() -> String {
    let mut files: libc::rlimit = unsafe { std::mem::zeroed() };
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut files) } != 0 {
        return format!("an unknown number of descriptors ({})", io::Error::last_os_error());
    }
    // A limit of "no limit" is the largest number there is: counting stops at a number no test comes near.
    let held = (0..files.rlim_cur.min(65_536) as i32).filter(|fd| unsafe { libc::fcntl(*fd, libc::F_GETFD) } != -1).count();
    format!("{held} of {}", files.rlim_cur)
}

/// No core file or inherited output stream can contain a key, launch plan or terminal bytes.
pub fn harden() -> io::Result<()> {
    let core = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    if unsafe { libc::setrlimit(libc::RLIMIT_CORE, &core) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let mut files: libc::rlimit = unsafe { std::mem::zeroed() };
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut files) } != 0 {
        return Err(io::Error::last_os_error());
    }
    files.rlim_cur = files.rlim_max.min(4096);
    if unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &files) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let null = OpenOptions::new()
        .read(true)
        .write(true)
        .open("/dev/null")?;
    for fd in [1, 2] {
        if unsafe { libc::dup2(null.as_raw_fd(), fd) } < 0 {
            return Err(io::Error::last_os_error());
        }
    }
    unsafe {
        libc::signal(libc::SIGTERM, stop as *const () as libc::sighandler_t);
        libc::signal(libc::SIGINT, stop as *const () as libc::sighandler_t);
        libc::signal(libc::SIGPIPE, libc::SIG_IGN);
    }
    Ok(())
}

/// A launch key has exactly one source: a pipe on fd 0. Files, terminals, arguments and environment are never read for it.
pub fn key() -> io::Result<Zeroizing<[u8; 32]>> {
    bootstrap::<32>()
}

pub fn bootstrap<const N: usize>() -> io::Result<Zeroizing<[u8; N]>> {
    let mut stat: libc::stat = unsafe { std::mem::zeroed() };
    if unsafe { libc::fstat(0, &mut stat) } != 0 || stat.st_mode & libc::S_IFMT != libc::S_IFIFO {
        return Err(refused());
    }
    let mut input = File::from(owned(unsafe { libc::dup(0) })?);
    unsafe {
        libc::close(0);
    }
    let flags = unsafe { libc::fcntl(input.as_raw_fd(), libc::F_GETFL) };
    if flags < 0
        || unsafe { libc::fcntl(input.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0
    {
        return Err(refused());
    }
    let mut key = Zeroizing::new([0; N]);
    let until = Instant::now() + Duration::from_secs(3);
    let mut offset = 0;
    while offset < key.len() {
        if Instant::now() >= until || stopped() {
            return Err(refused());
        }
        match input.read(&mut key[offset..]) {
            Ok(0) => return Err(refused()),
            Ok(n) => offset += n,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(5))
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    // Keep standard input occupied, so no master or socket can accidentally become fd 0.
    let null = OpenOptions::new().read(true).open("/dev/null")?;
    if null.as_raw_fd() != 0 && unsafe { libc::dup2(null.as_raw_fd(), 0) } < 0 {
        return Err(refused());
    }
    if null.as_raw_fd() == 0 {
        std::mem::forget(null);
    }
    Ok(key)
}

fn set_cloexec(fd: RawFd) -> io::Result<()> {
    if unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) } < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

/// kqueue sleeps until one watched descriptor changes, or a deadline needs checking. It owns no session threads.
pub struct Wake(OwnedFd);
impl Wake {
    pub fn new() -> io::Result<Self> {
        let fd = owned(unsafe { libc::kqueue() })?;
        set_cloexec(fd.as_raw_fd())?;
        Ok(Self(fd))
    }
    /// Sleeps until a descriptor is ready, `until` comes (a masker's held output falling due), or 25 ms pass.
    pub fn wait(&self, descriptors: &[(RawFd, bool, bool)], until: Option<Instant>) -> io::Result<()> {
        let mut changes = Vec::new();
        for &(fd, reading, writing) in descriptors {
            for filter in [reading.then_some(libc::EVFILT_READ), writing.then_some(libc::EVFILT_WRITE)].into_iter().flatten()
            {
                changes.push(libc::kevent {
                    ident: fd as _,
                    filter,
                    flags: libc::EV_ADD | libc::EV_ONESHOT,
                    fflags: 0,
                    data: 0,
                    udata: std::ptr::null_mut(),
                });
            }
        }
        let mut events: [libc::kevent; 8] = unsafe { std::mem::zeroed() };
        let most = Duration::from_millis(25);
        let wait = until.map_or(most, |t| t.saturating_duration_since(Instant::now()).min(most));
        let timeout = libc::timespec {
            tv_sec: 0,
            tv_nsec: wait.as_nanos() as _,
        };
        let n = unsafe {
            libc::kevent(
                self.0.as_raw_fd(),
                changes.as_ptr(),
                changes.len() as _,
                events.as_mut_ptr(),
                events.len() as _,
                &timeout,
            )
        };
        if n < 0 && io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

/// No caller may inherit sockets or app pipes. SETSID is 0x0400 in the installed Apple sys/spawn.h.
/// This deliberately does not use Command::pre_exec, which forks during AppKit startup (spike 153a).
type KeyPipe = (std::io::PipeReader, std::io::PipeWriter);
struct AppSpawn {
    pipes: Vec<KeyPipe>,
    sockets: Vec<OwnedFd>,
}
static APP_SPAWN: OnceLock<Mutex<AppSpawn>> = OnceLock::new();

/// Only normal main calls this, before app workers exist. Never replenish at runtime.
pub fn prepare_app_spawn() {
    APP_SPAWN.get_or_init(|| {
        Mutex::new(AppSpawn {
            pipes: (0..2).filter_map(|_| std::io::pipe().ok()).collect(),
            sockets: (0..8).filter_map(|_| new_socket().ok()).collect(),
        })
    });
}

pub fn spawn(exe: &Path, dir: &Path, key: &Zeroizing<[u8; 32]>) -> io::Result<u32> {
    spawn_mode(exe, dir, key.as_ref(), false)
}

pub fn spawn_successor(exe: &Path, dir: &Path, material: &[u8; 64]) -> io::Result<u32> {
    spawn_mode(exe, dir, material, true)
}

fn spawn_mode(exe: &Path, dir: &Path, material: &[u8], successor: bool) -> io::Result<u32> {
    let exe = c(exe.as_os_str())?;
    let dir = c(dir.as_os_str())?;
    let mut argv_strings = vec![
        exe.clone(),
        CString::new("--terminal-daemon").unwrap(),
        CString::new("--dir").unwrap(),
        dir,
    ];
    if successor {
        argv_strings.push(CString::new("--successor").unwrap());
    }
    let mut argv: Vec<*mut libc::c_char> =
        argv_strings.iter().map(|s| s.as_ptr().cast_mut()).collect();
    argv.push(std::ptr::null_mut());
    // Parent and daemon must choose the same fallback. No other environment, especially no key, is inherited.
    let mut temp = std::ffi::OsString::from("TMPDIR=");
    temp.push(std::env::temp_dir().canonicalize()?);
    let temp = c(&temp)?;
    let env = [temp.as_ptr().cast_mut(), std::ptr::null_mut()];
    // The pipe/flag window occurred before app threads existed. Exhaustion fails off until the next app launch.
    let (read, mut write) = APP_SPAWN
        .get()
        .ok_or_else(refused)?
        .lock()
        .map_err(|_| refused())?
        .pipes
        .pop()
        .ok_or_else(refused)?;
    let mut actions = std::ptr::null_mut();
    let mut attr = std::ptr::null_mut();
    let mut pid = 0;
    // Every initialized POSIX resource is destroyed on both the success and failure paths.
    let result = unsafe {
        let a = libc::posix_spawn_file_actions_init(&mut actions);
        if a != 0 {
            return Err(io::Error::from_raw_os_error(a));
        }
        let b = libc::posix_spawnattr_init(&mut attr);
        if b != 0 {
            libc::posix_spawn_file_actions_destroy(&mut actions);
            return Err(io::Error::from_raw_os_error(b));
        }
        let result = (|| {
            for rc in [
                libc::posix_spawn_file_actions_adddup2(&mut actions, read.as_raw_fd(), 0),
                libc::posix_spawn_file_actions_addopen(
                    &mut actions,
                    1,
                    c"/dev/null".as_ptr(),
                    libc::O_RDWR,
                    0,
                ),
                libc::posix_spawn_file_actions_addopen(
                    &mut actions,
                    2,
                    c"/dev/null".as_ptr(),
                    libc::O_RDWR,
                    0,
                ),
                libc::posix_spawnattr_setflags(
                    &mut attr,
                    (libc::POSIX_SPAWN_CLOEXEC_DEFAULT | 0x0400) as _,
                ),
            ] {
                if rc != 0 {
                    return Err(io::Error::from_raw_os_error(rc));
                }
            }
            let rc = libc::posix_spawn(
                &mut pid,
                exe.as_ptr(),
                &actions,
                &attr,
                argv.as_ptr(),
                env.as_ptr(),
            );
            if rc == 0 {
                Ok(())
            } else {
                Err(io::Error::from_raw_os_error(rc))
            }
        })();
        libc::posix_spawnattr_destroy(&mut attr);
        libc::posix_spawn_file_actions_destroy(&mut actions);
        result
    };
    result?;
    drop(read);
    write.write_all(material)?;
    Ok(pid as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 153e's tombstone test failed on CI's macOS runner (run 46568674192) when its one-line program ended before
    /// the daemon read its start time, so the open was refused.
    #[test]
    fn a_child_that_ended_before_its_start_time_was_read_opens_reaped_and_a_live_one_keeps_its_own() {
        let mut child = std::process::Command::new("/usr/bin/true").spawn().unwrap();
        let pid = child.id();
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert_eq!(
            crate::running::process_start(pid),
            None,
            "the kernel still describes an ended, unreaped child"
        );
        let (started, reaped) =
            started_or_ended(pid, 1234, || matches!(child.try_wait(), Ok(Some(_)))).unwrap();
        assert_eq!((started, reaped), (1234, true));
        assert!(started_or_ended(pid, 1234, || false).is_err());
        let me = std::process::id();
        let (started, reaped) = started_or_ended(me, 1234, || panic!("a live process is never waited for")).unwrap();
        assert!(!reaped);
        assert_eq!(Some(started), crate::running::process_start(me));
    }
    /// The same test failed on CI's macOS runner again (run 46596137077, both attempts): an ending program is no longer
    /// described by the kernel a moment before its wait status can be read, and the one look at that status came in
    /// between, so the open was refused. The status is now looked for until `ENDING_WAIT`; one that never comes is still
    /// refused.
    #[test]
    fn an_ending_child_whose_wait_status_comes_a_moment_late_opens_reaped() {
        // above any pid macOS (99,998) or Linux (4,194,304) hands out, so the kernel describes nothing here
        let missing = 99_999_999;
        assert_eq!(crate::running::process_start(missing), None);
        let mut looks = 0;
        let got = started_or_ended(missing, 1234, || {
            looks += 1;
            looks >= 3
        });
        assert_eq!((got.unwrap(), looks), ((1234, true), 3));
        let started = Instant::now();
        assert!(started_or_ended(missing, 1234, || false).is_err());
        assert!(started.elapsed() >= ENDING_WAIT && started.elapsed() < ENDING_WAIT + Duration::from_secs(2), "{:?}", started.elapsed());
    }
    /// Item 153m: the tombstones test's open was still refused under load (CI run 46689167083 and four more times on 1 Dec).
    /// A program on a terminal that prints and ends before its start time is read cannot finish ending until that output is
    /// read: macOS holds the terminal's last close up to 60 ticks (600 ms) for its output to drain, and the daemon reads the
    /// terminal only after the open. The kernel stops describing the program as it begins to end, and its wait status
    /// cannot come within `ENDING_WAIT`. The program is described as ending, with its own start time, and its output and
    /// its exit still come once the terminal is read.
    #[test]
    fn a_terminal_program_ending_with_its_output_unread_opens_with_its_own_start_time() {
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};
        // A loaded machine can let the 600 ms pass before this test looks: that attempt proves nothing, so another
        // program is started, and never more than five.
        for _ in 0..5 {
            let size = PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 };
            let pair = native_pty_system().openpty(size).unwrap();
            let mut terminal = pair.master.try_clone_reader().unwrap();
            let mut cmd =
                CommandBuilder::from_argv(vec!["/bin/sh".into(), "-c".into(), "printf 'finished\\n'".into()]);
            cmd.cwd("/private/tmp");
            let before = spawn_clock();
            let mut child = pair.slave.spawn_command(cmd).unwrap();
            drop(pair.slave);
            let pid = child.process_id().unwrap();
            let until = Instant::now() + Duration::from_secs(5);
            while crate::running::process_start(pid).is_some() {
                assert!(Instant::now() < until, "the program never began to end");
                std::thread::sleep(Duration::from_millis(1));
            }
            if child.try_wait().unwrap().is_some() {
                continue;
            }
            let (started, reaped) = started_or_ended(pid, 1234, || matches!(child.try_wait(), Ok(Some(_))))
                .expect("a program that is ending was refused");
            assert!(!reaped, "a program still ending was taken as reaped");
            assert!(started >= before && started <= spawn_clock(), "{started} is not the program's own start ({before})");
            let mut output = Vec::new();
            terminal.read_to_end(&mut output).unwrap();
            assert!(String::from_utf8_lossy(&output).contains("finished"));
            assert!(child.wait().unwrap().success(), "the program's exit did not come once its output was read");
            return;
        }
        panic!("no program was seen ending with its output unread in five tries");
    }
    /// Item 295: the tombstones test's open was refused at `openpty` on CI's macOS runner (run 46936179345) and its message
    /// named no error number. A refusal names its step and, when the system gave a number, the number and what it means; the
    /// number is read from portable-pty's errors in `pty_open.rs`.
    #[test]
    fn a_refusal_names_its_step_and_the_systems_number_and_what_it_means() {
        let refusal = refused_at("openpty", Some(io::Error::from_raw_os_error(libc::EMFILE)));
        assert_eq!(refusal.kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(refusal.to_string(), "openpty: Too many open files (os error 24)");
        // the numbers of a full file table, a device that cannot be made and a resource that is short for now say the same way
        for (n, meant) in [(libc::ENFILE, "Too many open files in system"), (libc::ENXIO, "Device not configured"), (libc::EAGAIN, "Resource temporarily unavailable")] {
            assert_eq!(refused_at("openpty", Some(io::Error::from_raw_os_error(n))).to_string(), format!("openpty: {meant} (os error {n})"));
        }
        // the kernel's own request to open again, which the helper makes (`pty_open`), is no number the system has words for
        assert_eq!(refused_at("openpty", Some(io::Error::from_raw_os_error(-6))).to_string(), "openpty: Unknown error: -6 (os error -6)");
        // an error with no number is the step alone, and so is none
        assert_eq!(refused_at("openpty", Some(io::Error::other("failed to openpty: out of ptys"))).to_string(), "openpty");
        assert_eq!(refused_at("master", None).to_string(), "master");
    }
    /// The look for an ending program reads the same start time, in the same unit, as `running::process_start`, so the
    /// identity it gives an open is the one a later Stop compares; a pid no look describes gets none.
    #[test]
    fn the_ending_look_reads_a_live_program_as_running_does() {
        let me = std::process::id();
        assert!(ending_start(me).is_some());
        assert_eq!(ending_start(me), crate::running::process_start(me));
        assert_eq!(ending_start(99_999_999), None);
    }
    #[test]
    fn standard_key_pipe_has_both_ends_close_on_exec() {
        let (read, write) = std::io::pipe().unwrap();
        for fd in [read.as_raw_fd(), write.as_raw_fd()] {
            assert_ne!(
                unsafe { libc::fcntl(fd, libc::F_GETFD) } & libc::FD_CLOEXEC,
                0
            );
        }
        let source = include_str!("os.rs");
        let spawn = source
            .split("pub fn spawn(")
            .nth(1)
            .unwrap()
            .split("#[cfg(test)]")
            .next()
            .unwrap();
        assert!(!spawn.contains("std::io::pipe("));
        assert!(spawn.contains("POSIX_SPAWN_CLOEXEC_DEFAULT | 0x0400"));
        assert!(!spawn.contains("pre_exec("));
    }
    /// Item 153l: a peer is closed once its other end is gone, whatever it left unread, and looking never takes a byte the
    /// daemon has yet to read.
    #[test]
    fn a_peer_is_closed_once_its_other_end_is_gone_whatever_it_left_unread() {
        let (mut app, daemon) = UnixStream::pair().unwrap();
        daemon.set_nonblocking(true).unwrap();
        assert!(!closed(&daemon), "a quiet peer is still there");
        app.write_all(b"x").unwrap();
        assert!(
            !closed(&daemon),
            "a peer with a byte waiting is still there"
        );
        drop(app);
        // An app that writes its last frame and quits at once: gone, though its byte is still unread. Its end is gone once
        // nothing holds it, and a program another test starts beside this one holds a copy of every descriptor this process
        // has until it runs its own (a fork copies them all), so the end may go a moment after the drop. Nothing reads the
        // byte meanwhile, so a `closed` that waited for it to be read would never be true here.
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while !closed(&daemon) {
            assert!(
                std::time::Instant::now() < until,
                "a peer that sent its last byte and closed is still counted"
            );
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        let mut byte = [0u8; 1];
        assert_eq!((&daemon).read(&mut byte).unwrap(), 1);
        assert_eq!(&byte, b"x", "looking took the byte");
        assert!(closed(&daemon));
        // One that only shut its sending side can send nothing more either, so it can never prove itself.
        let (app, daemon) = UnixStream::pair().unwrap();
        app.shutdown(std::net::Shutdown::Write).unwrap();
        assert!(closed(&daemon));
    }
}

/// Milliseconds since the epoch, the unit of `running::process_start`, read just before a program is started.
fn spawn_clock() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// How long an open keeps looking for a program that no look describes and whose wait status has not come. XNU ends the
/// plain look and begins the look that finds zombies on the same mark (`P_REF_DEAD`), so for this daemon's own unreaped
/// child one of the three answers comes at once, and this is only a margin. Before item 153m it was the whole remedy for
/// an ending program (CI's macOS runner, run 46596137077), and too short for one whose output was unread.
const ENDING_WAIT: Duration = Duration::from_millis(250);

/// When this daemon's own unreaped child started, read even while it is ending, in the unit of `running::process_start`.
/// macOS stops describing a program to the plain look (`proc_pidinfo`'s argument 0, which `running::process_start` uses)
/// as it begins to end, and a program that printed to its terminal stays ending, with its wait status not come, until
/// that output is read or for up to 600 ms: the kernel holds the terminal's last close for its output to drain (XNU's
/// `ptsclose`, 60 ticks), and the daemon reads a terminal only after its open (item 153m). The look that also finds
/// zombies (argument 1) describes the program throughout, with its own start time. Only `started_or_ended` uses it: a
/// Stop still checks a program with the plain look, so a program that is ending is never signalled (S8).
fn ending_start(pid: u32) -> Option<u64> {
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
    let n = unsafe {
        libc::proc_pidinfo(
            pid as libc::c_int,
            libc::PROC_PIDTBSDINFO,
            1,
            (&mut info as *mut libc::proc_bsdinfo).cast(),
            size,
        )
    };
    (n == size).then(|| info.pbi_start_tvsec * 1000 + info.pbi_start_tvusec / 1000)
}

/// A program's identity right after this daemon started it, and whether it is already reaped. A program can end
/// before its start time is read, and the plain look stops describing it as it begins to end. Its wait status, once it
/// has come, proves it ended: then the time before the spawn stands for its start, its exit is recorded as any other,
/// and it can never be signalled, being reaped. Before that status comes, the look that finds a program that is ending
/// gives its own start time, and it is reaped later as any other. Nothing else is taken, and an open none of these
/// answers within `ENDING_WAIT` is refused, so a live program never gets a guessed identity that a later Stop would not
/// match. The child is this daemon's and not yet reaped, so no other process can hold its pid while it looks.
fn started_or_ended(pid: u32, before: u64, mut ended: impl FnMut() -> bool) -> io::Result<(u64, bool)> {
    let until = Instant::now() + ENDING_WAIT;
    loop {
        if let Some(started) = crate::running::process_start(pid) {
            return Ok((started, false));
        }
        if ended() {
            return Ok((before, true));
        }
        if let Some(started) = ending_start(pid) {
            return Ok((started, false));
        }
        if Instant::now() >= until {
            return Err(refused_at(
                "start time (the program was not described, and its wait status did not come)",
                None,
            ));
        }
        std::thread::sleep(Duration::from_millis(1));
    }
}

/// The master is nonblocking only in the single-threaded daemon. The local backend retains its blocking readers.
pub struct Terminal {
    _master: Option<Box<dyn portable_pty::MasterPty + Send>>,
    io: File,
    child: Option<Box<dyn portable_pty::Child + Send + Sync>>,
    pub identity: super::records::ProcessIdentity,
    pub eof: bool,
    reaped: bool,
}
impl Terminal {
    pub fn spawn(request: &super::messages::OpenRequest) -> io::Result<Self> {
        use portable_pty::{CommandBuilder, PtySize};
        let folder = Path::new(&request.folder);
        if !folder.is_absolute() || !folder.is_dir() {
            return Err(refused_at("folder", None));
        }
        let mut cmd = CommandBuilder::from_argv(
            request
                .launch
                .argv
                .iter()
                .map(std::ffi::OsString::from)
                .collect(),
        );
        cmd.env_clear();
        for (k, v) in &request.launch.env {
            cmd.env(k, v);
        }
        cmd.cwd(folder);
        // Made again when the system asks for that, and refused with its own number when it cannot be made (item 295).
        let pair = crate::pty_open::open(PtySize {
            rows: request.size.rows,
            cols: request.size.cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| refused_at("openpty", Some(e)))?;
        let fd = pair.master.as_raw_fd().ok_or_else(|| refused_at("master", None))?;
        // F_DUPFD_CLOEXEC is atomic; no later child can inherit this extra master.
        let io = File::from(
            owned(unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 3) })
                .map_err(|e| refused_at("dup", Some(e)))?,
        );
        let flags = unsafe { libc::fcntl(io.as_raw_fd(), libc::F_GETFL) };
        if flags < 0
            || unsafe { libc::fcntl(io.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0
        {
            return Err(refused_at("nonblocking", Some(io::Error::last_os_error())));
        }
        let before = spawn_clock();
        // portable-pty's error is kept only as the system's number (`pty_open::os_error`): its words can name the program.
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| refused_at("spawn", crate::pty_open::os_error(&*e)))?;
        drop(pair.slave);
        let pid = child.process_id().ok_or_else(|| refused_at("pid", None))?;
        let (started, reaped) = started_or_ended(pid, before, || {
            matches!(child.try_wait(), Ok(Some(_)))
        })?;
        Ok(Self {
            _master: Some(pair.master),
            io,
            child: Some(child),
            identity: super::records::ProcessIdentity { pid, started },
            eof: false,
            reaped,
        })
    }
    pub fn fd(&self) -> RawFd {
        self.io.as_raw_fd()
    }
    /// A received master is never wrapped in portable-pty's child owner or a teardown path.
    pub fn adopt(fd: OwnedFd, identity: super::records::ProcessIdentity) -> io::Result<Self> {
        if !same_process(identity, crate::running::process_start(identity.pid)) {
            return Err(refused());
        }
        set_cloexec(fd.as_raw_fd())?;
        let flags = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFL) };
        if flags < 0
            || unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0
        {
            return Err(refused());
        }
        if unsafe { libc::isatty(fd.as_raw_fd()) } != 1 {
            return Err(refused());
        }
        Ok(Self {
            _master: None,
            io: File::from(fd),
            child: None,
            identity,
            eof: false,
            reaped: false,
        })
    }
    pub fn resize(&self, size: super::records::Size) -> io::Result<()> {
        let size = libc::winsize {
            ws_row: size.rows,
            ws_col: size.cols,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        if unsafe { libc::ioctl(self.fd(), libc::TIOCSWINSZ, &size) } < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }
    pub fn foreground(&self) -> Option<u32> {
        u32::try_from(unsafe { libc::tcgetpgrp(self.fd()) })
            .ok()
            .filter(|p| *p > 0)
    }
    pub fn signal(
        &mut self,
        identity: super::records::ProcessIdentity,
        signal: super::messages::CloseSignal,
    ) {
        // Local children remain unreaped during this check. Adopted non-children need a fresh kernel start time
        // on every explicit signal; a non-parent cannot recover their exit status or keep their pid reserved.
        if self.reaped
            || identity != self.identity
            || !same_process(identity, crate::running::process_start(identity.pid))
        {
            return;
        }
        if unsafe { libc::getpgid(identity.pid as i32) } != identity.pid as i32 {
            return;
        }
        let signal = match signal {
            super::messages::CloseSignal::Hangup => libc::SIGHUP,
            super::messages::CloseSignal::Terminate => libc::SIGTERM,
            super::messages::CloseSignal::Kill => libc::SIGKILL,
        };
        unsafe {
            libc::kill(-(identity.pid as i32), signal);
        }
    }
    pub fn exit(&mut self) -> Option<Option<i32>> {
        let Some(child) = &mut self.child else {
            return (self.eof
                || !same_process(
                    self.identity,
                    crate::running::process_start(self.identity.pid),
                ))
            .then_some(None);
        };
        let status = child.try_wait().ok()??;
        self.reaped = true;
        Some(if status.signal().is_none() {
            Some(status.exit_code() as i32)
        } else {
            None
        })
    }
}
impl Read for Terminal {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        match self.io.read(bytes) {
            Ok(0) => {
                self.eof = true;
                Ok(0)
            }
            Err(e) if e.raw_os_error() == Some(libc::EIO) => {
                self.eof = true;
                Ok(0)
            }
            other => other,
        }
    }
}
impl Write for Terminal {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.io.write(bytes)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
fn same_process(identity: super::records::ProcessIdentity, started: Option<u64>) -> bool {
    identity.pid > 1 && identity.started != 0 && started == Some(identity.started)
}

/// This is a capability check, not 153j's peer/team identity requirement. Ad hoc updates fail off.
pub fn signed_handover() -> bool {
    use security_framework::os::macos::code_signing::{Flags, SecCode, SecRequirement};
    let Ok(requirement) =
        "anchor apple generic and identifier \"xyz.manut.desktop\"".parse::<SecRequirement>()
    else {
        return false;
    };
    SecCode::for_self(Flags::NONE)
        .and_then(|code| code.check_validity(Flags::NONE, &requirement))
        .is_ok()
}

/// Match the real successor's CLOEXEC_DEFAULT launch, including when unrelated tests are creating pipes.
#[cfg(test)]
pub fn test_process(case: &str) -> io::Result<bool> {
    let strings = [
        c(std::env::current_exe()?.as_os_str())?,
        CString::new("--exact").unwrap(),
        CString::new(case).map_err(|_| refused())?,
        CString::new("--nocapture").unwrap(),
    ];
    let mut argv: Vec<_> = strings.iter().map(|s| s.as_ptr().cast_mut()).collect();
    argv.push(std::ptr::null_mut());
    let marker = CString::new(format!("MANUT_TEST_153G_CASE={case}")).map_err(|_| refused())?;
    let env = [marker.as_ptr().cast_mut(), std::ptr::null_mut()];
    let mut actions = std::ptr::null_mut();
    let mut attr = std::ptr::null_mut();
    let mut pid = 0;
    unsafe {
        let rc = libc::posix_spawn_file_actions_init(&mut actions);
        if rc != 0 {
            return Err(io::Error::from_raw_os_error(rc));
        }
        let rc = libc::posix_spawnattr_init(&mut attr);
        if rc != 0 {
            libc::posix_spawn_file_actions_destroy(&mut actions);
            return Err(io::Error::from_raw_os_error(rc));
        }
        let result = (|| {
            for fd in 0..3 {
                let rc = libc::posix_spawn_file_actions_adddup2(&mut actions, fd, fd);
                if rc != 0 {
                    return Err(io::Error::from_raw_os_error(rc));
                }
            }
            let rc =
                libc::posix_spawnattr_setflags(&mut attr, libc::POSIX_SPAWN_CLOEXEC_DEFAULT as _);
            if rc != 0 {
                return Err(io::Error::from_raw_os_error(rc));
            }
            let rc = libc::posix_spawn(
                &mut pid,
                strings[0].as_ptr(),
                &actions,
                &attr,
                argv.as_ptr(),
                env.as_ptr(),
            );
            if rc != 0 {
                return Err(io::Error::from_raw_os_error(rc));
            }
            Ok(())
        })();
        libc::posix_spawnattr_destroy(&mut attr);
        libc::posix_spawn_file_actions_destroy(&mut actions);
        result?;
        let mut status = 0;
        loop {
            if libc::waitpid(pid, &mut status, 0) >= 0 {
                return Ok(libc::WIFEXITED(status) && libc::WEXITSTATUS(status) == 0);
            }
            if io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
                return Err(io::Error::last_os_error());
            }
        }
    }
}

/// Rights accompany the first byte exactly once. A partial send must never repeat them.
pub fn send_rights(stream: &UnixStream, bytes: &[u8], fds: &[RawFd]) -> io::Result<usize> {
    if bytes.is_empty() || fds.is_empty() || fds.len() > 64 {
        return Err(refused());
    }
    let length = unsafe { libc::CMSG_SPACE(std::mem::size_of_val(fds) as _) } as usize;
    let mut control = vec![0usize; length.div_ceil(std::mem::size_of::<usize>())];
    let mut vector = libc::iovec {
        iov_base: bytes.as_ptr().cast_mut().cast(),
        iov_len: bytes.len(),
    };
    let mut msg: libc::msghdr = unsafe { std::mem::zeroed() };
    msg.msg_iov = &mut vector;
    msg.msg_iovlen = 1;
    msg.msg_control = control.as_mut_ptr().cast();
    msg.msg_controllen = length as _;
    unsafe {
        let header = libc::CMSG_FIRSTHDR(&msg);
        (*header).cmsg_level = libc::SOL_SOCKET;
        (*header).cmsg_type = libc::SCM_RIGHTS;
        (*header).cmsg_len = libc::CMSG_LEN(std::mem::size_of_val(fds) as _);
        std::ptr::copy_nonoverlapping(fds.as_ptr(), libc::CMSG_DATA(header).cast(), fds.len());
    }
    let n = unsafe { libc::sendmsg(stream.as_raw_fd(), &msg, libc::MSG_NOSIGNAL) };
    if n < 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(n as usize)
    }
}

/// The successor has no launch threads. Set close-on-exec before decoding a byte or doing any other work.
/// On Darwin receipt and fcntl are separate calls; no program can be spawned in that window here.
pub fn receive_rights(
    stream: &UnixStream,
    bytes: &mut [u8],
    fds: &mut Vec<OwnedFd>,
) -> io::Result<usize> {
    let length = unsafe { libc::CMSG_SPACE((64 * std::mem::size_of::<RawFd>()) as _) } as usize;
    let mut control = vec![0usize; length.div_ceil(std::mem::size_of::<usize>())];
    let mut vector = libc::iovec {
        iov_base: bytes.as_mut_ptr().cast(),
        iov_len: bytes.len(),
    };
    let mut msg: libc::msghdr = unsafe { std::mem::zeroed() };
    msg.msg_iov = &mut vector;
    msg.msg_iovlen = 1;
    msg.msg_control = control.as_mut_ptr().cast();
    msg.msg_controllen = length as _;
    let n = unsafe { libc::recvmsg(stream.as_raw_fd(), &mut msg, 0) };
    if n < 0 {
        return Err(io::Error::last_os_error());
    }
    let mut invalid = msg.msg_flags & (libc::MSG_CTRUNC | libc::MSG_TRUNC) != 0;
    let mut received = Vec::new();
    unsafe {
        let mut header = libc::CMSG_FIRSTHDR(&msg);
        while !header.is_null() {
            let base = libc::CMSG_LEN(0) as usize;
            let size = (*header).cmsg_len as usize;
            if size < base {
                invalid = true;
                break;
            }
            if (*header).cmsg_level == libc::SOL_SOCKET && (*header).cmsg_type == libc::SCM_RIGHTS {
                let count = (size - base) / std::mem::size_of::<RawFd>();
                invalid |= !(size - base).is_multiple_of(std::mem::size_of::<RawFd>());
                for index in 0..count {
                    let fd = owned(std::ptr::read_unaligned(
                        libc::CMSG_DATA(header).cast::<RawFd>().add(index),
                    ))?;
                    // Keep collecting on failure so every delivered descriptor is still closed.
                    invalid |= set_cloexec(fd.as_raw_fd()).is_err();
                    received.push(fd);
                }
            } else {
                invalid = true;
            }
            header = libc::CMSG_NXTHDR(&msg, header);
        }
    }
    if invalid || received.len() + fds.len() > 64 {
        return Err(refused());
    }
    fds.extend(received);
    Ok(n as usize)
}

#[cfg(test)]
mod session_tests {
    use super::super::messages::CloseSignal;
    use super::super::terminals::tests::request;
    use super::*;
    /// Item 267 review: the startup pool of eight sockets is never refilled, and a reconnect dials many times while a helper restarts.
    /// Connects that found no socket file or a stale one (refused) must not spend the pool, or a later real helper could never be
    /// reached until the app restarted. A real connect still spends its socket.
    #[test]
    fn dials_that_found_no_helper_do_not_spend_the_prepared_sockets() {
        if super::super::handover::isolate(module_path!(), "dials_that_found_no_helper_do_not_spend_the_prepared_sockets") { return; }
        use std::os::unix::net::UnixListener;
        prepare_app_spawn();
        let dir = PathBuf::from(format!("/tmp/mt267-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (missing, stale, live) = (dir.join("a"), dir.join("b"), dir.join("c"));
        drop(UnixListener::bind(&stale).unwrap());
        let until = || Instant::now() + Duration::from_secs(2);
        for _ in 0..24 {
            assert_eq!(app_connect(&missing, until()).unwrap_err().raw_os_error(), Some(libc::ENOENT));
            assert_eq!(app_connect(&stale, until()).unwrap_err().raw_os_error(), Some(libc::ECONNREFUSED));
        }
        let pool = || APP_SPAWN.get().unwrap().lock().unwrap().sockets.len();
        assert_eq!(pool(), 8, "failed dials spent the pool");
        let listener = UnixListener::bind(&live).unwrap();
        let stream = app_connect(&live, until()).expect("a real helper is reached after many failed dials");
        listener.accept().unwrap();
        drop(stream);
        assert_eq!(pool(), 7, "a connect that joined a helper spends its socket");
        std::fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn adoption_refuses_changed_start_time_and_receipt_sets_cloexec_before_nonblocking_adoption() {
        if super::super::handover::isolate(module_path!(), "adoption_refuses_changed_start_time_and_receipt_sets_cloexec_before_nonblocking_adoption") { return; }
        use super::super::handover;
        use super::super::messages::{DescriptorRef, DescriptorSlot, Message};
        let mut old = Terminal::spawn(&request(1, "read end", true)).unwrap();
        let (mut sender, receiver) = UnixStream::pair().unwrap();
        sender.set_nonblocking(true).unwrap();
        receiver.set_nonblocking(true).unwrap();
        let until = Instant::now() + Duration::from_secs(2);
        let entries = vec![DescriptorRef {
            id: "s1-0123456789abcdef".into(),
            slot: DescriptorSlot::Master,
        }];
        handover::send(
            &mut sender,
            Message::Descriptors {
                entries: entries.clone(),
            },
            &[],
            &[old.fd()],
            until,
        )
        .unwrap();
        let (_, _, mut fds) = handover::receive(&receiver, until).unwrap();
        let fd = fds.pop().unwrap();
        assert_ne!(
            unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFD) } & libc::FD_CLOEXEC,
            0
        );
        let wrong = super::super::records::ProcessIdentity {
            started: old.identity.started + 1,
            ..old.identity
        };
        assert!(
            Terminal::adopt(fd, wrong).is_err(),
            "adoption accepted a recycled pid"
        );
        assert!(old.child.as_mut().unwrap().try_wait().unwrap().is_none());
        handover::send(
            &mut sender,
            Message::Descriptors { entries },
            &[],
            &[old.fd()],
            until,
        )
        .unwrap();
        let (_, _, mut fds) = handover::receive(&receiver, until).unwrap();
        let fd = fds.pop().unwrap();
        let flags = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFL) };
        assert_eq!(
            unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_SETFL, flags & !libc::O_NONBLOCK) },
            0
        );
        assert_eq!(
            unsafe { libc::fcntl(old.fd(), libc::F_GETFL) } & libc::O_NONBLOCK,
            0,
            "Darwin's shared open-file-description mode changed"
        );
        let adopted = Terminal::adopt(fd, old.identity).unwrap();
        assert_ne!(
            unsafe { libc::fcntl(adopted.fd(), libc::F_GETFL) } & libc::O_NONBLOCK,
            0
        );
        assert_ne!(
            unsafe { libc::fcntl(old.fd(), libc::F_GETFL) } & libc::O_NONBLOCK,
            0
        );
        let output = std::process::Command::new("/usr/bin/python3").args(["-c", "import os\nfds=[]\nfor fd in range(3,4096):\n try: os.fstat(fd); fds.append(fd)\n except OSError: pass\nprint(fds)"]).output().unwrap();
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "[]");
        drop(adopted);
        old.signal(old.identity, super::super::messages::CloseSignal::Kill);
        old.child.as_mut().unwrap().wait().unwrap();
    }

    #[test]
    fn rights_are_batched_64_64_2_and_every_received_descriptor_is_close_on_exec() {
        if super::super::handover::isolate(
            module_path!(),
            "rights_are_batched_64_64_2_and_every_received_descriptor_is_close_on_exec",
        ) {
            return;
        }
        use super::super::{
            handover,
            messages::{DescriptorRef, DescriptorSlot, Message},
        };
        let file = File::open("/dev/null").unwrap();
        let (mut sender, receiver) = UnixStream::pair().unwrap();
        sender.set_nonblocking(true).unwrap();
        receiver.set_nonblocking(true).unwrap();
        let send = std::thread::spawn(move || {
            for count in [64, 64, 2] {
                let entries = (0..count)
                    .map(|n| DescriptorRef {
                        id: format!("s{n}-0123456789abcdef"),
                        slot: DescriptorSlot::Master,
                    })
                    .collect();
                handover::send(
                    &mut sender,
                    Message::Descriptors { entries },
                    &[],
                    &vec![file.as_raw_fd(); count],
                    Instant::now() + Duration::from_secs(3),
                )
                .unwrap();
            }
            assert!(send_rights(&sender, &[0], &vec![file.as_raw_fd(); 65]).is_err());
        });
        for count in [64, 64, 2] {
            let (message, _, fds) =
                handover::receive(&receiver, Instant::now() + Duration::from_secs(3)).unwrap();
            let Message::Descriptors { entries } = message else {
                panic!("wrong message")
            };
            assert_eq!(entries.len(), count);
            assert_eq!(fds.len(), count);
            for fd in &fds {
                assert_ne!(
                    unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFD) } & libc::FD_CLOEXEC,
                    0
                );
            }
        }
        send.join().unwrap();
    }
    #[test]
    fn s8_recycled_start_time_is_left_alone_and_only_the_owned_pid_can_be_signalled() {
        let mut pty = Terminal::spawn(&request(1, "read answer", true)).unwrap();
        let own = pty.identity;
        pty.identity.started = own.started + 1;
        pty.signal(pty.identity, CloseSignal::Kill);
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            pty.child.as_mut().unwrap().try_wait().unwrap().is_none(),
            "a recycled start time was signalled"
        );
        pty.identity = own;
        let mut other = Terminal::spawn(&request(2, "read answer", true)).unwrap();
        pty.signal(other.identity, CloseSignal::Kill);
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            other.child.as_mut().unwrap().try_wait().unwrap().is_none(),
            "a pid this terminal did not own was signalled"
        );
        for term in [&mut pty, &mut other] {
            term.signal(term.identity, CloseSignal::Kill);
            assert!(term.child.as_mut().unwrap().wait().is_ok());
            term.reaped = true;
            term.signal(term.identity, CloseSignal::Kill);
        }
    }
    #[test]
    fn s10_kqueue_is_close_on_exec_and_a_later_program_has_only_its_three_descriptors() {
        if super::super::handover::isolate(
            module_path!(),
            "s10_kqueue_is_close_on_exec_and_a_later_program_has_only_its_three_descriptors",
        ) {
            return;
        }
        let queue = Wake::new().unwrap();
        let kq = queue.0.as_raw_fd();
        let flags = unsafe { libc::fcntl(kq, libc::F_GETFD) };
        assert_ne!(flags & libc::FD_CLOEXEC, 0);
        // The kqueue stays open while a later program starts, so its number cannot be reused: if it were inherited, the
        // program would see it. This test process runs other tests on other threads, whose own descriptors may be open for a
        // moment as the program starts, so "only 0 to 2" is proved where nothing else runs: the real-binary tests in
        // tests/terminal_daemon.rs, which count a daemon's child's descriptors (CI's macOS runner caught a stray one here).
        let output = std::process::Command::new("/usr/bin/python3").args(["-c", "import os\nfds=[]\nfor fd in range(3,4096):\n try: os.fstat(fd); fds.append(fd)\n except OSError: pass\nprint(' '.join(map(str, fds)))"]).output().unwrap();
        assert!(output.status.success());
        let seen: Vec<i32> = String::from_utf8_lossy(&output.stdout).split_whitespace().filter_map(|s| s.parse().ok()).collect();
        assert!(!seen.contains(&kq), "the kqueue ({kq}) reached a later program: {seen:?}");
    }
    /// Item 295, with the real system: a process that has used up its descriptors cannot start a terminal, and the open's
    /// refusal says at which step and in the system's own words, number and meaning, through portable-pty's text (`openpty`)
    /// and through a dup wrapped in filedescriptor's error (`spawn`). The limit is the whole process's, so this runs in a
    /// copy of the test binary of its own: lowered here it would fail the tests beside it.
    #[test]
    fn an_open_in_a_process_out_of_descriptors_is_refused_naming_the_step_and_the_limit() {
        if super::super::handover::isolate(
            module_path!(),
            "an_open_in_a_process_out_of_descriptors_is_refused_naming_the_step_and_the_limit",
        ) {
            return;
        }
        let mut limit: libc::rlimit = unsafe { std::mem::zeroed() };
        assert_eq!(unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) }, 0);
        // Every number below the first free one is taken, so a new descriptor would be that number or more. The pty takes two
        // (its two ends), the terminal's own dup of the master a third, and the program's three standard streams, which
        // portable-pty dups from the slave, come last.
        let first_free = (0..).find(|fd| unsafe { libc::fcntl(*fd, libc::F_GETFD) } == -1).unwrap();
        for (spare, step) in [(0, "openpty"), (1, "openpty"), (2, "dup"), (3, "spawn")] {
            limit.rlim_cur = (first_free + spare) as libc::rlim_t;
            assert_eq!(unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &limit) }, 0);
            let refused = Terminal::spawn(&request(1, "exit 0", false)).err().unwrap_or_else(|| panic!("a terminal started with {spare} descriptors to spare"));
            assert_eq!(refused.kind(), io::ErrorKind::PermissionDenied);
            assert_eq!(refused.to_string(), format!("{step}: Too many open files (os error {})", libc::EMFILE), "with {spare} descriptors to spare");
        }
    }
    #[test]
    fn prepared_pipe_pool_is_bounded_and_main_prepares_before_any_app_workers() {
        let main = include_str!("../main.rs");
        assert!(
            main.find("term_daemon::prepare_app_spawn()").unwrap()
                < main.find("manut_lib::run()").unwrap()
        );
        let source = include_str!("os.rs");
        let app = source
            .split("pub fn app_connect(")
            .nth(1)
            .unwrap()
            .split("fn connect_fd(")
            .next()
            .unwrap();
        assert!(!app.contains("libc::socket("));
        assert!(!app.contains("new_socket("));
        assert!(include_str!("client.rs").contains("door::connect_app_health(path, key)"));
    }
}

/// Reaping this app's daemon child releases no terminal identity and sends no signal.
pub fn reap(pid: u32) {
    loop {
        let result = unsafe { libc::waitpid(pid as i32, std::ptr::null_mut(), 0) };
        if result >= 0 || io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
            break;
        }
    }
}

mod pipes;
pub use pipes::{Pipes, Program};
