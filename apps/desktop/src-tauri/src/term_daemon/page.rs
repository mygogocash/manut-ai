//! The page's side of the helper (item 153f). Everything the webview may know of the helper, or ask of it, is here:
//! what it keeps ([`Held`]), a kept terminal taken up again ([`adopt`]), Stop everything ([`stop`]), the saved
//! switch and quit answer ([`set`]), and the quit card with its answer ([`QuitState`]).
//!
//! Rule S12: the page is given no more than before. No path, key, frame or descriptor of the helper is in any value
//! that is returned here: the helper's name for a program is an id with random digits, and a folder is the one the page
//! itself chose. The commands that reach this module are the `daemon_*` ones in `lib.rs`, and the tests at the foot of
//! this file pin that list and what each of them may return.
//!
//! Rule S9: ending the person's work is a press, never automatic. [`stop`] ends nothing unless the number the card
//! named is the number that runs; a page load only lets go ([`crate::sessions::Sessions::close_unkept`]); and a quit that
//! was not answered, or that nobody could be asked about, keeps what runs ([`exit_choice`]).
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::records::{SessionRecord, SessionState};
use super::settings::{self, Quit, Status};
// Not macOS-only: `adopt_local` takes it on every platform.
use crate::sessions::Sessions;

/// What the page may know of a program the helper keeps. Nothing of the helper itself: no pid, path, key or descriptor.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Held {
    /// The helper's name for it, which the page saves so it can adopt the program again (`s12-` and 16 random digits,
    /// so a leftover is never taken for a new one).
    pub id: String,
    /// `shell`, or the agent's id.
    pub label: String,
    pub folder: String,
    pub started_at_ms: u64,
    pub cols: u16,
    pub rows: u16,
    pub running: bool,
    /// How it ended, when it did and the helper knows: null for a program ended by a signal or by a helper that did not
    /// start it, which is different from 0.
    pub exit_code: Option<i32>,
    /// Some app holds it now.
    pub attached: bool,
    /// The shell's own id for it, when this app holds it now: the number the page already uses with `session_write`,
    /// `session_ack`, `session_resize` and `session_close`, so a terminal it started can be matched with the helper's name
    /// for it. None for a program this app does not hold.
    pub local: Option<u32>,
}

impl Held {
    pub fn of(record: &SessionRecord, local: Option<u32>) -> Held {
        let (running, exit_code) = match record.status {
            SessionState::Running {} => (true, None),
            SessionState::Exited { code } => (false, code),
        };
        Held {
            id: record.id.clone(),
            label: record.label.clone(),
            folder: record.folder.clone(),
            started_at_ms: record.started_at_ms,
            cols: record.size.cols,
            rows: record.size.rows,
            running,
            exit_code,
            attached: record.attached,
            local,
        }
    }
}

/// What the page is told the helper holds: its terminals only. A lane (item 153h) is an agent the chat takes up again through its
/// own adapter, never a terminal to Open or Stop from What keeps running (`Client::attach_page` refuses one as well).
#[cfg(any(target_os = "macos", test))]
pub(crate) fn held_for_page(
    records: &[SessionRecord],
    local: &std::collections::HashMap<String, u32>,
) -> Vec<Held> {
    records
        .iter()
        .filter(|r| r.kind == super::records::SessionKind::Terminal)
        .map(|r| Held::of(r, local.get(&r.id).copied()))
        .collect()
}

/// The saved switch and quit answer, as `daemon_set` answers.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Switch {
    pub enabled: bool,
    pub quit: Quit,
}

/// Settings, Terminal: the saved switch and the quit answer. A switch turned off ends nothing; what the helper keeps
/// runs on and comes back when it is turned on again.
pub fn set(home: &Path, on: Option<bool>, quit: Option<&str>) -> Result<Switch, String> {
    let quit = match quit {
        None => None,
        Some(word) => Some(
            serde_json::from_value::<Quit>(serde_json::Value::String(word.into()))
                .map_err(|_| "not a quit answer".to_string())?,
        ),
    };
    settings::write(home, on, quit)?;
    Ok(Switch {
        enabled: settings::enabled(home),
        quit: settings::quit(home),
    })
}

/// Whether the saved switch is on, for the machine's consent (`run_as_machine`), whose sheet gains the helper's line only then
/// (item 153i, train 18). Reads the saved file only, as `set` answers it; never a request to a helper.
pub fn switch_on(home: &Path) -> bool {
    settings::enabled(home)
}

/// What Settings and the boot read: the saved switch and the helper's state from its own files, what it said of its own
/// health (item 153i), and, when the switch is on and a helper already runs, what it keeps. Never starts a helper.
#[cfg(target_os = "macos")]
pub fn status(home: &Path, sessions: &Sessions) -> Status {
    // item 153i's read: the switch and the metadata, and from the connection this app already has, the helper's health and
    // how many running terminals this app holds in it
    let mut status = sessions.helper_status(home);
    if status.enabled && status.state == "running" {
        if let Some(records) = sessions.held_records() {
            let local = sessions.local_ids();
            // the helper's own count, which is the number a stop compares with, so a card always names what a press can end
            status.sessions = records
                .iter()
                .filter(|r| matches!(r.status, SessionState::Running {}))
                .count();
            status.held = held_for_page(&records, &local);
            // reading the list may have made this app's connection just now, so its health is read again
            status.health = sessions.helper_health();
        }
    }
    status
}

#[cfg(not(target_os = "macos"))]
pub fn status(home: &Path, _sessions: &crate::sessions::Sessions) -> Status {
    settings::status(home)
}

/// What a press of Stop everything or of a degraded helper's Restart did, as the page reads it: item 153i's answer, which both
/// cards read, since both are the one press (`daemon_stop`).
pub use super::settings::StopResult;

/// The one press that ends what the helper keeps (rule S9): Settings' Stop everything (item 153f) and a degraded helper's
/// Restart (item 153i). It ends exactly `count` running programs, the number the card named, or none, and then says how
/// many run (`Sessions::stop_helper`).
pub fn stop(sessions: &crate::sessions::Sessions, count: usize) -> StopResult {
    sessions.stop_helper(count)
}

/// What `daemon_adopt` tells the page about a terminal it has taken up, ahead of the replay's bytes.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adopted {
    /// The shell's id for it, which the page uses with `session_write`, `session_ack`, `session_resize` and
    /// `session_close`, as for any terminal.
    pub id: u32,
    pub label: String,
    pub folder: String,
    pub cols: u16,
    pub rows: u16,
    pub started_at_ms: u64,
    /// How many bytes the helper's ring had already dropped before the replay.
    pub dropped: u64,
    /// Whether the program still ran when it was taken up. An ended one has no terminal to resize, so the page draws its last
    /// screen and sends it no size.
    pub running: bool,
    pub modes: super::modes::TerminalModesSnapshot,
    /// The CLI in the foreground of a terminal this app keeps itself, when one is: the foreground watcher tells a page only when it
    /// changes, and a page that takes the terminal up after a load has heard nothing yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fg: Option<&'static str>,
}

/// The adopt answer's layout: the length of the JSON as four big-endian bytes, the JSON ([`Adopted`]), then the replay's
/// bytes to the end. The replay is raw bytes, which a JSON array of numbers would make five times larger.
#[cfg(target_os = "macos")]
fn adopted_bytes(id: u32, a: &super::client::Attached) -> Result<Vec<u8>, String> {
    let meta = serde_json::to_vec(&Adopted {
        id,
        label: a.record.label.clone(),
        folder: a.record.folder.clone(),
        cols: a.record.size.cols,
        rows: a.record.size.rows,
        started_at_ms: a.record.started_at_ms,
        dropped: a.dropped,
        running: matches!(a.record.status, SessionState::Running {}),
        modes: a.modes.clone(),
        // the helper's terminals have their own foreground watch, which the page hears from the start
        fg: None,
    })
    .map_err(|e| e.to_string())?;
    let replay: usize = a.replay.iter().map(Vec::len).sum();
    let mut out = Vec::with_capacity(4 + meta.len() + replay);
    out.extend_from_slice(&(meta.len() as u32).to_be_bytes());
    out.extend_from_slice(&meta);
    for chunk in &a.replay {
        out.extend_from_slice(chunk);
    }
    Ok(out)
}

/// The same answer for a terminal this app keeps itself across a page load (`sessions/keep.rs`, item 214), on every platform:
/// the page takes both up through `daemon_adopt` and reads one layout. Only output after the replay reaches `sink`.
pub fn adopt_local<F>(sessions: &Sessions, name: &str, began: u64, sink: F) -> Result<(u32, Vec<u8>), String>
where
    F: FnMut(crate::sessions::Output) + Send + 'static,
{
    let (id, taken) = sessions.adopt_local(name, began, sink)?;
    let meta = serde_json::to_vec(&Adopted {
        id,
        // the page draws nothing from the label or the folder of an adoption; they are what the helper's answer says too
        label: "terminal".into(),
        folder: taken.folder,
        cols: taken.cols,
        rows: taken.rows,
        started_at_ms: taken.started_at_ms,
        dropped: taken.dropped,
        running: taken.running,
        modes: taken.modes,
        fg: sessions.foreground_agent(id),
    })
    .map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(4 + meta.len() + taken.replay.len());
    out.extend_from_slice(&(meta.len() as u32).to_be_bytes());
    out.extend_from_slice(&meta);
    out.extend_from_slice(&taken.replay);
    Ok((id, out))
}

/// Whether `id` is a name of this app's own keeping (`sessions/keep.rs`) rather than one of the helper's.
pub fn is_local_name(id: &str) -> bool {
    id.starts_with(crate::sessions::NAME_PREFIX)
}

/// Take up the kept terminal the helper names `daemon_id` for a new page: the answer's bytes (see [`adopted_bytes`]) and
/// the shell's id for it. Only output after the replay reaches `sink`.
#[cfg(target_os = "macos")]
pub fn adopt<F>(sessions: &Sessions, daemon_id: &str, sink: F) -> Result<(u32, Vec<u8>), String>
where
    F: FnMut(crate::sessions::Output) + Send + 'static,
{
    let (id, attached) = sessions.adopt(daemon_id, sink)?;
    Ok((id, adopted_bytes(id, &attached)?))
}

// ---- the quit card ------------------------------------------------------------------------------------------------

/// What the person chose for a quit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    /// Let go of what the helper keeps, which runs on; everything else of the app's ends as it always has.
    Keep,
    /// End everything, the helper's too.
    Stop,
}

impl Choice {
    fn word(self) -> Quit {
        match self {
            Choice::Keep => Quit::Keep,
            Choice::Stop => Quit::Stop,
        }
    }
}

/// How long a quit card stays answerable. A page that was never going to answer cannot leave the door open.
const ASK_VALID_FOR: Duration = Duration::from_secs(10 * 60);

/// The shell's memory of one quit: whether it asked, the answer it was given and whether this is an update's restart.
#[derive(Default)]
pub struct QuitState {
    asked: Mutex<Option<Instant>>,
    decided: Mutex<Option<Choice>>,
    restarting: AtomicBool,
}

/// What the quit card is told: how many terminals and how many agents run in the helper.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct QuitAsk {
    pub terminals: usize,
    pub agents: usize,
}

/// Everything the decision to ask reads.
pub struct ExitInput {
    /// An update's restart: it never asks and never stops anything.
    pub restart: bool,
    /// The person already answered (or the answer was saved) for this quit.
    pub decided: bool,
    pub pref: Quit,
    /// How many (terminals, agents) run in the helper.
    pub running: (usize, usize),
    /// Whether a window exists that the card can be drawn in.
    pub window: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ExitAction {
    /// The exit goes ahead as it is.
    Go,
    /// The exit is held, and the page is asked.
    Ask,
}

/// Whether a quit asks. Only when something runs in the helper, the saved answer is Ask, it is not an update's restart,
/// nobody has answered yet and there is a window to ask in.
pub fn exit_action(i: &ExitInput) -> ExitAction {
    if i.restart || i.decided || i.pref != Quit::Ask || i.running == (0, 0) || !i.window {
        ExitAction::Go
    } else {
        ExitAction::Ask
    }
}

/// What an exit that goes ahead does with what the helper keeps. Only an answer, or the saved one, ever ends it: a quit
/// that was not asked (an update's restart, a quit with nothing running, a window that was already gone, a card nobody
/// answered) keeps what runs, so a path nobody pressed on never ends the person's work.
pub fn exit_choice(restart: bool, decided: Option<Choice>, pref: Quit) -> Choice {
    if restart {
        return Choice::Keep;
    }
    if let Some(choice) = decided {
        return choice;
    }
    match pref {
        Quit::Stop => Choice::Stop,
        Quit::Keep | Quit::Ask => Choice::Keep,
    }
}

/// `RunEvent::ExitRequested`: whether the exit is held for the person's answer. A held exit shows the window and tells the
/// page (`daemon-quit-ask`); the answer comes back through [`answer`].
pub fn exit_requested<R: tauri::Runtime>(app: &tauri::AppHandle<R>, code: Option<i32>) -> bool {
    use tauri::{Emitter, Manager};
    let Some(state) = app.try_state::<QuitState>() else {
        return false;
    };
    let restart = code == Some(tauri::RESTART_EXIT_CODE);
    if restart {
        state.restarting.store(true, Ordering::SeqCst);
    }
    let decided = state.decided.lock().unwrap().is_some();
    let pref = settings::quit(&crate::user_home().unwrap_or_default());
    // the helper is asked how many run only for a quit that could ask, so no socket request is made for one that cannot
    let running = if restart || decided || pref != Quit::Ask {
        (0, 0)
    } else {
        kept_running(app)
    };
    let window = app.get_webview_window("main").is_some();
    match exit_action(&ExitInput {
        restart,
        decided,
        pref,
        running,
        window,
    }) {
        ExitAction::Go => false,
        ExitAction::Ask => {
            *state.asked.lock().unwrap() = Some(Instant::now());
            crate::tray::show_main(app);
            let _ = app.emit(
                "daemon-quit-ask",
                QuitAsk {
                    terminals: running.0,
                    agents: running.1,
                },
            );
            true
        }
    }
}

#[cfg(target_os = "macos")]
fn kept_running<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> (usize, usize) {
    use tauri::Manager;
    app.try_state::<crate::Shell>()
        .map(|shell| shell.sessions.kept_running())
        .unwrap_or((0, 0))
}

#[cfg(not(target_os = "macos"))]
fn kept_running<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) -> (usize, usize) {
    (0, 0)
}

/// `RunEvent::Exit`: whether this quit keeps what the helper holds (see [`exit_choice`]).
pub fn exit_keeps<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    use tauri::Manager;
    let state = app.try_state::<QuitState>();
    let restart = state
        .as_ref()
        .is_some_and(|s| s.restarting.load(Ordering::SeqCst));
    let decided = state.as_ref().and_then(|s| *s.decided.lock().unwrap());
    exit_choice(
        restart,
        decided,
        settings::quit(&crate::user_home().unwrap_or_default()),
    ) == Choice::Keep
}

/// The page's answer to the quit card: Keep or Stop (and, with `always`, for good), or Cancel, which leaves the app
/// running and asks again next time. Only an answer to a question the shell asked is taken, and only for ten minutes:
/// the page cannot make the app quit on its own.
pub fn answer<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    word: &str,
    always: bool,
) -> Result<(), String> {
    use tauri::Manager;
    let state = app.try_state::<QuitState>().ok_or("no quit to answer")?;
    answer_with(
        &state,
        &crate::user_home().unwrap_or_default(),
        word,
        always,
        || app.exit(0),
    )
}

fn answer_with(
    state: &QuitState,
    home: &Path,
    word: &str,
    always: bool,
    exit: impl FnOnce(),
) -> Result<(), String> {
    let choice = match word {
        "keep" => Choice::Keep,
        "stop" => Choice::Stop,
        "cancel" => {
            *state.asked.lock().unwrap() = None;
            return Ok(());
        }
        _ => return Err("not an answer".into()),
    };
    // The question is used up only once the answer is taken, under its lock, so an answer is still used once, and a save that
    // fails leaves the card able to answer again, not only to cancel (153f review).
    let mut asked = state.asked.lock().unwrap();
    if !asked.is_some_and(|at| at.elapsed() < ASK_VALID_FOR) {
        asked.take();
        return Err("nothing was asked".into());
    }
    if always {
        settings::write(home, None, Some(choice.word()))?;
    }
    asked.take();
    drop(asked);
    *state.decided.lock().unwrap() = Some(choice);
    exit();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(
        restart: bool,
        decided: bool,
        pref: Quit,
        running: (usize, usize),
        window: bool,
    ) -> ExitInput {
        ExitInput {
            restart,
            decided,
            pref,
            running,
            window,
        }
    }

    #[test]
    fn a_quit_asks_only_when_something_runs_and_the_saved_answer_is_ask() {
        assert_eq!(
            exit_action(&input(false, false, Quit::Ask, (2, 1), true)),
            ExitAction::Ask
        );
        assert_eq!(
            exit_action(&input(false, false, Quit::Ask, (0, 1), true)),
            ExitAction::Ask
        );
        // nothing runs, a saved answer, an answer already given, an update's restart, no window to ask in: it goes ahead
        assert_eq!(
            exit_action(&input(false, false, Quit::Ask, (0, 0), true)),
            ExitAction::Go
        );
        assert_eq!(
            exit_action(&input(false, false, Quit::Keep, (2, 1), true)),
            ExitAction::Go
        );
        assert_eq!(
            exit_action(&input(false, false, Quit::Stop, (2, 1), true)),
            ExitAction::Go
        );
        assert_eq!(
            exit_action(&input(false, true, Quit::Ask, (2, 1), true)),
            ExitAction::Go
        );
        assert_eq!(
            exit_action(&input(true, false, Quit::Ask, (2, 1), true)),
            ExitAction::Go
        );
        assert_eq!(
            exit_action(&input(false, false, Quit::Ask, (2, 1), false)),
            ExitAction::Go
        );
    }

    #[test]
    fn s9_only_an_answer_or_the_saved_answer_ever_ends_what_the_helper_keeps() {
        // an update's restart keeps everything, whatever was saved or answered
        for pref in [Quit::Ask, Quit::Keep, Quit::Stop] {
            assert_eq!(exit_choice(true, None, pref), Choice::Keep);
            assert_eq!(exit_choice(true, Some(Choice::Stop), pref), Choice::Keep);
        }
        // a quit nobody answered keeps what runs: no card, a window already gone, a card nobody pressed
        assert_eq!(exit_choice(false, None, Quit::Ask), Choice::Keep);
        assert_eq!(exit_choice(false, None, Quit::Keep), Choice::Keep);
        // the two ways it ends: the saved answer, and a press
        assert_eq!(exit_choice(false, None, Quit::Stop), Choice::Stop);
        assert_eq!(
            exit_choice(false, Some(Choice::Stop), Quit::Ask),
            Choice::Stop
        );
        assert_eq!(
            exit_choice(false, Some(Choice::Keep), Quit::Stop),
            Choice::Keep
        );
    }

    fn home() -> std::path::PathBuf {
        let home = std::env::temp_dir().join(format!(
            "manut-153f-page-{}",
            crate::terminal_status::new_key()
        ));
        std::fs::create_dir_all(&home).unwrap();
        home
    }

    #[test]
    fn a_saved_answer_that_cannot_be_written_leaves_the_card_able_to_answer() {
        let home = home();
        // the saved answer has nowhere to go
        std::fs::write(home.join(".manut"), b"not a folder").unwrap();
        let state = QuitState::default();
        *state.asked.lock().unwrap() = Some(Instant::now());
        let mut exits = 0;
        assert!(answer_with(&state, &home, "stop", true, || exits += 1).is_err());
        assert_eq!((exits, *state.decided.lock().unwrap()), (0, None));
        // the card can still answer, not only cancel
        assert!(answer_with(&state, &home, "stop", false, || exits += 1).is_ok());
        assert_eq!((exits, *state.decided.lock().unwrap()), (1, Some(Choice::Stop)));
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn the_card_answers_only_a_question_the_shell_asked_and_a_cancel_asks_again_next_time() {
        let home = home();
        let state = QuitState::default();
        let mut exits = 0;
        // nothing was asked: the page cannot make the app quit
        assert!(answer_with(&state, &home, "keep", false, || exits += 1).is_err());
        assert!(answer_with(&state, &home, "stop", true, || exits += 1).is_err());
        assert_eq!(exits, 0);
        assert_eq!(
            settings::quit(&home),
            Quit::Ask,
            "a refused answer saved nothing"
        );
        // asked, then cancelled: the question is gone and nothing changed
        *state.asked.lock().unwrap() = Some(Instant::now());
        assert!(answer_with(&state, &home, "cancel", false, || exits += 1).is_ok());
        assert!(answer_with(&state, &home, "keep", false, || exits += 1).is_err());
        assert_eq!((exits, *state.decided.lock().unwrap()), (0, None));
        // asked, answered Keep once: it is recorded for this quit, saved for no other, and the exit is requested once
        *state.asked.lock().unwrap() = Some(Instant::now());
        assert!(answer_with(&state, &home, "keep", false, || exits += 1).is_ok());
        assert_eq!(
            (exits, *state.decided.lock().unwrap()),
            (1, Some(Choice::Keep))
        );
        assert_eq!(settings::quit(&home), Quit::Ask);
        // an answer is used once
        assert!(answer_with(&state, &home, "stop", false, || exits += 1).is_err());
        // asked, answered Stop for good: saved
        let state = QuitState::default();
        *state.asked.lock().unwrap() = Some(Instant::now());
        assert!(answer_with(&state, &home, "stop", true, || exits += 1).is_ok());
        assert_eq!(settings::quit(&home), Quit::Stop);
        // a question nobody answered for ten minutes is not answerable
        let state = QuitState::default();
        *state.asked.lock().unwrap() =
            Some(Instant::now() - ASK_VALID_FOR - Duration::from_secs(1));
        assert!(answer_with(&state, &home, "stop", false, || exits += 1).is_err());
        // a word that is not an answer is refused
        *state.asked.lock().unwrap() = Some(Instant::now());
        assert!(answer_with(&state, &home, "kill", false, || exits += 1).is_err());
        assert_eq!(exits, 2);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn the_switch_and_the_quit_answer_are_saved_together_and_never_one_for_the_other() {
        let home = home();
        assert_eq!(
            set(&home, None, None).unwrap(),
            Switch {
                enabled: false,
                quit: Quit::Ask
            }
        );
        assert_eq!(
            set(&home, Some(true), None).unwrap(),
            Switch {
                enabled: true,
                quit: Quit::Ask
            }
        );
        assert_eq!(
            set(&home, None, Some("keep")).unwrap(),
            Switch {
                enabled: true,
                quit: Quit::Keep
            }
        );
        assert_eq!(
            set(&home, Some(false), None).unwrap(),
            Switch {
                enabled: false,
                quit: Quit::Keep
            }
        );
        assert!(
            set(&home, None, Some("kill")).is_err(),
            "a word that is not an answer is refused"
        );
        assert_eq!(settings::quit(&home), Quit::Keep, "and saves nothing");
        std::fs::remove_dir_all(home).unwrap();
    }

    // ---- S12: the page is given no more than before ------------------------------------------------------------------

    /// The commands the page may call about the helper. Adding one is a decision for the owner (rule S12), so it fails this
    /// test until this list, `docs/terminal-daemon.md` and `docs/decisions/153f-page-adopts.md` change together.
    const PAGE_COMMANDS: [&str; 5] = [
        "daemon_adopt",
        "daemon_quit",
        "daemon_set",
        "daemon_status",
        "daemon_stop",
    ];

    #[test]
    fn s12_the_page_reaches_the_helper_through_exactly_these_commands_and_no_other_command_touches_its_types(
    ) {
        let lib = include_str!("../lib.rs");
        let handler = &lib[lib.find("fn commands(invoke").expect("the command list")..];
        let handler = &handler[..handler.find("];").expect("its end")];
        let mut registered: Vec<&str> = handler
            .lines()
            .map(str::trim)
            .filter_map(|l| l.strip_suffix(','))
            .filter(|n| n.contains("daemon"))
            .collect();
        registered.sort_unstable();
        assert_eq!(
            registered, PAGE_COMMANDS,
            "the page-facing command list changed"
        );
        // and each is defined as a command in lib.rs, nowhere else
        let mut defined: Vec<&str> = lib
            .split("#[tauri::command]")
            .skip(1)
            .filter_map(|after| after.split("fn ").nth(1)?.split('(').next())
            .filter(|n| n.contains("daemon"))
            .collect();
        defined.sort_unstable();
        assert_eq!(defined, PAGE_COMMANDS);
        // every use of the helper's module in lib.rs goes through this file or names its status type: no other command
        // is handed the client, a frame, a record or a path
        for line in lib
            .lines()
            .filter(|l| l.contains("term_daemon") && !l.trim_start().starts_with("//"))
        {
            assert!(
                line.contains("term_daemon::page::")
                    || line.contains("term_daemon::settings::Status")
                    || line.trim() == "pub mod term_daemon;",
                "{line}"
            );
        }
        // no other file with a command can reach the helper's own types
        fn walk(dir: &std::path::Path, found: &mut Vec<(std::path::PathBuf, String)>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, found);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    found.push((path.clone(), std::fs::read_to_string(&path).unwrap()));
                }
            }
        }
        let mut files = Vec::new();
        walk(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut files,
        );
        for (path, text) in files {
            let rel = path
                .strip_prefix(env!("CARGO_MANIFEST_DIR"))
                .unwrap()
                .to_string_lossy()
                .into_owned();
            if rel.contains("term_daemon")
                || rel.ends_with("sessions/daemon.rs")
                || rel.ends_with("src/sessions.rs")
            {
                continue;
            }
            // item 153h's lanes are the helper's other backend, the chat's counterpart of the two files above: they may
            // reach its types, and, like them, they define no command the page could call (merged in train 18)
            if rel.ends_with("agent_chat/daemon.rs")
                || rel.contains("agent_chat/daemon/")
                || rel.ends_with("agent_chat/live.rs")
            {
                assert!(
                    !text.contains("#[tauri::command]"),
                    "{rel} is a backend of the helper and defines a command"
                );
                continue;
            }
            for word in [
                "term_daemon::client",
                "term_daemon::messages",
                "term_daemon::records",
                "term_daemon::door",
                "held_records",
                "kept_running",
                "close_kept",
                "detach_kept",
            ] {
                assert!(
                    !text.contains(word),
                    "{rel} reaches the helper through {word}"
                );
            }
        }
    }

    #[test]
    fn the_page_is_told_of_the_helpers_terminals_and_never_of_a_lane() {
        use crate::term_daemon::records::SessionKind;
        let terminal = sample_record();
        let mut lane = sample_record();
        lane.id = "s13-0123456789abcdef".into();
        lane.kind = SessionKind::Lane;
        let held = held_for_page(&[terminal.clone(), lane], &Default::default());
        assert_eq!(held.len(), 1);
        assert_eq!(held[0].id, terminal.id);
    }

    fn sample_record() -> SessionRecord {
        use crate::term_daemon::records::*;
        SessionRecord {
            version: Version,
            id: "s12-0123456789abcdef".into(),
            kind: SessionKind::Terminal,
            label: "claude".into(),
            folder: "/Users/someone/shop".into(),
            size: Size {
                rows: 30,
                cols: 100,
            },
            process: ProcessIdentity {
                pid: 4242,
                started: 777,
            },
            started_at_ms: 1_764_000_000_000,
            attached: false,
            keep: true,
            meta: Metadata {
                run_key: Some("a-run-key".into()),
                codex_home: Some("/Users/someone/.codex".into()),
            },
            status: SessionState::Exited { code: Some(3) },
        }
    }

    /// What may never be in an answer to the page, wherever it is: a key by name, a path of the helper, or 32 key bytes as hex.
    fn assert_clean(what: &str, value: &serde_json::Value) {
        const KEYS: [&str; 17] = [
            "path",
            "key",
            "socket",
            "fd",
            "descriptor",
            "descriptors",
            "pid",
            "frame",
            "token",
            "secret",
            "lock",
            "mac",
            "nonce",
            "env",
            "argv",
            "meta",
            "process",
        ];
        match value {
            serde_json::Value::Object(map) => {
                for (k, v) in map {
                    assert!(!KEYS.contains(&k.as_str()), "{what} carries a `{k}`");
                    assert_clean(what, v);
                }
            }
            serde_json::Value::Array(items) => items.iter().for_each(|v| assert_clean(what, v)),
            serde_json::Value::String(text) => {
                for word in ["term-daemon", ".sock", "/.manut", "a-run-key", ".codex"] {
                    assert!(!text.contains(word), "{what} carries `{word}`: {text}");
                }
                assert!(
                    !text
                        .as_bytes()
                        .windows(64)
                        .any(|w| w.iter().all(u8::is_ascii_hexdigit)),
                    "{what} carries 64 hex digits"
                );
            }
            _ => {}
        }
    }

    #[test]
    fn s12_no_answer_to_the_page_holds_a_path_key_frame_or_descriptor_of_the_helper() {
        let held = Held::of(&sample_record(), Some(7));
        let held_json = serde_json::to_value(&held).unwrap();
        // exactly these names, so a field added to what the page is told is seen here first
        let mut names: Vec<_> = held_json.as_object().unwrap().keys().cloned().collect();
        names.sort();
        assert_eq!(
            names,
            [
                "attached",
                "cols",
                "exitCode",
                "folder",
                "id",
                "label",
                "local",
                "rows",
                "running",
                "startedAtMs"
            ]
        );
        assert_eq!(held_json["local"], 7);
        assert_eq!(held_json["exitCode"], 3);
        assert_eq!(held_json["running"], false);
        assert_clean("held", &held_json);
        // the status, with a helper that holds it
        let home = home();
        settings::write(&home, Some(true), Some(Quit::Keep)).unwrap();
        let mut status = settings::status(&home);
        status.held = vec![held];
        status.sessions = 1;
        let status_json = serde_json::to_value(&status).unwrap();
        let mut names: Vec<_> = status_json.as_object().unwrap().keys().cloned().collect();
        names.sort();
        assert_eq!(
            names,
            ["enabled", "health", "held", "quit", "sessions", "state", "version"]
        );
        assert_clean("status", &status_json);
        // the switch, and what Stop everything answers
        assert_clean(
            "switch",
            &serde_json::to_value(Switch {
                enabled: true,
                quit: Quit::Stop,
            })
            .unwrap(),
        );
        for answer in [
            StopResult::Stopped { ended: 2 },
            StopResult::CountChanged { now: 3 },
            StopResult::StillRunning { left: 1 },
            StopResult::NoHelper,
        ] {
            assert_clean("stop", &serde_json::to_value(&answer).unwrap());
        }
        assert_eq!(
            serde_json::to_value(StopResult::CountChanged { now: 3 }).unwrap(),
            serde_json::json!({ "result": "count_changed", "now": 3 })
        );
        // the adopt answer's JSON: names and numbers and the decoded modes, never a frame (the replay follows as raw bytes)
        let adopted = Adopted {
            id: 7,
            label: "claude".into(),
            folder: "/Users/someone/shop".into(),
            cols: 100,
            rows: 30,
            started_at_ms: 1_764_000_000_000,
            dropped: 0,
            running: true,
            modes: crate::term_daemon::modes::TerminalModesSnapshot::default(),
            fg: None,
        };
        let adopted_json = serde_json::to_value(&adopted).unwrap();
        let mut names: Vec<_> = adopted_json.as_object().unwrap().keys().cloned().collect();
        names.sort();
        assert_eq!(
            names,
            [
                "cols",
                "dropped",
                "folder",
                "id",
                "label",
                "modes",
                "rows",
                "running",
                "startedAtMs"
            ]
        );
        assert_clean("adopted", &adopted_json);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_saved_file_is_private_replaced_whole_and_read_back_only_when_it_is_what_it_should_be() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let home = home();
        settings::write(&home, Some(true), Some(Quit::Stop)).unwrap();
        let file = home.join(".manut/term-daemon.json");
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(home.join(".manut"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
        assert!(settings::enabled(&home) && settings::quit(&home) == Quit::Stop);
        assert!(
            !home.join(".manut/term-daemon.json.tmp").exists(),
            "no half-written file is left"
        );
        // a saved boolean true is the only thing that turns it on, and an answer that is not one is Ask, each read on its own
        for (text, on, quit) in [
            ("", false, Quit::Ask),
            ("{", false, Quit::Ask),
            ("[]", false, Quit::Ask),
            ("null", false, Quit::Ask),
            (r#"{"on": "yes", "quit": "stop"}"#, false, Quit::Stop),
            (r#"{"on": 1}"#, false, Quit::Ask),
            (r#"{"on": true, "quit": "kill"}"#, true, Quit::Ask),
            (r#"{"on": true, "quit": 3}"#, true, Quit::Ask),
        ] {
            std::fs::write(&file, text).unwrap();
            assert_eq!(
                (settings::enabled(&home), settings::quit(&home)),
                (on, quit),
                "{text}"
            );
        }
        // a link in its place is refused when read, and a planted link at the temporary name is replaced, never written through
        std::fs::remove_file(&file).unwrap();
        let elsewhere = home.join("elsewhere.json");
        std::fs::write(&elsewhere, r#"{"on": true, "quit": "stop"}"#).unwrap();
        symlink(&elsewhere, &file).unwrap();
        assert!(!settings::enabled(&home));
        assert_eq!(settings::quit(&home), Quit::Ask);
        std::fs::remove_file(&file).unwrap();
        symlink(&elsewhere, home.join(".manut/term-daemon.json.tmp")).unwrap();
        settings::write(&home, Some(false), None).unwrap();
        assert_eq!(
            std::fs::read_to_string(&elsewhere).unwrap(),
            r#"{"on": true, "quit": "stop"}"#,
            "the planted link was not written through"
        );
        assert!(!settings::enabled(&home));
        std::fs::remove_dir_all(home).unwrap();
    }
}
