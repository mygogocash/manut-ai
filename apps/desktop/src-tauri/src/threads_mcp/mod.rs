//! Item 103: other programs on this Mac reach the chats the person listed, through an MCP server that is this app's own
//! program (`docs/mcp-threads.md`, decisions in `docs/decisions/103-mcp-threads.md`).
//!
//! - `relay.rs`: `manut --threads-mcp`, the stdio MCP server another program starts from the address the person copied.
//! - `door.rs`: the app's one socket for it, in `~/.manut/threads`, and who may ask.
//! - Here: the switch, off by default and kept in `~/.manut/threads-mcp.json`; the page's side of the door, each call and each
//!   call that is gone handed to the page on a channel it gave (`threads_mcp_listen`), never as an app event (item 163p); and the
//!   commands the page answers with.
//!
//! Slice 103a builds the shell's side alone. Until the page listens (`threads_mcp_listen`, slice 103b), a call is answered
//! that the window is not ready, so nothing reaches a chat.
//!
//! **Why a channel and not an event.** An app event reaches every window whose page listens for its name (a listener's target
//! `Any` matches every `emit_to` too), and a call carries a program's name, its path and what it asked for. The second window
//! (item 163f) may listen for the shell's hints, so a call sent as an event could be heard there. A channel is made by the page
//! that calls `threads_mcp_listen`, which only the main window may call (`app_invoke`: a registered secondary reaches the bridge's
//! commands and no other), and the shell sends on it to that page alone.

// The door is the Mac app's: it asks the kernel who called, which no other system here does. Other builds are
// never offered it, so they have no door, no page's channel and no card, and their commands answer as a door that has not started.
#[cfg(any(target_os = "macos", test))]
pub mod door;
pub mod relay;

use std::path::{Path, PathBuf};
#[cfg(any(target_os = "macos", test))]
use std::sync::{Arc, Mutex};
use std::sync::OnceLock;

use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;

/// The server's name in a program's MCP settings and in `initialize`.
pub const SERVER: &str = "manut-threads";
/// The most chats on the outside list, and so the highest chat number a call may name.
pub const MAX_LIST: usize = 10;
/// The longest message and brief, as 102k's blocks take.
pub const MAX_MESSAGE: usize = 30_000;
pub const MAX_BRIEF: usize = 30_000;
/// The longest new lane's title and agent name.
pub const MAX_TITLE: usize = 120;
pub const MAX_AGENT: usize = 40;

/// The socket's folder.
pub fn dir(home: &Path) -> PathBuf {
    home.join(".manut").join("threads")
}

/// The socket in its folder: one name, since the app runs once per user.
pub fn socket_in(dir: &Path) -> PathBuf {
    dir.join("app.sock")
}

/// Where the relay finds the app.
pub fn socket(home: &Path) -> PathBuf {
    socket_in(&dir(home))
}

/// Where the switch is kept.
pub fn file(home: &Path) -> PathBuf {
    home.join(".manut").join("threads-mcp.json")
}

/// What the person chose in Settings, MCP and Skills, Other programs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Setting {
    pub on: bool,
}

/// The setting as saved, read so that anything but a saved `true` is off: a missing or unreadable file, `"yes"`, `1`.
pub fn load(home: &Path) -> Setting {
    let on = std::fs::read_to_string(file(home)).ok().and_then(|raw| serde_json::from_str::<Value>(&raw).ok()).and_then(|v| v.get("on").and_then(Value::as_bool)).unwrap_or(false);
    Setting { on }
}

/// Keeps the setting, written whole through a file beside it so a crash never leaves half of one.
pub fn save(home: &Path, s: &Setting) -> Result<(), String> {
    let path = file(home);
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Whether this build offers it: the Mac app, whose kernel names a caller (M3 to M6). Not the App Store edition, whose
/// sandbox was not checked against a socket another program's relay reaches.
pub fn available() -> bool {
    cfg!(target_os = "macos") && !crate::app_store::APP_STORE
}

/// What the shell sends the page on its channel: a call to show a card for, or the news that a call is gone. Tagged as `{ "event": "call",
/// "data": { ... } }` and `{ "event": "gone", "data": "tm-1" }`, which `src/threadsMcp/shell.ts` reads.
#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum PageEvent {
    /// A call (`door::Call`).
    Call(door::Call),
    /// The call of this id is gone.
    Gone(String),
}

#[cfg(not(any(target_os = "macos", test)))]
#[derive(Clone, Debug, Serialize)]
pub enum PageEvent {}

/// The page's side of the door: each call, on the channel the page gave `threads_mcp_listen`, which is main's page alone. With no channel
/// the page is not ready and a call is answered so, and a channel that cannot be sent on (its page is gone) is no page either.
#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
pub struct TauriPage {
    held: Mutex<Held>,
}

/// The page's channel, and how many it has been given (item 163n): a call is known by the number of the channel it went on, which is
/// read under the same lock as the send, so a channel that is replaced or let go is never confused with the one after it.
#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
struct Held {
    channel: Option<Channel<PageEvent>>,
    given: u64,
}

#[cfg(any(target_os = "macos", test))]
impl TauriPage {
    /// The page listens on `channel` from now on, in place of any it gave before (a reloaded page gives a new one). The number of the
    /// channel it replaced, if any: what was handed on that one is the door's to answer (`Door::page_left`).
    fn listen(&self, channel: Channel<PageEvent>) -> Option<u64> {
        let Ok(mut held) = self.held.lock() else { return None };
        let replaced = held.channel.is_some().then_some(held.given);
        held.given += 1;
        held.channel = Some(channel);
        replaced
    }

    /// Main's page started again (item 163n): the channel it gave went with it, though the window still holds a page, and until the new
    /// page listens no call is handed on. The number of the channel let go, if there was one.
    fn let_go(&self) -> Option<u64> {
        let Ok(mut held) = self.held.lock() else { return None };
        held.channel.take().map(|_| held.given)
    }

    /// The number of the channel `event` went on, or None when there is no channel or it could not be sent.
    fn send(&self, event: PageEvent) -> Option<u64> {
        let Ok(held) = self.held.lock() else { return None };
        let channel = held.channel.as_ref()?;
        channel.send(event).ok().map(|_| held.given)
    }
}

#[cfg(any(target_os = "macos", test))]
impl door::Page for TauriPage {
    fn call(&self, call: &door::Call) -> Option<u64> {
        self.send(PageEvent::Call(call.clone()))
    }
    fn gone(&self, id: &str) {
        let _ = self.send(PageEvent::Gone(id.to_string()));
    }
}

#[cfg(any(target_os = "macos", test))]
struct Started {
    door: Arc<door::Door>,
    page: Arc<TauriPage>,
}

#[cfg(any(target_os = "macos", test))]
static STARTED: OnceLock<Started> = OnceLock::new();
static HOME: OnceLock<PathBuf> = OnceLock::new();

/// Starts the door for the app: the folder and the socket. Once, on the Mac app only ([`available`]).
#[cfg(target_os = "macos")]
pub fn start(home: &Path) -> Result<(), String> {
    let _ = HOME.set(home.to_path_buf());
    let page = Arc::new(TauriPage::default());
    let switch_home = home.to_path_buf();
    let d = door::Door::new(
        &dir(home),
        Arc::new(crate::computer::hub::system::System),
        page.clone(),
        Box::new(move || load(&switch_home).on),
        std::process::id() as i32,
        door::WAIT,
    )?;
    let d = Arc::new(d);
    d.listen()?;
    let _ = STARTED.set(Started { door: d, page });
    Ok(())
}

/// Whether the door has started: never, where there is no door.
fn started() -> bool {
    #[cfg(any(target_os = "macos", test))]
    return STARTED.get().is_some();
    #[cfg(not(any(target_os = "macos", test)))]
    return false;
}

/// What Settings shows: the switch, whether this build offers it, and the command another program runs.
#[derive(Clone, Debug, Serialize)]
pub struct Shown {
    pub on: bool,
    pub available: bool,
    /// This app's program, as the address to copy names it; empty when it cannot be read.
    pub command: String,
    pub args: Vec<String>,
}

fn shown() -> Shown {
    let available = available() && started();
    let on = available && HOME.get().is_some_and(|h| load(h).on);
    let command = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    Shown { on, available, command, args: vec![relay::FLAG.into()] }
}

/// Settings reads where the switch stands.
#[tauri::command]
pub fn threads_mcp_settings() -> Shown {
    shown()
}

/// Settings turns it on or off.
#[tauri::command]
pub fn threads_mcp_set(on: bool) -> Result<Shown, String> {
    if !(available() && started()) {
        return Err("not offered in this build".into());
    }
    let home = HOME.get().ok_or("no home folder")?;
    save(home, &Setting { on })?;
    Ok(shown())
}

/// The page is ready to show the cards: from now on a call is handed to it on `on_event`. A command of main's alone (the caller guard
/// gives a registered secondary the bridge and no other), so the channel is always main's page's.
#[tauri::command]
pub fn threads_mcp_listen(on_event: Channel<PageEvent>) -> bool {
    #[cfg(any(target_os = "macos", test))]
    return listen_on(STARTED.get(), on_event);
    #[cfg(not(any(target_os = "macos", test)))]
    return {
        let _ = on_event;
        false
    };
}

/// The page's side given the channel, or false when the door has not started and there is no page to give it to. A channel it replaces
/// belonged to a page that is gone (item 163n): what was handed on it is answered as not shown.
#[cfg(any(target_os = "macos", test))]
fn listen_on(started: Option<&Started>, on_event: Channel<PageEvent>) -> bool {
    let Some(s) = started else { return false };
    if let Some(replaced) = s.page.listen(on_event) {
        s.door.page_left(replaced);
    }
    true
}

/// Main's page started again (item 163n: `windows_bootstrap`, which each page of main asks first, once). The channel the page before it
/// gave is let go, so no call is handed into the new page, which never made it, and every call handed on it is answered as not shown at
/// once instead of after the program's ten minutes. Nothing when the door has not started.
pub fn page_restarted() {
    #[cfg(any(target_os = "macos", test))]
    if let Some(s) = STARTED.get() {
        let_go(s);
    }
}

#[cfg(any(target_os = "macos", test))]
fn let_go(s: &Started) {
    if let Some(gone) = s.page.let_go() {
        s.door.page_left(gone);
    }
}

/// The page answers call `id`: the text the program hears, and whether it is a refusal. False when no call of that id
/// waits, so a card is settled once and a press on a closed card does nothing.
#[tauri::command]
pub fn threads_mcp_reply(id: String, text: String, error: bool) -> bool {
    #[cfg(any(target_os = "macos", test))]
    return {
        let Some(s) = STARTED.get() else { return false };
        if text.chars().count() > door::REPLY_CHARS {
            return s.door.reply(&id, door::Reply { text: "The answer was too long to send. Nothing was sent.".into(), error: true });
        }
        s.door.reply(&id, door::Reply { text, error })
    };
    #[cfg(not(any(target_os = "macos", test)))]
    return {
        let _ = (id, text, error);
        false
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("tm-home-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn anything_but_a_saved_true_is_off() {
        let h = home("switch");
        assert_eq!(load(&h), Setting { on: false });
        std::fs::create_dir_all(h.join(".manut")).unwrap();
        for raw in ["", "not json", r#"{"on": "yes"}"#, r#"{"on": 1}"#, r#"{"on": null}"#, r#"[true]"#, r#"{"enabled": true}"#] {
            std::fs::write(file(&h), raw).unwrap();
            assert_eq!(load(&h), Setting { on: false }, "{raw}");
        }
        save(&h, &Setting { on: true }).unwrap();
        assert_eq!(load(&h), Setting { on: true });
        save(&h, &Setting { on: false }).unwrap();
        assert_eq!(load(&h), Setting { on: false });
        assert!(!file(&h).with_extension("json.tmp").exists());
        let _ = std::fs::remove_dir_all(h);
    }

    #[test]
    fn the_relay_and_the_app_agree_on_where_the_socket_is() {
        let h = Path::new("/Users/k");
        assert_eq!(socket(h), PathBuf::from("/Users/k/.manut/threads/app.sock"));
        assert_eq!(socket_in(&dir(h)), socket(h));
    }

    /// Without the door started (any test, or a build that does not offer it), nothing is offered and no reply lands.
    #[test]
    fn nothing_is_offered_before_the_door_starts() {
        let s = threads_mcp_settings();
        assert!(!s.on && !s.available);
        assert_eq!(s.args, [relay::FLAG]);
        assert!(threads_mcp_set(true).is_err());
        assert!(!threads_mcp_listen(Channel::new(|_| Ok(()))));
        assert!(!threads_mcp_reply("tm-1".into(), "Sent".into(), false));
    }

    // ---- the page's side: a channel, never an event (item 163p) ---------------------------------------------------------------

    use door::Page as _;
    use tauri::ipc::InvokeResponseBody;

    /// The page's end of a channel, stood in for: what the shell sent it, read back as JSON, and a switch that makes sending fail, as it does
    /// when the page that made the channel is gone.
    fn page_end() -> (Channel<PageEvent>, Arc<Mutex<Vec<Value>>>, Arc<std::sync::atomic::AtomicBool>) {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let gone = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (sink, down) = (heard.clone(), gone.clone());
        let channel = Channel::new(move |body| {
            if down.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(tauri::Error::WebviewNotFound);
            }
            let InvokeResponseBody::Json(text) = body else { panic!("the page is sent JSON") };
            sink.lock().unwrap().push(serde_json::from_str(&text).unwrap());
            Ok(())
        });
        (channel, heard, gone)
    }

    fn a_call(id: &str) -> door::Call {
        door::Call {
            id: id.into(),
            tool: "send_to_chat".into(),
            args: serde_json::json!({"chat": 2, "message": "hello"}),
            program: door::Program { name: "Cursor".into(), path: "/Applications/Cursor.app".into(), calls_itself: Some("cursor".into()) },
        }
    }

    /// With no page listening a call is answered as not ready, and one that is gone is nobody's news. Once a page gives a channel, a call and
    /// a call that is gone each reach it as one message, and the page reads the event and its data by name.
    #[test]
    fn a_call_reaches_the_page_on_the_channel_it_gave_and_nowhere_else() {
        let page = TauriPage::default();
        assert_eq!(page.call(&a_call("tm-1")), None, "no page is listening");
        page.gone("tm-1");
        let (channel, heard, _) = page_end();
        assert_eq!(page.listen(channel), None, "it replaced no channel");
        assert_eq!(page.call(&a_call("tm-2")), Some(1), "the page's first channel");
        page.gone("tm-2");
        let heard = heard.lock().unwrap();
        assert_eq!(heard.len(), 2, "what was sent before the page listened is not replayed");
        assert_eq!(heard[0]["event"], "call");
        assert_eq!(heard[0]["data"]["id"], "tm-2");
        assert_eq!(heard[0]["data"]["tool"], "send_to_chat");
        assert_eq!(heard[0]["data"]["args"], serde_json::json!({"chat": 2, "message": "hello"}));
        assert_eq!(heard[0]["data"]["program"]["name"], "Cursor");
        assert_eq!(heard[0]["data"]["program"]["callsItself"], "cursor");
        assert_eq!(heard[1], serde_json::json!({"event": "gone", "data": "tm-2"}));
    }

    /// A reloaded page gives a new channel and the old one is let go, so a call is never shown twice; and a channel whose page has gone is
    /// no page, so a call is answered as not ready and not left waiting for an answer that cannot come.
    #[test]
    fn a_page_that_listens_again_replaces_the_first_and_a_page_that_has_gone_is_not_ready() {
        let page = TauriPage::default();
        let (first, first_heard, _) = page_end();
        let (second, second_heard, second_gone) = page_end();
        assert_eq!(page.listen(first), None);
        // the channel replaced is named, so what was handed on it can be answered (item 163n)
        assert_eq!(page.listen(second), Some(1));
        assert_eq!(page.call(&a_call("tm-1")), Some(2));
        assert_eq!((first_heard.lock().unwrap().len(), second_heard.lock().unwrap().len()), (0, 1));
        second_gone.store(true, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(page.call(&a_call("tm-2")), None);
        page.gone("tm-2");
        assert_eq!(second_heard.lock().unwrap().len(), 1);
    }

    /// Main's page started again (item 163n): the channel it gave is let go, so nothing more is handed into the page the window now
    /// holds, which never made it; the channel is named once; and the new page's channel counts on from it, so a call is never taken
    /// for one handed on a channel that is gone.
    #[test]
    fn a_page_that_starts_again_lets_go_of_the_channel_the_one_before_it_gave() {
        let page = TauriPage::default();
        assert_eq!(page.let_go(), None, "no page had listened");
        let (first, first_heard, _) = page_end();
        page.listen(first);
        assert_eq!(page.call(&a_call("tm-1")), Some(1));
        assert_eq!(page.let_go(), Some(1));
        assert_eq!(page.let_go(), None, "let go once");
        assert_eq!(page.call(&a_call("tm-2")), None, "no page listens until the new one does");
        page.gone("tm-2");
        assert_eq!(first_heard.lock().unwrap().len(), 1);
        let (second, second_heard, _) = page_end();
        assert_eq!(page.listen(second), None, "nothing was left to replace");
        assert_eq!(page.call(&a_call("tm-3")), Some(2));
        assert_eq!(second_heard.lock().unwrap().len(), 1);
    }

    /// No program answers to this: the command's tests never reach a call.
    struct NoPeers;
    impl crate::computer::hub::Peers for NoPeers {
        fn program(&self, _caller: &crate::computer::hub::Caller) -> Option<PathBuf> {
            None
        }
        fn own_program(&self) -> Option<PathBuf> {
            None
        }
        fn parent(&self, _pid: i32) -> Option<i32> {
            None
        }
    }

    fn started(name: &str) -> Started {
        let page = Arc::new(TauriPage::default());
        let door = door::Door::new(&home(name).join("threads"), Arc::new(NoPeers), page.clone(), Box::new(|| true), 1, door::WAIT).unwrap();
        Started { door: Arc::new(door), page }
    }

    /// The command that gives the page's channel stores it for the page that asked, and says no when the door has not started.
    #[test]
    fn the_command_keeps_the_channel_it_is_given_for_the_page_that_asked() {
        let (channel, heard, _) = page_end();
        assert!(!listen_on(None, channel), "no door, no page to give it to");
        let s = started("command");
        let (channel, heard_by_page, _) = page_end();
        assert!(listen_on(Some(&s), channel));
        assert_eq!(s.page.call(&a_call("tm-1")), Some(1));
        assert_eq!(heard_by_page.lock().unwrap().len(), 1);
        assert_eq!(heard.lock().unwrap().len(), 0, "a channel that was refused hears nothing");
        // a later listen replaces it, and the channel let go on a start again is the newest one
        let (channel, _, _) = page_end();
        assert!(listen_on(Some(&s), channel));
        assert_eq!(s.page.let_go(), Some(2));
    }

    /// The page's side holds no handle on the app, so it has no way to emit an event: nothing that listens for an event name, in any window,
    /// can hear a call. The module's own source names no emitter, which is what a later change has to add to break this.
    #[test]
    fn nothing_in_the_door_emits_an_app_event() {
        let source = include_str!("mod.rs");
        let code = source.split("#[cfg(test)]").next().unwrap();
        assert!(!code.contains("Emitter"), "the door's page side must not use Tauri's emitter");
        assert!(!code.contains("AppHandle"), "the door's page side must hold no app handle");
        assert!(!code.contains("threads-mcp-call"), "a call is not an event any more");
        assert!(!code.contains("threads-mcp-gone"));
        let door_source = include_str!("door.rs");
        assert!(!door_source.split("#[cfg(test)]").next().unwrap().contains("Emitter"));
    }
}
