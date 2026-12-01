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
    connect_fd(new_socket()?, bytes, until)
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
    let fd = APP_SPAWN
        .get()
        .ok_or_else(refused)?
        .lock()
        .map_err(|_| refused())?
        .sockets
        .pop()
        .ok_or_else(refused)?;
    connect_fd(fd, bytes, until)
}
fn connect_fd(fd: OwnedFd, bytes: &[u8], until: Instant) -> io::Result<UnixStream> {
    let mut address: libc::sockaddr_un = unsafe { std::mem::zeroed() };
    address.sun_family = libc::AF_UNIX as _;
    address.sun_len = (bytes.len() + 3) as _;
    for (to, from) in address.sun_path.iter_mut().zip(bytes) {
        *to = *from as _;
    }
    loop {
        if Instant::now() >= until {
            return Err(io::Error::from(io::ErrorKind::TimedOut));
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
            _ => return Err(error),
        }
    }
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
    let mut key = Zeroizing::new([0; 32]);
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
    pub fn wait(&self, descriptors: &[(RawFd, bool)]) -> io::Result<()> {
        let mut changes = Vec::new();
        for &(fd, writing) in descriptors {
            for filter in [libc::EVFILT_READ, libc::EVFILT_WRITE]
                .into_iter()
                .take(if writing { 2 } else { 1 })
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
        let timeout = libc::timespec {
            tv_sec: 0,
            tv_nsec: 25_000_000,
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
    let exe = c(exe.as_os_str())?;
    let dir = c(dir.as_os_str())?;
    let argv_strings = [
        exe.clone(),
        CString::new("--terminal-daemon").unwrap(),
        CString::new("--dir").unwrap(),
        dir,
    ];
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
    write.write_all(&key[..])?;
    Ok(pid as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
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
}

/// The master is nonblocking only in the single-threaded daemon. The local backend retains its blocking readers.
pub struct Terminal {
    master: Box<dyn portable_pty::MasterPty + Send>,
    io: File,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    pub identity: super::records::ProcessIdentity,
    pub eof: bool,
    reaped: bool,
}
impl Terminal {
    pub fn spawn(request: &super::messages::OpenRequest) -> io::Result<Self> {
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};
        let folder = Path::new(&request.folder);
        if !folder.is_absolute() || !folder.is_dir() {
            return Err(refused());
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
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: request.size.rows,
                cols: request.size.cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|_| refused())?;
        let fd = pair.master.as_raw_fd().ok_or_else(refused)?;
        // F_DUPFD_CLOEXEC is atomic; no later child can inherit this extra master.
        let io = File::from(owned(unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 3) })?);
        let flags = unsafe { libc::fcntl(io.as_raw_fd(), libc::F_GETFL) };
        if flags < 0
            || unsafe { libc::fcntl(io.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0
        {
            return Err(refused());
        }
        let child = pair.slave.spawn_command(cmd).map_err(|_| refused())?;
        drop(pair.slave);
        let pid = child.process_id().ok_or_else(refused)?;
        let started = crate::running::process_start(pid).ok_or_else(refused)?;
        Ok(Self {
            master: pair.master,
            io,
            child,
            identity: super::records::ProcessIdentity { pid, started },
            eof: false,
            reaped: false,
        })
    }
    pub fn fd(&self) -> RawFd {
        self.io.as_raw_fd()
    }
    pub fn resize(&self, size: super::records::Size) -> io::Result<()> {
        self.master
            .resize(portable_pty::PtySize {
                rows: size.rows,
                cols: size.cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|_| refused())
    }
    pub fn foreground(&self) -> Option<u32> {
        self.master
            .process_group_leader()
            .and_then(|p| u32::try_from(p).ok())
            .filter(|p| *p > 0)
    }
    pub fn signal(
        &mut self,
        identity: super::records::ProcessIdentity,
        signal: super::messages::CloseSignal,
    ) {
        // The owned child remains unreaped while identity is checked, preventing pid reuse between check and kill.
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
        let status = self.child.try_wait().ok()??;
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

#[cfg(test)]
mod session_tests {
    use super::super::messages::CloseSignal;
    use super::super::terminals::tests::request;
    use super::*;
    #[test]
    fn s8_recycled_start_time_is_left_alone_and_only_the_owned_pid_can_be_signalled() {
        let mut pty = Terminal::spawn(&request(1, "read answer", true)).unwrap();
        let own = pty.identity;
        pty.identity.started = own.started + 1;
        pty.signal(pty.identity, CloseSignal::Kill);
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            pty.child.try_wait().unwrap().is_none(),
            "a recycled start time was signalled"
        );
        pty.identity = own;
        let mut other = Terminal::spawn(&request(2, "read answer", true)).unwrap();
        pty.signal(other.identity, CloseSignal::Kill);
        std::thread::sleep(Duration::from_millis(50));
        assert!(
            other.child.try_wait().unwrap().is_none(),
            "a pid this terminal did not own was signalled"
        );
        for term in [&mut pty, &mut other] {
            term.signal(term.identity, CloseSignal::Kill);
            assert!(term.child.wait().is_ok());
            term.reaped = true;
            term.signal(term.identity, CloseSignal::Kill);
        }
    }
    #[test]
    fn s10_kqueue_is_close_on_exec_and_a_later_program_has_only_its_three_descriptors() {
        let queue = Wake::new().unwrap();
        let flags = unsafe { libc::fcntl(queue.0.as_raw_fd(), libc::F_GETFD) };
        // Darwin has no atomic `pipe2` or `socketpair` flag, so a descriptor another test thread is creating at this very
        // moment is open in a child started in the few instructions before its own close-on-exec flag is set. That is the
        // window item 153d names, and it belongs to the other test, not to the daemon. A descriptor the daemon leaks is open
        // in every child it starts, so the property is shown by at least one clean listing in five, and a leak by none.
        let mut listings = Vec::new();
        for _ in 0..5 {
            let output = std::process::Command::new("/usr/bin/python3").args(["-c", "import os\nfds=[]\nfor fd in range(3,4096):\n try: os.fstat(fd); fds.append(fd)\n except OSError: pass\nprint(fds)"]).output().unwrap();
            assert!(output.status.success());
            let listing = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if listing == "[]" {
                listings.clear();
                break;
            }
            listings.push(listing);
        }
        assert!(listings.is_empty(), "a later program inherited descriptors in every listing: {listings:?}");
        assert_ne!(flags & libc::FD_CLOEXEC, 0);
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
