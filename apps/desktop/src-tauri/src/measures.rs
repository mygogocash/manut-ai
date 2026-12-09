//! Item 212's counters, kept on this computer only (docs/session-core-rust.md, "What row 212 measures"): how often main's
//! page loads again in a launch, how often main's content process ends, how long a start takes (the first paint, the
//! session list drawn, each continuing chat's first event) and how many asks a person answered that Kit's dial was never
//! given, with what the dial's rules say of each. Settings › Report a problem shows them, and the owner reads them before
//! the first move of the session core and after rows 213, 216 and 222.
//!
//! What this module never does: open a connection, start a program, or hold a word. The file is numbers under fixed names
//! (no chat, folder, account, agent or message is ever named in it), written only under the person's own `~/.manut`,
//! owner-only, through a temporary file and renamed so a crash never leaves half of it, never followed through a link.
//! Nothing here is sent: the report that shows the counters is read by the person first and leaves this computer only by
//! their own press (src/report/ReportPage.tsx), and a test keeps this file free of anything that could reach out.
//!
//! The counters are kept per launch (the last [`KEEP_LAUNCHES`]) so that a week of use can be read, and the asks are one
//! running total, since the question they answer is how often it happens at all.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, Runtime, State};

/// Launches kept, this one included. A week of use at several launches a day fits, and the file stays under a few
/// kilobytes whatever the person does.
pub const KEEP_LAUNCHES: usize = 30;
/// Page loads kept for one launch (a page that reloads in a loop must not grow the file without end): the oldest go.
const KEEP_PAGES: usize = 20;
/// Continuing chats' first events kept for one page.
const KEEP_CHATS: usize = 50;
/// A time the page reports is refused above this (one day in milliseconds): a page that sends nonsense must not skew a
/// number the owner reads.
const MAX_MS: u64 = 86_400_000;
/// The file is read only up to this size; anything larger is not ours and starts the counting again.
const MAX_FILE: u64 = 512 * 1024;
/// What the file's format is called, so a later release can read an older file or leave one it does not know.
const VERSION: u32 = 1;

/// One load of main's page. A launch's first is the launch itself; each one after it is a page that loaded again.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Page {
    /// Milliseconds from the process's start to this load beginning (`PageLoadEvent::Started`).
    pub began_ms: u64,
    /// Milliseconds from this load beginning to the page's first paint, as the page's own clock says it.
    pub first_paint_ms: Option<u64>,
    /// ... to the session list drawn.
    pub list_ms: Option<u64>,
    /// ... to the first event of each chat that continued by itself, in the order they came.
    pub chats_ms: Vec<u64>,
}

/// One run of the app.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Launch {
    /// When the process started, milliseconds since the epoch.
    pub at: u64,
    /// How many times main's page began to load. The first is the launch's, so `loads - 1` is how often it loaded again.
    pub loads: u32,
    /// How many times main's content process ended, whether or not a page loaded after it.
    pub ends: u32,
    /// The loads' start-up marks, oldest first, the newest [`KEEP_PAGES`] only.
    pub pages: Vec<Page>,
}

/// Asks a person answered that reached them without Kit's dial having looked (a kept lane's replay today; an adopted
/// chat's after row 213 and one held with no page after row 216). `allowed` and `refused` are of those, by what the
/// dial's rules say of the ask when it reached the person, worked out and never used.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Asks {
    pub answered: u64,
    pub allowed: u64,
    pub refused: u64,
}

/// What the page reads, and what the file holds.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Snapshot {
    /// The file's format.
    pub v: u32,
    /// When counting began on this computer, milliseconds since the epoch.
    pub since: u64,
    /// Oldest first; the last is this launch (the file written by an earlier launch ends with that launch).
    pub launches: Vec<Launch>,
    pub asks: Asks,
    /// The clock at the read, milliseconds since the epoch, so "this launch has run for ..." can be said. Set only on the copy
    /// the page reads (`snapshot`), so what is kept never holds it: a zero is not written.
    #[serde(skip_deserializing, skip_serializing_if = "is_zero")]
    pub now: u64,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

/// What a page may tell the shell about its start.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mark {
    FirstPaint,
    List,
    Chat,
}

impl Mark {
    fn parse(word: &str) -> Option<Mark> {
        match word {
            "first_paint" => Some(Mark::FirstPaint),
            "list" => Some(Mark::List),
            "chat" => Some(Mark::Chat),
            _ => None,
        }
    }
}

/// What Kit's dial's rules say of an ask that reached a person without the dial: it would wait for them, allow it by itself,
/// or refuse it by itself (a step outside the project).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Verdict {
    Ask,
    Allow,
    Refuse,
}

impl Verdict {
    fn parse(word: &str) -> Option<Verdict> {
        match word {
            "ask" => Some(Verdict::Ask),
            "allow" => Some(Verdict::Allow),
            "refuse" => Some(Verdict::Refuse),
            _ => None,
        }
    }
}

type Clock = Box<dyn Fn() -> u64 + Send + Sync>;

struct Inner {
    file: Option<PathBuf>,
    data: Snapshot,
}

/// The counters. One per app, managed by Tauri before the first page loads.
pub struct Measures {
    inner: Mutex<Inner>,
    clock: Clock,
}

fn system_clock() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// `<home>/.manut/measures.json`.
pub fn file_of(home: &Path) -> PathBuf {
    home.join(".manut").join("measures.json")
}

fn tmp_of(home: &Path) -> PathBuf {
    home.join(".manut").join(".measures.json.tmp")
}

/// Refuse a link anywhere on the way (`.manut`, the file, the temporary file).
fn no_links(home: &Path) -> Result<(), String> {
    for p in [home.join(".manut"), file_of(home), tmp_of(home)] {
        if p.is_symlink() {
            return Err(format!("{} is a link", p.display()));
        }
    }
    Ok(())
}

/// What an earlier launch left, or nothing: a file that is missing, too large, not ours (another version, not JSON) or a
/// link starts the counting again, and is never an error for the app.
fn read_file(home: &Path) -> Option<Snapshot> {
    no_links(home).ok()?;
    let mut text = String::new();
    fs::File::open(file_of(home)).ok()?.take(MAX_FILE + 1).read_to_string(&mut text).ok()?;
    if text.len() as u64 > MAX_FILE {
        return None;
    }
    let data: Snapshot = serde_json::from_str(&text).ok()?;
    (data.v == VERSION).then_some(data)
}

/// Writes the whole file to a temporary one and renames it over the counters, so the app ending at any moment leaves the old
/// file or the new one, never half of one. It does not wait for the drive: a command that is not `async` runs on the main
/// thread, and WebKit tells the main thread that a content process ended, so a sync to disk, which costs milliseconds for a
/// write that costs a tenth of one, would stall the page at every mark of the start this file is there to time. A power cut can
/// leave an empty file, which `read_file` takes as not ours, and the counting begins again.
fn write_file(home: &Path, data: &Snapshot) -> Result<(), String> {
    no_links(home)?;
    fs::create_dir_all(home.join(".manut")).map_err(|e| e.to_string())?;
    no_links(home)?;
    let tmp = tmp_of(home);
    let _ = fs::remove_file(&tmp);
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(&tmp).map_err(|e| e.to_string())?;
    let text = serde_json::to_string(data).map_err(|e| e.to_string())?;
    let written = f.write_all(text.as_bytes());
    drop(f);
    if let Err(e) = written {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    fs::rename(&tmp, file_of(home)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

impl Measures {
    /// The counters of this launch, read on from what earlier launches left in `home` (none: counting begins now).
    /// `started` is when the process started, milliseconds since the epoch, when the system would say.
    pub fn open(home: Option<&Path>, started: Option<u64>, clock: Clock) -> Measures {
        let now = clock();
        let mut data = home.and_then(read_file).unwrap_or_else(|| Snapshot { v: VERSION, since: now, ..Snapshot::default() });
        data.v = VERSION;
        if data.since == 0 {
            data.since = now;
        }
        data.launches.push(Launch { at: started.unwrap_or(now), ..Launch::default() });
        let extra = data.launches.len().saturating_sub(KEEP_LAUNCHES);
        data.launches.drain(..extra);
        let measures = Measures { inner: Mutex::new(Inner { file: home.map(Path::to_path_buf), data }), clock };
        measures.change(|_| ());
        measures
    }

    /// The counters of the running app: this process's own start, the system clock, the person's home.
    pub fn start(home: Option<&Path>) -> Measures {
        Measures::open(home, crate::running::process_start(std::process::id()), Box::new(system_clock))
    }

    /// Runs `edit` on the counters, then keeps them. A file that cannot be written leaves the counters in memory for this
    /// launch, and nothing else is told: a measure must never get in the app's way.
    fn change<T>(&self, edit: impl FnOnce(&mut Snapshot) -> T) -> T {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let out = edit(&mut inner.data);
        if let Some(home) = inner.file.clone() {
            let _ = write_file(&home, &inner.data);
        }
        out
    }

    /// Main's page began to load. The launch's first load is the launch; every one after it is a page that loaded again.
    pub fn page_started(&self) {
        let now = (self.clock)();
        self.change(|data| {
            let Some(launch) = data.launches.last_mut() else { return };
            launch.loads = launch.loads.saturating_add(1);
            launch.pages.push(Page { began_ms: now.saturating_sub(launch.at), ..Page::default() });
            let extra = launch.pages.len().saturating_sub(KEEP_PAGES);
            launch.pages.drain(..extra);
        });
    }

    /// Main's content process ended, whether or not a page loads after it (that load, if it comes, is `page_started`'s).
    #[cfg(any(target_os = "macos", test))]
    pub fn content_ended(&self) {
        self.change(|data| {
            if let Some(launch) = data.launches.last_mut() {
                launch.ends = launch.ends.saturating_add(1);
            }
        });
    }

    /// The page says a part of its start-up happened `ms` milliseconds after its load began. It counts for the newest load,
    /// the first paint and the list once each, and a chat's first event each time. Nothing outside a day is believed.
    pub fn mark(&self, mark: Mark, ms: u64) {
        if ms > MAX_MS {
            return;
        }
        self.change(|data| {
            let Some(page) = data.launches.last_mut().and_then(|l| l.pages.last_mut()) else { return };
            match mark {
                Mark::FirstPaint => page.first_paint_ms = page.first_paint_ms.or(Some(ms)),
                Mark::List => page.list_ms = page.list_ms.or(Some(ms)),
                Mark::Chat if page.chats_ms.len() < KEEP_CHATS => page.chats_ms.push(ms),
                Mark::Chat => {}
            }
        });
    }

    /// A person answered an ask that reached them without Kit's dial, which the dial's rules would have settled as `verdict`.
    pub fn asked(&self, verdict: Verdict) {
        self.change(|data| {
            data.asks.answered = data.asks.answered.saturating_add(1);
            match verdict {
                Verdict::Allow => data.asks.allowed = data.asks.allowed.saturating_add(1),
                Verdict::Refuse => data.asks.refused = data.asks.refused.saturating_add(1),
                Verdict::Ask => {}
            }
        });
    }

    /// Every counter as it stands now.
    pub fn snapshot(&self) -> Snapshot {
        let now = (self.clock)();
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        Snapshot { now, ..inner.data.clone() }
    }
}

/// Main's own load: the one label whose loads are counted (the second window, the outpost's browser and a machine's preview
/// load pages of their own all the time, and none is main's).
pub fn page_event(measures: &Measures, label: &str, event: PageLoadEvent) {
    if label == crate::MAIN && event == PageLoadEvent::Started {
        measures.page_started();
    }
}

/// A webview's content process ended. Tauri reloads the webview on its own unless a handler of the app's is set, and the
/// handler this app sets (`run`, through `Builder::on_web_content_process_terminate`) takes that over for every webview, so
/// this does what Tauri did, reload, for every webview whether or not it counts, and then counts main's end. The reload is
/// asked for first and even when the counter is not there: the page coming back is the person's, and the count never delays
/// it. A reload that fails changes nothing (Tauri only logged it), and the end is counted all the same.
#[cfg(any(target_os = "macos", test))]
pub fn content_process_ended(measures: Option<&Measures>, label: &str, reload: impl FnOnce() -> tauri::Result<()>) {
    let _ = reload();
    if label == crate::MAIN {
        if let Some(measures) = measures {
            measures.content_ended();
        }
    }
}

/// Registers the page-load hook. A plugin's hook is added to the app's, so nothing that sets one of its own is displaced.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("measures")
        .on_page_load(|webview, payload| {
            if let Some(measures) = webview.try_state::<Arc<Measures>>() {
                page_event(&measures, webview.label(), payload.event());
            }
        })
        .build()
}

/// The handler `Builder::on_web_content_process_terminate` is given (macOS and iOS only: it is the only place WebKit tells
/// anyone that a content process ended).
#[cfg(target_os = "macos")]
pub fn on_content_process_end<R: Runtime>(webview: &tauri::Webview<R>) {
    let measures = webview.try_state::<Arc<Measures>>();
    content_process_ended(measures.as_deref().map(|m| &**m), webview.label(), || webview.reload());
}

/// What the page tells the shell of its start. Only main's page does (`caller_allowed`, lib.rs): a second window is refused
/// before this is reached.
#[tauri::command]
pub fn measures_mark(measures: State<'_, Arc<Measures>>, kind: String, ms: f64) -> Result<(), String> {
    let mark = Mark::parse(&kind).ok_or("not a mark")?;
    if !ms.is_finite() || ms < 0.0 {
        return Err("not a time".into());
    }
    measures.mark(mark, ms.round() as u64);
    Ok(())
}

/// What the page tells the shell of an ask a person answered that Kit's dial was never given.
#[tauri::command]
pub fn measures_ask(measures: State<'_, Arc<Measures>>, verdict: String) -> Result<(), String> {
    measures.asked(Verdict::parse(&verdict).ok_or("not a verdict")?);
    Ok(())
}

/// Every counter, for Settings › Report a problem. Only reads.
#[tauri::command]
pub fn measures_read(measures: State<'_, Arc<Measures>>) -> Snapshot {
    measures.snapshot()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// A clock the test moves by hand.
    fn clock(start: u64) -> (Arc<AtomicU64>, Clock) {
        let now = Arc::new(AtomicU64::new(start));
        let read = Arc::clone(&now);
        (now, Box::new(move || read.load(Ordering::SeqCst)))
    }

    fn home(tag: &str) -> PathBuf {
        let h = std::env::temp_dir().join(format!("manut-measures-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&h);
        fs::create_dir_all(&h).unwrap();
        h
    }

    fn launch(m: &Measures) -> Launch {
        m.snapshot().launches.last().cloned().unwrap()
    }

    #[test]
    fn the_first_load_is_the_launch_and_each_load_after_it_is_a_load_again() {
        let (now, c) = clock(1_000_000);
        let m = Measures::open(None, Some(990_000), c);
        assert_eq!((launch(&m).loads, launch(&m).pages.len()), (0, 0));
        now.store(1_000_300, Ordering::SeqCst);
        m.page_started();
        assert_eq!(launch(&m).loads, 1);
        // the page began 10,300 ms after the process did
        assert_eq!(launch(&m).pages[0].began_ms, 10_300);
        m.page_started();
        m.page_started();
        // three loads is two loads again
        let l = launch(&m);
        assert_eq!((l.loads, l.loads - 1, l.pages.len()), (3, 2, 3));
    }

    #[test]
    fn only_main_s_started_loads_count() {
        let (_, c) = clock(5);
        let m = Measures::open(None, None, c);
        page_event(&m, "main", PageLoadEvent::Finished);
        page_event(&m, "secondary", PageLoadEvent::Started);
        page_event(&m, "outpost", PageLoadEvent::Started);
        page_event(&m, "main-forged", PageLoadEvent::Started);
        assert_eq!(launch(&m).loads, 0);
        page_event(&m, "main", PageLoadEvent::Started);
        assert_eq!(launch(&m).loads, 1);
    }

    #[test]
    fn a_content_process_end_is_counted_apart_from_loads_and_whether_or_not_a_page_loads_after_it() {
        let (_, c) = clock(5);
        let m = Measures::open(None, None, c);
        page_event(&m, "main", PageLoadEvent::Started);
        let mut reloads = 0;
        // an end after which the reload fails, so no page loads: still counted, and no load is added
        content_process_ended(Some(&m), "main", || {
            reloads += 1;
            Err(tauri::Error::WebviewNotFound)
        });
        let l = launch(&m);
        assert_eq!((l.ends, l.loads, reloads), (1, 1, 1));
        // an end after which the reload works, and Tauri then reports the load: counted once as an end and once as a load
        content_process_ended(Some(&m), "main", || {
            reloads += 1;
            Ok(())
        });
        page_event(&m, "main", PageLoadEvent::Started);
        let l = launch(&m);
        assert_eq!((l.ends, l.loads, reloads), (2, 2, 2));
    }

    #[test]
    fn every_webview_is_still_reloaded_but_only_main_s_end_is_counted() {
        let (_, c) = clock(5);
        let m = Measures::open(None, None, c);
        for label in ["secondary", "outpost", "preview"] {
            let mut reloaded = false;
            content_process_ended(Some(&m), label, || {
                reloaded = true;
                Ok(())
            });
            assert!(reloaded, "{label} is reloaded as Tauri did");
        }
        assert_eq!(launch(&m).ends, 0);
        // and with no counters at all the reload is still asked for
        let mut reloaded = false;
        content_process_ended(None, "main", || {
            reloaded = true;
            Ok(())
        });
        assert!(reloaded);
    }

    #[test]
    fn the_reload_is_asked_for_before_the_end_is_counted() {
        // the page coming back is the person's and the count is the measure's, so the count never delays the reload
        let dir = home("order");
        let (_, c) = clock(5);
        let m = Measures::open(Some(&dir), None, c);
        let mut ends_when_asked = None;
        content_process_ended(Some(&m), "main", || {
            ends_when_asked = Some(launch(&m).ends);
            // nor is the file touched before the reload is asked for
            assert_eq!(read_file(&dir).unwrap().launches.last().unwrap().ends, 0);
            Ok(())
        });
        assert_eq!((ends_when_asked, launch(&m).ends), (Some(0), 1));
        assert_eq!(read_file(&dir).unwrap().launches.last().unwrap().ends, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn start_marks_belong_to_the_newest_load_and_the_first_paint_and_list_count_once() {
        let (_, c) = clock(5);
        let m = Measures::open(None, None, c);
        // a mark before any load began has nowhere to go
        m.mark(Mark::FirstPaint, 100);
        assert!(launch(&m).pages.is_empty());
        m.page_started();
        m.mark(Mark::FirstPaint, 840);
        m.mark(Mark::FirstPaint, 900);
        m.mark(Mark::List, 1_210);
        m.mark(Mark::List, 1_300);
        m.mark(Mark::Chat, 1_900);
        m.mark(Mark::Chat, 2_300);
        m.page_started();
        m.mark(Mark::FirstPaint, 310);
        let l = launch(&m);
        assert_eq!((l.pages[0].first_paint_ms, l.pages[0].list_ms, l.pages[0].chats_ms.clone()), (Some(840), Some(1_210), vec![1_900, 2_300]));
        assert_eq!((l.pages[1].first_paint_ms, l.pages[1].list_ms, l.pages[1].chats_ms.len()), (Some(310), None, 0));
    }

    #[test]
    fn a_time_outside_a_day_and_a_page_that_loads_without_end_do_not_grow_the_counters() {
        let (_, c) = clock(5);
        let m = Measures::open(None, None, c);
        m.page_started();
        m.mark(Mark::FirstPaint, MAX_MS + 1);
        assert_eq!(launch(&m).pages[0].first_paint_ms, None);
        m.mark(Mark::FirstPaint, MAX_MS);
        assert_eq!(launch(&m).pages[0].first_paint_ms, Some(MAX_MS));
        for i in 0..(KEEP_CHATS as u64 + 10) {
            m.mark(Mark::Chat, i);
        }
        assert_eq!(launch(&m).pages[0].chats_ms.len(), KEEP_CHATS);
        for _ in 0..(KEEP_PAGES + 7) {
            m.page_started();
        }
        let l = launch(&m);
        // the load count is the truth, and the list of pages is only the newest
        assert_eq!((l.loads as usize, l.pages.len()), (KEEP_PAGES + 8, KEEP_PAGES));
    }

    #[test]
    fn the_commands_refuse_what_is_not_a_mark_a_time_or_a_verdict() {
        assert_eq!(Mark::parse("first_paint"), Some(Mark::FirstPaint));
        assert_eq!(Mark::parse("list"), Some(Mark::List));
        assert_eq!(Mark::parse("chat"), Some(Mark::Chat));
        assert_eq!(Mark::parse("FIRST_PAINT"), None);
        assert_eq!(Mark::parse(""), None);
        assert_eq!(Verdict::parse("allow"), Some(Verdict::Allow));
        assert_eq!(Verdict::parse("refuse"), Some(Verdict::Refuse));
        assert_eq!(Verdict::parse("ask"), Some(Verdict::Ask));
        assert_eq!(Verdict::parse("alone"), None);
    }

    #[test]
    fn asks_a_person_answered_are_tallied_by_what_the_dial_would_have_done() {
        let (_, c) = clock(5);
        let m = Measures::open(None, None, c);
        m.asked(Verdict::Ask);
        m.asked(Verdict::Allow);
        m.asked(Verdict::Allow);
        m.asked(Verdict::Refuse);
        assert_eq!(m.snapshot().asks, Asks { answered: 4, allowed: 2, refused: 1 });
    }

    #[test]
    fn the_counters_are_kept_owner_only_and_read_on_by_the_next_launch() {
        let h = home("keep");
        let (now, c) = clock(1_000);
        let m = Measures::open(Some(&h), Some(900), c);
        now.store(1_500, Ordering::SeqCst);
        m.page_started();
        m.content_ended();
        m.asked(Verdict::Allow);
        let file = file_of(&h);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // the next launch begins its own entry and carries the total on, and counting began when it first did
        let (_, c2) = clock(9_000);
        let next = Measures::open(Some(&h), Some(8_900), c2);
        let s = next.snapshot();
        assert_eq!((s.since, s.launches.len(), s.asks.allowed), (1_000, 2, 1));
        assert_eq!((s.launches[0].at, s.launches[0].loads, s.launches[0].ends), (900, 1, 1));
        assert_eq!((s.launches[1].at, s.launches[1].loads), (8_900, 0));
        // no temporary file is left behind
        let names: Vec<_> = fs::read_dir(h.join(".manut")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["measures.json".to_string()]);
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn only_the_newest_launches_are_kept() {
        let h = home("cap");
        for i in 0..(KEEP_LAUNCHES as u64 + 5) {
            let (_, c) = clock(10 + i);
            let m = Measures::open(Some(&h), Some(i + 1), c);
            m.content_ended();
        }
        let (_, c) = clock(999);
        let s = Measures::open(Some(&h), Some(999), c).snapshot();
        assert_eq!(s.launches.len(), KEEP_LAUNCHES);
        assert_eq!(s.launches.last().unwrap().at, 999);
        // counting began with the first launch, and the oldest launches are the ones that went
        assert_eq!(s.since, 10);
        assert_eq!(s.launches[0].at, 7);
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn a_file_that_is_not_ours_starts_the_counting_again_and_a_link_is_never_followed() {
        let h = home("bad");
        fs::create_dir_all(h.join(".manut")).unwrap();
        for text in ["not json", "{\"v\":2,\"since\":5}", "[]", ""] {
            fs::write(file_of(&h), text).unwrap();
            let (_, c) = clock(77);
            let s = Measures::open(Some(&h), None, c).snapshot();
            assert_eq!((s.since, s.launches.len()), (77, 1), "{text:?}");
        }
        // a file over the cap
        fs::write(file_of(&h), vec![b' '; MAX_FILE as usize + 10]).unwrap();
        let (_, c) = clock(78);
        assert_eq!(Measures::open(Some(&h), None, c).snapshot().since, 78);
        // a link in the file's place is left as it is
        let away = h.join("away.json");
        fs::write(&away, "keep me").unwrap();
        fs::remove_file(file_of(&h)).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&away, file_of(&h)).unwrap();
            let (_, c) = clock(79);
            let m = Measures::open(Some(&h), None, c);
            m.content_ended();
            assert_eq!(fs::read_to_string(&away).unwrap(), "keep me");
            // the counters still work, in memory
            assert_eq!(launch(&m).ends, 1);
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn the_file_holds_numbers_under_fixed_names_and_no_word_of_anything_the_person_has() {
        let h = home("words");
        let (_, c) = clock(1_000);
        let m = Measures::open(Some(&h), Some(900), c);
        m.page_started();
        m.mark(Mark::FirstPaint, 12);
        m.mark(Mark::List, 20);
        m.mark(Mark::Chat, 30);
        m.content_ended();
        m.asked(Verdict::Allow);
        let text = fs::read_to_string(file_of(&h)).unwrap();
        // every value is a number; the only strings are the fixed names the format has
        fn walk(v: &serde_json::Value, strings: &mut Vec<String>) {
            match v {
                serde_json::Value::Object(o) => o.iter().for_each(|(k, v)| {
                    strings.push(k.clone());
                    walk(v, strings);
                }),
                serde_json::Value::Array(a) => a.iter().for_each(|v| walk(v, strings)),
                serde_json::Value::String(s) => strings.push(format!("VALUE:{s}")),
                _ => {}
            }
        }
        let mut strings = Vec::new();
        walk(&serde_json::from_str(&text).unwrap(), &mut strings);
        strings.sort();
        strings.dedup();
        // `now` is the clock at a read, kept for the page and never in the file
        let mut names: Vec<String> = ["allowed", "answered", "asks", "at", "beganMs", "chatsMs", "ends", "firstPaintMs", "launches", "listMs", "loads", "pages", "refused", "since", "v"].iter().map(|s| s.to_string()).collect();
        names.sort();
        assert_eq!(strings, names);
        // and the home folder's own name is nowhere in it
        assert!(!text.contains(&h.to_string_lossy().to_string()));
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn nothing_in_this_file_can_reach_out() {
        // The counters never leave this computer (docs/session-core-rust.md). This reads the code above the tests for
        // anything that opens a connection, starts a program or calls the browser, so a later change that adds one fails here
        // and has to say why.
        let src = include_str!("measures.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        for word in ["std::net", "TcpStream", "UdpSocket", "reqwest", "ureq", "hyper", "tungstenite", "Command::new", "tauri_plugin_opener", "emit(", "emit_to"] {
            assert!(!code.contains(word), "measures.rs names {word}");
        }
    }

    #[test]
    fn writing_the_counters_never_waits_for_the_drive() {
        // The counters are written on the main thread, at every mark of the start they time, and a sync to disk costs
        // milliseconds for each write (docs/decisions/212-core-measures.md). This reads the code above the tests for one, so a
        // later change that adds it fails here and has to say why.
        let src = include_str!("measures.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        for word in ["sync_all", "sync_data", "F_FULLFSYNC"] {
            assert!(!code.contains(word), "measures.rs names {word}");
        }
    }

    #[test]
    fn the_snapshot_says_what_the_clock_says_now_and_is_what_the_page_reads_by_name() {
        let (now, c) = clock(2_000);
        let m = Measures::open(None, Some(1_000), c);
        now.store(7_000, Ordering::SeqCst);
        let json = serde_json::to_value(m.snapshot()).unwrap();
        assert_eq!(json["now"], 7_000);
        assert_eq!(json["launches"][0]["at"], 1_000);
        assert!(json["asks"]["answered"].is_number());
    }
}
