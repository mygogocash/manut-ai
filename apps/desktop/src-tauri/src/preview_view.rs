//! A preview from this machine, isolated from the app and sent to a client as raster pictures only.
//!
//! On macOS the source is WKWebView's own snapshot, reached through Tauri's with_webview and the exact selector in
//! the locked bindings. ImageIO encodes and scales its pixels in memory. Nothing here captures the screen or asks for
//! permission. Tests drive the small Snapshot boundary with a stand-in and exercise the real ImageIO encoder headlessly.

use crate::preview::Previews;
use crate::running::{Kind, Listener, PortRow, Root};
use data_encoding::BASE64URL_NOPAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowResponse, PageLoadEvent};

#[cfg(target_os = "macos")]
mod mac;
use tauri::{AppHandle, Manager, Runtime, State, Url, WebviewUrl, WebviewWindowBuilder};

/// A PNG (or TIFF) made smaller, so its longer side is at most `max_side`, and encoded as PNG, by this module's ImageIO
/// encoder: its bytes, width and height. Item 110's simulator pictures use it too (simulators.rs), so a phone's screen is
/// scaled by the same bounded code that scales a preview's, with no second encoder.
#[cfg(target_os = "macos")]
pub(crate) fn scale_png(bytes: &[u8], max_side: u32) -> Result<(Vec<u8>, u32, u32), String> {
    let raster = mac::encode(bytes, max_side)?;
    Ok((raster.bytes, raster.width, raster.height))
}

/// Encodes a live `CGImageRef` as PNG bytes through `preview_view::mac`'s single ImageIO declaration (reused by
/// `computer/capture.rs`, item 408).
#[cfg(target_os = "macos")]
pub(crate) unsafe fn encode_cgimage_png(image: *const std::ffi::c_void) -> Result<Vec<u8>, String> {
    mac::encode_cgimage_png(image)
}

/// This fixed label has no capability and is refused explicitly by the shell's caller guard.
pub const LABEL: &str = "preview-view";
const MAX_BYTES: usize = 4 * 1024 * 1024;
const WIDTH: u32 = 1100;
const HEIGHT: u32 = 760;
/// How long a page may take to finish loading before its window is closed. A dev server's first compile of a page can take
/// tens of seconds, so this is longer than the outpost's wait for an answer; a page that never loads still ends.
const LOAD_PATIENCE: Duration = Duration::from_secs(60);

/// The previews' own listeners in a look at them: a preview's only, never a terminal's or a chat's, whatever port that is on.
fn preview_listeners(rows: &[PortRow]) -> Vec<Listener> {
    rows.iter().filter(|row| row.kind == Kind::Preview).flat_map(|row| row.listeners.iter().copied()).collect()
}

/// The loopback address a socket bound to `bound` is reached at, and none for any other. A socket on a network address is
/// one the shop's network can reach, and a window must never be pointed there; a wildcard is reached at its own family's
/// loopback. This one rule decides both what a window loads and what it must still find listening, so the two never differ.
fn loopback_of(bound: IpAddr) -> Option<IpAddr> {
    match bound {
        IpAddr::V4(a) if a.is_loopback() => Some(bound),
        IpAddr::V4(a) if a.is_unspecified() => Some(Ipv4Addr::LOCALHOST.into()),
        IpAddr::V6(a) if a.is_loopback() => Some(bound),
        IpAddr::V6(a) if a.is_unspecified() => Some(Ipv6Addr::LOCALHOST.into()),
        _ => None,
    }
}

/// The address a request for `port` loads: where one of the previews' own listeners on that port is reached, written as an
/// address and never left to the name `localhost`, which can pick another program when two share a port (a preview on `::1`
/// and a program on `127.0.0.1`). A socket bound to exactly a loopback address is preferred to a wildcard, which a program
/// that binds a loopback address of its own can shadow, and IPv4 to IPv6 only to make the choice the same every time.
fn loaded_address(listeners: &[Listener], port: u16) -> Option<IpAddr> {
    if port == 0 { return None; }
    listeners.iter().filter(|l| l.port == port).filter_map(|l| {
        let to = loopback_of(l.addr)?;
        Some(((l.addr.is_unspecified(), to.is_ipv6()), to))
    }).min().map(|(_, to)| to)
}

/// Whether one of the previews' listeners is still the one `addr` and `port` reach.
fn listens_at(listeners: &[Listener], addr: IpAddr, port: u16) -> bool {
    port != 0 && listeners.iter().any(|l| l.port == port && loopback_of(l.addr) == Some(addr))
}

/// Whether the previews hold a socket on exactly `addr` and `port`, rather than reach it by a wildcard alone.
fn exact_at(own: &[Listener], addr: IpAddr, port: u16) -> bool {
    own.iter().any(|l| l.port == port && l.addr == addr)
}

/// Whether a connection to `addr` and `port` reaches the previews' own sockets and no other program's that a read can see
/// (item 108m), from `own`, the previews' own sockets, and `all`, every socket listening on `port` that the read of every
/// listener found, read after them.
///
/// A connection is taken by a socket on exactly its address before one on the wildcard. So a program on exactly `addr`
/// takes every connection from a preview that listens on the wildcard (as Next.js and Express listen on `::`): on macOS a
/// program run by the same user may bind it beside the wildcard with SO_REUSEADDR, which Node sets on every server, and
/// every look would still find the preview listening. A program on the same wildcard, or on the same exact address, shares
/// them, when both sockets set SO_REUSEPORT. A wildcard is never chosen before a preview's own socket on exactly `addr`,
/// so another program's takes nothing from that one. A socket is the previews' own only when their own read found that
/// very socket, by the kernel's name for it, at that address and port; and the read of everyone must still find one of
/// theirs there, since a preview's socket that is gone from it answers nothing. On macOS that read sees only sockets in a
/// descriptor table, so a socket on exactly `addr` held anywhere else is the probe's to find (`taken_at`).
fn alone_at(own: &[Listener], all: &[Listener], addr: IpAddr, port: u16) -> bool {
    let exact = exact_at(own, addr, port);
    let mut reaching = all.iter().filter(|s| s.port == port && loopback_of(s.addr) == Some(addr) && (s.addr == addr || !exact)).peekable();
    reaching.peek().is_some() && reaching.all(|s| own.contains(s))
}

/// Whether a socket is bound to exactly `addr` and `port` on this machine, whoever holds it and however (item 108m), as the
/// kernel answers a bind there. On macOS the read of every listener sees only the sockets in a descriptor table of a process
/// this user runs, and a program of this user's can keep a socket out of every one and still take connections with it: as a
/// Mach fileport (`fileport_makeport`, then a close), inside an SCM_RIGHTS message nobody has received, or handed to a
/// setuid program it started. A bind reaches all of them: macOS lets a socket with SO_REUSEADDR, and without SO_REUSEPORT,
/// bind beside a wildcard on its port, and refuses it (EADDRINUSE) while any socket of any user sits on exactly that address
/// and port (XNU's `in_pcbbind` and `in6_pcbbind`, whose last lookup is of the exact address alone). So the probe binds one
/// there, never listens on it and closes it at once: it takes no connection, though one that begins in the microseconds it
/// is bound finds it and is held up until its first resend. Any failure but EADDRINUSE is an `Err`, which the gate takes as a
/// refusal. Only one probe binds at a time (`PROBING`): two at once would each find the other and refuse a preview that
/// nobody shadows. And it binds only a socket this process alone holds (`lone_socket`): a bound socket that does not listen
/// takes every new connection to its address from the preview's wildcard and drops it, so a copy left with a program this
/// app started would cut the preview off at that address for as long as the program ran.
#[cfg(target_os = "macos")]
fn bound_at(addr: IpAddr, port: u16) -> Result<bool, String> {
    use std::os::fd::AsRawFd;
    let _alone = PROBING.lock().unwrap_or_else(|e| e.into_inner());
    let socket = lone_socket(if addr.is_ipv4() { libc::AF_INET } else { libc::AF_INET6 })?;
    let one: libc::c_int = 1;
    let size = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
    if unsafe { libc::setsockopt(socket.as_raw_fd(), libc::SOL_SOCKET, libc::SO_REUSEADDR, (&one as *const libc::c_int).cast(), size) } != 0 {
        return Err(format!("the probe could not be set up ({})", std::io::Error::last_os_error()));
    }
    if bind_to(socket.as_raw_fd(), addr, port) == 0 {
        return Ok(false);
    }
    match std::io::Error::last_os_error() {
        e if e.raw_os_error() == Some(libc::EADDRINUSE) => Ok(true),
        e => Err(format!("the probe could not bind ({e})")),
    }
}

/// The one probe that may bind at a time (`bound_at`).
#[cfg(target_os = "macos")]
static PROBING: Mutex<()> = Mutex::new(());

/// `FD_CLOFORK` (sys/fcntl.h), which the libc crate does not carry: a descriptor with it is left out of every process
/// made from this one, by `fork` and by `posix_spawn` alike.
#[cfg(target_os = "macos")]
const FD_CLOFORK: libc::c_int = 2;

/// How many sockets `lone_socket` makes before it gives up. A socket is shared only when a program started in the
/// microseconds between its making and its flags, so eight in a row means something else is wrong.
#[cfg(target_os = "macos")]
const LONE_TRIES: usize = 8;

/// A new TCP socket in `family` that this process alone holds and no process can come to hold. macOS cannot make a socket
/// close-on-exec as it makes it, so a program started at that moment holds it from then on: the socket is made
/// close-on-exec and close-on-fork, after which no process started from this one gets it, and then it is used only if it
/// has no other holder (`running::socket_shared`). One that does is closed unbound, which leaves the other holder a
/// socket bound to nothing, and another is made. A system that drops `FD_CLOFORK` (the one on CI's runner takes the flag
/// and keeps only close-on-exec) leaves a moment more: a program started while the probe's socket is open holds it until
/// it runs its own program, about a millisecond, so a connection that begins then waits for its resend.
#[cfg(target_os = "macos")]
fn lone_socket(family: libc::c_int) -> Result<std::os::fd::OwnedFd, String> {
    lone_socket_with(family, |_| {})
}

/// `lone_socket`, with `made` called on each socket as soon as it is made, before its flags: where a test stands in for a
/// program started at that moment.
#[cfg(target_os = "macos")]
fn lone_socket_with(family: libc::c_int, mut made: impl FnMut(std::os::fd::RawFd)) -> Result<std::os::fd::OwnedFd, String> {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    for _ in 0..LONE_TRIES {
        let raw = unsafe { libc::socket(family, libc::SOCK_STREAM, 0) };
        if raw < 0 {
            return Err(format!("no socket for the probe ({})", std::io::Error::last_os_error()));
        }
        // SAFETY: socket(2) just returned this descriptor and nothing else in this process owns it; dropping `socket`
        // closes it.
        let socket = unsafe { OwnedFd::from_raw_fd(raw) };
        made(socket.as_raw_fd());
        if unsafe { libc::fcntl(socket.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC | FD_CLOFORK) } != 0 {
            return Err(format!("the probe's socket could not be kept to this process ({})", std::io::Error::last_os_error()));
        }
        if !crate::running::socket_shared(socket.as_raw_fd())? {
            return Ok(socket);
        }
    }
    Err("every socket made for the probe had another holder".into())
}

/// `bind(2)` of `fd` to `addr` and `port`, answered as the call answers: 0, or -1 with `errno` set.
#[cfg(target_os = "macos")]
fn bind_to(fd: libc::c_int, addr: IpAddr, port: u16) -> libc::c_int {
    // SAFETY: each address is a whole, zeroed structure of the size passed with it, and lives for the call.
    unsafe {
        match addr {
            IpAddr::V4(a) => {
                let mut to: libc::sockaddr_in = std::mem::zeroed();
                to.sin_len = std::mem::size_of::<libc::sockaddr_in>() as u8;
                to.sin_family = libc::AF_INET as libc::sa_family_t;
                to.sin_port = port.to_be();
                to.sin_addr.s_addr = u32::from(a).to_be();
                libc::bind(fd, (&to as *const libc::sockaddr_in).cast(), std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t)
            }
            IpAddr::V6(a) => {
                let mut to: libc::sockaddr_in6 = std::mem::zeroed();
                to.sin6_len = std::mem::size_of::<libc::sockaddr_in6>() as u8;
                to.sin6_family = libc::AF_INET6 as libc::sa_family_t;
                to.sin6_port = port.to_be();
                to.sin6_addr.s6_addr = a.octets();
                libc::bind(fd, (&to as *const libc::sockaddr_in6).cast(), std::mem::size_of::<libc::sockaddr_in6>() as libc::socklen_t)
            }
        }
    }
}

/// The probe the gate asks where the previews reach the loaded address by a wildcard alone: on macOS the bind of
/// `bound_at`. Linux needs none. Its read of every listener is the kernel's own table of every socket however it is held, and
/// Linux refuses a bind of an exact address beside a listening wildcard on its port, whoever asks, unless both sockets set
/// SO_REUSEPORT, which that table shows. `None` is a probe that failed.
fn taken_at(addr: IpAddr, port: u16) -> Option<bool> {
    #[cfg(target_os = "macos")]
    return bound_at(addr, port).ok();
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (addr, port);
        Some(false)
    }
}

/// The previews this shell started, as the roots whose process trees are looked at for listeners. Only previews are offered:
/// a terminal's or a chat's program never is, whatever port it listens on.
fn preview_roots(started: Vec<(u32, u32, std::path::PathBuf, Option<u64>)>) -> Vec<Root> {
    started.into_iter().map(|(session, pid, folder, started)| Root { kind: Kind::Preview, session, pid, folder, started }).collect()
}

fn ports(previews: &Previews) -> Result<Vec<PortRow>, String> {
    crate::running::lane_ports(&crate::user_home()?, &preview_roots(previews.roots()))
}

/// What a look at the previews found, as their listeners. A look that failed (no home folder, no reader for the process
/// table) finds none and never some, so a shell that cannot see its previews opens nothing.
fn listeners_from(rows: Result<Vec<PortRow>, String>) -> Option<Vec<Listener>> {
    rows.ok().map(|rows| preview_listeners(&rows))
}

/// Where this machine's own previews listen, and every other program on a port, asked afresh each time since a preview can
/// end, and another program start, at any moment. The shell's `Previews` answers it in the app; the tests give lists of
/// their own, so the gates built on it are tested without starting a process. `None` is a look that failed, which never
/// says yes. The reads walk processes, so they are asked only off the main thread (`Standing` says why).
trait PreviewPorts: Send + Sync {
    fn listening(&self) -> Option<Vec<Listener>>;
    /// Every socket listening on `port` that the read of every listener finds (`running::listening_on`): on Linux every one
    /// on the machine, and on macOS every one in a descriptor table of a process this user runs. It is asked after
    /// `listening`, so that a socket bound between the two reads is found by the second, and only for a port one of the
    /// previews listens on.
    fn everyone(&self, port: u16) -> Option<Vec<Listener>>;
    /// Whether a socket is bound to exactly `addr` and `port`, however it is held (`taken_at`). It is asked after
    /// `listening`, and only where the previews reach `addr` by a wildcard alone, since a preview's own socket on exactly
    /// `addr` makes the answer yes.
    fn taken(&self, addr: IpAddr, port: u16) -> Option<bool>;
    /// The address a window for `port` loads, when one of the previews listens there and no other program does.
    fn address(&self, port: u16) -> Option<IpAddr> {
        let own = self.listening()?;
        let addr = loaded_address(&own, port)?;
        self.alone(&own, addr, port).then_some(addr)
    }
    /// Whether a preview still listens where `addr` and `port` reach, and no other program does.
    fn owns(&self, addr: IpAddr, port: u16) -> bool {
        let Some(own) = self.listening() else { return false };
        listens_at(&own, addr, port) && self.alone(&own, addr, port)
    }
    /// Whether a connection to `addr` and `port` reaches the previews' own sockets, `own`, and no other program's, by both
    /// reads: where the previews reach `addr` by a wildcard alone, the probe finds no socket on exactly `addr` however it
    /// is held, and the read of every listener finds none it can see that would take or share the connections (`alone_at`).
    /// The probe is asked first, since it costs one bind where the read walks every process.
    fn alone(&self, own: &[Listener], addr: IpAddr, port: u16) -> bool {
        (exact_at(own, addr, port) || self.taken(addr, port) == Some(false)) && self.everyone(port).is_some_and(|all| alone_at(own, &all, addr, port))
    }
}
impl PreviewPorts for Previews {
    fn listening(&self) -> Option<Vec<Listener>> {
        listeners_from(ports(self))
    }
    fn everyone(&self, port: u16) -> Option<Vec<Listener>> {
        crate::running::listening_on(port).ok()
    }
    fn taken(&self, addr: IpAddr, port: u16) -> Option<bool> {
        taken_at(addr, port)
    }
}

fn origin(addr: IpAddr, port: u16) -> Url {
    // A request supplies only a number, never an address, hostname, path, query or credentials: the shell reads the address
    // off the preview's own socket, so which program answers does not depend on how a name resolves.
    Url::parse(&format!("http://{}/", SocketAddr::new(addr, port))).expect("a loopback address and a port make a URL")
}

fn navigation_allowed(url: &Url, expected: &Url) -> bool {
    url.scheme() == "http" && url.origin() == expected.origin() && url.username().is_empty() && url.password().is_none()
}

/// The window's navigation hook: the exact preview origin, and only while that preview still owns its port, so a preview
/// that ended cannot leave a window that follows whatever else starts on the number.
fn navigation_ok(url: &Url, expected: &Url, still_owned: impl FnOnce() -> bool) -> bool {
    navigation_allowed(url, expected) && still_owned()
}

fn page_ready(loaded: bool, current: Option<&Url>, expected: &Url) -> Result<bool, ()> {
    if current.is_some_and(|url| navigation_allowed(url, expected)) { return Ok(loaded); }
    if !loaded && current.is_none_or(|url| url.as_str() == "about:blank") { return Ok(false); }
    Err(())
}

/// How old the newest look at a window's preview may be for the navigation hook to go on believing it.
const STANDING_MAX_AGE: Duration = Duration::from_secs(5);

/// What the newest look at a view's preview found, and when it was made. WebKit calls the navigation hook on the main
/// thread, where a walk of the preview's processes (a table read for each of up to four hundred of them), and the read of
/// every listener on the machine after it, would stall the whole app, so the hook never walks: it asks this, which every
/// look the commands make writes. The commands run off the main
/// thread and look at every picture, control and input, about once a second while anyone watches. A look older than
/// `STANDING_MAX_AGE`, or none yet, is not believed, so a window that nobody looks at any more follows nothing.
struct Standing(Mutex<Option<(Instant, bool)>>);
impl Standing {
    fn new() -> Self { Self(Mutex::new(None)) }
    /// A look just made found the preview listening at the window's address (`true`) or not.
    fn record(&self, owned: bool) { self.record_at(owned, Instant::now()); }
    fn record_at(&self, owned: bool, at: Instant) { *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((at, owned)); }
    /// Whether the newest look found the preview there, and is not older than `STANDING_MAX_AGE` at `now`.
    fn holds(&self, now: Instant) -> bool {
        matches!(*self.0.lock().unwrap_or_else(|e| e.into_inner()), Some((at, true)) if now.saturating_duration_since(at) <= STANDING_MAX_AGE)
    }
}

/// The hook the window asks before every navigation, its own and its frames': `navigation_ok` for this preview's exact
/// origin, and for the newest look at whether the preview still listens there (`Standing`), never a look of its own.
fn navigation_hook(expected: Url, standing: Arc<Standing>) -> impl Fn(&Url) -> bool + Send + 'static {
    move |url| navigation_ok(url, &expected, || standing.holds(Instant::now()))
}

/// What the window's page-load hook records: a page counts as loaded only once it has finished on the exact origin, and the
/// wait for it starts again with each load that begins.
fn page_loaded(ready: &AtomicBool, waiting_since: &Mutex<Instant>, event: PageLoadEvent, url: &Url, expected: &Url) {
    if event == PageLoadEvent::Started { *waiting_since.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now(); }
    ready.store(event == PageLoadEvent::Finished && navigation_allowed(url, expected), Ordering::Release);
}

/// What a look at the window finds.
#[derive(Debug, PartialEq, Eq)]
enum Look { Loading, Ready, Gone }

/// The one place that decides whether the window may stay. It goes when its preview no longer owns the port, when it
/// has left the exact origin (a blank first address is not leaving), or when its page has not loaded in time.
fn look(owned: bool, loaded: bool, waited_too_long: bool, address: Option<&Url>, expected: &Url) -> Look {
    if !owned { return Look::Gone; }
    match page_ready(loaded, address, expected) {
        Ok(true) => Look::Ready,
        Ok(false) if !waited_too_long => Look::Loading,
        _ => Look::Gone,
    }
}

fn deliver_if_held(held: bool, cancelled: bool, deliver: impl FnOnce() -> Result<(), String>) -> Result<bool, String> {
    if cancelled || !held { return Ok(false); }
    deliver()?;
    Ok(true)
}

/// What the window's own thread does with queued input, from the state it finds there and not the state its sender saw:
/// only a view still in the slot, with Take control held and its page loaded, and whose sender has not given up, gets it.
/// `send` is told the exact origin the page must still be on.
fn deliver(live: Option<&Live>, id: &str, abandoned: bool, send: impl FnOnce(&Url) -> Result<(), String>) -> Result<bool, String> {
    let view = live.filter(|v| v.id == id).ok_or("no_view")?;
    deliver_if_held(view.held, abandoned || !view.ready.load(Ordering::Acquire), || send(&origin(view.addr, view.port)))
}

/// Take control on or off. It arms only a loaded page, and only after `show` has put the title that says someone is in
/// control on the window, so input is never accepted by a window that does not show it. Release never waits for either.
fn set_control(live: Option<&mut Live>, id: &str, held: bool, loaded: bool, show: impl FnOnce(&str) -> Result<(), String>) -> Result<(), String> {
    let view = live.filter(|v| v.id == id).ok_or("no_view")?;
    if held && !loaded { return Err("loading".into()); }
    view.held = false;
    show(if held { &view.control_title } else { &view.title }).map_err(|_| "no_view".to_string())?;
    view.held = held;
    Ok(())
}

/// No source accepts a screen, desktop or application id. An implementation takes only this preview's webview label.
trait Snapshot: Send + Sync {
    fn take(&self, label: &str) -> Result<Raster, String>;
    fn scale(&self, raster: Raster, width: u32, height: u32) -> Result<Raster, String>;
}

#[cfg(target_os = "macos")]
struct NativeSnapshot { app: AppHandle }
#[cfg(target_os = "macos")]
impl Snapshot for NativeSnapshot {
    fn take(&self, label: &str) -> Result<Raster, String> {
        let window = self.app.get_webview_window(label).ok_or("no_view".to_string())?;
        let (tx, rx) = mpsc::channel();
        // SAFETY: Tauri supplies this WKWebView on the main thread and keeps it alive for the call.
        window.with_webview(move |view| unsafe { mac::snapshot(view.inner(), tx) }).map_err(|_| "no_picture")?;
        let bytes = rx.recv_timeout(Duration::from_secs(5)).map_err(|_| "snapshot_timeout")??;
        mac::encode(&bytes, 4096)
    }
    fn scale(&self, raster: Raster, width: u32, height: u32) -> Result<Raster, String> {
        // One pixel of margin accounts for aspect-ratio rounding at the shorter side of an odd-sized image.
        mac::encode(&raster.bytes, width.max(height).saturating_sub(1).max(1))
    }
}

struct UnavailableSnapshot;
impl Snapshot for UnavailableSnapshot {
    fn take(&self, _: &str) -> Result<Raster, String> { Err("snapshot_unavailable".into()) }
    fn scale(&self, _: Raster, _: u32, _: u32) -> Result<Raster, String> { Err("snapshot_unavailable".into()) }
}

struct Raster { mime: &'static str, bytes: Vec<u8>, width: u32, height: u32 }

fn raster_valid(r: &Raster) -> bool {
    if r.width == 0 || r.height == 0 || r.width > 32768 || r.height > 32768 { return false; }
    match r.mime {
        "image/png" => r.bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => r.bytes.starts_with(b"\xff\xd8\xff") && r.bytes.ends_with(b"\xff\xd9"),
        "image/webp" => r.bytes.len() >= 12 && &r.bytes[..4] == b"RIFF" && &r.bytes[8..12] == b"WEBP",
        _ => false,
    }
}

fn fit(snapshot: &dyn Snapshot, mut raster: Raster) -> Result<Raster, String> {
    if !raster_valid(&raster) { return Err("bad_picture".into()); }
    // A producer that does not shrink cannot make this loop unbounded or allow an oversized picture through.
    for _ in 0..16 {
        if raster.bytes.len() <= MAX_BYTES && raster.width <= 4096 && raster.height <= 4096 { return Ok(raster); }
        let (width, height) = ((raster.width / 2).max(1), (raster.height / 2).max(1));
        if width == raster.width && height == raster.height { break; }
        let scaled = snapshot.scale(raster, width, height)?;
        if !raster_valid(&scaled) || scaled.width > width || scaled.height > height { return Err("bad_picture".into()); }
        raster = scaled;
    }
    Err("picture_too_large".into())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture { mime: &'static str, data: String, width: u32, height: u32 }

#[derive(Default)]
struct Frames { attempted: Option<u64>, inflight: bool, digest: Option<[u8; 32]> }
impl Frames {
    fn due(&mut self, now: u64) -> bool {
        if self.inflight || self.attempted.is_some_and(|last| now.saturating_sub(last) < 1000) { return false; }
        self.attempted = Some(now); self.inflight = true;
        true
    }
    fn finish(&mut self, now: u64) { self.attempted = Some(now); self.inflight = false; }
    fn changed(&mut self, raster: Raster) -> Option<Picture> {
        let mut hash = Sha256::new();
        hash.update(raster.mime.as_bytes()); hash.update(raster.width.to_le_bytes()); hash.update(raster.height.to_le_bytes()); hash.update(&raster.bytes);
        let digest: [u8; 32] = hash.finalize().into();
        if self.digest == Some(digest) { return None; }
        self.digest = Some(digest);
        Some(Picture { mime: raster.mime, data: BASE64URL_NOPAD.encode(&raster.bytes), width: raster.width, height: raster.height })
    }
}

/// `addr` and `port` are the exact socket of the preview this view was opened on, read off the preview's own listener when it
/// opened and never changed: the window loads it, navigation is held to it, and every look finds it still listening.
struct Live { id: String, port: u16, addr: IpAddr, title: String, control_title: String, held: bool, frames: Frames, ready: Arc<AtomicBool>, waiting_since: Arc<Mutex<Instant>>, standing: Arc<Standing> }

pub struct Views {
    next: AtomicU64,
    born: Instant,
    live: Mutex<Option<Live>>,
    snapshot: Box<dyn Snapshot>,
}
impl Default for Views {
    fn default() -> Self {
        Self { next: AtomicU64::new(1), born: Instant::now(), live: Mutex::new(None), snapshot: Box::new(UnavailableSnapshot) }
    }
}

#[derive(Debug, Serialize)]
pub struct Opened { view: String, width: u32, height: u32 }

impl Views {
    pub fn new(app: AppHandle) -> Self {
        #[cfg(target_os = "macos")]
        let views = {
            let mut views = Self::default();
            views.snapshot = Box::new(NativeSnapshot { app });
            views
        };
        #[cfg(not(target_os = "macos"))]
        let views = {
            let _ = app;
            Self::default()
        };
        views
    }

    /// The opening boundary runs before a window is built. Only a live listener owned by a preview can reserve its slot, and the
    /// slot keeps the exact address that listener is reached at.
    fn prepare(&self, previews: &dyn PreviewPorts, port: u16, title: String, control_title: String) -> Result<String, String> {
        // Busy is asked first because it costs nothing: the look below reads the process table, and one for an opening that
        // is refused anyway is wasted, again for each time a client asks while the window is open. It is asked once more when
        // the slot is taken, since another opening can get in while this one looks.
        if self.live.lock().unwrap_or_else(|e| e.into_inner()).is_some() { return Err("busy".into()); }
        let Some(addr) = previews.address(port) else { return Err("no_preview".into()); };
        if [&title, &control_title].iter().any(|s| s.trim().is_empty() || s.chars().count() > 160 || s.chars().any(char::is_control)) {
            return Err("malformed".into());
        }
        let id = format!("preview-{}", self.next.fetch_add(1, Ordering::Relaxed));
        {
            let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            if live.is_some() { return Err("busy".into()); }
            // The look above found the preview there, which is the first thing the window's navigation hook believes.
            let standing = Arc::new(Standing::new());
            standing.record(true);
            *live = Some(Live { id: id.clone(), port, addr, title: title.clone(), control_title, held: false, frames: Frames::default(), ready: Arc::new(AtomicBool::new(false)), waiting_since: Arc::new(Mutex::new(Instant::now())), standing });
        }
        Ok(id)
    }

    fn open<R: Runtime>(&self, app: &AppHandle<R>, previews: &Arc<dyn PreviewPorts>, port: u16, title: String, control_title: String) -> Result<Opened, String> {
        let id = self.prepare(previews.as_ref(), port, title.clone(), control_title)?;
        let (ready, waiting_since, addr, standing) = {
            let live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let view = live.as_ref().filter(|v| v.id == id).ok_or("no_view")?;
            (view.ready.clone(), view.waiting_since.clone(), view.addr, view.standing.clone())
        };
        let expected = origin(addr, port);
        let load_origin = expected.clone();
        let target = expected.clone();
        // This window has no download hook, and must not get one. wry 0.57.1 (`wkwebview/navigation.rs`) answers a download
        // action by whether a hook exists: with one it says Download whatever the hook will answer, and never asks the
        // navigation hook, so a page's `<a download href="http://192.168.1.1/">`, or a Take control click on one, would make
        // WebKit request an address outside the origin gate. With none it says Cancel before any request is made, and
        // installs no download delegate, so no code here or in wry picks a place on this machine's disk for a file. A test
        // reads this file for it.
        let result = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(target))
            .title(title).inner_size(WIDTH as f64, HEIGHT as f64).max_inner_size(2048.0, 1536.0).focused(false).visible(true)
            .incognito(true).devtools(false)
            .on_navigation(navigation_hook(expected, standing.clone()))
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_page_load(move |_, payload| page_loaded(&ready, &waiting_since, payload.event(), payload.url(), &load_origin))
            .build();
        // The look after the window was built is the newest one the window's first navigations will be held to.
        let owned = previews.owns(addr, port);
        standing.record(owned);
        if result.is_err() || !owned {
            let _ = self.close(app, &id);
            return Err("no_preview".into());
        }
        Ok(Opened { view: id, width: WIDTH, height: HEIGHT })
    }

    /// Whether the page is loaded and showing, and an error when the window has to go: the preview ended, the page left its
    /// origin, or it did not load in time. A window that has to go is closed here, before the caller hears of it.
    fn check<R: Runtime>(&self, app: &AppHandle<R>, previews: &dyn PreviewPorts, id: &str) -> Result<bool, String> {
        let (port, addr, ready, waited_too_long, standing) = {
            let live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let view = live.as_ref().filter(|v| v.id == id).ok_or("no_view")?;
            let waited = view.waiting_since.lock().unwrap_or_else(|e| e.into_inner()).elapsed() > LOAD_PATIENCE;
            (view.port, view.addr, view.ready.load(Ordering::Acquire), waited, view.standing.clone())
        };
        let window = app.get_webview_window(LABEL).ok_or("no_view")?;
        let address = window.url().ok();
        // This look walks the process table, on the thread the command runs on and never the main one; what it finds is what
        // the window's navigation hook believes until the next look.
        let owned = previews.owns(addr, port);
        standing.record(owned);
        match look(owned, ready, waited_too_long, address.as_ref(), &origin(addr, port)) {
            Look::Ready => Ok(true),
            Look::Loading => Ok(false),
            Look::Gone => { let _ = self.close(app, id); Err("no_preview".into()) }
        }
    }

    fn picture<R: Runtime>(&self, app: &AppHandle<R>, previews: &dyn PreviewPorts, id: &str) -> Result<Option<Picture>, String> {
        if !self.check(app, previews, id)? { return Ok(None); }
        self.capture(id, || self.born.elapsed().as_millis() as u64, || self.check(app, previews, id))
    }

    /// One picture step for a page known to be loaded: paced, taken, bounded, and sent only when it changed. `recheck` asks
    /// again whether the preview still stands, since the client can leave or the preview can end while the native producer
    /// is answering.
    fn capture(&self, id: &str, now: impl Fn() -> u64, recheck: impl Fn() -> Result<bool, String>) -> Result<Option<Picture>, String> {
        {
            let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let view = live.as_mut().filter(|v| v.id == id).ok_or("no_view")?;
            if !view.frames.due(now()) { return Ok(None); }
        }
        let produced = self.snapshot.take(LABEL).and_then(|raster| fit(self.snapshot.as_ref(), raster));
        {
            let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let view = live.as_mut().filter(|v| v.id == id).ok_or("no_view")?;
            // Time is counted from completion too, so a slow producer cannot cause two deliveries less than a second apart.
            view.frames.finish(now());
        }
        let raster = produced?;
        if !recheck()? { return Ok(None); }
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        let view = live.as_mut().filter(|v| v.id == id).ok_or("no_view")?;
        Ok(view.frames.changed(raster))
    }

    fn control<R: Runtime>(&self, app: &AppHandle<R>, previews: &dyn PreviewPorts, id: &str, held: bool) -> Result<(), String> {
        let loaded = self.check(app, previews, id)?;
        let window = app.get_webview_window(LABEL).ok_or("no_view")?;
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        set_control(live.as_mut(), id, held, loaded, |title| window.set_title(title).map_err(|e| e.to_string()))
    }

    fn input<R: Runtime>(self: &Arc<Self>, app: &AppHandle<R>, previews: &dyn PreviewPorts, id: &str, input: Input) -> Result<bool, String> {
        input.validate()?;
        if !self.check(app, previews, id)? { return Err("loading".into()); }
        let source = input.script()?;
        let views = self.clone(); let app_on_main = app.clone(); let id = id.to_owned();
        let cancelled = Arc::new(AtomicBool::new(false)); let queued_cancelled = cancelled.clone();
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            let live = views.live.lock().unwrap_or_else(|e| e.into_inner());
            // Recheck on the main thread immediately before eval, so release also drops input already in its queue.
            // tauri-runtime-wry's send_user_message executes inline when already on this thread.
            let result = deliver(live.as_ref(), &id, queued_cancelled.load(Ordering::Acquire), |expected| {
                let window = app_on_main.get_webview_window(LABEL).ok_or("no_view".to_string())?;
                if !window.url().is_ok_and(|url| navigation_allowed(&url, expected)) { return Err("no_preview".into()); }
                window.eval(source).map_err(|_| "no_view".to_string())
            });
            let _ = tx.send(result);
        }).map_err(|_| "no_view")?;
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(result) => result,
            Err(_) => { cancelled.store(true, Ordering::Release); Err("no_view".into()) }
        }
    }

    fn close<R: Runtime>(&self, app: &AppHandle<R>, id: &str) -> Result<(), String> {
        let held = |live: &Option<Live>| live.as_ref().is_some_and(|v| v.id == id);
        if !held(&self.live.lock().unwrap_or_else(|e| e.into_inner())) { return Err("no_view".into()); }
        let window = app.get_webview_window(LABEL);
        // No lock is held while Tauri is asked to destroy the window: its event arrives on the main thread and takes this lock.
        let sent = window.as_ref().is_some_and(|w| w.destroy().is_ok());
        if slot_free_now(window.is_some(), sent) {
            let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            // Only this view's own slot: a later opening may have reserved it already.
            if held(&live) { *live = None; }
        }
        if window.is_some() && !sent { return Err("no_view".into()); }
        Ok(())
    }

    /// Every window and slot there is, whoever opened it: the app ending, or a page that loaded again and so lost the names of
    /// its views with the rest of its memory. A window nobody can name any more would keep this machine busy for good. The
    /// slot goes with its window, as in `close`.
    fn close_all<R: Runtime>(&self, app: &AppHandle<R>) {
        let window = app.get_webview_window(LABEL);
        let sent = window.as_ref().is_some_and(|w| w.destroy().is_ok());
        if slot_free_now(window.is_some(), sent) {
            *self.live.lock().unwrap_or_else(|e| e.into_inner()) = None;
        }
    }
}

/// Tauri destroys a window asynchronously, and `window_event` frees the slot when the window's own `Destroyed` event
/// arrives. Freeing it here as well would let a new opening, which can reserve the slot a moment after a close, lose it
/// to the old window's late event and leave a window nobody can close. So the slot is freed here only when there is no
/// window to wait for, or the window could not be destroyed.
fn slot_free_now(window_exists: bool, destroy_sent: bool) -> bool {
    !window_exists || !destroy_sent
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Input { Click { x: f64, y: f64 }, Text { text: String } }
impl Input {
    fn validate(&self) -> Result<(), String> {
        let ok = match self {
            Input::Click { x, y } => x.is_finite() && y.is_finite() && (0.0..1.0).contains(x) && (0.0..1.0).contains(y),
            Input::Text { text } => !text.is_empty() && text.len() <= 4096,
        };
        if ok { Ok(()) } else { Err("malformed".into()) }
    }
    fn script(&self) -> Result<String, String> {
        let input = serde_json::to_string(self).map_err(|_| "malformed")?;
        // Values are JSON, never source supplied by the client. Every event stays inside this one preview webview.
        Ok(format!(r#"(()=>{{const p={input};if(p.kind==='click'){{const e=document.elementFromPoint(p.x*innerWidth,p.y*innerHeight);if(e){{e.focus();e.click();}}}}else{{const e=document.activeElement;if(e instanceof HTMLInputElement||e instanceof HTMLTextAreaElement){{if(typeof e.selectionStart==='number'){{e.setRangeText(p.text,e.selectionStart,e.selectionEnd,'end');}}else{{const proto=e instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(e,e.value+p.text);}}e.dispatchEvent(new Event('input',{{bubbles:true}}));}}else if(e?.isContentEditable){{document.execCommand('insertText',false,p.text);}}}}}})()"#))
    }
}

/// Closing the preview by hand releases its slot. The main window's end also destroys the isolated preview window.
pub fn window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if !matches!(event, tauri::WindowEvent::Destroyed) { return; }
    let Some(views) = window.try_state::<Arc<Views>>() else { return; };
    if window.label() == LABEL {
        *views.live.lock().unwrap_or_else(|e| e.into_inner()) = None;
    } else if window.label() == "main" {
        shutdown(window.app_handle());
    }
}

pub fn shutdown(app: &AppHandle) {
    if let Some(views) = app.try_state::<Arc<Views>>() { views.close_all(app); }
}

/// The page runs this as it loads, beside `session_close_all` and `preview_close_all` (`TauriHost.reset`): the views it had
/// opened are gone from its memory, and their windows must not outlive it.
#[tauri::command]
pub async fn preview_view_close_all(app: AppHandle) -> Result<(), String> {
    shutdown(&app);
    Ok(())
}

#[tauri::command]
pub async fn preview_view_open(app: AppHandle, views: State<'_, Arc<Views>>, shell: State<'_, crate::Shell>, port: u16, title: String, control_title: String) -> Result<Opened, String> {
    let views = views.inner().clone(); let previews: Arc<dyn PreviewPorts> = shell.previews.clone();
    tauri::async_runtime::spawn_blocking(move || views.open(&app, &previews, port, title, control_title)).await.map_err(|_| "no_view")?
}
#[tauri::command]
pub async fn preview_view_picture(app: AppHandle, views: State<'_, Arc<Views>>, shell: State<'_, crate::Shell>, view: String) -> Result<Option<Picture>, String> {
    let views = views.inner().clone(); let previews = shell.previews.clone();
    tauri::async_runtime::spawn_blocking(move || views.picture(&app, previews.as_ref(), &view)).await.map_err(|_| "no_view")?
}
#[tauri::command]
pub async fn preview_view_control(app: AppHandle, views: State<'_, Arc<Views>>, shell: State<'_, crate::Shell>, view: String, held: bool) -> Result<(), String> {
    let views = views.inner().clone(); let previews = shell.previews.clone();
    tauri::async_runtime::spawn_blocking(move || views.control(&app, previews.as_ref(), &view, held)).await.map_err(|_| "no_view")?
}
#[tauri::command]
pub async fn preview_view_input(app: AppHandle, views: State<'_, Arc<Views>>, shell: State<'_, crate::Shell>, view: String, input: Input) -> Result<bool, String> {
    let views = views.inner().clone(); let previews = shell.previews.clone();
    tauri::async_runtime::spawn_blocking(move || views.input(&app, previews.as_ref(), &view, input)).await.map_err(|_| "no_view")?
}
#[tauri::command]
pub async fn preview_view_close(app: AppHandle, views: State<'_, Arc<Views>>, view: String) -> Result<(), String> {
    let views = views.inner().clone();
    tauri::async_runtime::spawn_blocking(move || views.close(&app, &view)).await.map_err(|_| "no_view")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    /// The IPv4 loopback, where most test previews listen; `lo(port)` is the origin a window for one there is held to.
    const LO: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);
    fn lo(port: u16) -> Url { origin(LO, port) }
    /// The kernel's names for the sockets in these tests: a preview's, and another program's. A socket is its address, port
    /// and name together, so two of a preview's on different addresses may share one here.
    const OURS: u64 = 1;
    const THEIRS: u64 = 2;
    fn on(addr: &str, port: u16) -> Listener { Listener { addr: addr.parse().unwrap(), port, socket: OURS } }
    fn theirs(addr: &str, port: u16) -> Listener { Listener { addr: addr.parse().unwrap(), port, socket: THEIRS } }
    fn row(kind: Kind, ports: Vec<u16>) -> PortRow {
        let listeners = ports.iter().map(|&port| Listener { addr: LO, port, socket: OURS }).collect();
        PortRow { kind, session: 1, folder: String::new(), ports, listeners, config: None, url: None }
    }
    /// A row whose sockets are at the exact addresses a test names.
    fn row_at(kind: Kind, sockets: &[(&str, u16)]) -> PortRow {
        PortRow { listeners: sockets.iter().map(|(addr, port)| on(addr, *port)).collect(), ..row(kind, sockets.iter().map(|(_, port)| *port).collect()) }
    }
    fn png(size: usize) -> Raster {
        let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec(); bytes.resize(size.max(8), 0);
        Raster { mime: "image/png", bytes, width: 2200, height: 1520 }
    }
    struct StandIn { scales: AtomicUsize }
    impl Snapshot for StandIn {
        fn take(&self, label: &str) -> Result<Raster, String> { assert_eq!(label, LABEL); Ok(png(32)) }
        fn scale(&self, raster: Raster, width: u32, height: u32) -> Result<Raster, String> {
            self.scales.fetch_add(1, Ordering::Relaxed);
            let mut next = png(raster.bytes.len() / 4); next.width = width; next.height = height; Ok(next)
        }
    }

    #[test]
    fn refuses_a_port_this_machines_previews_did_not_open() {
        let rows = [row(Kind::Preview, vec![5173]), row(Kind::Pty, vec![9999]), row(Kind::Chat, vec![8888])];
        let loads = |port, rows: &[PortRow]| loaded_address(&preview_listeners(rows), port);
        assert_eq!(loads(5173, &rows), Some(LO)); assert_eq!(loads(5174, &rows), None); assert_eq!(loads(9999, &rows), None);
        assert_eq!(loads(8888, &rows), None); assert_eq!(loads(5173, &[]), None); assert_eq!(loads(0, &[row(Kind::Preview, vec![0])]), None);
    }
    #[test]
    fn only_previews_are_offered_and_a_look_that_failed_opens_nothing() {
        // A preview's program is looked at as a preview, with its own folder and start; no other kind is ever offered.
        assert_eq!(
            preview_roots(vec![(7, 4242, "/lane".into(), Some(99)), (8, 4243, "/other".into(), None)]),
            [Root { kind: Kind::Preview, session: 7, pid: 4242, folder: "/lane".into(), started: Some(99) },
             Root { kind: Kind::Preview, session: 8, pid: 4243, folder: "/other".into(), started: None }]);
        assert!(preview_roots(vec![]).is_empty());
        // What the look found decides, and a look that could not be made never says yes.
        let found = || Ok(vec![row(Kind::Preview, vec![5173]), row(Kind::Pty, vec![9999])]);
        let seen = Listening::of(listeners_from(found()).unwrap());
        assert_eq!(seen.address(5173), Some(LO)); assert_eq!(seen.address(9999), None); assert_eq!(seen.address(5174), None);
        assert!(seen.owns(LO, 5173) && !seen.owns(LO, 9999) && !seen.owns(LO, 5174));
        // A look that failed is no answer at all, never "none listen", and through the trait it opens and keeps nothing.
        for failed in ["no home folder", "unsupported"] { assert!(listeners_from(Err(failed.into())).is_none(), "{failed}"); }
        struct LookFailed;
        impl PreviewPorts for LookFailed {
            fn listening(&self) -> Option<Vec<Listener>> { None }
            fn everyone(&self, _: u16) -> Option<Vec<Listener>> { None }
            fn taken(&self, _: IpAddr, _: u16) -> Option<bool> { None }
        }
        assert_eq!(LookFailed.address(5173), None); assert!(!LookFailed.owns(LO, 5173));
        // Nor does a look that found the preview but could not read every other listener on the machine (item 108m).
        struct OthersUnread;
        impl PreviewPorts for OthersUnread {
            fn listening(&self) -> Option<Vec<Listener>> { Some(vec![on("127.0.0.1", 5173)]) }
            fn everyone(&self, _: u16) -> Option<Vec<Listener>> { None }
            fn taken(&self, _: IpAddr, _: u16) -> Option<bool> { Some(false) }
        }
        assert_eq!(OthersUnread.address(5173), None); assert!(!OthersUnread.owns(LO, 5173));
    }
    #[test]
    fn a_window_loads_the_address_its_preview_listens_on_and_never_the_other_program_on_the_port() {
        let loads = |sockets: &[(&str, u16)], port| loaded_address(&preview_listeners(&[row_at(Kind::Preview, sockets)]), port);
        // The case of item 108l: a preview on `::1` loads `::1`, and a name that may resolve to `127.0.0.1` is never used.
        assert_eq!(loads(&[("::1", 5173)], 5173), Some("::1".parse().unwrap()));
        assert_eq!(loads(&[("127.0.0.1", 5173)], 5173), Some(LO));
        assert_eq!(loads(&[("127.0.0.2", 5173)], 5173), Some("127.0.0.2".parse().unwrap()));
        // Another program's socket on the same port, in another kind of row, is not the preview's: the preview's own is loaded.
        let rows = [row_at(Kind::Pty, &[("127.0.0.1", 5173)]), row_at(Kind::Chat, &[("::", 5173)]), row_at(Kind::Preview, &[("::1", 5173)])];
        assert_eq!(loaded_address(&preview_listeners(&rows), 5173), Some("::1".parse().unwrap()));
        assert!(!listens_at(&preview_listeners(&rows), LO, 5173));
        // A wildcard is reached at its own family's loopback, and an exact loopback is preferred to one.
        assert_eq!(loads(&[("0.0.0.0", 5173)], 5173), Some(LO));
        assert_eq!(loads(&[("::", 5173)], 5173), Some("::1".parse().unwrap()));
        assert_eq!(loads(&[("0.0.0.0", 5173), ("::1", 5173)], 5173), Some("::1".parse().unwrap()));
        assert_eq!(loads(&[("::1", 5173), ("127.0.0.1", 5173)], 5173), Some(LO));
        // An address the shop's network or the internet can reach is never loaded, nor is port 0 or another port.
        for away in ["192.168.1.5", "10.0.0.2", "169.254.1.1", "8.8.8.8", "fe80::1", "2001:db8::1", "ff02::1"] {
            assert_eq!(loads(&[(away, 5173)], 5173), None, "{away}");
        }
        assert_eq!(loads(&[("127.0.0.1", 0)], 0), None);
        assert_eq!(loads(&[("127.0.0.1", 5173)], 5174), None);
        // Whatever is chosen is something the gate then accepts, so a window never opens on a socket it would close at its first look.
        for sockets in [&[("::1", 5173)][..], &[("0.0.0.0", 5173)], &[("::", 5173), ("127.0.0.3", 5173)], &[("0.0.0.0", 5173), ("::1", 5173)]] {
            let listeners = preview_listeners(&[row_at(Kind::Preview, sockets)]);
            assert!(listens_at(&listeners, loaded_address(&listeners, 5173).unwrap(), 5173), "{sockets:?}");
        }
    }
    #[test]
    fn the_gate_holds_the_address_as_well_as_the_port() {
        let preview = preview_listeners(&[row_at(Kind::Preview, &[("::1", 5173)])]);
        let v6: IpAddr = "::1".parse().unwrap();
        assert!(listens_at(&preview, v6, 5173));
        // The same port at the other loopback address is another program's, and so is a name's other answer.
        assert!(!listens_at(&preview, LO, 5173));
        assert!(!listens_at(&preview, "127.0.0.2".parse().unwrap(), 5173));
        assert!(!listens_at(&preview, v6, 5174) && !listens_at(&preview, v6, 0));
        // A wildcard covers its own family's loopback and no other address, and a network address is covered by nothing.
        let wild = preview_listeners(&[row_at(Kind::Preview, &[("0.0.0.0", 5173)])]);
        assert!(listens_at(&wild, LO, 5173) && !listens_at(&wild, v6, 5173) && !listens_at(&wild, "192.168.1.5".parse().unwrap(), 5173));
        let lan = preview_listeners(&[row_at(Kind::Preview, &[("192.168.1.5", 5173)])]);
        assert!(!listens_at(&lan, "192.168.1.5".parse().unwrap(), 5173));
        assert!(!listens_at(&[], LO, 5173));
    }
    /// Item 108m: the gate reads every socket on the port, not only the previews', so another program that stands where a
    /// window is loaded keeps it shut, however well the preview's own sockets look.
    #[test]
    fn a_window_is_held_only_where_no_other_programs_socket_takes_its_connections() {
        let v6: IpAddr = "::1".parse().unwrap();
        let alone = |own: &[Listener], others: &[Listener], addr: IpAddr| {
            let all: Vec<Listener> = own.iter().chain(others).copied().collect();
            alone_at(own, &all, addr, 5173)
        };
        // The review's case: a preview on the wildcard `::`, as Next.js and Express listen, is loaded at `::1`, and another
        // program of the same user's binds exactly `::1` with its port (Node's SO_REUSEADDR lets it beside the wildcard). It
        // takes every connection, though every look still finds the preview listening.
        let wild = [on("::", 5173)];
        assert_eq!(loaded_address(&wild, 5173), Some(v6));
        assert!(listens_at(&wild, v6, 5173));
        assert!(alone(&wild, &[], v6));
        assert!(!alone(&wild, &[theirs("::1", 5173)], v6));
        // So with IPv4: a preview on `0.0.0.0` is loaded at `127.0.0.1`, and a program on exactly that takes it.
        let wild4 = [on("0.0.0.0", 5173)];
        assert!(alone(&wild4, &[], LO));
        assert!(!alone(&wild4, &[theirs("127.0.0.1", 5173)], LO));
        // A program on the same wildcard shares the connections (both sockets with SO_REUSEPORT), and so does one on the
        // same exact address as a preview's own: neither is the preview's, so both refuse.
        assert!(!alone(&wild, &[theirs("::", 5173)], v6));
        let exact = [on("::1", 5173)];
        assert!(!alone(&exact, &[theirs("::1", 5173)], v6));
        // A wildcard never takes a connection from a socket on exactly its address, and a socket on another address, in
        // either family, or on another port takes none of these: none of them refuses.
        assert!(alone(&exact, &[theirs("::", 5173)], v6));
        assert!(alone(&wild4, &[theirs("::", 5173), theirs("::1", 5173), theirs("127.0.0.1", 5174), theirs("192.168.1.5", 5173)], LO));
        assert!(alone(&wild, &[theirs("0.0.0.0", 5173), theirs("127.0.0.1", 5173), theirs("::1", 5174), theirs("fd12::5", 5173)], v6));
        // A socket is the preview's only when its own read found that very one: the same address and port under another
        // name is another program's.
        assert!(alone(&wild, &[on("::", 5173)], v6));
        assert!(!alone(&wild, &[Listener { socket: 7, ..on("::", 5173) }], v6));
        // The read of everyone must still find the preview's own socket there: one gone from it answers nothing.
        assert!(!alone_at(&wild, &[], v6, 5173));
        assert!(!alone_at(&wild, &[on("::", 5174), theirs("::1", 5174)], v6, 5173));
        // A preview with a socket on `::1` and one on `::` is reached at `::1` by the exact one, which a wildcard cannot take.
        let both = [on("::", 5173), Listener { socket: 3, ..on("::1", 5173) }];
        assert_eq!(loaded_address(&both, 5173), Some(v6));
        assert!(alone(&both, &[theirs("::", 5173)], v6));
        assert!(!alone(&both, &[theirs("::1", 5173)], v6));
    }
    #[test]
    fn another_program_on_the_loaded_address_keeps_a_window_shut_and_closes_one_that_is_open() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let v6: IpAddr = "::1".parse().unwrap();
        // A preview on the wildcard `::`, and another program on exactly `::1` with its port.
        let ports = Arc::new(Listening::at(&[("::", 5173)]));
        ports.beside(&[("::1", 5173)]);
        assert_eq!(ports.address(5173), None);
        assert!(!ports.owns(v6, 5173));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        assert_eq!(views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"));
        assert!(handle.get_webview_window(LABEL).is_none() && views.live.lock().unwrap().is_none());
        // The other program ends, and the window opens at `::1`.
        ports.beside(&[]);
        let id = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap().view;
        assert_eq!(handle.get_webview_window(LABEL).unwrap().url().unwrap().as_str(), "http://[::1]:5173/");
        let standing = views.live.lock().unwrap().as_ref().unwrap().standing.clone();
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        assert_eq!(views.check(&handle, ports.as_ref(), &id), Ok(true));
        // It starts again on `::1`: the next look closes the window though the preview never stopped, and the window's
        // navigation hook, which asks nobody but the newest look, follows nothing more.
        ports.beside(&[("::1", 5173)]);
        assert_eq!(views.check(&handle, ports.as_ref(), &id).err().as_deref(), Some("no_preview"));
        assert!(!standing.holds(Instant::now()));
    }
    /// Item 108m, the lead's second review: on macOS the read of every listener sees only sockets in a descriptor table, so a
    /// program of the same user's that binds exactly `::1` beside a preview's wildcard and keeps the socket anywhere else (as
    /// a fileport, in a message nobody has received, in a setuid child) passed every look. The probe finds it wherever it is.
    #[test]
    fn a_socket_no_read_can_see_on_the_loaded_address_keeps_a_window_shut_and_closes_one_that_is_open() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let v6: IpAddr = "::1".parse().unwrap();
        let ports = Arc::new(Listening::at(&[("::", 5173)]));
        ports.hide(&[("::1", 5173)]);
        // The read finds the preview alone on its port, and only the probe finds the other socket.
        assert!(alone_at(&ports.listening().unwrap(), &ports.everyone(5173).unwrap(), v6, 5173));
        assert_eq!(ports.taken(v6, 5173), Some(true));
        assert_eq!(ports.address(5173), None);
        assert!(!ports.owns(v6, 5173));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        assert_eq!(views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"));
        assert!(handle.get_webview_window(LABEL).is_none() && views.live.lock().unwrap().is_none());
        // It lets go, and the window opens; it binds there again, and the next look closes the window.
        ports.hide(&[]);
        let id = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap().view;
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        assert_eq!(views.check(&handle, ports.as_ref(), &id), Ok(true));
        ports.hide(&[("::1", 5173)]);
        assert_eq!(views.check(&handle, ports.as_ref(), &id).err().as_deref(), Some("no_preview"));
        // So with IPv4: a preview on `0.0.0.0` is loaded at `127.0.0.1`, which a hidden socket there takes.
        let wild4 = Listening::at(&[("0.0.0.0", 5173)]);
        wild4.hide(&[("127.0.0.1", 5173)]);
        assert_eq!(wild4.address(5173), None);
        // A hidden socket at the other family's loopback, or on another port, takes nothing from `::1`.
        ports.hide(&[("127.0.0.1", 5173), ("::1", 5174)]);
        assert_eq!(ports.address(5173), Some(v6));
        assert!(ports.owns(v6, 5173));
        // A probe that failed is no answer, never "nobody there".
        ports.probe_fails.store(true, Ordering::Relaxed);
        assert_eq!(ports.address(5173), None);
        assert!(!ports.owns(v6, 5173));
        // A preview on exactly `::1` is never probed, since its own socket is what a bind there finds: a probe that would
        // fail, or would say taken, closes nothing of it.
        let exact = Listening::at(&[("::1", 5173)]);
        exact.probe_fails.store(true, Ordering::Relaxed);
        assert_eq!(exact.address(5173), Some(v6));
        exact.probe_fails.store(false, Ordering::Relaxed);
        assert_eq!(exact.taken(v6, 5173), Some(true));
        assert!(exact.owns(v6, 5173));
    }
    #[test]
    fn input_without_take_control_is_dropped() {
        let delivered = AtomicUsize::new(0);
        let sink = || { delivered.fetch_add(1, Ordering::Relaxed); Ok(()) };
        assert!(!deliver_if_held(false, false, sink).unwrap());
        assert_eq!(delivered.load(Ordering::Relaxed), 0);
        assert!(deliver_if_held(true, false, sink).unwrap());
        assert!(!deliver_if_held(false, false, sink).unwrap());
        assert!(!deliver_if_held(true, true, sink).unwrap());
        assert_eq!(delivered.load(Ordering::Relaxed), 1);
    }
    #[test]
    fn view_open_refuses_an_unowned_port_before_it_reserves_or_builds_a_window() {
        // The shell's own Previews, with none started: no port is one a preview opened.
        let views = Views::default();
        let previews = Previews::new();
        assert_eq!(views.prepare(previews.as_ref(), 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"));
        assert!(views.live.lock().unwrap().is_none());
    }
    /// Where a test says this machine's previews listen, where other programs do, and where a socket no read can see is bound
    /// (a fileport, a message nobody has received, a setuid child's), any of which it can change under a live view; and
    /// whether the probe fails.
    struct Listening { own: Mutex<Vec<Listener>>, others: Mutex<Vec<Listener>>, hidden: Mutex<Vec<(IpAddr, u16)>>, probe_fails: AtomicBool }
    impl Listening {
        fn of(own: Vec<Listener>) -> Self {
            Self { own: Mutex::new(own), others: Mutex::new(Vec::new()), hidden: Mutex::new(Vec::new()), probe_fails: AtomicBool::new(false) }
        }
        /// A socket no read can see is bound at these addresses and ports from now on.
        fn hide(&self, sockets: &[(&str, u16)]) { *self.hidden.lock().unwrap() = sockets.iter().map(|(addr, port)| (addr.parse().unwrap(), *port)).collect(); }
        /// `ports` on the IPv4 loopback.
        fn on(ports: &[u16]) -> Self { Self::of(ports.iter().map(|&port| on("127.0.0.1", port)).collect()) }
        /// Sockets at exact addresses.
        fn at(sockets: &[(&str, u16)]) -> Self { Self::of(sockets.iter().map(|(addr, port)| on(addr, *port)).collect()) }
        fn stop(&self) { self.own.lock().unwrap().clear(); }
        /// The previews listen at these sockets from now on.
        fn move_to(&self, sockets: &[(&str, u16)]) { *self.own.lock().unwrap() = sockets.iter().map(|(addr, port)| on(addr, *port)).collect(); }
        /// Another program listens at these sockets from now on, beside the previews.
        fn beside(&self, sockets: &[(&str, u16)]) { *self.others.lock().unwrap() = sockets.iter().map(|(addr, port)| theirs(addr, *port)).collect(); }
    }
    impl PreviewPorts for Listening {
        fn listening(&self) -> Option<Vec<Listener>> { Some(self.own.lock().unwrap().clone()) }
        fn everyone(&self, port: u16) -> Option<Vec<Listener>> {
            let (own, others) = (self.own.lock().unwrap(), self.others.lock().unwrap());
            Some(own.iter().chain(others.iter()).copied().filter(|l| l.port == port).collect())
        }
        /// As the kernel answers a bind: taken while any socket, one a read sees or one it does not, sits on exactly `addr`
        /// and `port`, the previews' own included.
        fn taken(&self, addr: IpAddr, port: u16) -> Option<bool> {
            if self.probe_fails.load(Ordering::Relaxed) { return None; }
            let (own, others, hidden) = (self.own.lock().unwrap(), self.others.lock().unwrap(), self.hidden.lock().unwrap());
            Some(own.iter().chain(others.iter()).map(|l| (l.addr, l.port)).chain(hidden.iter().copied()).any(|at| at == (addr, port)))
        }
    }
    fn live(port: u16) -> Live {
        Live { id: "preview-1".into(), port, addr: LO, title: "Preview".into(), control_title: "Taking control".into(), held: false, frames: Frames::default(),
            ready: Arc::new(AtomicBool::new(true)), waiting_since: Arc::new(Mutex::new(Instant::now())), standing: Arc::new(Standing::new()) }
    }
    #[test]
    fn the_one_slot_is_reserved_only_for_a_port_a_preview_owns() {
        let views = Views::default();
        let (none, some) = (Listening::on(&[]), Listening::on(&[5173]));
        for (ports, port) in [(&none, 5173), (&some, 5174), (&some, 0)] {
            assert_eq!(views.prepare(ports, port, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"), "{port}");
            assert!(views.live.lock().unwrap().is_none());
        }
        // A title the shell would not show (empty, too long, with a control character) reserves nothing either.
        for bad in ["", "   ", &"x".repeat(161), "two\nlines"] {
            assert_eq!(views.prepare(&some, 5173, bad.into(), "Taking control".into()).err().as_deref(), Some("malformed"));
            assert_eq!(views.prepare(&some, 5173, "Preview".into(), bad.into()).err().as_deref(), Some("malformed"));
        }
        assert!(views.live.lock().unwrap().is_none());
        let id = views.prepare(&some, 5173, "Preview".into(), "Taking control".into()).unwrap();
        let held = views.live.lock().unwrap().as_ref().map(|v| (v.id.clone(), v.port, v.held));
        assert_eq!(held, Some((id, 5173, false)));
        // One preview window per machine, and the refused opening leaves the first alone.
        assert_eq!(views.prepare(&some, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("busy"));
        assert_eq!(views.live.lock().unwrap().as_ref().map(|v| v.port), Some(5173));
    }
    /// Listeners a test hands out, and how many times each read was asked for: the previews' own (`looks`) and every process
    /// this user runs (`scans`), each a walk of processes in the app, and the probe's bind (`probes`).
    struct Counting { listeners: Vec<Listener>, looks: AtomicUsize, scans: AtomicUsize, probes: AtomicUsize }
    impl Counting {
        fn of(listeners: Vec<Listener>) -> Self { Self { listeners, looks: AtomicUsize::new(0), scans: AtomicUsize::new(0), probes: AtomicUsize::new(0) } }
        fn reads(&self) -> (usize, usize, usize) { (self.looks.load(Ordering::Relaxed), self.scans.load(Ordering::Relaxed), self.probes.load(Ordering::Relaxed)) }
    }
    impl PreviewPorts for Counting {
        fn listening(&self) -> Option<Vec<Listener>> { self.looks.fetch_add(1, Ordering::Relaxed); Some(self.listeners.clone()) }
        fn everyone(&self, port: u16) -> Option<Vec<Listener>> {
            self.scans.fetch_add(1, Ordering::Relaxed);
            Some(self.listeners.iter().copied().filter(|l| l.port == port).collect())
        }
        fn taken(&self, addr: IpAddr, port: u16) -> Option<bool> {
            self.probes.fetch_add(1, Ordering::Relaxed);
            Some(self.listeners.iter().any(|l| l.addr == addr && l.port == port))
        }
    }
    #[test]
    fn a_busy_machine_answers_busy_before_it_reads_the_process_table() {
        let (views, previews) = (Views::default(), Counting::of(vec![on("127.0.0.1", 5173)]));
        let id = views.prepare(&previews, 5173, "Preview".into(), "Taking control".into()).unwrap();
        // A preview on exactly its loopback address is never probed: its own socket is what a bind there would find.
        assert_eq!(previews.reads(), (1, 1, 0));
        // The slot is taken: another opening is refused as busy, whatever port and words it brings, and costs no read at all.
        for (port, title) in [(5173, "Preview"), (9999, "Preview"), (5173, ""), (0, "two\nlines")] {
            assert_eq!(views.prepare(&previews, port, title.into(), "Taking control".into()).err().as_deref(), Some("busy"), "{port} {title:?}");
        }
        assert_eq!(previews.reads(), (1, 1, 0));
        assert_eq!(views.live.lock().unwrap().as_ref().map(|v| v.id.clone()), Some(id));
        // With the slot free the next opening does look, and a port no preview listens on is still refused for it, without
        // the read of every process or the probe: the machine is read only for a port a preview holds.
        *views.live.lock().unwrap() = None;
        assert_eq!(views.prepare(&previews, 9999, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"));
        assert_eq!(previews.reads(), (2, 1, 0));
        // A preview on a wildcard is probed once a look.
        let (views, wild) = (Views::default(), Counting::of(vec![on("0.0.0.0", 5173)]));
        views.prepare(&wild, 5173, "Preview".into(), "Taking control".into()).unwrap();
        assert_eq!(wild.reads(), (1, 1, 1));
        assert!(wild.owns(LO, 5173));
        assert_eq!(wild.reads(), (2, 2, 2));
    }
    #[test]
    fn the_navigation_hook_believes_only_a_recent_look_that_found_the_preview_there() {
        let standing = Standing::new();
        let t0 = Instant::now();
        // No look yet is not believed.
        assert!(!standing.holds(t0));
        // A look that found it there is believed for `STANDING_MAX_AGE` and not a moment longer.
        standing.record_at(true, t0);
        assert!(standing.holds(t0) && standing.holds(t0 + STANDING_MAX_AGE));
        assert!(!standing.holds(t0 + STANDING_MAX_AGE + Duration::from_millis(1)));
        // A look that found it gone is not believed however recent, until a later look finds it there again.
        standing.record_at(false, t0 + Duration::from_secs(1));
        assert!(!standing.holds(t0 + Duration::from_secs(1)) && !standing.holds(t0 + Duration::from_secs(2)));
        standing.record_at(true, t0 + Duration::from_secs(2));
        assert!(standing.holds(t0 + Duration::from_secs(3)));
        // A clock that reads before the look reads it as just made, and never fails.
        assert!(standing.holds(t0));
    }
    #[test]
    fn the_slot_an_opening_takes_starts_with_the_look_that_found_its_preview() {
        // The window's first navigation is decided while it is still being built, before `open` makes a look of its own, so the
        // look that let the opening through is what that navigation is held to.
        let views = Views::default();
        views.prepare(&Listening::on(&[5173]), 5173, "Preview".into(), "Taking control".into()).unwrap();
        assert!(views.live.lock().unwrap().as_ref().unwrap().standing.holds(Instant::now()));
    }
    #[test]
    fn a_new_window_is_believed_from_its_opening_and_every_look_renews_what_its_hook_believes() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let ports = Arc::new(Listening::on(&[5173]));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        let id = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap().view;
        let standing = views.live.lock().unwrap().as_ref().unwrap().standing.clone();
        // The opening's own looks found it there, so the window's first navigations are not refused for want of one.
        assert!(standing.holds(Instant::now()));
        // An old look is not believed; a look made now, by any command, makes it believed again, without the hook's help.
        standing.record_at(true, Instant::now() - STANDING_MAX_AGE - Duration::from_secs(1));
        assert!(!standing.holds(Instant::now()));
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        assert_eq!(views.check(&handle, ports.as_ref(), &id), Ok(true));
        assert!(standing.holds(Instant::now()));
    }
    #[test]
    fn navigation_needs_the_preview_to_still_own_its_port() {
        let expected = lo(5173);
        let same: Url = "http://127.0.0.1:5173/page".parse().unwrap();
        assert!(navigation_ok(&same, &expected, || true));
        assert!(!navigation_ok(&same, &expected, || false));
        assert!(!navigation_ok(&lo(5174), &expected, || true));
        // Another origin is refused without a look at the process table.
        assert!(!navigation_ok(&"https://example.com/".parse().unwrap(), &expected, || panic!("asked about a port for another origin")));
    }
    #[test]
    fn a_window_stays_only_while_its_preview_owns_the_port_inside_the_origin_and_loads_in_time() {
        let expected = lo(5173);
        let blank: Url = "about:blank".parse().unwrap();
        assert_eq!(look(true, true, false, Some(&expected), &expected), Look::Ready);
        assert_eq!(look(true, true, true, Some(&expected), &expected), Look::Ready);
        for first in [None, Some(&blank), Some(&expected)] { assert_eq!(look(true, false, false, first, &expected), Look::Loading); }
        // The preview ended: the window goes however good its page looks.
        assert_eq!(look(false, true, false, Some(&expected), &expected), Look::Gone);
        assert_eq!(look(false, false, false, None, &expected), Look::Gone);
        // The page left the exact origin, or never loaded in time.
        assert_eq!(look(true, true, false, Some(&lo(9999)), &expected), Look::Gone);
        assert_eq!(look(true, false, false, Some(&lo(9999)), &expected), Look::Gone);
        assert_eq!(look(true, false, true, Some(&expected), &expected), Look::Gone);
    }
    #[test]
    fn take_control_arms_a_loaded_page_only_after_the_window_shows_it() {
        let shown = std::cell::RefCell::new(Vec::<String>::new());
        let show = |title: &str| { shown.borrow_mut().push(title.to_string()); Ok(()) };
        let mut slot = Some(live(5173));
        // A page still loading is not armed, and nothing is shown.
        assert_eq!(set_control(slot.as_mut(), "preview-1", true, false, show).err().as_deref(), Some("loading"));
        assert!(!slot.as_ref().unwrap().held && shown.borrow().is_empty());
        set_control(slot.as_mut(), "preview-1", true, true, show).unwrap();
        assert!(slot.as_ref().unwrap().held);
        assert_eq!(*shown.borrow(), ["Taking control"]);
        // Release needs no loaded page, drops the hold at once and puts the plain title back.
        set_control(slot.as_mut(), "preview-1", false, false, show).unwrap();
        assert!(!slot.as_ref().unwrap().held);
        assert_eq!(*shown.borrow(), ["Taking control", "Preview"]);
        // Another view's name finds nothing, and a hold already in place is not touched by it.
        set_control(slot.as_mut(), "preview-1", true, true, show).unwrap();
        assert_eq!(set_control(slot.as_mut(), "preview-2", false, true, show).err().as_deref(), Some("no_view"));
        assert!(slot.as_ref().unwrap().held);
        assert_eq!(set_control(None, "preview-1", true, true, show).err().as_deref(), Some("no_view"));
        // A title the window refuses leaves input unarmed, even when control was held before.
        let refused = set_control(slot.as_mut(), "preview-1", true, true, |_| Err("window".into()));
        assert_eq!(refused.err().as_deref(), Some("no_view"));
        assert!(!slot.as_ref().unwrap().held);
    }
    #[test]
    fn queued_input_reaches_the_page_only_while_control_is_held_on_a_loaded_page() {
        let sent = AtomicUsize::new(0);
        let send = |expected: &Url| { assert_eq!(*expected, lo(5173)); sent.fetch_add(1, Ordering::Relaxed); Ok(()) };
        let mut view = live(5173);
        assert_eq!(deliver(Some(&view), "preview-1", false, send), Ok(false));
        view.held = true;
        assert_eq!(deliver(Some(&view), "preview-1", false, send), Ok(true));
        assert_eq!(sent.load(Ordering::Relaxed), 1);
        // A sender that gave up, a page that began loading since, and release all drop what was queued.
        assert_eq!(deliver(Some(&view), "preview-1", true, send), Ok(false));
        view.ready.store(false, Ordering::Release);
        assert_eq!(deliver(Some(&view), "preview-1", false, send), Ok(false));
        view.ready.store(true, Ordering::Release);
        view.held = false;
        assert_eq!(deliver(Some(&view), "preview-1", false, send), Ok(false));
        view.held = true;
        assert_eq!(sent.load(Ordering::Relaxed), 1);
        // Another view's name or an empty slot is an error, never a delivery; a page that refuses is an error too.
        assert_eq!(deliver(Some(&view), "preview-2", false, send), Err("no_view".to_string()));
        assert_eq!(deliver(None, "preview-1", false, send), Err("no_view".to_string()));
        assert_eq!(deliver(Some(&view), "preview-1", false, |_| Err("no_preview".into())), Err("no_preview".to_string()));
        assert_eq!(sent.load(Ordering::Relaxed), 1);
    }
    #[test]
    fn a_closed_views_slot_waits_for_its_window_to_be_gone() {
        assert!(slot_free_now(false, false));
        assert!(slot_free_now(true, false));
        assert!(!slot_free_now(true, true));
    }
    /// A producer a test scripts, shared so the test can read what the view asked of it.
    #[derive(Default)]
    struct Scripted { takes: AtomicUsize, scales: AtomicUsize, next: Mutex<Option<Result<Raster, String>>> }
    struct Shared(Arc<Scripted>);
    impl Snapshot for Shared {
        fn take(&self, label: &str) -> Result<Raster, String> {
            assert_eq!(label, LABEL);
            self.0.takes.fetch_add(1, Ordering::Relaxed);
            self.0.next.lock().unwrap().take().expect("a scripted picture")
        }
        fn scale(&self, raster: Raster, width: u32, height: u32) -> Result<Raster, String> {
            self.0.scales.fetch_add(1, Ordering::Relaxed);
            let mut next = png(raster.bytes.len() / 4); next.width = width; next.height = height; Ok(next)
        }
    }
    fn viewing() -> (Views, Arc<Scripted>) {
        let source = Arc::new(Scripted::default());
        let views = Views { snapshot: Box::new(Shared(source.clone())), ..Views::default() };
        views.prepare(&Listening::on(&[5173]), 5173, "Preview".into(), "Taking control".into()).unwrap();
        (views, source)
    }
    fn id_of(views: &Views) -> String { views.live.lock().unwrap().as_ref().unwrap().id.clone() }
    #[test]
    fn a_picture_is_paced_and_sent_only_when_it_changes() {
        let (views, source) = viewing(); let id = id_of(&views);
        let clock = AtomicU64::new(0);
        let step = |at: u64, next: Raster| {
            clock.store(at, Ordering::Relaxed);
            *source.next.lock().unwrap() = Some(Ok(next));
            views.capture(&id, || clock.load(Ordering::Relaxed), || Ok(true)).unwrap()
        };
        assert!(step(0, png(32)).is_some());
        assert_eq!(source.takes.load(Ordering::Relaxed), 1);
        // Inside the second after a capture none is taken at all, so nothing can leave.
        for early in [1, 500, 999] { assert!(step(early, png(40)).is_none()); }
        assert_eq!(source.takes.load(Ordering::Relaxed), 1);
        // After it the same page is taken but not sent again.
        assert!(step(1000, png(32)).is_none());
        assert_eq!(source.takes.load(Ordering::Relaxed), 2);
        // Time counts from the end of the last capture, and a page that changed is sent, once.
        assert!(step(1999, png(33)).is_none());
        assert_eq!(source.takes.load(Ordering::Relaxed), 2);
        let changed = step(2000, png(33)).expect("a changed page is sent");
        assert_eq!((changed.mime, changed.width, changed.height), ("image/png", 2200, 1520));
        assert_eq!(BASE64URL_NOPAD.decode(changed.data.as_bytes()).unwrap().len(), 33);
        assert!(step(3000, png(33)).is_none());
        assert_eq!(source.takes.load(Ordering::Relaxed), 4);
    }
    #[test]
    fn a_picture_over_four_mib_is_scaled_and_one_that_is_not_a_raster_is_refused() {
        let (views, source) = viewing(); let id = id_of(&views);
        let clock = AtomicU64::new(0);
        let step = |at: u64, next: Result<Raster, String>| {
            clock.store(at, Ordering::Relaxed);
            *source.next.lock().unwrap() = Some(next);
            views.capture(&id, || clock.load(Ordering::Relaxed), || Ok(true))
        };
        let big = step(0, Ok(png(MAX_BYTES + 1))).unwrap().expect("a scaled picture");
        assert_eq!(source.scales.load(Ordering::Relaxed), 1);
        assert!(BASE64URL_NOPAD.decode(big.data.as_bytes()).unwrap().len() <= MAX_BYTES);
        assert!(big.width <= 4096 && big.height <= 4096);
        // SVG under any label is an error and not a picture, and the pace still holds after it.
        let svg = Raster { mime: "image/svg+xml", bytes: b"<svg onload='alert(1)'/>".to_vec(), width: 10, height: 10 };
        assert_eq!(step(1000, Ok(svg)).err().as_deref(), Some("bad_picture"));
        assert!(step(1500, Ok(png(33))).unwrap().is_none());
        assert_eq!(source.takes.load(Ordering::Relaxed), 2);
        // A producer that fails is an error too, and does not leave the view stuck: the next attempt is taken.
        assert_eq!(step(2000, Err("snapshot_timeout".into())).err().as_deref(), Some("snapshot_timeout"));
        assert!(step(3000, Ok(png(40))).unwrap().is_some());
        assert_eq!(source.takes.load(Ordering::Relaxed), 4);
    }
    #[test]
    fn a_view_that_ended_while_the_producer_answered_sends_nothing_and_remembers_nothing() {
        let (views, source) = viewing(); let id = id_of(&views);
        *source.next.lock().unwrap() = Some(Ok(png(32)));
        assert!(views.capture(&id, || 0, || Ok(false)).unwrap().is_none());
        // Nothing was remembered, so the same page is still new when the view stands again.
        *source.next.lock().unwrap() = Some(Ok(png(32)));
        assert!(views.capture(&id, || 1000, || Ok(true)).unwrap().is_some());
        *source.next.lock().unwrap() = Some(Ok(png(33)));
        assert_eq!(views.capture(&id, || 2000, || Err("no_preview".into())).err().as_deref(), Some("no_preview"));
        // A name that is not in the slot is never captured for.
        assert_eq!(views.capture("preview-9", || 9000, || Ok(true)).err().as_deref(), Some("no_view"));
        assert_eq!(source.takes.load(Ordering::Relaxed), 3);
    }
    #[test]
    fn first_load_waits_without_destroying_a_new_window_and_other_origins_are_refused() {
        let expected = lo(5173);
        let blank: Url = "about:blank".parse().unwrap();
        assert_eq!(page_ready(false, None, &expected), Ok(false));
        assert_eq!(page_ready(false, Some(&blank), &expected), Ok(false));
        assert_eq!(page_ready(false, Some(&expected), &expected), Ok(false));
        assert_eq!(page_ready(true, Some(&expected), &expected), Ok(true));
        assert!(page_ready(true, Some(&blank), &expected).is_err());
        assert!(page_ready(false, Some(&lo(9999)), &expected).is_err());
    }
    #[test]
    fn navigation_stays_on_the_opened_previews_origin() {
        let expected = lo(5173);
        for good in ["http://127.0.0.1:5173/", "http://127.0.0.1:5173/path?q=x#f"] {
            assert!(navigation_allowed(&good.parse().unwrap(), &expected));
        }
        // `localhost` is refused too: it may resolve to the other address, where another program can be listening.
        for bad in ["http://127.0.0.1:5174/", "http://localhost:5173/", "http://[::1]:5173/", "http://127.0.0.2:5173/", "https://127.0.0.1:5173/", "http://127.0.0.1.evil:5173/", "http://user@127.0.0.1:5173/", "https://example.com/", "tauri://localhost", "about:blank", "data:text/html,x"] {
            assert!(!navigation_allowed(&bad.parse().unwrap(), &expected), "{bad}");
        }
        // A preview on `::1` is held to `::1`: the IPv4 loopback and the name are the other program's.
        let v6 = origin("::1".parse().unwrap(), 5173);
        assert_eq!(v6.as_str(), "http://[::1]:5173/");
        assert!(navigation_allowed(&"http://[::1]:5173/page".parse().unwrap(), &v6));
        assert!(navigation_allowed(&"http://[0:0:0:0:0:0:0:1]:5173/".parse().unwrap(), &v6));
        for bad in ["http://127.0.0.1:5173/", "http://localhost:5173/", "http://[::1]:5174/", "http://[::ffff:127.0.0.1]:5173/", "http://[::2]:5173/"] {
            assert!(!navigation_allowed(&bad.parse().unwrap(), &v6), "{bad}");
        }
    }
    #[test]
    fn rate_is_monotonic_and_only_changed_pictures_leave() {
        let mut frames = Frames::default();
        assert!(frames.due(100)); frames.finish(200); assert!(frames.changed(png(32)).is_some());
        for early in [100, 101, 1199, 0] { assert!(!frames.due(early)); }
        assert!(frames.due(1200)); frames.finish(1300); assert!(frames.changed(png(32)).is_none());
        assert!(!frames.due(1301)); assert!(frames.due(2300)); frames.finish(2400); assert!(frames.changed(png(33)).is_some());
    }
    #[test]
    fn a_slow_producer_never_overlaps_or_sends_twice_within_a_second() {
        let mut frames = Frames::default();
        assert!(frames.due(0)); assert!(!frames.due(2000));
        frames.finish(2000);
        assert!(!frames.due(2001)); assert!(!frames.due(2999)); assert!(frames.due(3000));
        frames.finish(3100);
        assert!(!frames.due(3101)); assert!(frames.due(4100));
    }
    #[test]
    fn pictures_larger_than_four_mib_are_scaled_on_the_machine() {
        let source = StandIn { scales: AtomicUsize::new(0) };
        let out = fit(&source, png(MAX_BYTES + 1)).unwrap();
        assert_eq!(source.scales.load(Ordering::Relaxed), 1); assert_eq!((out.width, out.height), (1100, 760));
        assert!(out.bytes.len() <= MAX_BYTES);
        assert_eq!(fit(&source, png(MAX_BYTES)).unwrap().bytes.len(), MAX_BYTES);
        assert_eq!(source.scales.load(Ordering::Relaxed), 1);
        let mut wide = png(32); wide.width = 8192; wide.height = 4096;
        let out = fit(&source, wide).unwrap(); assert_eq!((out.width, out.height), (4096, 2048));
        assert_eq!(source.scales.load(Ordering::Relaxed), 2);
    }
    #[test]
    fn svg_and_disguised_svg_never_leave_as_pictures() {
        let source = StandIn { scales: AtomicUsize::new(0) };
        for mime in ["image/svg+xml", "image/png", "image/jpeg", "image/webp"] {
            let svg = Raster { mime, bytes: b"<svg onload='alert(1)'/>".to_vec(), width: 10, height: 10 };
            assert_eq!(fit(&source, svg).err().as_deref(), Some("bad_picture"));
        }
    }
    #[test]
    fn a_scaler_that_does_not_shrink_and_zero_dimensions_are_refused() {
        struct Broken;
        impl Snapshot for Broken {
            fn take(&self, _: &str) -> Result<Raster, String> { unreachable!() }
            fn scale(&self, raster: Raster, _: u32, _: u32) -> Result<Raster, String> { Ok(raster) }
        }
        assert_eq!(fit(&Broken, png(MAX_BYTES + 1)).err().as_deref(), Some("bad_picture"));
        let mut invalid = png(32); invalid.width = 0;
        assert_eq!(fit(&Broken, invalid).err().as_deref(), Some("bad_picture"));
    }
    #[test]
    fn the_window_has_no_download_hook_so_wry_cancels_a_download_before_any_request_is_made() {
        // wry 0.57.1 (`wkwebview/navigation.rs`) answers a download action by whether a download hook exists. With one it
        // says Download and never asks the navigation hook, so a page's `<a download href="http://192.168.1.1/">`, or a Take
        // control click on one, makes WebKit request an address outside the origin gate; with none it says Cancel before any
        // request is made. No builder can be asked what it was given, so the source is read, as for the snapshot's calls
        // below. Only lines of code are read, so the comment in `open` can say why, and each needle is written in pieces so
        // that this test's own text cannot be what it finds.
        let source = include_str!("preview_view.rs");
        let code = source.lines().filter(|line| !line.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        assert!(!code.contains(concat!("on_down", "load")), "a download hook makes wry answer Download without asking the navigation hook");
        assert!(!code.contains(concat!("Download", "Event")), "nothing here has a download event to answer");
        // The builder this reads still holds its other hooks, so a rename of the file's calls cannot turn the above into a pass.
        assert!(code.contains(concat!(".on_navi", "gation(navigation_hook(")) && code.contains(concat!(".on_new_", "window(")));
    }
    #[test]
    fn native_snapshot_source_has_no_screen_capture_or_permission_request() {
        let source = include_str!("preview_view/mac.rs");
        for forbidden in ["CGWindowListCreateImage", "CGRequestScreenCaptureAccess", "CGPreflightScreenCaptureAccess", "SCShareableContent", "SCScreenshotManager", "CGDisplayCreateImage"] {
            assert!(!source.contains(forbidden), "{forbidden}");
        }
        assert!(source.contains("takeSnapshotWithConfiguration:"));
        assert!(source.contains("TIFFRepresentation"));
    }
    #[test]
    fn unavailable_snapshot_has_no_permission_or_capture_fallback() {
        assert_eq!(UnavailableSnapshot.take(LABEL).err().as_deref(), Some("snapshot_unavailable"));
    }
    #[test]
    fn input_is_bounded_and_only_json_values_enter_the_preview() {
        for input in [Input::Click { x: -0.1, y: 0.0 }, Input::Click { x: 1.0, y: 0.0 }, Input::Click { x: f64::NAN, y: 0.0 }, Input::Text { text: "x".repeat(4097) }] {
            assert_eq!(input.validate().err().as_deref(), Some("malformed"));
        }
        let input = Input::Text { text: "\";window.secret='bad';//\n".into() };
        input.validate().unwrap();
        assert!(input.script().unwrap().contains("\\\";window.secret='bad';//\\n"));
        assert!(serde_json::from_str::<Input>(r#"{"kind":"click","x":0,"y":0,"script":"bad"}"#).is_err());
    }
    #[test]
    fn a_window_is_built_only_for_an_owned_port_and_only_one_at_a_time() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let none: Arc<dyn PreviewPorts> = Arc::new(Listening::on(&[]));
        let owned: Arc<dyn PreviewPorts> = Arc::new(Listening::on(&[5173]));
        assert_eq!(views.open(&handle, &none, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"));
        assert!(handle.get_webview_window(LABEL).is_none() && views.live.lock().unwrap().is_none());
        let opened = views.open(&handle, &owned, 5173, "Preview".into(), "Taking control".into()).unwrap();
        assert_eq!((opened.width, opened.height), (WIDTH, HEIGHT));
        assert!(handle.get_webview_window(LABEL).is_some());
        assert_eq!(views.live.lock().unwrap().as_ref().map(|v| v.id.clone()), Some(opened.view.clone()));
        // The window has no capability and says nothing of the app: it shows only the exact preview origin.
        assert_eq!(handle.get_webview_window(LABEL).unwrap().url().unwrap(), lo(5173));
        assert_eq!(views.open(&handle, &owned, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("busy"));
    }
    #[test]
    fn a_window_for_a_preview_on_ipv6_loads_that_address_and_is_held_to_it() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let ports = Arc::new(Listening::at(&[("::1", 5173)]));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        let opened = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap();
        // The window loads the address and not `localhost`, which could be the other program on this port.
        let window = handle.get_webview_window(LABEL).unwrap();
        assert_eq!(window.url().unwrap().as_str(), "http://[::1]:5173/");
        assert_eq!(views.live.lock().unwrap().as_ref().map(|v| (v.addr, v.port)), Some(("::1".parse().unwrap(), 5173)));
        // A look finds it still there while the preview stays on that address...
        let standing = views.live.lock().unwrap().as_ref().unwrap().standing.clone();
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        assert_eq!(views.check(&handle, ports.as_ref(), &opened.view), Ok(true));
        assert!(standing.holds(Instant::now()));
        // ...and the window goes the moment the port is answered at another address: the preview's own socket is gone, and
        // the program now on `127.0.0.1` with the same port is not what this window was opened on. Its navigation hook, which
        // asks nobody but the newest look, is told so by that look.
        ports.move_to(&[("127.0.0.1", 5173)]);
        assert_eq!(views.check(&handle, ports.as_ref(), &opened.view).err().as_deref(), Some("no_preview"));
        assert!(!standing.holds(Instant::now()));
    }
    #[test]
    fn a_window_for_a_preview_on_ipv6_refuses_the_ipv4_address_and_the_name() {
        let standing = Arc::new(Standing::new());
        standing.record(true);
        let hook = navigation_hook(origin("::1".parse().unwrap(), 5173), standing.clone());
        assert!(hook(&"http://[::1]:5173/x".parse().unwrap()));
        for other in ["http://127.0.0.1:5173/", "http://localhost:5173/"] { assert!(!hook(&other.parse().unwrap()), "{other}"); }
        // Once the newest look found nothing at that address any more, there is nothing for the window to follow.
        standing.record(false);
        assert!(!hook(&"http://[::1]:5173/x".parse().unwrap()));
    }
    #[test]
    fn a_preview_that_ends_while_its_window_is_being_built_leaves_no_window_for_the_view() {
        // The port is owned when the opening is checked and gone by the time the window is there.
        struct EndsAfterOne(AtomicUsize);
        impl PreviewPorts for EndsAfterOne {
            fn listening(&self) -> Option<Vec<Listener>> { Some(if self.0.fetch_add(1, Ordering::Relaxed) == 0 { vec![on("127.0.0.1", 5173)] } else { vec![] }) }
            fn everyone(&self, _: u16) -> Option<Vec<Listener>> { Some(vec![on("127.0.0.1", 5173)]) }
            fn taken(&self, _: IpAddr, _: u16) -> Option<bool> { Some(false) }
        }
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let ports: Arc<dyn PreviewPorts> = Arc::new(EndsAfterOne(AtomicUsize::new(0)));
        assert_eq!(views.open(&handle, &ports, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("no_preview"));
    }
    #[test]
    fn a_look_closes_a_view_whose_preview_ended_or_whose_page_left_its_origin() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let ports = Arc::new(Listening::on(&[5173]));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        let id = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap().view;
        // Nothing has finished loading yet, which is not an error.
        assert_eq!(views.check(&handle, ports.as_ref(), &id), Ok(false));
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        assert_eq!(views.check(&handle, ports.as_ref(), &id), Ok(true));
        assert_eq!(views.check(&handle, ports.as_ref(), "preview-9").err().as_deref(), Some("no_view"));
        // The page leaves the exact origin.
        let window = handle.get_webview_window(LABEL).unwrap();
        window.navigate("http://127.0.0.1:5174/".parse().unwrap()).unwrap();
        assert_eq!(views.check(&handle, ports.as_ref(), &id).err().as_deref(), Some("no_preview"));
        window.navigate(lo(5173)).unwrap();
        assert_eq!(views.check(&handle, ports.as_ref(), &id), Ok(true));
        // The preview ends: the next look refuses, and so does every use of the view.
        ports.stop();
        assert_eq!(views.check(&handle, ports.as_ref(), &id).err().as_deref(), Some("no_preview"));
        assert_eq!(views.control(&handle, ports.as_ref(), &id, true).err().as_deref(), Some("no_preview"));
        assert!(!views.live.lock().unwrap().as_ref().unwrap().held);
        assert_eq!(views.picture(&handle, ports.as_ref(), &id).err().as_deref(), Some("no_preview"));
    }
    #[test]
    fn input_reaches_the_window_only_between_a_take_control_and_its_release() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Arc::new(Views::default());
        let ports = Arc::new(Listening::on(&[5173]));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        let id = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap().view;
        let click = || Input::Click { x: 0.5, y: 0.5 };
        let held = || views.live.lock().unwrap().as_ref().unwrap().held;
        // A page that has not finished loading can neither be armed nor typed into.
        assert_eq!(views.control(&handle, ports.as_ref(), &id, true).err().as_deref(), Some("loading"));
        assert!(!held());
        assert_eq!(views.input(&handle, ports.as_ref(), &id, click()).err().as_deref(), Some("loading"));
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        // Loaded but not held: dropped, and said to be.
        assert_eq!(views.input(&handle, ports.as_ref(), &id, click()), Ok(false));
        assert_eq!(views.input(&handle, ports.as_ref(), &id, Input::Text { text: "hello".into() }), Ok(false));
        // Held: delivered. Released: dropped again.
        views.control(&handle, ports.as_ref(), &id, true).unwrap();
        assert!(held());
        assert_eq!(views.input(&handle, ports.as_ref(), &id, click()), Ok(true));
        assert_eq!(views.input(&handle, ports.as_ref(), &id, Input::Text { text: "hello".into() }), Ok(true));
        views.control(&handle, ports.as_ref(), &id, false).unwrap();
        assert!(!held());
        assert_eq!(views.input(&handle, ports.as_ref(), &id, click()), Ok(false));
        // Not this view's name, and what is not an input at all, never get as far as the window.
        assert_eq!(views.input(&handle, ports.as_ref(), "preview-9", click()).err().as_deref(), Some("no_view"));
        assert_eq!(views.control(&handle, ports.as_ref(), "preview-9", true).err().as_deref(), Some("no_view"));
        assert_eq!(views.input(&handle, ports.as_ref(), &id, Input::Click { x: 1.5, y: 0.5 }).err().as_deref(), Some("malformed"));
        // A page that left its origin during the hold stops receiving input, and the hold goes with the window.
        views.control(&handle, ports.as_ref(), &id, true).unwrap();
        handle.get_webview_window(LABEL).unwrap().navigate("http://127.0.0.1:5174/".parse().unwrap()).unwrap();
        assert_eq!(views.input(&handle, ports.as_ref(), &id, click()).err().as_deref(), Some("no_preview"));
    }
    #[test]
    fn a_picture_is_taken_only_of_a_loaded_page_and_a_view_is_closed_by_its_own_name() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let source = Arc::new(Scripted::default());
        let views = Views { snapshot: Box::new(Shared(source.clone())), ..Views::default() };
        let ports = Arc::new(Listening::on(&[5173]));
        let dynamic: Arc<dyn PreviewPorts> = ports.clone();
        let id = views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).unwrap().view;
        // Still loading: no snapshot is asked for.
        assert!(views.picture(&handle, ports.as_ref(), &id).unwrap().is_none());
        assert_eq!(source.takes.load(Ordering::Relaxed), 0);
        views.live.lock().unwrap().as_ref().unwrap().ready.store(true, Ordering::Release);
        *source.next.lock().unwrap() = Some(Ok(png(32)));
        assert!(views.picture(&handle, ports.as_ref(), &id).unwrap().is_some());
        assert_eq!(source.takes.load(Ordering::Relaxed), 1);
        // Closing by another view's name changes nothing; by its own, the window is asked to go.
        assert_eq!(views.close(&handle, "preview-9").err().as_deref(), Some("no_view"));
        assert!(views.live.lock().unwrap().is_some());
        views.close(&handle, &id).unwrap();
        // Tauri destroys a window asynchronously, so its slot is freed by the window's own event, not here: a new opening
        // in between is refused as busy instead of losing its slot to that late event.
        assert!(views.live.lock().unwrap().is_some());
        assert_eq!(views.open(&handle, &dynamic, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("busy"));
    }
    #[test]
    fn a_view_that_never_got_a_window_frees_its_slot_when_closed() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        let id = views.prepare(&Listening::on(&[5173]), 5173, "Preview".into(), "Taking control".into()).unwrap();
        assert!(handle.get_webview_window(LABEL).is_none());
        assert_eq!(views.close(&handle, "preview-9").err().as_deref(), Some("no_view"));
        assert!(views.live.lock().unwrap().is_some());
        views.close(&handle, &id).unwrap();
        assert!(views.live.lock().unwrap().is_none());
        assert_eq!(views.close(&handle, &id).err().as_deref(), Some("no_view"));
    }
    #[test]
    fn a_page_that_loads_again_closes_the_views_it_can_no_longer_name() {
        let app = tauri::test::mock_app(); let handle = app.handle().clone();
        let views = Views::default();
        // Nothing open is nothing to do, and a slot whose window never came is freed.
        views.close_all(&handle);
        views.prepare(&Listening::on(&[5173]), 5173, "Preview".into(), "Taking control".into()).unwrap();
        views.close_all(&handle);
        assert!(views.live.lock().unwrap().is_none());
        // A view with its window: the window is asked to go, and its slot waits for the window's own end, as in `close`, so a
        // new opening in between is refused as busy and cannot lose its slot to that late event.
        let owned: Arc<dyn PreviewPorts> = Arc::new(Listening::on(&[5173]));
        views.open(&handle, &owned, 5173, "Preview".into(), "Taking control".into()).unwrap();
        assert!(handle.get_webview_window(LABEL).is_some());
        views.close_all(&handle);
        assert!(views.live.lock().unwrap().is_some());
        assert_eq!(views.open(&handle, &owned, 5173, "Preview".into(), "Taking control".into()).err().as_deref(), Some("busy"));
    }
    #[test]
    fn the_navigation_hook_asks_the_newest_look_and_the_load_hook_needs_a_finished_page_on_the_origin() {
        let (gone, there) = (Arc::new(Standing::new()), Arc::new(Standing::new()));
        gone.record(false);
        there.record(true);
        let ends = navigation_hook(lo(5173), gone);
        let stands = navigation_hook(lo(5173), there);
        let page: Url = "http://127.0.0.1:5173/a?b=c".parse().unwrap();
        assert!(stands(&page) && !ends(&page));
        assert!(!stands(&"http://127.0.0.1:5174/".parse().unwrap()) && !stands(&"https://example.com/".parse().unwrap()));
        let (ready, waiting) = (AtomicBool::new(false), Mutex::new(Instant::now() - Duration::from_secs(30)));
        page_loaded(&ready, &waiting, PageLoadEvent::Started, &page, &lo(5173));
        assert!(!ready.load(Ordering::Acquire) && waiting.lock().unwrap().elapsed() < Duration::from_secs(5));
        page_loaded(&ready, &waiting, PageLoadEvent::Finished, &page, &lo(5173));
        assert!(ready.load(Ordering::Acquire));
        // A page that finished somewhere else, or one that begins again, is not ready.
        page_loaded(&ready, &waiting, PageLoadEvent::Finished, &"http://127.0.0.1:5174/".parse().unwrap(), &lo(5173));
        assert!(!ready.load(Ordering::Acquire));
        page_loaded(&ready, &waiting, PageLoadEvent::Finished, &page, &lo(5173));
        page_loaded(&ready, &waiting, PageLoadEvent::Started, &page, &lo(5173));
        assert!(!ready.load(Ordering::Acquire));
    }

    /// The probe against real sockets on this Mac's loopback (item 108m, the lead's second review).
    #[cfg(target_os = "macos")]
    mod probe {
        use super::*;
        use std::io::ErrorKind;
        use std::os::fd::{AsRawFd, FromRawFd, RawFd};
        use std::os::unix::net::UnixStream;
        use std::os::unix::process::CommandExt;
        use std::process::{Command, Stdio};
        use std::sync::atomic::AtomicU32;

        // From the SDK's sys/fileport.h and mach/mach_port.h, which the libc crate does not bind.
        extern "C" {
            fn fileport_makeport(fd: libc::c_int, port: *mut libc::mach_port_t) -> libc::c_int;
            fn mach_port_deallocate(task: libc::mach_port_t, name: libc::mach_port_t) -> libc::kern_return_t;
            static mach_task_self_: libc::mach_port_t;
        }

        /// A listening TCP socket of this test's on `addr` and `port`, made as a server makes one: SO_REUSEADDR, as Node
        /// sets it on every server, and SO_REUSEPORT as well when `share`. It is made as the probe makes its own
        /// (`lone_socket`), so that no program another test starts meanwhile keeps it open after the test lets it go.
        ///
        /// It waits, up to five seconds, for the address to be bindable (`until`), since a test that has just seen the
        /// address free (`free`) still cannot count on it: the probe that saw it free made a socket there and let it go
        /// a moment before, and where macOS does not keep `FD_CLOFORK` a program another test of the crate started in
        /// that moment holds the socket until it runs its own program (item 108n: CI's run 46724927412 failed here, at
        /// 127.0.0.1 and port 36000, where it had not waited). An address that is still taken after the wait is held.
        fn server(addr: IpAddr, port: u16, share: bool) -> std::net::TcpListener {
            let mut made = None;
            until(|| {
                made = try_server(addr, port, share);
                made.is_some()
            });
            made.unwrap_or_else(|| panic!("{addr} {port} is taken"))
        }

        /// `server`, or None when the address and port are taken.
        fn try_server(addr: IpAddr, port: u16, share: bool) -> Option<std::net::TcpListener> {
            let listener = try_bound(addr, port, share)?;
            assert_eq!(unsafe { libc::listen(listener.as_raw_fd(), 8) }, 0, "listen: {}", std::io::Error::last_os_error());
            Some(listener)
        }

        /// `try_server`'s socket as far as its bind, which never listens: it holds `addr` and `port` as a server does, and
        /// is no listener that a read of the sockets on the port could count. None when the address and port are taken.
        fn try_bound(addr: IpAddr, port: u16, share: bool) -> Option<std::net::TcpListener> {
            let listener = std::net::TcpListener::from(lone_socket(if addr.is_ipv4() { libc::AF_INET } else { libc::AF_INET6 }).unwrap());
            let fd = listener.as_raw_fd();
            unsafe {
                let one: libc::c_int = 1;
                let options: &[libc::c_int] = if share { &[libc::SO_REUSEADDR, libc::SO_REUSEPORT] } else { &[libc::SO_REUSEADDR] };
                for &option in options {
                    let set = libc::setsockopt(fd, libc::SOL_SOCKET, option, (&one as *const libc::c_int).cast(), std::mem::size_of::<libc::c_int>() as libc::socklen_t);
                    assert_eq!(set, 0, "setsockopt: {}", std::io::Error::last_os_error());
                }
                if bind_to(fd, addr, port) != 0 {
                    let e = std::io::Error::last_os_error();
                    assert_eq!(e.raw_os_error(), Some(libc::EADDRINUSE), "bind {addr} {port}: {e}");
                    return None;
                }
            }
            Some(listener)
        }

        /// The ports the tests' previews stand on, each given to one test and no other. They are below the range macOS hands
        /// out for port 0 (49152 and up): another test's socket bound to port 0 on exactly a loopback address could
        /// otherwise be given this very port, which a wildcard does not keep from it, and stand where the probe looks.
        ///
        /// A clock cannot choose them (item 108n): macOS's reads in whole microseconds, so a choice of `nanos % 25000` had
        /// 25 first choices, and tests that started together took the same one. A bind does not keep two of them apart
        /// either: a preview on `::` binds beside one on `0.0.0.0` (the other order is refused), and a test that counts the
        /// listeners on its port then counts the other's too. So a run takes its ports from a block of a hundred that its
        /// process id picks (runs side by side have ids close together, and ids less than 250 apart pick different
        /// blocks), and every test of the run takes the next.
        struct Ports(AtomicU32);
        impl Ports {
            /// The first port of the first block, and how many blocks of a hundred there are: the last port is 44,999.
            const FIRST: u32 = 20_000;
            const BLOCK: u32 = 100;
            const BLOCKS: u32 = 250;

            /// The next port of this run's block, or None once all of them are given.
            fn take(&self) -> Option<u16> {
                let n = self.0.fetch_add(1, Ordering::Relaxed);
                (n < Self::BLOCK).then(|| (Self::FIRST + std::process::id() % Self::BLOCKS * Self::BLOCK + n) as u16)
            }
        }
        static PORTS: Ports = Ports(AtomicU32::new(0));

        /// A preview's server on `wildcard`, on a port of this run's block (`Ports`) that nothing else holds.
        fn preview(wildcard: IpAddr) -> (std::net::TcpListener, u16) {
            preview_from(wildcard, std::iter::from_fn(|| PORTS.take()))
        }

        /// `preview`, on the first of `ports` that is clear: no socket of any program on this Mac is bound to it at the
        /// wildcards or the loopback addresses the tests use, as a dev server on `localhost` or a run of these tests beside
        /// this one would be. Each is found by binding there, as the probe finds one, with a socket that never listens.
        fn preview_from(wildcard: IpAddr, mut ports: impl Iterator<Item = u16>) -> (std::net::TcpListener, u16) {
            const ADDRESSES: [IpAddr; 4] = [IpAddr::V4(Ipv4Addr::UNSPECIFIED), IpAddr::V6(Ipv6Addr::UNSPECIFIED), IpAddr::V4(Ipv4Addr::LOCALHOST), IpAddr::V6(Ipv6Addr::LOCALHOST)];
            ports
                .find_map(|port| {
                    if !ADDRESSES.iter().all(|&addr| try_bound(addr, port, false).is_some()) {
                        return None;
                    }
                    try_server(wildcard, port, false).map(|server| (server, port))
                })
                .expect("a port of this run's block that nothing else holds")
        }

        /// The port a socket is bound to, 0 for one bound to nothing.
        fn local_port(socket: &impl AsRawFd) -> u16 {
            let mut addr: libc::sockaddr_in6 = unsafe { std::mem::zeroed() };
            let mut len = std::mem::size_of::<libc::sockaddr_in6>() as libc::socklen_t;
            assert_eq!(unsafe { libc::getsockname(socket.as_raw_fd(), (&mut addr as *mut libc::sockaddr_in6).cast(), &mut len) }, 0);
            u16::from_be(addr.sin6_port)
        }

        /// Sends `fd` over `via` as one SCM_RIGHTS message, which holds the socket from then on until someone receives it.
        fn send_descriptor(via: &UnixStream, fd: RawFd) {
            let mut byte = [0u8; 1];
            let mut iov = libc::iovec { iov_base: byte.as_mut_ptr().cast(), iov_len: 1 };
            // Room for one descriptor's control message, aligned as the kernel reads one.
            let mut control = [0u64; 4];
            unsafe {
                let space = libc::CMSG_SPACE(std::mem::size_of::<RawFd>() as libc::c_uint) as usize;
                assert!(space <= std::mem::size_of_val(&control));
                let mut msg: libc::msghdr = std::mem::zeroed();
                msg.msg_iov = &mut iov;
                msg.msg_iovlen = 1;
                msg.msg_control = control.as_mut_ptr().cast();
                msg.msg_controllen = space as libc::socklen_t;
                let cmsg = libc::CMSG_FIRSTHDR(&msg);
                (*cmsg).cmsg_level = libc::SOL_SOCKET;
                (*cmsg).cmsg_type = libc::SCM_RIGHTS;
                (*cmsg).cmsg_len = libc::CMSG_LEN(std::mem::size_of::<RawFd>() as libc::c_uint) as libc::socklen_t;
                std::ptr::copy_nonoverlapping((&fd as *const RawFd).cast::<u8>(), libc::CMSG_DATA(cmsg), std::mem::size_of::<RawFd>());
                assert_eq!(libc::sendmsg(via.as_raw_fd(), &msg, 0), 1, "sendmsg: {}", std::io::Error::last_os_error());
            }
        }

        /// Waits up to five seconds for `check`, so a test does not depend on how busy the machine is.
        fn until(mut check: impl FnMut() -> bool) -> bool {
            for _ in 0..500 {
                if check() { return true; }
                std::thread::sleep(Duration::from_millis(10));
            }
            check()
        }

        /// Whether nothing holds exactly `addr` and `port`, waiting up to five seconds for it. Where macOS does not keep
        /// `FD_CLOFORK` (the system on CI's runner takes the flag and drops it), a program another test starts holds every
        /// socket of this process, close-on-exec ones too, until it runs its own program, so a socket the test let go of
        /// can stay a moment longer. The probe's own is such a socket, so an address that `free` has found free can be
        /// taken again a moment later, and the test that binds there next waits for that too (`server`).
        fn free(addr: IpAddr, port: u16) -> bool {
            until(|| bound_at(addr, port) == Ok(false))
        }

        /// The read of every listener on `port`, each socket once: a socket two processes hold for a moment (one started
        /// while it was open) is in both their descriptor tables.
        fn read_once(port: u16) -> Vec<Listener> {
            let mut all = crate::running::listening_on(port).unwrap();
            all.sort();
            all.dedup();
            all
        }

        /// Whether this system keeps `FD_CLOFORK` on a descriptor that is given it: macOS 27 does, and the system on CI's
        /// runner takes the flag and drops it.
        fn clofork_kept() -> bool {
            use std::os::fd::OwnedFd;
            let raw = unsafe { libc::socket(libc::AF_INET6, libc::SOCK_STREAM, 0) };
            assert!(raw >= 0);
            let socket = unsafe { OwnedFd::from_raw_fd(raw) };
            unsafe { libc::fcntl(socket.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC | FD_CLOFORK) };
            let flags = unsafe { libc::fcntl(socket.as_raw_fd(), libc::F_GETFD) };
            flags & FD_CLOFORK != 0
        }

        /// The gate over the app's own reads and probe, with `0`, a socket of the test's, standing for the preview's.
        struct Real(Vec<Listener>);
        impl PreviewPorts for Real {
            fn listening(&self) -> Option<Vec<Listener>> { Some(self.0.clone()) }
            fn everyone(&self, port: u16) -> Option<Vec<Listener>> { crate::running::listening_on(port).ok() }
            fn taken(&self, addr: IpAddr, port: u16) -> Option<bool> { taken_at(addr, port) }
        }

        #[test]
        fn the_bind_finds_a_socket_on_exactly_the_address_beside_a_wildcard_in_either_family_and_nothing_else() {
            for (wildcard, loopback) in [("0.0.0.0", "127.0.0.1"), ("::", "::1")] {
                let (wildcard, loopback): (IpAddr, IpAddr) = (wildcard.parse().unwrap(), loopback.parse().unwrap());
                let (preview, port) = preview(wildcard);
                // The preview's wildcard alone: the bind beside it is let through, and is gone with its socket, so the next is too.
                assert!(free(loopback, port), "{loopback}");
                assert!(free(loopback, port), "{loopback}");
                // A server on exactly the loopback address, as Node makes one, and one that sets SO_REUSEPORT too, beside which
                // a probe that set it as well would bind.
                for share in [false, true] {
                    let shadow = server(loopback, port, share);
                    assert_eq!(bound_at(loopback, port), Ok(true), "{loopback}, SO_REUSEPORT {share}");
                    drop(shadow);
                    assert!(free(loopback, port), "{loopback} after SO_REUSEPORT {share}");
                }
                drop(preview);
            }
            // An address this Mac does not have is no answer at all, which the gate takes as a refusal.
            assert!(bound_at("192.0.2.1".parse().unwrap(), 47_000).is_err());
            assert_eq!(taken_at("192.0.2.1".parse().unwrap(), 47_000), None);
        }

        /// The reviewer's case, made real: a socket on exactly `::1` beside a preview's wildcard that no descriptor table
        /// holds, first as a Mach fileport of this process's, then in an SCM_RIGHTS message a child keeps unread. Each takes
        /// the connections to `[::1]`, the read of every listener never sees it, and the bind finds it.
        #[test]
        fn a_socket_in_no_descriptor_table_is_missed_by_the_read_and_found_by_the_bind_so_the_window_stays_shut() {
            let v6: IpAddr = "::1".parse().unwrap();
            // The preview, on the wildcard `::` as Next.js and Express listen, named as the read names it: the one listener on
            // its port.
            let (preview, port) = preview("::".parse().unwrap());
            let own = read_once(port);
            assert_eq!(own.len(), 1, "{own:?}");
            let gate = Real(own.clone());
            assert!(until(|| gate.address(port) == Some(v6)));
            // A program of this user's binds exactly `::1` with the port and keeps the socket as a fileport: once its
            // descriptor is closed no process holds it in a descriptor table, and it still listens.
            let shadow = server(v6, port, false);
            let mut fileport: libc::mach_port_t = 0;
            assert_eq!(unsafe { fileport_makeport(shadow.as_raw_fd(), &mut fileport) }, 0, "fileport_makeport: {}", std::io::Error::last_os_error());
            drop(shadow);
            // The read of every listener finds the preview alone on the port, though a connection to `[::1]` is the hidden
            // socket's and the preview has nothing to accept.
            assert!(until(|| read_once(port) == own), "{:?}", read_once(port));
            let client = std::net::TcpStream::connect_timeout(&SocketAddr::new(v6, port), Duration::from_secs(3)).expect("a connection to the hidden socket");
            preview.set_nonblocking(true).unwrap();
            assert_eq!(preview.accept().map(|_| ()).unwrap_err().kind(), ErrorKind::WouldBlock);
            // The bind finds it, so a window neither opens nor stays.
            assert_eq!(bound_at(v6, port), Ok(true));
            assert_eq!(gate.address(port), None);
            assert!(!gate.owns(v6, port));
            // The fileport let go, the socket ends with its last reference, and the window may open again.
            drop(client);
            assert_eq!(unsafe { mach_port_deallocate(mach_task_self_, fileport) }, 0);
            assert!(free(v6, port), "the fileport's socket outlived it");
            assert!(until(|| gate.address(port) == Some(v6)));
            // A child keeps it in an SCM_RIGHTS message nobody has received: the child holds the unix socket the message
            // waits in, and no descriptor of the socket itself.
            let shadow = server(v6, port, false);
            let (keep, held) = UnixStream::pair().unwrap();
            send_descriptor(&keep, shadow.as_raw_fd());
            drop(shadow);
            let fd = held.as_raw_fd();
            let mut child = unsafe {
                Command::new("sleep")
                    .arg("30")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .pre_exec(move || if libc::dup(fd) >= 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) })
                    .spawn()
                    .unwrap()
            };
            drop((keep, held));
            assert!(until(|| read_once(port) == own), "{:?}", read_once(port));
            assert_eq!(bound_at(v6, port), Ok(true));
            assert_eq!(gate.address(port), None);
            // The child ends, and the message and the socket in it with it.
            let _ = child.kill();
            let _ = child.wait();
            assert!(free(v6, port), "the message's socket outlived the child");
            assert!(until(|| gate.address(port) == Some(v6)));
            drop(preview);
        }

        /// The probe's sockets are this process's alone: left out of every process made from it, and never used while
        /// another holder has one, so no program this app starts can keep a probe bound at a preview's address, where a
        /// socket that does not listen drops every new connection the preview's wildcard would have taken.
        #[test]
        fn the_probe_binds_only_a_socket_no_other_process_holds_or_can_come_to_hold() {
            use std::os::fd::OwnedFd;
            let socket = lone_socket(libc::AF_INET6).unwrap();
            let fd = socket.as_raw_fd();
            // Close-on-exec, and close-on-fork wherever the system keeps that flag.
            let flags = unsafe { libc::fcntl(fd, libc::F_GETFD) };
            assert_eq!(flags & libc::FD_CLOEXEC, libc::FD_CLOEXEC);
            assert_eq!(flags & FD_CLOFORK != 0, clofork_kept(), "{flags}");
            assert!(until(|| crate::running::socket_shared(fd) == Ok(false)));
            // Another descriptor is another holder, and so is a program that inherited one, until it ends.
            let copy = unsafe { OwnedFd::from_raw_fd(libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 0)) };
            assert_eq!(crate::running::socket_shared(fd), Ok(true));
            let inherited = copy.as_raw_fd();
            let mut child = unsafe {
                Command::new("sleep")
                    .arg("30")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .pre_exec(move || if libc::dup(inherited) >= 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) })
                    .spawn()
                    .unwrap()
            };
            drop(copy);
            assert_eq!(crate::running::socket_shared(fd), Ok(true));
            let _ = child.kill();
            let _ = child.wait();
            assert!(until(|| crate::running::socket_shared(fd) == Ok(false)), "the program's copy outlived it");
            // A socket another holder got before its flags were set, as a program started at that moment would (a test's
            // duplicate stands in for it), is never the one used: another is made, and the first stays bound to nothing
            // though the one used is bound.
            let mut first: Option<OwnedFd> = None;
            let used = lone_socket_with(libc::AF_INET6, |made| {
                if first.is_none() {
                    first = Some(unsafe { OwnedFd::from_raw_fd(libc::dup(made)) });
                }
            })
            .unwrap();
            let first = first.unwrap();
            assert_eq!(bind_to(used.as_raw_fd(), "::1".parse().unwrap(), 0), 0, "bind: {}", std::io::Error::last_os_error());
            assert_ne!(local_port(&used), 0);
            assert_eq!(local_port(&first), 0, "the socket another holder had was the one used");
        }

        /// Looks run on as many threads as the commands that make them, and two probes at once would each find the other's
        /// socket and close a window nobody shadows, so a probe binds only while it holds `PROBING`: one asked while another
        /// holds it waits, and binds once it is let go.
        #[test]
        fn a_probe_waits_while_another_binds() {
            let (preview, port) = preview("::".parse().unwrap());
            let v6: IpAddr = "::1".parse().unwrap();
            let holding = PROBING.lock().unwrap_or_else(|e| e.into_inner());
            let (tx, rx) = std::sync::mpsc::channel();
            let waiting = std::thread::spawn(move || tx.send(bound_at(v6, port)).unwrap());
            assert!(rx.recv_timeout(Duration::from_millis(300)).is_err(), "a probe bound while another held the lock");
            drop(holding);
            let answer = rx.recv_timeout(Duration::from_secs(5)).expect("the probe never bound after the lock was let go");
            assert!(answer.is_ok(), "{answer:?}");
            waiting.join().unwrap();
            assert!(free(v6, port));
            drop(preview);
        }

        /// Every port the previews stand on is given once (item 108n: two tests that took the same one each counted the
        /// other's listener), from one block, below the ports macOS hands out for port 0, and the block ends.
        #[test]
        fn no_two_tests_are_given_the_same_port_and_every_port_is_below_those_macos_hands_out() {
            let ports = Ports(AtomicU32::new(0));
            // Asked from four threads at once, as the tests ask.
            let given: Vec<u16> = std::thread::scope(|s| {
                let threads: Vec<_> = (0..4).map(|_| s.spawn(|| std::iter::from_fn(|| ports.take()).collect::<Vec<_>>())).collect();
                threads.into_iter().flat_map(|t| t.join().unwrap()).collect()
            });
            let distinct: std::collections::HashSet<_> = given.iter().collect();
            assert_eq!((given.len(), distinct.len()), (Ports::BLOCK as usize, Ports::BLOCK as usize), "{given:?}");
            let (low, high) = (u32::from(*given.iter().min().unwrap()), u32::from(*given.iter().max().unwrap()));
            assert_eq!(high - low, Ports::BLOCK - 1, "one block");
            assert_eq!((low - Ports::FIRST) % Ports::BLOCK, 0, "a block starts at a multiple of its size");
            assert!(low >= Ports::FIRST && high < Ports::FIRST + Ports::BLOCKS * Ports::BLOCK && high < 49_152, "{low} to {high}");
            assert_eq!(ports.take(), None, "a block ends");
        }

        /// A preview is never put on a port that something else holds at an address the tests use, though a wildcard of its
        /// own would bind there: a program on exactly a loopback address, or on either family's wildcard.
        #[test]
        fn a_preview_passes_over_a_port_something_else_holds_at_any_address_the_tests_use() {
            for holder in ["0.0.0.0", "::", "127.0.0.1", "::1"] {
                let holder: IpAddr = holder.parse().unwrap();
                // Ports of this round's own, since the previews of earlier rounds may be held a moment longer.
                let taken = PORTS.take().unwrap();
                let held = server(holder, taken, false);
                let (preview, port) = preview_from(IpAddr::V6(Ipv6Addr::UNSPECIFIED), std::iter::once(taken).chain(std::iter::from_fn(|| PORTS.take())));
                assert_ne!(port, taken, "a port that {holder} holds was used");
                drop((preview, held));
            }
        }

        /// A bind that is refused is tried again until the socket in the way is let go (item 108n): a program another test
        /// started holds the probe's socket for a moment after the probe lets it go, and `server` binds there next.
        #[test]
        fn a_server_waits_for_the_socket_still_in_its_way_to_be_let_go() {
            let v6 = IpAddr::V6(Ipv6Addr::LOCALHOST);
            let (preview, port) = preview(IpAddr::V6(Ipv6Addr::UNSPECIFIED));
            let in_the_way = server(v6, port, false);
            let waiting = std::thread::spawn(move || server(v6, port, false));
            std::thread::sleep(Duration::from_millis(300));
            assert!(!waiting.is_finished(), "a server bound, or gave up, while the address was still held");
            drop(in_the_way);
            // A server that gave up has panicked, which `join` reports.
            drop(waiting.join().expect("the server never bound after the socket in its way was let go"));
            drop(preview);
        }
    }
}
