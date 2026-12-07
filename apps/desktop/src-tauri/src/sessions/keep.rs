//! Terminals the page started, kept through a page load (item 214, the study's row "Adopt, do not reset: terminals").
//!
//! A page that loads used to end every terminal the last page started (`session_close_all`). A terminal a TERMINALS row
//! owns now keeps what it printed in a ring, with its modes (the same `TerminalRing` the terminal helper keeps, with 153c's
//! scanner), and the load lets go of it instead of ending it. The new page names the terminal (`local-...`), takes it up
//! through `daemon_adopt` as it would take one the helper keeps, draws the replay, and the program goes on. Nothing here
//! starts or stops a program: a press, an exit or a quit still ends one, as before.

use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use super::{Out, Output, Sessions};
use crate::term_daemon::modes::TerminalModesSnapshot;
use crate::term_daemon::ring::TerminalRing;

/// What every name of a kept local terminal starts with. The page's resume snapshot takes a name only when it ends in a dash
/// and 16 hexadecimal digits (`isDaemonId`), which this keeps to: eight for the app's run, eight for the session.
pub const NAME_PREFIX: &str = "local-";

/// What a kept terminal remembers of its output: the helper's own size for a terminal's ring (512 KiB), as `TerminalRing` bounds it
/// (a larger one is refused when the ring is made, which every test here would show). Written here and not read from the helper's
/// records, since nothing outside the helper may reach those types (rule S12, pinned in `term_daemon/page.rs`).
const HISTORY: usize = 512 * 1024;

/// The refusal for a terminal this app no longer holds (a restart of the app, an exit that was closed, a name from another run).
/// The page reads it as the helper's own `gone`: nothing was changed, and the row does what a restart always did.
pub(crate) const GONE: &str = "gone";

/// The refusal for an adoption asked for before a later page load: the page that asked is the outgoing one, and the terminal is
/// the new page's to take up. Not `gone`, since nothing about the terminal ended.
pub(crate) const SUPERSEDED: &str = "a newer page load began";

/// What one kept terminal remembers, and where its output goes while a page listens.
pub(crate) struct Keep {
    state: Mutex<State>,
}

struct State {
    ring: TerminalRing,
    /// The page's sink, while one listens. None between a page load and the next page's adoption, and the output goes only
    /// to the ring then.
    page: Option<Box<dyn FnMut(Output) + Send>>,
    /// How the program ended, once it did (the inner `None` is a signal's end). Kept so a page that adopts it later is told.
    ended: Option<Option<u32>>,
    cols: u16,
    rows: u16,
    started_at_ms: u64,
    /// What the session owns for as long as it lives and a page load must not drop (the MCP file of an added account, item 261): the
    /// page's sink used to own it, and a load drops the sink while the program goes on reading it.
    held: Vec<Box<dyn std::any::Any + Send>>,
}

/// What an adoption answers with besides the sink: the terminal's screen and how it stands.
pub struct Taken {
    pub replay: Vec<u8>,
    pub dropped: u64,
    pub modes: TerminalModesSnapshot,
    pub cols: u16,
    pub rows: u16,
    pub running: bool,
    pub folder: String,
    pub started_at_ms: u64,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Keep {
    pub(crate) fn new(page: Box<dyn FnMut(Output) + Send>, cols: u16, rows: u16) -> Arc<Keep> {
        let ring = TerminalRing::new(HISTORY).expect("the terminal history is within its own bound");
        Arc::new(Keep { state: Mutex::new(State { ring, page: Some(page), ended: None, cols, rows, started_at_ms: now_ms(), held: Vec::new() }) })
    }

    /// Own `guard` until this terminal is dropped (its session ended), whatever page comes and goes.
    /// A terminal whose program already ended has nothing left to read the guard's file, so the guard is released at once.
    pub(crate) fn hold(&self, guard: Box<dyn std::any::Any + Send>) {
        let mut s = self.state.lock().unwrap();
        if s.ended.is_some() {
            drop(s);
            drop(guard);
            return;
        }
        s.held.push(guard);
    }

    /// One message of the program's output, or its end. It goes into the ring first and then to the page that listens. With
    /// no page the output is credited back at once (the dead page can never acknowledge it), so a program that keeps printing
    /// is not held back by a page that is gone, and what it prints is in the ring for the next one.
    pub(crate) fn hear(&self, ev: Output, out: &Out) {
        let mut s = self.state.lock().unwrap();
        let mut released = Vec::new();
        match &ev {
            Output::Data(b) => s.ring.push(b),
            Output::Exit(code) => {
                s.ended = Some(*code);
                // The program is gone, so what the session owned for it (an MCP file that may hold credentials) goes now, whether
                // or not a page listens: the original sink that removed it at the exit is dropped by a page load. The ended row
                // stays open for replay, and only the guards are released.
                released = std::mem::take(&mut s.held);
            }
        }
        match s.page.as_mut() {
            Some(page) => {
                // A chunk charged before a page load reset the credit, and delivered after the next page took the terminal up, was
                // counted by nobody: charge it to this page, whose acknowledgement will subtract it. `detach` resets under this same
                // lock, so the epoch read here cannot change under us.
                if let Output::Data(b) = &ev {
                    if out.charged.load(Ordering::SeqCst) != out.flow.epoch() {
                        out.flow.sent(b.len());
                    }
                }
                page(ev)
            }
            None => {
                if let Output::Data(b) = &ev {
                    out.flow.ack(b.len() as u64);
                }
            }
        }
        drop(s);
        drop(released);
    }

    /// A page load: the page's sink is let go of and its unacknowledged output is forgotten, since the page that owed the
    /// acknowledgements is gone and the program must not wait on them.
    pub(crate) fn detach(&self, out: &Out) {
        let mut s = self.state.lock().unwrap();
        s.page = None;
        out.flow.reset();
        drop(s);
    }

    pub(crate) fn resized(&self, cols: u16, rows: u16) {
        let mut s = self.state.lock().unwrap();
        s.cols = cols;
        s.rows = rows;
    }

    /// Give the screen to a new page and make it the listener, in one step under the lock: what the program prints after the
    /// replay goes to `page` and nothing is lost or drawn twice. Refused when a page already listens (a second adoption, or a
    /// stray call, must not take a terminal from the page that has it).
    pub(crate) fn adopt(&self, mut page: Box<dyn FnMut(Output) + Send>) -> Result<Taken, String> {
        let mut s = self.state.lock().unwrap();
        if s.page.is_some() {
            return Err("attached".into());
        }
        let taken = Taken { replay: s.ring.replay(), dropped: s.ring.dropped(), modes: s.ring.mode_snapshot(), cols: s.cols, rows: s.rows, running: s.ended.is_none(), folder: String::new(), started_at_ms: s.started_at_ms };
        // A program that ended while no page listened is told as the helper tells it: after the screen, as the page's gate expects.
        if let Some(code) = s.ended {
            page(Output::Exit(code));
        }
        s.page = Some(page);
        Ok(taken)
    }

    #[cfg(test)]
    pub(crate) fn listening(&self) -> bool {
        self.state.lock().unwrap().page.is_some()
    }
}

impl Sessions {
    /// The name the page saves for terminal `id` when this app keeps it across a page load, or None for one it does not (a lane
    /// script, a sign-in, the panel's shell, a terminal the helper keeps). It carries this run's mark, so a name saved before an
    /// app restart can never take up a terminal that has the same number now.
    pub fn local_name(&self, id: u32) -> Option<String> {
        self.live.lock().unwrap().get(&id).and_then(|l| l.keep.as_ref())?;
        Some(format!("{NAME_PREFIX}{:08x}{:08x}", self.boot, id))
    }

    /// How many page loads have let go of the kept terminals so far; read when an adoption is asked for, and given back to
    /// [`Sessions::adopt_local`].
    pub fn resets(&self) -> u64 {
        self.resets.load(Ordering::SeqCst)
    }

    /// The terminal a name from [`Sessions::local_name`] stands for, if it is one of this run's.
    fn local_id(&self, name: &str) -> Option<u32> {
        let digits = name.strip_prefix(NAME_PREFIX)?;
        if digits.len() != 16 || !digits.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return None;
        }
        let boot = u32::from_str_radix(&digits[..8], 16).ok()?;
        let id = u32::from_str_radix(&digits[8..], 16).ok()?;
        (boot == self.boot).then_some(id)
    }

    /// Take up the kept terminal `name` for a new page: its screen and modes, and only the output after them reaches `sink`.
    /// Returns the terminal's id (used with `write`, `ack`, `resize` and `close` as for any terminal) and what to draw.
    ///
    /// `began` is [`Sessions::resets`] as read when the page asked. A page load that began since has released this terminal for
    /// the page it loads, so the older request is refused and cannot attach it first. The check and the attach are one step under
    /// the sessions lock, which `close_local_except` holds while it bumps the count and detaches.
    pub fn adopt_local<F>(&self, name: &str, began: u64, sink: F) -> Result<(u32, Taken), String>
    where
        F: FnMut(Output) + Send + 'static,
    {
        let id = self.local_id(name).ok_or(GONE)?;
        let live = self.live.lock().unwrap();
        let l = live.get(&id).ok_or(GONE)?;
        let keep = l.keep.clone().ok_or(GONE)?;
        if self.resets.load(Ordering::SeqCst) != began {
            return Err(SUPERSEDED.into());
        }
        let mut taken = keep.adopt(Box::new(sink))?;
        taken.folder = l.cwd.to_string_lossy().into_owned();
        Ok((id, taken))
    }

    /// What a page load does with the terminals this app holds: those the page names (`keep`, by name) and that are
    /// terminals of its own keeping are let go of and run on; every other ends, as every one used to. A name that is not one of
    /// this run's keeps nothing. The helper's terminals are let go of too, as before (`close_unkept`).
    #[cfg(test)]
    pub(crate) fn close_local_except(&self, keep: &[String]) {
        let ticket = self.begin_reset();
        self.close_local_with(keep, ticket);
    }

    /// A page load begins: the count moves, which refuses every adoption a page asked for before it, and the returned ticket is
    /// this load's own place. A load that is still running when another begins holds an old ticket.
    pub(crate) fn begin_reset(&self) -> u64 {
        self.resets.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// The local half of a page load that began with `ticket` ([`Sessions::begin_reset`]). Under the sessions lock, which an
    /// adoption also takes, a load that a newer one has superseded does nothing: the newer page may have adopted a terminal in
    /// between, and this older load would detach it or end what that page keeps.
    pub(crate) fn close_local_with(&self, keep: &[String], ticket: u64) {
        let named: HashSet<u32> = keep.iter().filter_map(|n| self.local_id(n)).collect();
        let mut ending = Vec::new();
        {
            let mut live = self.live.lock().unwrap();
            if self.resets.load(Ordering::SeqCst) != ticket {
                return;
            }
            let ids: Vec<u32> = live.keys().copied().collect();
            for id in ids {
                let kept = named.contains(&id) && live.get(&id).is_some_and(|l| l.keep.is_some());
                if kept {
                    let l = live.get(&id).expect("listed above");
                    l.keep.as_ref().expect("checked above").detach(&l.out);
                } else if let Some(l) = live.remove(&id) {
                    ending.push((id, l));
                }
            }
        }
        let handles: Vec<_> = ending.into_iter().map(|(id, s)| super::named(format!("manut-pty-{id}-close"), move || { super::stop(s, std::time::Duration::from_millis(400)); })).collect();
        for h in handles {
            let _ = h.join();
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::thread;
    use std::time::{Duration, Instant};

    use crate::term_daemon::modes::TerminalModes;

    #[derive(Default)]
    struct Heard {
        bytes: Mutex<Vec<u8>>,
        exit: Mutex<Option<Option<u32>>>,
        ended: AtomicBool,
    }

    fn sink(h: &Arc<Heard>) -> impl FnMut(Output) + Send + 'static {
        let h = h.clone();
        move |ev| match ev {
            Output::Data(b) => h.bytes.lock().unwrap().extend(b),
            Output::Exit(c) => {
                *h.exit.lock().unwrap() = Some(c);
                h.ended.store(true, Ordering::SeqCst);
            }
        }
    }

    fn wait_for(cond: impl Fn() -> bool) -> bool {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if cond() {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        cond()
    }

    fn text(h: &Heard) -> String {
        String::from_utf8_lossy(&h.bytes.lock().unwrap()).into_owned()
    }

    /// Start `script` under `/bin/sh` as a TERMINALS row's terminal is started: kept.
    fn start(s: &Sessions, script: &str, h: &Arc<Heard>, kept: bool) -> u32 {
        let cwd = std::env::temp_dir().canonicalize().unwrap();
        let argv: Vec<OsString> = ["/bin/sh", "-c", script].iter().map(OsString::from).collect();
        s.spawn_cmd_as(super::super::command_for(argv, &cwd, None, &[]), &cwd, &[], 80, 24, kept, sink(h)).unwrap()
    }

    #[test]
    fn a_ring_draws_its_screen_and_the_modes_the_program_left_on() {
        let mut ring = TerminalRing::new(HISTORY).unwrap();
        // the alternate screen and bracketed paste, then some text, as a full-screen program leaves them
        ring.push(b"\x1b[?1049h\x1b[?2004hhello\r\nworld\r\n");
        let replay = String::from_utf8(ring.replay()).unwrap();
        assert!(replay.contains("hello\r\nworld"), "{replay:?}");
        let mut modes = TerminalModes::default();
        modes.restore(ring.mode_snapshot()).unwrap();
        assert!(modes.is_enabled(2004), "bracketed paste");
        assert!(ring.mode_snapshot().alternate, "the alternate screen");
        assert_eq!(ring.dropped(), 0);
    }

    #[test]
    fn a_ring_past_its_bound_drops_whole_lines_and_keeps_the_modes() {
        let mut ring = TerminalRing::new(HISTORY).unwrap();
        ring.push(b"\x1b[?2004h");
        let line = [b'x'; 99];
        for _ in 0..(HISTORY / 100 + 200) {
            ring.push(&line);
            ring.push(b"\n");
        }
        assert!(ring.dropped() > 0);
        let replay = ring.replay();
        assert!(replay.len() <= HISTORY + 4);
        // the replay starts at a line, and the mode set in the dropped part is still known
        assert!(replay[4..].starts_with(&[b'x'; 99]));
        assert!(ring.mode_snapshot().dec_modes.iter().any(|m| *m == 2004), "{:?}", ring.mode_snapshot());
    }

    #[test]
    fn a_reset_that_a_newer_page_load_superseded_leaves_the_terminal_the_newer_page_adopted() {
        let s = Sessions::default();
        let first = Arc::new(Heard::default());
        let id = start(&s, "printf 'one\\r\\n'; read x; printf 'got:%s\\r\\n' \"$x\"; sleep 30", &first, true);
        assert!(wait_for(|| text(&first).contains("one")));
        let name = s.local_name(id).unwrap();
        // the older page load begins and stalls (in the real app, on the helper's detach)
        let stale = s.begin_reset();
        // the newer page loads completely and adopts the terminal
        s.close_unkept_keeping(&[name.clone()]);
        let second = Arc::new(Heard::default());
        s.adopt_local(&name, s.resets(), sink(&second)).unwrap();
        // the older load now reaches its local half: it must not detach the newer page's terminal or end anything
        s.close_local_with(&[], stale);
        assert_eq!(s.count(), 1, "the stale reset ended the terminal the newer page keeps");
        s.write(id, b"go\n").unwrap();
        assert!(wait_for(|| text(&second).contains("got:go")), "{:?}", text(&second));
        s.close_all();
    }

    #[test]
    fn a_reload_lets_a_kept_terminal_run_on_and_the_next_page_draws_what_it_printed() {
        let s = Sessions::default();
        let first = Arc::new(Heard::default());
        // prints, waits for a line, then prints again: alive across the reload
        let id = start(&s, "printf 'before\\r\\n'; read x; printf 'after:%s\\r\\n' \"$x\"; sleep 30", &first, true);
        assert!(wait_for(|| text(&first).contains("before")));
        let name = s.local_name(id).expect("a kept terminal has a name");
        assert!(name.starts_with("local-") && name.len() == "local-".len() + 16, "{name}");
        // the page loads again, and names it
        s.close_unkept_keeping(&[name.clone()]);
        assert_eq!(s.count(), 1, "the reload ended a terminal its page keeps");
        // what it prints while no page listens reaches the ring only
        let second = Arc::new(Heard::default());
        let (again, taken) = s.adopt_local(&name, s.resets(), sink(&second)).unwrap();
        assert_eq!(again, id);
        assert!(taken.running);
        assert!(String::from_utf8_lossy(&taken.replay).contains("before"));
        assert_eq!((taken.cols, taken.rows), (80, 24));
        // the program still runs: the new page types, and hears the rest, not the replay again
        s.write(id, b"go\n").unwrap();
        assert!(wait_for(|| text(&second).contains("after:go")), "{:?}", text(&second));
        assert!(!text(&second).contains("before"));
        // the old page's sink is not heard again
        assert!(!text(&first).contains("after:go"));
        s.close_all();
    }

    #[test]
    fn what_a_program_prints_between_two_pages_is_in_the_replay_once() {
        let s = Sessions::default();
        let first = Arc::new(Heard::default());
        let id = start(&s, "printf 'one\\r\\n'; read x; printf 'two\\r\\n'; sleep 30", &first, true);
        assert!(wait_for(|| text(&first).contains("one")));
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name.clone()]);
        // it prints while no page listens
        s.write(id, b"\n").unwrap();
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        // wait for the ring to hold it, so a slow writer cannot make the adoption send it live instead of in the replay
        assert!(wait_for(|| String::from_utf8_lossy(&keep.state.lock().unwrap().ring.replay()).contains("two")), "the program never printed");
        let second = Arc::new(Heard::default());
        let (_, taken) = s.adopt_local(&name, s.resets(), sink(&second)).unwrap();
        let replay = String::from_utf8_lossy(&taken.replay).into_owned();
        assert_eq!(replay.matches("one").count(), 1);
        assert_eq!(replay.matches("two").count(), 1, "{replay:?}");
        assert!(text(&second).is_empty(), "nothing is sent twice: {:?}", text(&second));
        s.close_all();
    }

    #[test]
    fn a_program_that_prints_without_a_page_is_not_held_back_by_credit_nobody_gives() {
        let s = Sessions::default();
        let first = Arc::new(Heard::default());
        // more than the flow's high mark, so a program waiting on a dead page's credit would stop short of the marker
        let id = start(&s, "read x; head -c 3000000 /dev/zero | tr '\\0' 'y'; printf '\\r\\nDONE\\r\\n'; sleep 30", &first, true);
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name.clone()]);
        s.write(id, b"\n").unwrap();
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        let reached = || String::from_utf8_lossy(&keep.state.lock().unwrap().ring.replay()).contains("DONE");
        assert!(wait_for(reached), "the program never got to its end without a page");
        assert_eq!(s.unacked(id), Some(0), "the credit the dead page owed was given back");
        s.close_all();
    }

    #[test]
    fn a_terminal_the_new_page_does_not_name_ends_and_so_do_the_ones_that_are_not_kept() {
        let s = Sessions::default();
        let (a, b, c) = (Arc::new(Heard::default()), Arc::new(Heard::default()), Arc::new(Heard::default()));
        let named = start(&s, "sleep 30", &a, true);
        let unnamed = start(&s, "sleep 30", &b, true);
        // a lane script or a sign-in: never kept, even when a name for it is made up
        let script = start(&s, "sleep 30", &c, false);
        assert!(s.local_name(script).is_none());
        let name = s.local_name(named).unwrap();
        let forged = format!("{NAME_PREFIX}{:08x}{:08x}", s.boot, script);
        s.close_unkept_keeping(&[name.clone(), forged]);
        assert_eq!(s.count(), 1);
        assert!(s.local_name(named).is_some());
        assert!(wait_for(|| b.ended.load(Ordering::SeqCst) && c.ended.load(Ordering::SeqCst)), "the unnamed terminals did not end");
        assert!(s.local_name(unnamed).is_none());
        s.close_all();
        // a load that names none ends every terminal, as it always did
        let d = Arc::new(Heard::default());
        start(&s, "sleep 30", &d, true);
        s.close_unkept_keeping(&[]);
        assert_eq!(s.count(), 0);
        assert!(wait_for(|| d.ended.load(Ordering::SeqCst)));
    }

    #[test]
    fn a_name_from_another_run_or_for_another_terminal_takes_up_nothing() {
        let s = Sessions::default();
        let h = Arc::new(Heard::default());
        let id = start(&s, "sleep 30", &h, true);
        let name = s.local_name(id).unwrap();
        // the same number under another run's mark: what a saved snapshot of an earlier launch holds
        let other = format!("{NAME_PREFIX}{:08x}{:08x}", s.boot.wrapping_add(1), id);
        for bad in [other.as_str(), "local-0000000000000000", "local-zzzzzzzzzzzzzzzz", "local-1", "s12-0123456789abcdef", ""] {
            assert_eq!(s.adopt_local(bad, s.resets(), |_| {}).err().as_deref(), Some(GONE), "{bad}");
        }
        // and a name for a number this run never made
        let unknown = format!("{NAME_PREFIX}{:08x}{:08x}", s.boot, id + 99);
        assert_eq!(s.adopt_local(&unknown, s.resets(), |_| {}).err().as_deref(), Some(GONE));
        assert!(s.adopt_local(&name, s.resets(), |_| {}).is_err(), "a page already listens: a second adoption is refused");
        s.close_all();
    }

    #[test]
    fn a_terminal_taken_by_one_page_is_not_taken_by_a_second() {
        let s = Sessions::default();
        let h = Arc::new(Heard::default());
        let id = start(&s, "sleep 30", &h, true);
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name.clone()]);
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        assert!(!keep.listening());
        assert!(s.adopt_local(&name, s.resets(), sink(&Arc::new(Heard::default()))).is_ok());
        assert_eq!(s.adopt_local(&name, s.resets(), sink(&Arc::new(Heard::default()))).err().as_deref(), Some("attached"));
        s.close_all();
    }

    #[test]
    fn a_program_that_ended_while_no_page_listened_is_told_after_the_screen() {
        let s = Sessions::default();
        let first = Arc::new(Heard::default());
        let id = start(&s, "read x; printf 'bye\\r\\n'; exit 3", &first, true);
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name.clone()]);
        s.write(id, b"\n").unwrap();
        assert!(wait_for(|| s.live.lock().unwrap().get(&id).is_some_and(|l| l.exited.load(Ordering::SeqCst))));
        // its last output is handed on before its exit is (`Flow::drain`), and `exited` is set before the exit is delivered, so
        // wait for the Keep itself to have recorded the end
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        assert!(wait_for(|| keep.state.lock().unwrap().ended.is_some()), "the exit was never recorded");
        let second = Arc::new(Heard::default());
        let (_, taken) = s.adopt_local(&name, s.resets(), sink(&second)).unwrap();
        assert!(!taken.running);
        assert!(String::from_utf8_lossy(&taken.replay).contains("bye"));
        assert_eq!(*second.exit.lock().unwrap(), Some(Some(3)));
        s.close_all();
    }

    #[test]
    fn a_resize_is_remembered_for_the_next_page() {
        let s = Sessions::default();
        let h = Arc::new(Heard::default());
        let id = start(&s, "sleep 30", &h, true);
        s.resize(id, 120, 40).unwrap();
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name.clone()]);
        let (_, taken) = s.adopt_local(&name, s.resets(), |_| {}).unwrap();
        assert_eq!((taken.cols, taken.rows), (120, 40));
        s.close_all();
    }

    /// Sets a flag when it is dropped, standing for the MCP file of an added account.
    struct Guard(Arc<AtomicBool>);
    impl Drop for Guard {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    #[test]
    fn what_a_kept_terminal_owns_is_released_when_its_program_exits_with_no_page_listening() {
        let s = Sessions::default();
        let first = Arc::new(Heard::default());
        let id = start(&s, "read x; exit 0", &first, true);
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        let gone = Arc::new(AtomicBool::new(false));
        keep.hold(Box::new(Guard(gone.clone())));
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name]);
        assert!(!gone.load(Ordering::SeqCst), "a page load must not take what the program still reads");
        s.write(id, b"\n").unwrap();
        assert!(wait_for(|| gone.load(Ordering::SeqCst)), "the guard outlived the program");
        s.close_all();
    }

    #[test]
    fn a_guard_handed_to_a_terminal_that_already_ended_is_released_at_once() {
        let s = Sessions::default();
        let h = Arc::new(Heard::default());
        let id = start(&s, "exit 0", &h, true);
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        assert!(wait_for(|| keep.state.lock().unwrap().ended.is_some()));
        let gone = Arc::new(AtomicBool::new(false));
        keep.hold(Box::new(Guard(gone.clone())));
        assert!(gone.load(Ordering::SeqCst));
        s.close_all();
    }

    #[test]
    fn a_chunk_charged_before_a_page_load_and_delivered_to_the_next_page_is_charged_to_it() {
        let out = Out::new((1000, 500));
        let heard = Arc::new(Heard::default());
        let keep = Keep::new(Box::new(sink(&heard)), 80, 24);
        // the coalescer charged the chunk, then the page load reset the credit and the next page took the terminal up
        out.charged.store(out.flow.sent(40), Ordering::SeqCst);
        keep.detach(&out);
        keep.adopt(Box::new(sink(&heard))).unwrap();
        keep.hear(Output::Data(vec![b'x'; 40]), &out);
        assert_eq!(out.flow.state.lock().unwrap().unacked, 40, "the new page owes this chunk");
        out.flow.ack(40);
        assert_eq!(out.flow.state.lock().unwrap().unacked, 0);
        // a chunk charged in this epoch is not charged twice
        out.charged.store(out.flow.sent(10), Ordering::SeqCst);
        keep.hear(Output::Data(vec![b'y'; 10]), &out);
        assert_eq!(out.flow.state.lock().unwrap().unacked, 10);
    }

    #[test]
    fn an_adoption_asked_for_before_a_later_page_load_cannot_take_the_terminal() {
        let s = Sessions::default();
        let h = Arc::new(Heard::default());
        let id = start(&s, "sleep 30", &h, true);
        let name = s.local_name(id).unwrap();
        s.close_unkept_keeping(&[name.clone()]);
        // the earlier page's request read the count, then waited in its worker while the next page loaded
        let earlier = s.resets();
        s.close_unkept_keeping(&[name.clone()]);
        assert_eq!(s.adopt_local(&name, earlier, |_| {}).err().as_deref(), Some(SUPERSEDED));
        let keep = s.live.lock().unwrap().get(&id).and_then(|l| l.keep.clone()).unwrap();
        assert!(!keep.listening(), "the refused request attached nothing");
        // the page that loaded last takes it up
        assert!(s.adopt_local(&name, s.resets(), sink(&Arc::new(Heard::default()))).is_ok());
        s.close_all();
    }

    #[test]
    fn an_adoption_tells_the_page_the_foreground_cli_the_watcher_last_saw() {
        let s = Sessions::default();
        let h = Arc::new(Heard::default());
        let id = start(&s, "sleep 30", &h, true);
        let name = s.local_name(id).unwrap();
        s.note_foreground(id, Some("claude"));
        s.close_unkept_keeping(&[name.clone()]);
        let answer = crate::term_daemon::page::adopt_local(&s, &name, s.resets(), |_| {}).unwrap().1;
        let length = u32::from_be_bytes(answer[..4].try_into().unwrap()) as usize;
        let meta: serde_json::Value = serde_json::from_slice(&answer[4..4 + length]).unwrap();
        assert_eq!(meta["fg"], "claude");
        s.close_all();
    }

    /// A sink that buffers output bytes and signals on `rx` once `needle` appears, avoiding `thread::sleep` polling in tests.
    fn wait_sink(needle: &'static str) -> (std::sync::mpsc::Receiver<()>, impl FnMut(Output) + Send + 'static) {
        let buf = Arc::new(Mutex::new(Vec::<u8>::new()));
        let (tx, rx) = std::sync::mpsc::channel();
        let sent = Arc::new(AtomicBool::new(false));
        let cb = move |ev: Output| {
            if let Output::Data(data) = ev {
                let mut g = buf.lock().unwrap();
                g.extend_from_slice(&data);
                if !sent.load(Ordering::SeqCst) && String::from_utf8_lossy(&g).contains(needle) {
                    sent.store(true, Ordering::SeqCst);
                    let _ = tx.send(());
                }
            }
        };
        (rx, cb)
    }

    #[test]
    fn a_detached_kept_terminal_closed_before_adoption_ends_immediately_when_adopted_and_closed() {
        let s = Sessions::default();
        let (rx, cb) = wait_sink("ready");
        let cwd = std::env::temp_dir().canonicalize().unwrap();
        let argv: Vec<OsString> = ["/bin/sh", "-c", "echo ready; sleep 30"].iter().map(OsString::from).collect();
        let id = s.spawn_cmd_as(super::super::command_for(argv, &cwd, None, &[]), &cwd, &[], 80, 24, true, cb).unwrap();
        rx.recv_timeout(Duration::from_secs(10)).expect("the kept terminal printed ready");
        let name = s.local_name(id).unwrap();
        // A page load detached the terminal because its row was still saved, then the person closed that row before adoption ran.
        s.close_unkept_keeping(&[name.clone()]);
        assert!(s.live.lock().unwrap().contains_key(&id));
        let (adopted_id, _taken) = s.adopt_local(&name, s.resets(), |_| {}).unwrap();
        assert_eq!(adopted_id, id);
        s.close(adopted_id);
        assert!(!s.live.lock().unwrap().contains_key(&id), "the terminal left live at once without waiting for another load");
        assert_eq!(s.adopt_local(&name, s.resets(), |_| {}).err().as_deref(), Some(GONE));
    }

    #[test]
    fn a_panel_shell_with_local_keep_survives_a_page_load_and_ends_on_quit_or_unkept_load() {
        let home = std::env::temp_dir().join(format!("manut-214b-panel-{}", crate::terminal_status::new_key()));
        std::fs::create_dir_all(&home).unwrap();
        let s = Sessions::default();
        let (rx, cb) = wait_sink("panel-kept-214b");
        let (id, _at, _missing) = s.start_shell_with(Some(home.to_str().unwrap()), None, || home.clone(), 80, 24, super::super::ShellKeep::Local, cb).unwrap();
        let name = s.local_name(id).expect("a locally kept panel shell gets a local name");
        s.write(id, b"echo panel-kept-214b\n").unwrap();
        rx.recv_timeout(Duration::from_secs(10)).expect("the panel shell printed panel-kept-214b");
        s.close_unkept_keeping(&[name.clone()]);
        assert!(s.live.lock().unwrap().contains_key(&id), "a load that names the panel shell keeps it running");
        let after = Arc::new(Heard::default());
        let (adopted_id, taken) = s.adopt_local(&name, s.resets(), sink(&after)).unwrap();
        assert_eq!(adopted_id, id);
        assert!(taken.running);
        assert!(String::from_utf8_lossy(&taken.replay).contains("panel-kept-214b"));
        // Quit with Keep still ends local-only panel shells, because they are never handed to the helper.
        s.quit(true);
        assert!(s.live.lock().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&home);
    }
}
