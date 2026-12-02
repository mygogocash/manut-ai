//! Lane pipes have no protocol knowledge. Only the attached app can supply bytes to stdin.
use super::*;
use crate::term_daemon::{
    messages::{CloseSignal, OpenRequest},
    records::ProcessIdentity,
};
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};

pub struct Pipes {
    input: File,
    output: File,
    error: File,
    child: Option<Child>,
    identity: ProcessIdentity,
    pub output_eof: bool,
    pub error_eof: bool,
    reaped: bool,
}
fn nonblocking(fd: RawFd) -> io::Result<()> {
    set_cloexec(fd)?;
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}
impl Pipes {
    pub fn spawn(request: &OpenRequest) -> io::Result<Self> {
        let (program, args) = request.launch.argv.split_first().ok_or_else(refused)?;
        let before = spawn_clock();
        let mut child = Command::new(program)
            .args(args)
            .current_dir(&request.folder)
            .env_clear()
            .envs(&request.launch.env)
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| refused_at("spawn", Some(e)))?;
        let input = File::from(OwnedFd::from(child.stdin.take().ok_or_else(refused)?));
        let output = File::from(OwnedFd::from(child.stdout.take().ok_or_else(refused)?));
        let error = File::from(OwnedFd::from(child.stderr.take().ok_or_else(refused)?));
        // An agent that fails at once (no sign-in, a bad flag) can end before its start time is read; its output and
        // exit then still reach the app, as a local lane's would.
        let pid = child.id();
        let (started, reaped) = started_or_ended(pid, before, || matches!(child.try_wait(), Ok(Some(_))))?;
        let identity = ProcessIdentity { pid, started };
        for fd in [input.as_raw_fd(), output.as_raw_fd(), error.as_raw_fd()] {
            nonblocking(fd)?;
        }
        Ok(Self {
            input,
            output,
            error,
            child: Some(child),
            identity,
            output_eof: false,
            error_eof: false,
            reaped,
        })
    }
    pub fn adopt(fds: [OwnedFd; 3], identity: ProcessIdentity) -> io::Result<Self> {
        if !same_process(identity, crate::running::process_start(identity.pid)) {
            return Err(refused());
        }
        for (index, fd) in fds.iter().enumerate() {
            let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
            let flags = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFL) };
            if unsafe { libc::fstat(fd.as_raw_fd(), stat.as_mut_ptr()) } != 0 {
                return Err(refused());
            }
            let stat = unsafe { stat.assume_init() };
            if stat.st_mode & libc::S_IFMT != libc::S_IFIFO
                || flags < 0
                || flags & libc::O_ACCMODE
                    != if index == 0 {
                        libc::O_WRONLY
                    } else {
                        libc::O_RDONLY
                    }
            {
                return Err(refused());
            }
            nonblocking(fd.as_raw_fd())?;
        }
        let [input, output, error] = fds;
        Ok(Self {
            input: input.into(),
            output: output.into(),
            error: error.into(),
            child: None,
            identity,
            output_eof: false,
            error_eof: false,
            reaped: false,
        })
    }
    pub fn identity(&self) -> ProcessIdentity {
        self.identity
    }
    pub fn fds(&self) -> [RawFd; 3] {
        [
            self.input.as_raw_fd(),
            self.output.as_raw_fd(),
            self.error.as_raw_fd(),
        ]
    }
    pub fn read_output(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        let n = self.output.read(bytes)?;
        if n == 0 {
            self.output_eof = true;
        }
        Ok(n)
    }
    pub fn read_error(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        let n = self.error.read(bytes)?;
        if n == 0 {
            self.error_eof = true;
        }
        Ok(n)
    }
    pub fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.input.write(bytes)
    }
    pub fn signal(&mut self, identity: ProcessIdentity, signal: CloseSignal) {
        if self.reaped
            || identity != self.identity
            || !same_process(identity, crate::running::process_start(identity.pid))
            || unsafe { libc::getpgid(identity.pid as i32) } != identity.pid as i32
        {
            return;
        }
        let sig = match signal {
            CloseSignal::Hangup => libc::SIGHUP,
            CloseSignal::Terminate => libc::SIGTERM,
            CloseSignal::Kill => libc::SIGKILL,
        };
        unsafe {
            libc::kill(-(identity.pid as i32), sig);
        }
    }
    pub fn exit(&mut self) -> Option<Option<i32>> {
        if let Some(child) = &mut self.child {
            let status = child.try_wait().ok()??;
            self.reaped = true;
            Some(status.code())
        } else {
            (self.output_eof && self.error_eof
                || !same_process(
                    self.identity,
                    crate::running::process_start(self.identity.pid),
                ))
            .then_some(None)
        }
    }
}

pub enum Program {
    Terminal(Terminal),
    Pipes(Pipes),
}
impl Program {
    pub fn spawn(request: &OpenRequest) -> io::Result<Self> {
        match request.kind {
            crate::term_daemon::records::SessionKind::Terminal => {
                Terminal::spawn(request).map(Self::Terminal)
            }
            crate::term_daemon::records::SessionKind::Lane => {
                Pipes::spawn(request).map(Self::Pipes)
            }
        }
    }
    pub fn identity(&self) -> ProcessIdentity {
        match self {
            Self::Terminal(p) => p.identity,
            Self::Pipes(p) => p.identity(),
        }
    }
    pub fn fds(&self) -> Vec<RawFd> {
        match self {
            Self::Terminal(p) => vec![p.fd()],
            Self::Pipes(p) => p.fds().to_vec(),
        }
    }
    /// `read` is standard output (or the terminal), `errors` a lane's standard error; a terminal has no second stream.
    pub fn watches(&self, read: bool, errors: bool, write: bool) -> Vec<(RawFd, bool, bool)> {
        match self {
            Self::Terminal(p) => {
                if read || write {
                    vec![(p.fd(), read, write)]
                } else {
                    vec![]
                }
            }
            Self::Pipes(p) => {
                let [input, output, error] = p.fds();
                let mut fds = vec![];
                if read && !p.output_eof {
                    fds.push((output, true, false));
                }
                if errors && !p.error_eof {
                    fds.push((error, true, false));
                }
                if write {
                    fds.push((input, false, true));
                }
                fds
            }
        }
    }
    pub fn eof(&self) -> bool {
        match self {
            Self::Terminal(p) => p.eof,
            Self::Pipes(p) => p.output_eof && p.error_eof,
        }
    }
    pub fn exit(&mut self) -> Option<Option<i32>> {
        match self {
            Self::Terminal(p) => p.exit(),
            Self::Pipes(p) => p.exit(),
        }
    }
    pub fn signal(&mut self, id: ProcessIdentity, sig: CloseSignal) {
        match self {
            Self::Terminal(p) => p.signal(id, sig),
            Self::Pipes(p) => p.signal(id, sig),
        }
    }
    pub fn resize(&self, size: crate::term_daemon::records::Size) -> io::Result<()> {
        match self {
            Self::Terminal(p) => p.resize(size),
            _ => Err(refused()),
        }
    }
    pub fn foreground(&self) -> Option<u32> {
        match self {
            Self::Terminal(p) => p.foreground(),
            _ => None,
        }
    }
}
impl Read for Program {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Terminal(p) => p.read(bytes),
            Self::Pipes(p) => p.read_output(bytes),
        }
    }
}
impl Write for Program {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        match self {
            Self::Terminal(p) => p.write(bytes),
            Self::Pipes(p) => p.write(bytes),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
