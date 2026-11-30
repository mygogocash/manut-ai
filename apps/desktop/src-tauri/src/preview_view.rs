//! A preview from this machine, isolated from the app and sent to a client as raster pictures only.
//!
//! On macOS the source is WKWebView's own snapshot, reached through Tauri's with_webview and the exact selector in
//! the locked bindings. ImageIO encodes and scales its pixels in memory. Nothing here captures the screen or asks for
//! permission. Tests drive the small Snapshot boundary with a stand-in and exercise the real ImageIO encoder headlessly.

use crate::preview::Previews;
use crate::running::{Kind, PortRow, Root};
use data_encoding::BASE64URL_NOPAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowResponse, PageLoadEvent};

#[cfg(target_os = "macos")]
mod mac;
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};

/// This fixed label has no capability and is refused explicitly by the shell's caller guard.
pub const LABEL: &str = "preview-view";
const MAX_BYTES: usize = 4 * 1024 * 1024;
const WIDTH: u32 = 1100;
const HEIGHT: u32 = 760;
/// How long a page may take to finish loading before its window is closed. A dev server's first compile of a page can take
/// tens of seconds, so this is longer than the outpost's wait for an answer; a page that never loads still ends.
const LOAD_PATIENCE: Duration = Duration::from_secs(60);

fn allowed_port(port: u16, rows: &[PortRow]) -> bool {
    port != 0 && rows.iter().any(|row| row.kind == Kind::Preview && row.ports.contains(&port))
}

fn ports(previews: &Previews) -> Result<Vec<PortRow>, String> {
    // Only preview roots are inspected. A terminal or chat that happens to own the requested port never qualifies.
    let roots: Vec<_> = previews.roots().into_iter().map(|(session, pid, folder, started)| Root {
        kind: Kind::Preview, session, pid, folder, started,
    }).collect();
    crate::running::lane_ports(&crate::user_home()?, &roots)
}

/// Whether a port is one this machine's own previews listen on, asked afresh each time since a preview can end at any
/// moment. The shell's `Previews` answers it in the app; the tests give a fixed list, so the gates that call it are tested
/// without starting a process.
trait PreviewPorts: Send + Sync {
    fn owns(&self, port: u16) -> bool;
}
impl PreviewPorts for Previews {
    fn owns(&self, port: u16) -> bool {
        ports(self).is_ok_and(|rows| allowed_port(port, &rows))
    }
}

fn origin(port: u16) -> Url {
    // A request supplies only a number, never an address, hostname, path, query or credentials.
    Url::parse(&format!("http://localhost:{port}/")).expect("a nonzero u16 makes a loopback URL")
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
fn deliver(live: Option<&Live>, id: &str, abandoned: bool, send: impl FnOnce(u16) -> Result<(), String>) -> Result<bool, String> {
    let view = live.filter(|v| v.id == id).ok_or("no_view")?;
    deliver_if_held(view.held, abandoned || !view.ready.load(Ordering::Acquire), || send(view.port))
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

struct Live { id: String, port: u16, title: String, control_title: String, held: bool, frames: Frames, ready: Arc<AtomicBool>, waiting_since: Arc<Mutex<Instant>> }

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
        let mut views = Self::default();
        #[cfg(target_os = "macos")]
        { views.snapshot = Box::new(NativeSnapshot { app }); }
        #[cfg(not(target_os = "macos"))]
        { let _ = app; }
        views
    }

    /// The opening boundary runs before a window is built. Only a live listener owned by a preview can reserve its slot.
    fn prepare(&self, previews: &dyn PreviewPorts, port: u16, title: String, control_title: String) -> Result<String, String> {
        if !previews.owns(port) { return Err("no_preview".into()); }
        if [&title, &control_title].iter().any(|s| s.trim().is_empty() || s.chars().count() > 160 || s.chars().any(char::is_control)) {
            return Err("malformed".into());
        }
        let id = format!("preview-{}", self.next.fetch_add(1, Ordering::Relaxed));
        {
            let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            if live.is_some() { return Err("busy".into()); }
            *live = Some(Live { id: id.clone(), port, title: title.clone(), control_title, held: false, frames: Frames::default(), ready: Arc::new(AtomicBool::new(false)), waiting_since: Arc::new(Mutex::new(Instant::now())) });
        }
        Ok(id)
    }

    fn open(&self, app: &AppHandle, previews: &Arc<dyn PreviewPorts>, port: u16, title: String, control_title: String) -> Result<Opened, String> {
        let id = self.prepare(previews.as_ref(), port, title.clone(), control_title)?;
        let (ready, waiting_since) = {
            let live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let view = live.as_ref().filter(|v| v.id == id).ok_or("no_view")?;
            (view.ready.clone(), view.waiting_since.clone())
        };
        let expected = origin(port);
        let load_origin = expected.clone();
        let watched = previews.clone();
        let target = expected.clone();
        let result = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(target))
            .title(title).inner_size(WIDTH as f64, HEIGHT as f64).max_inner_size(2048.0, 1536.0).focused(false).visible(true)
            .incognito(true).devtools(false)
            .on_navigation(move |url| navigation_ok(url, &expected, || watched.owns(port)))
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_page_load(move |_, payload| {
                if payload.event() == PageLoadEvent::Started { *waiting_since.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now(); }
                ready.store(payload.event() == PageLoadEvent::Finished && navigation_allowed(payload.url(), &load_origin), Ordering::Release);
            })
            .build();
        if result.is_err() || !previews.owns(port) {
            let _ = self.close(app, &id);
            return Err("no_preview".into());
        }
        Ok(Opened { view: id, width: WIDTH, height: HEIGHT })
    }

    /// Whether the page is loaded and showing, and an error when the window has to go: the preview ended, the page left its
    /// origin, or it did not load in time. A window that has to go is closed here, before the caller hears of it.
    fn check(&self, app: &AppHandle, previews: &dyn PreviewPorts, id: &str) -> Result<bool, String> {
        let (port, ready, waited_too_long) = {
            let live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let view = live.as_ref().filter(|v| v.id == id).ok_or("no_view")?;
            let waited = view.waiting_since.lock().unwrap_or_else(|e| e.into_inner()).elapsed() > LOAD_PATIENCE;
            (view.port, view.ready.load(Ordering::Acquire), waited)
        };
        let window = app.get_webview_window(LABEL).ok_or("no_view")?;
        let address = window.url().ok();
        match look(previews.owns(port), ready, waited_too_long, address.as_ref(), &origin(port)) {
            Look::Ready => Ok(true),
            Look::Loading => Ok(false),
            Look::Gone => { let _ = self.close(app, id); Err("no_preview".into()) }
        }
    }

    fn picture(&self, app: &AppHandle, previews: &dyn PreviewPorts, id: &str) -> Result<Option<Picture>, String> {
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

    fn control(&self, app: &AppHandle, previews: &dyn PreviewPorts, id: &str, held: bool) -> Result<(), String> {
        let loaded = self.check(app, previews, id)?;
        let window = app.get_webview_window(LABEL).ok_or("no_view")?;
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        set_control(live.as_mut(), id, held, loaded, |title| window.set_title(title).map_err(|e| e.to_string()))
    }

    fn input(self: &Arc<Self>, app: &AppHandle, previews: &dyn PreviewPorts, id: &str, input: Input) -> Result<bool, String> {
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
            let result = deliver(live.as_ref(), &id, queued_cancelled.load(Ordering::Acquire), |port| {
                let window = app_on_main.get_webview_window(LABEL).ok_or("no_view".to_string())?;
                if !window.url().is_ok_and(|url| navigation_allowed(&url, &origin(port))) { return Err("no_preview".into()); }
                window.eval(source).map_err(|_| "no_view".to_string())
            });
            let _ = tx.send(result);
        }).map_err(|_| "no_view")?;
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(result) => result,
            Err(_) => { cancelled.store(true, Ordering::Release); Err("no_view".into()) }
        }
    }

    fn close(&self, app: &AppHandle, id: &str) -> Result<(), String> {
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
    if let Some(views) = app.try_state::<Arc<Views>>() {
        *views.live.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.destroy(); }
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

    fn row(kind: Kind, ports: Vec<u16>) -> PortRow {
        PortRow { kind, session: 1, folder: String::new(), ports, config: None, url: None }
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
        assert!(allowed_port(5173, &rows)); assert!(!allowed_port(5174, &rows)); assert!(!allowed_port(9999, &rows));
        assert!(!allowed_port(8888, &rows)); assert!(!allowed_port(5173, &[])); assert!(!allowed_port(0, &[row(Kind::Preview, vec![0])]));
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
    /// Ports a test says this machine's previews listen on.
    struct Listening(Vec<u16>);
    impl PreviewPorts for Listening {
        fn owns(&self, port: u16) -> bool { self.0.contains(&port) }
    }
    fn live(port: u16) -> Live {
        Live { id: "preview-1".into(), port, title: "Preview".into(), control_title: "Taking control".into(), held: false, frames: Frames::default(),
            ready: Arc::new(AtomicBool::new(true)), waiting_since: Arc::new(Mutex::new(Instant::now())) }
    }
    #[test]
    fn the_one_slot_is_reserved_only_for_a_port_a_preview_owns() {
        let views = Views::default();
        let (none, some) = (Listening(vec![]), Listening(vec![5173]));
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
    #[test]
    fn navigation_needs_the_preview_to_still_own_its_port() {
        let expected = origin(5173);
        let same: Url = "http://localhost:5173/page".parse().unwrap();
        assert!(navigation_ok(&same, &expected, || true));
        assert!(!navigation_ok(&same, &expected, || false));
        assert!(!navigation_ok(&origin(5174), &expected, || true));
        // Another origin is refused without a look at the process table.
        assert!(!navigation_ok(&"https://example.com/".parse().unwrap(), &expected, || panic!("asked about a port for another origin")));
    }
    #[test]
    fn a_window_stays_only_while_its_preview_owns_the_port_inside_the_origin_and_loads_in_time() {
        let expected = origin(5173);
        let blank: Url = "about:blank".parse().unwrap();
        assert_eq!(look(true, true, false, Some(&expected), &expected), Look::Ready);
        assert_eq!(look(true, true, true, Some(&expected), &expected), Look::Ready);
        for first in [None, Some(&blank), Some(&expected)] { assert_eq!(look(true, false, false, first, &expected), Look::Loading); }
        // The preview ended: the window goes however good its page looks.
        assert_eq!(look(false, true, false, Some(&expected), &expected), Look::Gone);
        assert_eq!(look(false, false, false, None, &expected), Look::Gone);
        // The page left the exact origin, or never loaded in time.
        assert_eq!(look(true, true, false, Some(&origin(9999)), &expected), Look::Gone);
        assert_eq!(look(true, false, false, Some(&origin(9999)), &expected), Look::Gone);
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
        let send = |port: u16| { assert_eq!(port, 5173); sent.fetch_add(1, Ordering::Relaxed); Ok(()) };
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
        views.prepare(&Listening(vec![5173]), 5173, "Preview".into(), "Taking control".into()).unwrap();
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
        let expected = origin(5173);
        let blank: Url = "about:blank".parse().unwrap();
        assert_eq!(page_ready(false, None, &expected), Ok(false));
        assert_eq!(page_ready(false, Some(&blank), &expected), Ok(false));
        assert_eq!(page_ready(false, Some(&expected), &expected), Ok(false));
        assert_eq!(page_ready(true, Some(&expected), &expected), Ok(true));
        assert!(page_ready(true, Some(&blank), &expected).is_err());
        assert!(page_ready(false, Some(&origin(9999)), &expected).is_err());
    }
    #[test]
    fn navigation_stays_on_the_opened_previews_origin() {
        let expected = origin(5173);
        for good in ["http://localhost:5173/", "http://localhost:5173/path?q=x#f"] {
            assert!(navigation_allowed(&good.parse().unwrap(), &expected));
        }
        for bad in ["http://localhost:5174/", "http://127.0.0.1:5173/", "https://localhost:5173/", "http://localhost.evil:5173/", "http://user@localhost:5173/", "https://example.com/", "tauri://localhost", "about:blank", "data:text/html,x"] {
            assert!(!navigation_allowed(&bad.parse().unwrap(), &expected), "{bad}");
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
}
