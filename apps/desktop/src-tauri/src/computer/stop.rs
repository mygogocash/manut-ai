//! Stop, take over, and redirect for computer use (item 407, docs/computer-use.md): the person never has to fight
//! the app for the computer.
//!
//! [`KillSwitch`], [`InputArbiter`], [`UserEvent`] and [`EVENT_TAG`] are adapted from Freefall
//! (`walidboulanouar/freefall` at `b619728`, MIT: `clients/core/src/safety.rs` and `app/Sources/FreefallCore/Safety.swift`),
//! extended with target-window scoping so working in another app never pauses a background job, and with per-room run
//! numbers ([`Control`]) so Stop, take over and redirect each invalidate every ask, yes and queued action from an
//! earlier run right before it reaches the desk.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use serde::Serialize;

use super::room::Desk;

/// Tag put on every OS input event Manut AI posts itself (`kCGEventSourceUserData`), so the input monitor never counts
/// Manut AI's own keys or clicks (including an Escape sent to an app) as the person's. Same value as Freefall's
/// `clients/core/src/safety.rs`.
#[cfg(any(target_os = "macos", test))]
pub const EVENT_TAG: i64 = 0x05C7_D1FE;

/// Esc pressed twice within one second stops everything while a job is running.
#[cfg(any(target_os = "macos", test))]
pub const ESCAPE_WINDOW_S: f64 = 1.0;

/// Three pointer moves within 0.25 seconds while Manut holds the real pointer count as the person taking over.
#[cfg(any(target_os = "macos", test))]
pub const MOVE_WINDOW_S: f64 = 0.25;
#[cfg(any(target_os = "macos", test))]
pub const MOVE_THRESHOLD: usize = 3;

/// Most actions allowed to wait in one room's queue at once; past this, further calls are refused cleanly.
pub const MAX_QUEUED_ACTIONS: usize = 64;

/// What the agent hears after a Stop when no OS write had started yet.
pub const STOPPED_MSG: &str = "Computer use was stopped by the person. Nothing more was done; wait for the person before acting again.";

/// What the agent hears when Stop fired while an OS write was already in flight: never claim nothing was done.
pub const STOPPED_UNCLEAR_MSG: &str = "Computer use was stopped by the person while the action was already in flight, so whether it took effect is unclear. Never repeat the action by itself; wait for the person and call `get_app_state` to check before acting again.";

/// What the agent hears when the person took over before the OS write started.
#[cfg(any(target_os = "macos", test))]
pub const PAUSED_MSG: &str = "Computer use paused because the person took over the window. Call `get_app_state` to look again before proposing any action.";

/// What the agent hears when the person took over while an OS write was already in flight.
#[cfg(any(target_os = "macos", test))]
pub const PAUSED_UNCLEAR_MSG: &str = "Computer use paused because the person took over the window while the action was already in flight, so whether it took effect is unclear. Never repeat the action by itself; call `get_app_state` to look again before proposing any action.";

/// What the agent hears when it tries an action after a pause without looking first.
pub const NEEDS_LOOK_MSG: &str = "Computer use was paused. The first call after a pause must be a look (`get_app_state`); an action before it is refused.";

/// What the agent hears on its next call after the person sent a new message while a job was running.
pub const REDIRECTED_MSG: &str = "Cannot continue: the person said more. End this turn now so you can read their new message.";

/// What an action carrying an older run number hears when the room moved on before it reached the desk.
pub const STALE_RUN_MSG: &str = "This action belonged to an earlier run before a stop, pause or new message, so nothing was done.";

/// What the agent hears when too many actions are already waiting in the room's queue.
pub const QUEUE_FULL_MSG: &str = "Too many computer use actions are already waiting, so this one was refused.";

/// What the agent hears when a previous abandoned OS call has not returned yet, keeping actions strictly one at a time.
pub const PREVIOUS_IN_FLIGHT_MSG: &str = "An earlier computer use action has not finished in the app yet, so nothing new was started. Wait a moment and call `get_app_state` before trying again.";

/// Guidance added whenever a desk action's outcome is unclear: never repeat an action by itself.
pub const UNCLEAR_GUIDANCE: &str = "The result is unclear; never repeat the action by itself. Call `get_app_state` to check, or ask the person.";

/// Esc twice within `window_s` seconds stops everything. Pure logic, lifted from Freefall's `KillSwitch`.
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone)]
pub struct KillSwitch {
    window_s: f64,
    last_escape: Option<f64>,
    reason: Option<String>,
}

#[cfg(any(target_os = "macos", test))]
impl Default for KillSwitch {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(any(target_os = "macos", test))]
impl KillSwitch {
    pub fn new() -> Self {
        KillSwitch {
            window_s: ESCAPE_WINDOW_S,
            last_escape: None,
            reason: None,
        }
    }

    #[cfg(test)]
    pub fn stopped(&self) -> bool {
        self.reason.is_some()
    }

    #[cfg(test)]
    pub fn reason(&self) -> Option<&str> {
        self.reason.as_deref()
    }

    /// Returns true when this Esc is the second within [`ESCAPE_WINDOW_S`].
    pub fn on_escape(&mut self, t: f64) -> bool {
        if let Some(last) = self.last_escape {
            let dt = t - last;
            if (0.0..=self.window_s).contains(&dt) {
                self.trigger("Esc pressed twice");
                self.last_escape = None;
                return true;
            }
        }
        self.last_escape = Some(t);
        false
    }

    pub fn trigger(&mut self, why: &str) {
        if self.reason.is_none() {
            self.reason = Some(why.to_string());
        }
    }

    pub fn reset(&mut self) {
        self.reason = None;
        self.last_escape = None;
    }
}

/// Reduced OS input event fed to [`InputArbiter`].
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserEventKind {
    KeyDown { escape: bool },
    KeyUp,
    /// Modifier flag change with the device-independent modifier mask when known. Unchanged flags (as remappers such
    /// as Karabiner post on app switch) are ignored, matching Freefall's `Safety.swift`.
    FlagsChanged { flags: Option<u64> },
    MouseDown,
    MouseUp,
    MouseMove,
    Scroll,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UserEvent {
    pub kind: UserEventKind,
    /// Event tag reported by the OS (`EVENT_TAG` for Manut AI's own input).
    pub tag: i64,
    /// Monotonic timestamp in seconds.
    pub t: f64,
    /// True when this input targets the window currently being worked; false when the person is in another app.
    pub in_worked_window: bool,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Ignore,
    /// The person took over the worked window (or moved the pointer while Manut held it): pause and require a look.
    Pause,
    /// Esc twice within one second anywhere while a job runs: stop everything, release held input, drop waiting work.
    KillAll,
}

/// Decides what user input means for a running computer use job, adapted from Freefall's `InputArbiter`.
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, Default)]
pub struct InputArbiter {
    pub kill: KillSwitch,
    moves: Vec<f64>,
    last_flags: u64,
}

#[cfg(any(target_os = "macos", test))]
impl InputArbiter {
    pub fn new() -> Self {
        InputArbiter {
            kill: KillSwitch::new(),
            moves: Vec::new(),
            last_flags: 0,
        }
    }

    /// Evaluates one observed OS event.
    ///
    /// - Tagged events (`EVENT_TAG`) are always ignored: Manut AI's own input never stops or pauses a job.
    /// - When `!agent_busy`, nothing triggers Stop or Pause (so Esc twice in vim, dialogs or Manut's own UI while no
    ///   computer job is running does nothing).
    /// - While `agent_busy`, Esc twice within 1 second returns [`Decision::KillAll`], whichever app is in front.
    /// - A key, mouse button or scroll in the window being worked while `agent_busy` returns [`Decision::Pause`].
    /// - Input in another app while Manut works in the background (`!holds_pointer`) returns [`Decision::Ignore`].
    /// - Three pointer moves within 0.25 seconds while `agent_busy && holds_pointer` returns [`Decision::Pause`].
    pub fn observe(&mut self, e: UserEvent, agent_busy: bool, holds_pointer: bool) -> Decision {
        if e.tag == EVENT_TAG {
            return Decision::Ignore;
        }
        if let UserEventKind::FlagsChanged { flags: Some(f) } = e.kind {
            let unchanged = f == self.last_flags;
            self.last_flags = f;
            if unchanged {
                return Decision::Ignore;
            }
            return if agent_busy && e.in_worked_window { Decision::Pause } else { Decision::Ignore };
        }
        if !agent_busy {
            self.kill.reset();
            self.moves.clear();
            return Decision::Ignore;
        }
        if let UserEventKind::KeyDown { escape: true } = e.kind {
            if self.kill.on_escape(e.t) {
                return Decision::KillAll;
            }
            return if e.in_worked_window { Decision::Pause } else { Decision::Ignore };
        }
        match e.kind {
            UserEventKind::KeyDown { .. } | UserEventKind::MouseDown | UserEventKind::Scroll => {
                if e.in_worked_window { Decision::Pause } else { Decision::Ignore }
            }
            UserEventKind::MouseMove => {
                if !holds_pointer {
                    self.moves.clear();
                    return Decision::Ignore;
                }
                self.moves.retain(|prev| {
                    let dt = e.t - prev;
                    (0.0..=MOVE_WINDOW_S).contains(&dt)
                });
                self.moves.push(e.t);
                if self.moves.len() >= MOVE_THRESHOLD {
                    self.moves.clear();
                    Decision::Pause
                } else {
                    Decision::Ignore
                }
            }
            UserEventKind::KeyUp | UserEventKind::MouseUp | UserEventKind::FlagsChanged { .. } => Decision::Ignore,
        }
    }

    /// Synchronizes `last_flags` when a modifier-flag event is ignored outside `observe` (e.g. during Manut's own
    /// activation) so subsequent modifier presses/releases never desynchronize.
    pub fn note_flags(&mut self, flags: u64) {
        self.last_flags = flags;
    }

    pub fn reset(&mut self) {
        self.kill.reset();
        self.moves.clear();
    }
}

/// Which app and window a room is working on right now, and whether it currently holds the real OS pointer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorkedTarget {
    pub pid: i32,
    pub window: Option<u32>,
    /// True only while Manut holds the real pointer directly (background AX and postToPid actions leave this false).
    #[cfg(any(target_os = "macos", test))]
    pub holds_pointer: bool,
}

impl WorkedTarget {
    pub fn background(pid: i32, window: Option<u32>) -> Self {
        Self {
            pid,
            window,
            #[cfg(any(target_os = "macos", test))]
            holds_pointer: false,
        }
    }

    pub fn pointer(pid: i32, window: Option<u32>) -> Self {
        Self {
            pid,
            window,
            #[cfg(any(target_os = "macos", test))]
            holds_pointer: true,
        }
    }

    fn clear_pointer(&mut self) {
        #[cfg(any(target_os = "macos", test))]
        {
            self.holds_pointer = false;
        }
    }
}

#[cfg(any(target_os = "macos", test))]
impl WorkedTarget {
    /// Whether an OS input event targeting `(event_pid, event_window)` landed in this worked window.
    pub fn matches_event(&self, event_pid: Option<i32>, event_window: Option<u32>) -> bool {
        match (self.window, event_window) {
            (Some(w), Some(ew)) => w == ew,
            _ => event_pid.is_some_and(|p| p == self.pid),
        }
    }
}

/// Snapshot of a running (or just paused/stopped) computer use job, pushed to the desktop's small running bar.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ComputerJob {
    /// `"running"`, `"paused"`, `"stopped"` or `"redirected"`.
    pub state: &'static str,
    /// What computer use is doing now, in plain words.
    pub doing: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    /// Room's run number.
    pub run: u64,
    /// Hub-wide monotonic update sequence so a new room starting at run 1 is never dropped after an older room stopped.
    pub seq: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Idle,
    Running,
    #[cfg(any(target_os = "macos", test))]
    Paused,
    Stopped,
    Redirected,
}

struct ControlState {
    phase: Phase,
    /// After any pause (or stop), the first call must be a look; any action before it is refused.
    needs_look: bool,
    /// One-shot redirect latch: set on Redirect, consumed on the agent's next call (or cleared on turn end) so the
    /// agent can act again after reading the new message within the same turn or the next turn.
    redirect_notice: bool,
    /// Whether the most recent `stop_or_pause_gen` bump came from take over (`true`) rather than Stop (`false`).
    #[cfg(any(target_os = "macos", test))]
    last_abort_was_pause: bool,
    active_action: bool,
    active_reads: usize,
    /// Number of abandoned OS desk worker threads still finishing after Stop or take over. Kept at 0 before any new
    /// action enters so desk calls stay strictly one at a time.
    abandoned: usize,
    next_ticket: u64,
    queue: VecDeque<u64>,
    worked: Option<WorkedTarget>,
    doing: Option<String>,
    app: Option<String>,
    /// Target pid being brought to the front by Manut's own hand (with a brief grace window after activation finishes
    /// so macOS focus/flags transitions caused by Manut never trigger C4 take over).
    #[cfg(any(target_os = "macos", test))]
    self_activating: Option<(i32, Option<std::time::Instant>)>,
}

impl Default for ControlState {
    fn default() -> Self {
        ControlState {
            phase: Phase::Idle,
            needs_look: false,
            redirect_notice: false,
            #[cfg(any(target_os = "macos", test))]
            last_abort_was_pause: false,
            active_action: false,
            active_reads: 0,
            abandoned: 0,
            next_ticket: 1,
            queue: VecDeque::new(),
            worked: None,
            doing: None,
            app: None,
            #[cfg(any(target_os = "macos", test))]
            self_activating: None,
        }
    }
}

/// Guard keeping `ControlState::self_activating` active ONLY while Manut is actively bringing a target app to the
/// front for a key press. On success (`mark_succeeded`), dropping sets a short 250 ms post-activation grace window; on
/// failure or abort, dropping clears `self_activating` immediately.
pub struct SelfActivateGuard {
    #[cfg(any(target_os = "macos", test))]
    ctrl: Arc<Control>,
    #[cfg(any(target_os = "macos", test))]
    pid: i32,
    #[cfg(any(target_os = "macos", test))]
    succeeded: bool,
}

impl SelfActivateGuard {
    pub fn mark_succeeded(&mut self) {
        #[cfg(any(target_os = "macos", test))]
        {
            self.succeeded = true;
        }
    }
}

impl Drop for SelfActivateGuard {
    fn drop(&mut self) {
        #[cfg(any(target_os = "macos", test))]
        {
            let mut st = self.ctrl.state.lock().unwrap_or_else(|e| e.into_inner());
            if st.self_activating.is_some_and(|(p, until)| p == self.pid && until.is_none()) {
                if self.succeeded {
                    st.self_activating = Some((self.pid, Some(std::time::Instant::now() + std::time::Duration::from_millis(250))));
                } else {
                    st.self_activating = None;
                }
            }
        }
    }
}

pub type JobObserver = Arc<dyn Fn(Option<ComputerJob>) + Send + Sync>;

/// Proof that an action reached the front of the room's serialized queue under `run`.
///
/// Drops cleanly if a pre-desk step returns early before [`Control::run_desk_checked`] consumes it, so `active_action`
/// can never leak.
pub struct ActionTicket {
    pub run: u64,
    stop_gen: u64,
    control: Option<Arc<Control>>,
}

impl std::fmt::Debug for ActionTicket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ActionTicket").field("run", &self.run).field("stop_gen", &self.stop_gen).finish()
    }
}

impl ActionTicket {
    fn consume(&mut self) -> (u64, u64) {
        self.control = None;
        (self.run, self.stop_gen)
    }
}

impl Drop for ActionTicket {
    fn drop(&mut self) {
        if let Some(ctrl) = self.control.take() {
            ctrl.release_unused_ticket();
        }
    }
}

/// Gate passed into a [`Control::run_desk_checked`] worker so pre-desk re-checks can run inside the cancellable worker
/// and the final run-number comparison runs immediately before the OS write call.
pub struct MutationGate {
    ctrl: Arc<Control>,
    ticket_run: u64,
    ticket_stop_gen: u64,
    abandoned: Arc<AtomicBool>,
    mutating: Arc<AtomicBool>,
}

impl MutationGate {
    /// True once Stop or take over has fired since this ticket was issued (even if a quick `begin_turn` or `redirect`
    /// later changed `phase`). Used by pre-mutation settle loops to abort at once.
    pub fn is_aborted(&self) -> bool {
        if self.abandoned.load(Ordering::SeqCst)
            || self.ctrl.stop_or_pause_gen.load(Ordering::SeqCst) != self.ticket_stop_gen
        {
            return true;
        }
        let st = self.ctrl.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.needs_look {
            return true;
        }
        match st.phase {
            Phase::Stopped => true,
            #[cfg(any(target_os = "macos", test))]
            Phase::Paused => true,
            _ => false,
        }
    }

    /// Message explaining why [`Self::is_aborted`] returned true.
    pub fn abort_reason(&self) -> String {
        let st = self.ctrl.state.lock().unwrap_or_else(|e| e.into_inner());
        if self.ctrl.stop_or_pause_gen.load(Ordering::SeqCst) != self.ticket_stop_gen {
            return self.ctrl.abort_msg_locked(&st, false).into();
        }
        match st.phase {
            #[cfg(any(target_os = "macos", test))]
            Phase::Paused => PAUSED_MSG.into(),
            Phase::Stopped => STOPPED_MSG.into(),
            _ if st.needs_look => NEEDS_LOOK_MSG.into(),
            _ => STALE_RUN_MSG.into(),
        }
    }

    /// Marks `pid` as being brought to the front by Manut's own hand so C4 take over does not mistake Manut's own
    /// activation or macOS focus/modifier transitions for the person taking over.
    pub fn begin_self_activate(&self, pid: i32) -> SelfActivateGuard {
        #[cfg(any(target_os = "macos", test))]
        {
            let mut st = self.ctrl.state.lock().unwrap_or_else(|e| e.into_inner());
            st.self_activating = Some((pid, None));
            SelfActivateGuard { ctrl: Arc::clone(&self.ctrl), pid, succeeded: false }
        }
        #[cfg(not(any(target_os = "macos", test)))]
        {
            let _ = pid;
            SelfActivateGuard {}
        }
    }

    /// Compares the ticket's run number and Stop/TakeOver generation right before calling into the desk and marks the
    /// OS write as in flight under `ctrl.state`'s lock. If Stop or take over occurred at any point after the ticket
    /// was issued — even if followed by `begin_turn` or `redirect` — returns `Err` so the OS write never runs at all.
    pub fn begin_mutation(&self) -> Result<(), String> {
        let st = self.ctrl.state.lock().unwrap_or_else(|e| e.into_inner());
        if self.abandoned.load(Ordering::SeqCst)
            || self.ctrl.stop_or_pause_gen.load(Ordering::SeqCst) != self.ticket_stop_gen
        {
            return Err(self.ctrl.abort_msg_locked(&st, false).into());
        }
        // Redirect intentionally lets the action in hand finish once it entered `run_desk_checked`; Stop and take over
        // abort before the OS write starts.
        match st.phase {
            Phase::Stopped => return Err(STOPPED_MSG.into()),
            #[cfg(any(target_os = "macos", test))]
            Phase::Paused => return Err(PAUSED_MSG.into()),
            Phase::Redirected => {
                if st.needs_look {
                    return Err(NEEDS_LOOK_MSG.into());
                }
            }
            Phase::Idle | Phase::Running => {
                if self.ctrl.run.load(Ordering::SeqCst) != self.ticket_run {
                    return Err(STALE_RUN_MSG.into());
                }
                if st.needs_look {
                    return Err(NEEDS_LOOK_MSG.into());
                }
            }
        }
        self.mutating.store(true, Ordering::SeqCst);
        Ok(())
    }
}

/// Guard for an in-flight read (`get_app_state`) so the running bar clears and `needs_look` updates on completion.
pub struct LookGuard<'a> {
    control: &'a Control,
    run: u64,
    finished: bool,
}

impl<'a> LookGuard<'a> {
    pub fn finish(mut self, ok: bool, target: Option<WorkedTarget>) {
        self.finished = true;
        self.control.finish_look(self.run, ok, target);
    }
}

impl Drop for LookGuard<'_> {
    fn drop(&mut self) {
        if !self.finished {
            self.control.finish_look(self.run, false, None);
        }
    }
}

/// Per-room run-number gate, serialized action queue, and Stop/TakeOver/Redirect coordinator.
pub struct Control {
    run: AtomicU64,
    /// Monotonic counter incremented ONLY on Stop and take over (never on Redirect), so an in-flight pre-mutation
    /// ticket can never survive a Stop/TakeOver followed by `begin_turn` or `redirect`.
    stop_or_pause_gen: AtomicU64,
    state: Mutex<ControlState>,
    cv: Condvar,
    observer: Mutex<Option<JobObserver>>,
}

impl Control {
    pub fn new() -> Arc<Control> {
        Arc::new(Control {
            run: AtomicU64::new(1),
            stop_or_pause_gen: AtomicU64::new(0),
            state: Mutex::new(ControlState::default()),
            cv: Condvar::new(),
            observer: Mutex::new(None),
        })
    }

    fn abort_msg_locked(&self, st: &ControlState, in_flight: bool) -> &'static str {
        #[cfg(any(target_os = "macos", test))]
        if st.phase == Phase::Paused || st.last_abort_was_pause {
            return if in_flight { PAUSED_UNCLEAR_MSG } else { PAUSED_MSG };
        }
        let _ = st;
        if in_flight { STOPPED_UNCLEAR_MSG } else { STOPPED_MSG }
    }

    /// Current run number of this room. Every ask, yes and queued action carries the number it was made under.
    pub fn run_number(&self) -> u64 {
        self.run.load(Ordering::SeqCst)
    }

    pub fn set_observer(&self, f: JobObserver) {
        *self.observer.lock().unwrap_or_else(|e| e.into_inner()) = Some(f);
    }

    fn emit(&self, job: Option<ComputerJob>) {
        let cb = self.observer.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(cb) = cb {
            cb(job);
        }
    }

    /// Waits on the control condvar until every abandoned OS desk worker thread has exited (test helper).
    #[cfg(test)]
    pub fn wait_abandoned(&self) {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        drop(self.cv.wait_while(st, |s| s.abandoned > 0).unwrap_or_else(|e| e.into_inner()));
    }

    /// Waits on the control condvar until at least `min_queued` actions are waiting in `st.queue` (test helper).
    #[cfg(test)]
    pub fn wait_queued(&self, min_queued: usize) {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        drop(self.cv.wait_while(st, |s| s.queue.len() < min_queued).unwrap_or_else(|e| e.into_inner()));
    }

    /// True while Manut is actively bringing `pid` to the front (or within the short grace window right after), so
    /// synthetic AppKit modifier-flag events for `pid` do not trigger C4 take over. Never fails open on `pid == None`.
    #[cfg(any(target_os = "macos", test))]
    pub fn is_self_activating(&self, pid: Option<i32>) -> bool {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let Some((target_pid, until)) = st.self_activating else {
            return false;
        };
        if let Some(deadline) = until {
            if std::time::Instant::now() > deadline {
                st.self_activating = None;
                return false;
            }
        }
        pid == Some(target_pid)
    }

    /// Current snapshot for the running bar UI, or `None` when idle.
    pub fn job_status(&self) -> Option<ComputerJob> {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let run = self.run.load(Ordering::SeqCst);
        self.snapshot_locked(&st, run)
    }

    fn snapshot_locked(&self, st: &ControlState, run: u64) -> Option<ComputerJob> {
        if st.active_action || st.active_reads > 0 {
            return Some(ComputerJob {
                state: "running",
                doing: st.doing.clone().unwrap_or_default(),
                app: st.app.clone(),
                run,
                seq: run,
            });
        }
        match st.phase {
            #[cfg(any(target_os = "macos", test))]
            Phase::Paused => Some(ComputerJob { state: "paused", doing: String::new(), app: st.app.clone(), run, seq: run }),
            Phase::Stopped => Some(ComputerJob { state: "stopped", doing: String::new(), app: None, run, seq: run }),
            Phase::Redirected => Some(ComputerJob { state: "redirected", doing: String::new(), app: None, run, seq: run }),
            Phase::Idle | Phase::Running => None,
        }
    }

    /// Whether this room currently has an active computer-use job (mid-call or working a window in this turn).
    pub fn is_busy(&self) -> bool {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.active_action || st.active_reads > 0 || st.worked.is_some()
    }

    /// Whether this room is currently in the Stopped phase (so a quick Send after Interrupt starts a fresh turn instead
    /// of turning Stopped into Redirected).
    pub fn is_stopped(&self) -> bool {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).phase == Phase::Stopped
    }

    /// The window currently being worked by this room, if any.
    pub fn worked_target(&self) -> Option<WorkedTarget> {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).worked
    }

    /// Updates `holds_pointer` on the current worked target (used by pointer-driven tools and tests).
    #[cfg(test)]
    pub fn set_holds_pointer(&self, holds: bool) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(w) = st.worked.as_mut() {
            w.holds_pointer = holds;
        }
    }

    /// Explains why an ask/grant from `expected_run` can no longer be accepted.
    pub fn stale_reason(&self, expected_run: u64) -> String {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        self.stale_err_locked(&st, expected_run).unwrap_or_else(|| STALE_RUN_MSG.into())
    }

    fn stale_err_locked(&self, st: &ControlState, expected_run: u64) -> Option<String> {
        let cur = self.run.load(Ordering::SeqCst);
        if cur != expected_run {
            return Some(match st.phase {
                Phase::Stopped => STOPPED_MSG.into(),
                #[cfg(any(target_os = "macos", test))]
                Phase::Paused => PAUSED_MSG.into(),
                Phase::Redirected => REDIRECTED_MSG.into(),
                Phase::Idle | Phase::Running => STALE_RUN_MSG.into(),
            });
        }
        match st.phase {
            Phase::Stopped => Some(STOPPED_MSG.into()),
            Phase::Redirected => Some(REDIRECTED_MSG.into()),
            #[cfg(any(target_os = "macos", test))]
            Phase::Paused => Some(PAUSED_MSG.into()),
            Phase::Idle | Phase::Running => {
                if st.needs_look {
                    Some(NEEDS_LOOK_MSG.into())
                } else {
                    None
                }
            }
        }
    }

    /// Consumes a one-shot redirect latch when the agent makes its next call after Redirect, returning
    /// `Some(REDIRECTED_MSG)` once and clearing `Phase::Redirected` so the agent can follow the new instruction
    /// immediately after reading it (in the same turn or the next).
    fn take_redirect_notice_locked(&self, st: &mut ControlState) -> Option<String> {
        if st.redirect_notice {
            st.redirect_notice = false;
            if st.phase == Phase::Redirected && !st.active_action {
                st.phase = Phase::Idle;
            }
            return Some(REDIRECTED_MSG.into());
        }
        None
    }

    /// Gate checked when the agent asks for a tool (`Room::ask`). Returns the room's run number to stamp onto the ask.
    pub fn check_before_ask(&self, is_write: bool) -> Result<u64, String> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.phase == Phase::Stopped {
            return Err(STOPPED_MSG.into());
        }
        if let Some(msg) = self.take_redirect_notice_locked(&mut st) {
            return Err(msg);
        }
        if is_write && st.needs_look {
            return Err(NEEDS_LOOK_MSG.into());
        }
        Ok(self.run.load(Ordering::SeqCst))
    }

    /// Gate checked before a read (`list_windows` or `get_app_state`). Refused after Stop, answered once with
    /// `"the person said more"` after Redirect, and allowed after Pause so the agent can look again.
    pub fn check_before_read(&self) -> Result<u64, String> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.phase == Phase::Stopped {
            return Err(STOPPED_MSG.into());
        }
        if let Some(msg) = self.take_redirect_notice_locked(&mut st) {
            return Err(msg);
        }
        Ok(self.run.load(Ordering::SeqCst))
    }

    /// Gate checked before looking up a write grant in `Room::run`, so Stop/Redirect/Paused report their exact reason.
    pub fn check_before_write_run(&self) -> Result<u64, String> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.phase == Phase::Stopped {
            return Err(STOPPED_MSG.into());
        }
        if let Some(msg) = self.take_redirect_notice_locked(&mut st) {
            return Err(msg);
        }
        if st.needs_look {
            return Err(NEEDS_LOOK_MSG.into());
        }
        #[cfg(any(target_os = "macos", test))]
        if st.phase == Phase::Paused {
            return Err(NEEDS_LOOK_MSG.into());
        }
        Ok(self.run.load(Ordering::SeqCst))
    }

    /// Begins a `get_app_state` read, updating the running bar and recording `worked` when it finishes.
    pub fn begin_look(&self, run: u64, app_name: &str) -> Result<LookGuard<'_>, String> {
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if self.run.load(Ordering::SeqCst) != run {
                return Err(match st.phase {
                    Phase::Stopped => STOPPED_MSG.into(),
                    Phase::Redirected => REDIRECTED_MSG.into(),
                    #[cfg(any(target_os = "macos", test))]
                    Phase::Paused => PAUSED_MSG.into(),
                    Phase::Idle | Phase::Running => STALE_RUN_MSG.into(),
                });
            }
            if st.phase == Phase::Stopped {
                return Err(STOPPED_MSG.into());
            }
            if let Some(msg) = self.take_redirect_notice_locked(&mut st) {
                return Err(msg);
            }
            st.active_reads += 1;
            if !st.active_action {
                st.doing = Some(format!("Looking at {app_name}"));
                st.app = Some(app_name.to_string());
            }
            self.snapshot_locked(&st, run)
        };
        self.emit(snap);
        Ok(LookGuard { control: self, run, finished: false })
    }

    fn finish_look(&self, run: u64, ok: bool, target: Option<WorkedTarget>) {
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            st.active_reads = st.active_reads.saturating_sub(1);
            if ok && self.run.load(Ordering::SeqCst) == run {
                st.needs_look = false;
                #[cfg(any(target_os = "macos", test))]
                if st.phase == Phase::Paused {
                    st.phase = Phase::Idle;
                }
                if let Some(t) = target {
                    st.worked = Some(t);
                }
            }
            if !st.active_action && st.active_reads == 0 {
                st.doing = None;
            }
            self.snapshot_locked(&st, self.run.load(Ordering::SeqCst))
        };
        self.emit(snap);
    }

    fn release_unused_ticket(&self) {
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            st.active_action = false;
            if let Some(w) = st.worked.as_mut() {
                w.clear_pointer();
            }
            st.doing = None;
            if st.phase == Phase::Running {
                st.phase = Phase::Idle;
            }
            self.cv.notify_all();
            self.snapshot_locked(&st, self.run.load(Ordering::SeqCst))
        };
        self.emit(snap);
    }

    /// Enqueues a write action carrying `grant_run` and waits its turn. If Stop, take over or redirect raises the run
    /// number before this action reaches the desk, it removes itself and returns an error without touching the desk.
    /// Also refuses to start a new action while an earlier abandoned OS desk call is still in flight, keeping desk
    /// mutations strictly one at a time.
    pub fn enter_action(self: &Arc<Self>, grant_run: u64, doing: String, app: String, target: WorkedTarget) -> Result<ActionTicket, String> {
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(err) = self.stale_err_locked(&st, grant_run) {
                return Err(err);
            }
            if st.abandoned > 0 {
                return Err(PREVIOUS_IN_FLIGHT_MSG.into());
            }
            if st.queue.len() >= MAX_QUEUED_ACTIONS {
                return Err(QUEUE_FULL_MSG.into());
            }
            let ticket = st.next_ticket;
            st.next_ticket = st.next_ticket.saturating_add(1);
            st.queue.push_back(ticket);
            #[cfg(test)]
            self.cv.notify_all();
            loop {
                if let Some(err) = self.stale_err_locked(&st, grant_run) {
                    st.queue.retain(|&id| id != ticket);
                    self.cv.notify_all();
                    return Err(err);
                }
                if st.abandoned > 0 {
                    st.queue.retain(|&id| id != ticket);
                    self.cv.notify_all();
                    return Err(PREVIOUS_IN_FLIGHT_MSG.into());
                }
                if !st.active_action && st.queue.front() == Some(&ticket) {
                    st.queue.pop_front();
                    st.active_action = true;
                    st.phase = Phase::Running;
                    st.worked = Some(target);
                    st.doing = Some(doing);
                    st.app = Some(app);
                    break;
                }
                st = self.cv.wait(st).unwrap_or_else(|e| e.into_inner());
            }
            let snap = self.snapshot_locked(&st, grant_run);
            let stop_gen = self.stop_or_pause_gen.load(Ordering::SeqCst);
            (snap, stop_gen)
        };
        self.emit(snap.0);
        Ok(ActionTicket { run: grant_run, stop_gen: snap.1, control: Some(Arc::clone(self)) })
    }

    /// Convenience wrapper over [`Control::run_desk_checked`] when no separate pre-check step is needed.
    #[cfg(test)]
    pub fn run_desk<T, F>(self: &Arc<Self>, ticket: ActionTicket, desk_call: F) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce() -> Result<T, String> + Send + 'static,
    {
        self.run_desk_checked(ticket, move |gate| {
            gate.begin_mutation()?;
            desk_call()
        })
    }

    /// Runs `work` (pre-desk re-checks, [`MutationGate::begin_mutation`], then the OS desk call) for `ticket`.
    ///
    /// - On Stop or take over while `work` is in flight, wakes immediately (well under one second):
    ///   - If `begin_mutation()` had not run yet, the worker sees `abandoned == true` and skips the OS write
    ///     completely, so the caller accurately receives [`STOPPED_MSG`] / [`PAUSED_MSG`].
    ///   - If `begin_mutation()` had already marked the OS write in flight, the caller receives
    ///     [`STOPPED_UNCLEAR_MSG`] / [`PAUSED_UNCLEAR_MSG`] so the agent is told the outcome is unclear and must
    ///     never repeat the action by itself.
    /// - On Redirect while `work` is in flight, lets the action in hand finish cleanly; waiting actions behind it have
    ///   already seen the raised run number and do not run.
    pub fn run_desk_checked<T, F>(self: &Arc<Self>, mut ticket: ActionTicket, work: F) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce(&MutationGate) -> Result<T, String> + Send + 'static,
    {
        let (ticket_run, ticket_stop_gen) = ticket.consume();
        // Run-number and Stop/TakeOver generation comparison before spawning the worker.
        {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let err = if self.stop_or_pause_gen.load(Ordering::SeqCst) != ticket_stop_gen {
                Some(self.abort_msg_locked(&st, false).into())
            } else {
                self.stale_err_locked(&st, ticket_run)
            };
            if let Some(err) = err {
                st.active_action = false;
                st.doing = None;
                if st.phase == Phase::Running {
                    st.phase = Phase::Idle;
                }
                let snap = self.snapshot_locked(&st, self.run.load(Ordering::SeqCst));
                self.cv.notify_all();
                drop(st);
                self.emit(snap);
                return Err(err);
            }
        }

        let slot: Arc<Mutex<Option<Result<T, String>>>> = Arc::new(Mutex::new(None));
        let abandoned = Arc::new(AtomicBool::new(false));
        let mutating = Arc::new(AtomicBool::new(false));
        let worker_slot = slot.clone();
        let worker_abandoned = abandoned.clone();
        let worker_mutating = mutating.clone();
        let worker_ctrl = Arc::clone(self);

        let spawned = std::thread::Builder::new().name("computer-desk".into()).spawn(move || {
            let gate = MutationGate {
                ctrl: Arc::clone(&worker_ctrl),
                ticket_run,
                ticket_stop_gen,
                abandoned: worker_abandoned.clone(),
                mutating: worker_mutating,
            };
            let res = work(&gate);
            *worker_slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(res);
            let mut st = worker_ctrl.state.lock().unwrap_or_else(|e| e.into_inner());
            if worker_abandoned.load(Ordering::SeqCst) {
                st.abandoned = st.abandoned.saturating_sub(1);
            }
            worker_ctrl.cv.notify_all();
        });

        if spawned.is_err() {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            st.active_action = false;
            st.doing = None;
            if st.phase == Phase::Running {
                st.phase = Phase::Idle;
            }
            let snap = self.snapshot_locked(&st, self.run.load(Ordering::SeqCst));
            self.cv.notify_all();
            drop(st);
            self.emit(snap);
            return Err(format!("Could not run the action. {UNCLEAR_GUIDANCE}"));
        }

        let (result, snap) = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let result = loop {
                if let Some(res) = slot.lock().unwrap_or_else(|e| e.into_inner()).take() {
                    break res;
                }
                // Stop or take over cancels our wait immediately so the person feels Stop within one second even with a
                // slow desk. Checking `stop_or_pause_gen` in addition to `st.phase` ensures a quick `begin_turn` or
                // `redirect` after Stop/TakeOver can never unmask this action.
                let aborted_now = self.stop_or_pause_gen.load(Ordering::SeqCst) != ticket_stop_gen
                    || st.phase == Phase::Stopped
                    || {
                        #[cfg(any(target_os = "macos", test))]
                        {
                            st.phase == Phase::Paused
                        }
                        #[cfg(not(any(target_os = "macos", test)))]
                        {
                            false
                        }
                    };
                if aborted_now {
                    abandoned.store(true, Ordering::SeqCst);
                    st.abandoned = st.abandoned.saturating_add(1);
                    let in_flight = mutating.load(Ordering::SeqCst);
                    break Err(self.abort_msg_locked(&st, in_flight).into());
                }
                st = self.cv.wait(st).unwrap_or_else(|e| e.into_inner());
            };
            st.active_action = false;
            if let Some(w) = st.worked.as_mut() {
                w.clear_pointer();
            }
            st.doing = None;
            if st.phase == Phase::Running {
                st.phase = Phase::Idle;
            }
            let snap = self.snapshot_locked(&st, self.run.load(Ordering::SeqCst));
            self.cv.notify_all();
            (result, snap)
        };
        self.emit(snap);
        result
    }

    /// Stop: raises the run number, drops everything waiting, lets go of every held key and button, and tells the agent
    /// "stopped by the person".
    pub fn stop(&self, desk: &dyn Desk) -> u64 {
        let next = self.run.fetch_add(1, Ordering::SeqCst) + 1;
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            self.stop_or_pause_gen.fetch_add(1, Ordering::SeqCst);
            #[cfg(any(target_os = "macos", test))]
            {
                st.last_abort_was_pause = false;
                st.self_activating = None;
            }
            st.phase = Phase::Stopped;
            st.needs_look = true;
            st.redirect_notice = false;
            st.doing = None;
            st.app = None;
            st.worked = None;
            self.cv.notify_all();
            Some(ComputerJob { state: "stopped", doing: String::new(), app: None, run: next, seq: next })
        };
        desk.release_held();
        self.emit(snap);
        next
    }

    /// Raises the run number on an idle room without putting it into `Stopped`, invalidating any stale open ask cards
    /// from before a global Stop without breaking unrelated idle chats.
    pub fn invalidate_run(&self) -> u64 {
        let next = self.run.fetch_add(1, Ordering::SeqCst) + 1;
        let _st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        self.cv.notify_all();
        next
    }

    /// Take over: raises the run number, pauses, lets go of every held key and button, and requires a look before the
    /// next action.
    #[cfg(any(target_os = "macos", test))]
    pub fn take_over(&self, desk: &dyn Desk) -> u64 {
        let next = self.run.fetch_add(1, Ordering::SeqCst) + 1;
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            self.stop_or_pause_gen.fetch_add(1, Ordering::SeqCst);
            st.last_abort_was_pause = true;
            st.self_activating = None;
            st.phase = Phase::Paused;
            st.needs_look = true;
            st.redirect_notice = false;
            let app = st.app.clone();
            st.doing = None;
            st.worked = None;
            self.cv.notify_all();
            Some(ComputerJob { state: "paused", doing: String::new(), app, run: next, seq: next })
        };
        desk.release_held();
        self.emit(snap);
        next
    }

    /// Redirect: a new message while a job runs. Lets the action in hand finish, raises the run number (dropping queued
    /// work and pending grants), and answers the agent's next call with "the person said more". Never overwrites an
    /// active `Stopped` or `Paused` phase.
    pub fn redirect(&self) -> u64 {
        let next = self.run.fetch_add(1, Ordering::SeqCst) + 1;
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if st.phase == Phase::Stopped {
                return next;
            }
            #[cfg(any(target_os = "macos", test))]
            if st.phase == Phase::Paused {
                return next;
            }
            st.phase = Phase::Redirected;
            st.redirect_notice = true;
            self.cv.notify_all();
            self.snapshot_locked(&st, next)
        };
        self.emit(snap);
        next
    }

    /// Starts a fresh chat turn: clears `Stopped` / `Redirected` so the next turn can use the computer again, without
    /// ever lowering the run number (grants from before a stop stay dead) and without clearing `needs_look` after a
    /// pause or stop.
    pub fn begin_turn(&self) {
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            st.redirect_notice = false;
            if matches!(st.phase, Phase::Stopped | Phase::Redirected) {
                st.phase = Phase::Idle;
                st.doing = None;
                st.app = None;
            }
            self.snapshot_locked(&st, self.run.load(Ordering::SeqCst))
        };
        self.emit(snap);
    }

    /// Called when the chat turn ends: clears the worked window and any unconsumed redirect latch so normal typing
    /// later does not count as a takeover and the next turn's first call does not inherit a stale redirect.
    pub fn end_turn(&self) {
        let snap = {
            let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
            st.worked = None;
            st.redirect_notice = false;
            #[cfg(any(target_os = "macos", test))]
            {
                st.self_activating = None;
            }
            if !st.active_action && st.active_reads == 0 && matches!(st.phase, Phase::Running | Phase::Redirected) {
                st.phase = Phase::Idle;
                st.doing = None;
            }
            self.snapshot_locked(&st, self.run.load(Ordering::SeqCst))
        };
        self.emit(snap);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Barrier;
    use std::time::{Duration, Instant};

    use crate::computer::stand::Stand;

    fn key(escape: bool, t: f64, in_worked_window: bool) -> UserEvent {
        UserEvent { kind: UserEventKind::KeyDown { escape }, tag: 0, t, in_worked_window }
    }

    #[test]
    fn escape_twice_within_a_second_kills_only_while_busy_from_any_window() {
        let mut a = InputArbiter::new();
        // While idle (no computer job running), Esc twice in vim or dialogs does nothing.
        assert_eq!(a.observe(key(true, 0.0, false), false, false), Decision::Ignore);
        assert_eq!(a.observe(key(true, 0.2, false), false, false), Decision::Ignore);
        assert!(!a.kill.stopped());
        // While busy: Esc separated by > 1.0s does not kill, then a second within 1.0s kills from any window.
        assert_eq!(a.observe(key(true, 1.0, false), true, false), Decision::Ignore);
        assert_eq!(a.observe(key(true, 2.5, false), true, false), Decision::Ignore);
        assert_eq!(a.observe(key(true, 3.2, false), true, false), Decision::KillAll);
        assert!(a.kill.stopped());
        assert_eq!(a.kill.reason(), Some("Esc pressed twice"));
    }

    /// Manut's own input (tagged with EVENT_TAG), including sending Escape twice to an app, never stops or pauses it.
    #[test]
    fn manuts_own_escape_and_input_never_stop_or_pause_the_job() {
        let mut a = InputArbiter::new();
        for (kind, t) in [
            (UserEventKind::KeyDown { escape: true }, 0.0),
            (UserEventKind::KeyDown { escape: true }, 0.1),
            (UserEventKind::KeyDown { escape: true }, 0.2),
            (UserEventKind::MouseDown, 0.3),
            (UserEventKind::Scroll, 0.4),
            (UserEventKind::MouseMove, 0.5),
            (UserEventKind::MouseMove, 0.55),
            (UserEventKind::MouseMove, 0.6),
        ] {
            let ev = UserEvent { kind, tag: EVENT_TAG, t, in_worked_window: true };
            assert_eq!(a.observe(ev, true, true), Decision::Ignore, "{kind:?}");
        }
        assert!(!a.kill.stopped());
    }

    /// Working in another app never pauses a background job; working in the worked window, or 3 pointer moves in 0.25s
    /// while Manut holds the real pointer, pauses.
    #[test]
    fn take_over_scopes_to_worked_window_and_pointer_ownership() {
        let mut a = InputArbiter::new();
        // Working in another app while Manut works in the background (holds_pointer = false) does not pause.
        for kind in [UserEventKind::KeyDown { escape: false }, UserEventKind::MouseDown, UserEventKind::Scroll, UserEventKind::MouseMove] {
            assert_eq!(a.observe(UserEvent { kind, tag: 0, t: 1.0, in_worked_window: false }, true, false), Decision::Ignore, "{kind:?}");
        }
        // Moving the mouse 3 times while Manut does NOT hold the pointer does not pause.
        for t in [1.0, 1.05, 1.1] {
            assert_eq!(a.observe(UserEvent { kind: UserEventKind::MouseMove, tag: 0, t, in_worked_window: true }, true, false), Decision::Ignore);
        }
        // Key, mouse button or scroll in the worked window pauses.
        for kind in [UserEventKind::KeyDown { escape: false }, UserEventKind::MouseDown, UserEventKind::Scroll] {
            assert_eq!(a.observe(UserEvent { kind, tag: 0, t: 2.0, in_worked_window: true }, true, false), Decision::Pause, "{kind:?}");
        }
        // Single Escape in the worked window pauses without triggering KillAll.
        assert_eq!(a.observe(key(true, 5.0, true), true, false), Decision::Pause);
        assert!(!a.kill.stopped());
        // Three pointer moves within 0.25s while holding the real pointer pause; two do not; spread > 0.25s does not.
        let mv = |t| UserEvent { kind: UserEventKind::MouseMove, tag: 0, t, in_worked_window: false };
        assert_eq!(a.observe(mv(10.0), true, true), Decision::Ignore);
        assert_eq!(a.observe(mv(10.1), true, true), Decision::Ignore);
        assert_eq!(a.observe(mv(10.4), true, true), Decision::Ignore);
        assert_eq!(a.observe(mv(10.5), true, true), Decision::Ignore);
        assert_eq!(a.observe(mv(10.6), true, true), Decision::Pause);
        // Unchanged modifier flags (remapper on app switch) are ignored; a real modifier change pauses in the worked window.
        assert_eq!(a.observe(UserEvent { kind: UserEventKind::FlagsChanged { flags: Some(0) }, tag: 0, t: 12.0, in_worked_window: true }, true, false), Decision::Ignore);
        assert_eq!(a.observe(UserEvent { kind: UserEventKind::FlagsChanged { flags: Some(0x10_0000) }, tag: 0, t: 12.1, in_worked_window: true }, true, false), Decision::Pause);
    }

    /// Stop with ten actions waiting lets none of them run, across all 1,000 genuine concurrent random-order trials
    /// (with a reusable 10-thread worker pool synchronized by barriers so all 1,000 concurrent trials finish quickly).
    #[test]
    fn stop_with_ten_waiting_actions_lets_none_run_in_1000_random_orders() {
        const TRIALS: usize = 1_000;
        const WORKERS: usize = 10;

        let stand = Stand::new();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
        let mut next_u64 = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };

        struct Round {
            ctrl: Arc<Control>,
            run: u64,
            order: [usize; WORKERS],
            stop_after: usize,
            desk_calls: AtomicUsize,
            waiting_err: AtomicUsize,
        }

        let start_barrier = Arc::new(Barrier::new(WORKERS + 1));
        let end_barrier = Arc::new(Barrier::new(WORKERS + 1));
        let slot: Arc<Mutex<Option<Arc<Round>>>> = Arc::new(Mutex::new(None));

        let mut handles = Vec::with_capacity(WORKERS);
        for slot_idx in 0..WORKERS {
            let sb = Arc::clone(&start_barrier);
            let eb = Arc::clone(&end_barrier);
            let sl = Arc::clone(&slot);
            handles.push(std::thread::spawn(move || {
                for _ in 0..TRIALS {
                    sb.wait();
                    let round = sl.lock().unwrap().as_ref().unwrap().clone();
                    let action_id = round.order[slot_idx];
                    // Stagger entry slightly by the shuffled rank to exercise distinct enqueue/race orderings.
                    for _ in 0..(action_id % 4) {
                        std::thread::yield_now();
                    }
                    let res = round.ctrl.enter_action(round.run, format!("act {action_id}"), "TextEdit".into(), target).and_then(|t| {
                        let r_clone = Arc::clone(&round);
                        round.ctrl.run_desk(t, move || {
                            r_clone.desk_calls.fetch_add(1, Ordering::SeqCst);
                            Ok(())
                        })
                    });
                    if res.is_err() {
                        round.waiting_err.fetch_add(1, Ordering::SeqCst);
                    }
                    eb.wait();
                }
            }));
        }

        for trial in 0..TRIALS {
            let ctrl = Control::new();
            let run = ctrl.run_number();
            let mut order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
            for i in (1..WORKERS).rev() {
                let j = (next_u64() as usize) % (i + 1);
                order.swap(i, j);
            }
            // Also vary whether Stop fires once all 10 are queued (majority) or races while the queue is filling.
            let stop_after = if trial % 4 == 0 { (next_u64() as usize) % WORKERS } else { WORKERS };

            // Hold the active slot with a ticket so waiting actions queue behind it before Stop drops them all.
            let holder = ctrl.enter_action(run, "hold".into(), "TextEdit".into(), target).unwrap();
            let round = Arc::new(Round {
                ctrl: Arc::clone(&ctrl),
                run,
                order,
                stop_after,
                desk_calls: AtomicUsize::new(0),
                waiting_err: AtomicUsize::new(0),
            });
            *slot.lock().unwrap() = Some(Arc::clone(&round));
            start_barrier.wait();

            while ctrl.state.lock().unwrap().queue.len() < round.stop_after {
                std::thread::yield_now();
            }
            ctrl.stop(&stand);
            // Release holder after Stop; none of the 10 waiting actions may ever run.
            drop(holder);
            end_barrier.wait();

            assert_eq!(round.desk_calls.load(Ordering::SeqCst), 0, "trial {trial}: waiting action reached desk after stop");
            assert_eq!(round.waiting_err.load(Ordering::SeqCst), WORKERS, "trial {trial}: not all 10 actions returned Err");
        }

        for h in handles {
            h.join().unwrap();
        }
    }

    /// A stop is felt within one second even when the desk itself is stuck for much longer; because the OS write was
    /// already in flight, the agent is told the outcome is unclear (never "nothing was done"), and no new write runs
    /// concurrently until the abandoned OS call exits.
    #[test]
    fn stop_is_felt_within_one_second_with_a_slow_desk_and_marks_in_flight_unclear() {
        let stand = Stand::new();
        let ctrl = Control::new();
        let run = ctrl.run_number();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        let started = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Arc::new((Mutex::new(false), Condvar::new()));

        let ticket = ctrl.enter_action(run, "Click Save".into(), "TextEdit".into(), target).unwrap();
        let ctrl_w = Arc::clone(&ctrl);
        let started_w = Arc::clone(&started);
        let release_w = Arc::clone(&release);

        let worker = std::thread::spawn(move || {
            ctrl_w.run_desk(ticket, move || {
                {
                    let mut s = started_w.0.lock().unwrap();
                    *s = true;
                    started_w.1.notify_all();
                }
                let done = release_w.0.lock().unwrap();
                let _ = release_w.1.wait_timeout_while(done, Duration::from_secs(5), |d| !*d);
                Ok(())
            })
        });

        {
            let mut s = started.0.lock().unwrap();
            while !*s {
                s = started.1.wait(s).unwrap();
            }
        }

        let t0 = Instant::now();
        ctrl.stop(&stand);
        let err = worker.join().unwrap().unwrap_err();
        let elapsed = t0.elapsed();
        assert!(elapsed < Duration::from_secs(1), "stop took {elapsed:?}, expected < 1s");
        assert!(err.contains("stopped by the person"), "{err}");
        assert!(err.contains("unclear") && !err.contains("Nothing more was done"), "{err}");
        assert!(stand.calls().contains(&"release_held".to_string()));

        // While the abandoned OS call is still finishing, a new run cannot execute a second write concurrently, and the
        // error is distinct from "stopped by the person".
        ctrl.begin_turn();
        let fresh_run = ctrl.run_number();
        let look = ctrl.begin_look(fresh_run, "TextEdit").unwrap();
        look.finish(true, Some(target));
        let concurrent = ctrl.enter_action(fresh_run, "Second click".into(), "TextEdit".into(), target).unwrap_err();
        assert_eq!(concurrent, PREVIOUS_IN_FLIGHT_MSG);

        // Once the abandoned OS call returns, actions run cleanly again.
        *release.0.lock().unwrap() = true;
        release.1.notify_all();
        while ctrl.state.lock().unwrap().abandoned > 0 {
            std::thread::yield_now();
        }
        let next_ticket = ctrl.enter_action(fresh_run, "Second click".into(), "TextEdit".into(), target).unwrap();
        assert_eq!(ctrl.run_desk(next_ticket, || Ok("ok")).unwrap(), "ok");
    }

    /// If Stop hits during a slow pre-desk re-check before `begin_mutation()`, Stop is still felt within 1 second,
    /// the OS write never runs at all, and the agent accurately hears "Nothing more was done".
    #[test]
    fn stop_during_pre_desk_check_prevents_mutation_and_returns_under_one_second() {
        let stand = Stand::new();
        let ctrl = Control::new();
        let run = ctrl.run_number();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        let in_check = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let mutated = Arc::new(AtomicBool::new(false));

        let ticket = ctrl.enter_action(run, "Click Save".into(), "TextEdit".into(), target).unwrap();
        let ctrl_w = Arc::clone(&ctrl);
        let in_check_w = Arc::clone(&in_check);
        let release_w = Arc::clone(&release);
        let mutated_w = Arc::clone(&mutated);

        let worker = std::thread::spawn(move || {
            ctrl_w.run_desk_checked(ticket, move |gate| {
                {
                    let mut c = in_check_w.0.lock().unwrap();
                    *c = true;
                    in_check_w.1.notify_all();
                }
                let done = release_w.0.lock().unwrap();
                let _ = release_w.1.wait_timeout_while(done, Duration::from_secs(5), |d| !*d);
                gate.begin_mutation()?;
                mutated_w.store(true, Ordering::SeqCst);
                Ok(())
            })
        });

        {
            let mut c = in_check.0.lock().unwrap();
            while !*c {
                c = in_check.1.wait(c).unwrap();
            }
        }

        let t0 = Instant::now();
        ctrl.stop(&stand);
        let err = worker.join().unwrap().unwrap_err();
        assert!(t0.elapsed() < Duration::from_secs(1));
        assert_eq!(err, STOPPED_MSG);

        *release.0.lock().unwrap() = true;
        release.1.notify_all();
        while ctrl.state.lock().unwrap().abandoned > 0 {
            std::thread::yield_now();
        }
        assert!(!mutated.load(Ordering::SeqCst), "OS write must never run when Stop hit during pre-check");
    }

    /// Redirect lets the action in hand finish, raises the run number, drops waiting actions, answers the agent's next
    /// call once with "the person said more", and then lets the agent act cleanly on the new instruction.
    #[test]
    fn redirect_finishes_action_in_hand_answers_next_call_once_and_allows_follow_up() {
        let ctrl = Control::new();
        let run = ctrl.run_number();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        let started = Arc::new((Mutex::new(false), Condvar::new()));
        let finish = Arc::new((Mutex::new(false), Condvar::new()));

        let ticket = ctrl.enter_action(run, "Click Save".into(), "TextEdit".into(), target).unwrap();
        let ctrl_w = Arc::clone(&ctrl);
        let started_w = Arc::clone(&started);
        let finish_w = Arc::clone(&finish);
        let handle = std::thread::spawn(move || {
            ctrl_w.run_desk(ticket, move || {
                {
                    let mut s = started_w.0.lock().unwrap();
                    *s = true;
                    started_w.1.notify_all();
                }
                let mut f = finish_w.0.lock().unwrap();
                while !*f {
                    f = finish_w.1.wait(f).unwrap();
                }
                Ok("completed")
            })
        });

        {
            let mut s = started.0.lock().unwrap();
            while !*s {
                s = started.1.wait(s).unwrap();
            }
        }

        let new_run = ctrl.redirect();
        assert_eq!(new_run, run + 1);
        // Any queued action made under the old run is refused immediately without consuming the redirect notice.
        let queued = ctrl.enter_action(run, "Second click".into(), "TextEdit".into(), target);
        assert!(queued.unwrap_err().contains("the person said more"));

        // Release the action in hand: it finishes cleanly.
        *finish.0.lock().unwrap() = true;
        finish.1.notify_all();
        assert_eq!(handle.join().unwrap().unwrap(), "completed");

        // The agent's next call gets "the person said more" once...
        assert!(ctrl.check_before_ask(false).unwrap_err().contains("the person said more"));
        // ...and after reading the new message, its follow-up call in the same turn succeeds cleanly.
        assert_eq!(ctrl.check_before_ask(false).unwrap(), new_run);
        assert_eq!(ctrl.check_before_read().unwrap(), new_run);

        // If a turn ends before the agent makes another call after Redirect, the next turn starts cleanly.
        ctrl.redirect();
        ctrl.end_turn();
        assert!(ctrl.check_before_ask(false).is_ok());
    }

    /// Queue full cap (`MAX_QUEUED_ACTIONS`) refuses excess actions cleanly without panicking or hanging.
    #[test]
    fn queue_full_refuses_excess_waiting_actions() {
        let ctrl = Control::new();
        let run = ctrl.run_number();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        {
            let mut st = ctrl.state.lock().unwrap();
            st.active_action = true;
            for i in 1..=(MAX_QUEUED_ACTIONS as u64) {
                st.queue.push_back(i);
            }
        }
        let err = ctrl.enter_action(run, "Overflow".into(), "TextEdit".into(), target).unwrap_err();
        assert_eq!(err, QUEUE_FULL_MSG);
    }

    /// Neon review (a)#1: Stop followed immediately by `begin_turn` + `redirect` while a pre-mutation worker is still
    /// running (e.g. settling or checking) must NEVER allow `begin_mutation` to execute the OS write.
    #[test]
    fn stop_then_begin_turn_and_redirect_still_blocks_in_flight_pre_mutation_action() {
        let ctrl = Control::new();
        let desk = Arc::new(Stand::new());
        let run = ctrl.run_number();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        let ticket = ctrl.enter_action(run, "Click".into(), "TextEdit".into(), target).unwrap();

        let entered = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let mutated = Arc::new(AtomicBool::new(false));
        let e2 = entered.clone();
        let r2 = release.clone();
        let m2 = mutated.clone();
        let c2 = ctrl.clone();

        let h = std::thread::spawn(move || {
            c2.run_desk_checked(ticket, move |gate| {
                *e2.0.lock().unwrap() = true;
                e2.1.notify_all();
                let mut go = r2.0.lock().unwrap();
                while !*go {
                    go = r2.1.wait(go).unwrap();
                }
                assert!(gate.is_aborted(), "gate must report aborted after Stop -> begin_turn -> redirect");
                gate.begin_mutation()?;
                m2.store(true, Ordering::SeqCst);
                Ok("should never mutate")
            })
        });

        {
            let mut g = entered.0.lock().unwrap();
            while !*g {
                g = entered.1.wait(g).unwrap();
            }
        }
        // Hold `ctrl.state` or fire Stop -> begin_turn -> redirect back to back before releasing the worker.
        ctrl.stop(desk.as_ref());
        ctrl.begin_turn();
        ctrl.redirect();
        *release.0.lock().unwrap() = true;
        release.1.notify_all();

        let err = h.join().unwrap().unwrap_err();
        assert!(err.contains("stopped by the person"), "expected stop refusal, got: {err}");
        assert!(!mutated.load(Ordering::SeqCst), "OS write must NEVER execute after Stop -> begin_turn -> redirect");
    }

    /// Neon review (e)#2: take over followed by a chat message (`redirect`) must preserve `Paused` and block any
    /// in-flight pre-mutation action from executing.
    #[test]
    fn take_over_then_redirect_keeps_paused_and_blocks_in_flight_pre_mutation_action() {
        let ctrl = Control::new();
        let desk = Arc::new(Stand::new());
        let run = ctrl.run_number();
        let target = WorkedTarget { pid: 100, window: Some(1000), holds_pointer: false };
        let ticket = ctrl.enter_action(run, "Click".into(), "TextEdit".into(), target).unwrap();

        let entered = Arc::new((Mutex::new(false), Condvar::new()));
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let mutated = Arc::new(AtomicBool::new(false));
        let e2 = entered.clone();
        let r2 = release.clone();
        let m2 = mutated.clone();
        let c2 = ctrl.clone();

        let h = std::thread::spawn(move || {
            c2.run_desk_checked(ticket, move |gate| {
                *e2.0.lock().unwrap() = true;
                e2.1.notify_all();
                let mut go = r2.0.lock().unwrap();
                while !*go {
                    go = r2.1.wait(go).unwrap();
                }
                assert!(gate.is_aborted(), "gate must report aborted after take_over -> redirect");
                gate.begin_mutation()?;
                m2.store(true, Ordering::SeqCst);
                Ok("should never mutate")
            })
        });

        {
            let mut g = entered.0.lock().unwrap();
            while !*g {
                g = entered.1.wait(g).unwrap();
            }
        }
        ctrl.take_over(desk.as_ref());
        ctrl.redirect();
        assert_eq!(ctrl.state.lock().unwrap().phase, Phase::Paused, "redirect must not overwrite Paused");
        *release.0.lock().unwrap() = true;
        release.1.notify_all();

        let err = h.join().unwrap().unwrap_err();
        assert!(err.contains("person took over"), "expected pause refusal, got: {err}");
        assert_eq!(ctrl.job_status().map(|j| j.state), Some("paused"), "status must stay paused after worker unwinds");
        assert!(!mutated.load(Ordering::SeqCst), "OS write must NEVER execute after take_over -> redirect");
    }

    /// Copied safety code opens no network connection: grep outside the test module for sockets and HTTP.
    #[test]
    fn copied_code_opens_no_network_connection() {
        let src = include_str!("stop.rs");
        let code: String = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for banned in ["TcpStream", "TcpListener", "UdpSocket", "UnixStream", "UnixListener", "reqwest", "hyper", "http://", "https://", "std::net", "curl"] {
            assert!(!code.contains(banned), "unexpected network token {banned} in stop.rs");
        }
    }
}
