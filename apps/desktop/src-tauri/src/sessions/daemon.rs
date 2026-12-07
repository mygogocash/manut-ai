//! The app owns launch policy. The daemon receives this final command, never a program named by the page.
use super::*;
use crate::term_daemon::{
    client::{Attached, Backend, Client},
    messages::{Health, LaunchPlan, OpenRequest},
    records::*,
    settings::{Status, StopResult},
};

/// How often the watch for files of programs that ended while detached asks the helper what still runs.
const HELD_SWEEP: std::time::Duration = std::time::Duration::from_secs(2);

#[derive(Clone)]
pub(super) struct Remote {
    pub record: SessionRecord,
    pub client: Arc<Client>,
    pub exited: Arc<AtomicBool>,
}
impl Sessions {
    pub(super) fn spawn_remote<F>(
        &self,
        label: &str,
        cmd: CommandBuilder,
        cwd: &Path,
        cols: u16,
        rows: u16,
        client: Arc<Client>,
        mut sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(Output) + Send + 'static,
    {
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err(format!("not a folder: {}", cwd.display()));
        }
        let argv = cmd
            .get_argv()
            .iter()
            .map(|s| {
                s.to_str()
                    .map(str::to_owned)
                    .ok_or("terminal helper requires UTF-8".to_string())
            })
            .collect::<Result<Vec<_>, _>>()?;
        let env: Environment = cmd
            .iter_full_env_as_str()
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
            .collect();
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let daemon_id = crate::term_daemon::client::session_id(id);
        let size = clamp_size(cols, rows);
        let meta = Metadata {
            run_key: env.get(crate::terminal_status::ENV).cloned(),
            codex_home: env.get("CODEX_HOME").cloned(),
        };
        let exited = Arc::new(AtomicBool::new(false));
        let end = exited.clone();
        let held = self.held.clone();
        let held_id = daemon_id.to_owned();
        // After open has been sent, a lost reply must never launch a duplicate locally.
        let record = client.open(
            OpenRequest {
                id: daemon_id,
                kind: SessionKind::Terminal,
                label: label.into(),
                folder: cwd.to_str().ok_or("terminal helper requires UTF-8")?.into(),
                size: Size {
                    rows: size.rows,
                    cols: size.cols,
                },
                keep: true,
                meta,
                reconstruction: vec![],
                launch: LaunchPlan { argv, env },
            },
            move |output| {
                if matches!(output, Output::Exit(_)) {
                    end.store(true, Ordering::SeqCst);
                }
                sink(output);
            },
        )?;
        // What the program owned (an MCP file that may hold credentials) goes when the helper says the program ended, and not at
        // every exit the sink hears: a page that reloads is told `Exit(None)` while the program runs on and may still read it.
        let release = held_id.clone();
        client.on_process_end(&held_id, move || {
            held.lock().unwrap_or_else(|e| e.into_inner()).remove(&release);
        });
        self.remote.lock().unwrap().insert(
            id,
            Remote {
                record,
                client,
                exited,
            },
        );
        Ok(id)
    }
    pub(super) fn remote_session(&self, id: u32) -> Option<Remote> {
        self.remote.lock().ok()?.get(&id).cloned()
    }

    /// Each resource look refreshes list; stale identities are never a replacement for an unavailable helper.
    pub(super) fn remote_roots(&self) -> Vec<(u32, u32, PathBuf, Option<u64>)> {
        let remote = self.remote.lock().unwrap().clone();
        let Some(client) = remote.values().next().map(|r| &r.client) else {
            return vec![];
        };
        let Ok(records) = client.list() else {
            return vec![];
        };
        records
            .into_iter()
            .filter(|r| matches!(r.status, SessionState::Running {}))
            .filter_map(|r| {
                let (id, _) = remote.iter().find(|(_, local)| local.record.id == r.id)?;
                Some((
                    *id,
                    r.process.pid,
                    PathBuf::from(r.folder),
                    Some(r.process.started),
                ))
            })
            .collect()
    }
    /// What the page may read of the helper: the saved switch and the lock's metadata, and, only when this app is already
    /// connected to one, what it said of its health and how many running terminals this app holds in it. It never
    /// connects, starts or asks, and never waits on a helper that is starting, so reading it cannot hold up the page.
    /// `daemon_status` (`term_daemon::page::status`) then puts the helper's own list over this where it can read one.
    pub(crate) fn helper_status(&self, home: &Path) -> Status {
        let mut status = crate::term_daemon::settings::status(home);
        if !status.enabled {
            return status;
        }
        let live = self.daemon.try_lock().ok().and_then(|d| d.as_ref().and_then(Backend::live));
        if let Some(client) = live {
            status.health = health_word(client.health());
            status.sessions = self.remote.lock().unwrap().values().filter(|r| !r.exited.load(Ordering::SeqCst)).count();
        }
        status
    }

    /// What the helper said of its own context when this app connected, from the connection this app already has, or
    /// `unknown` with none. Never connects, and never waits on a helper that is starting.
    pub(crate) fn helper_health(&self) -> &'static str {
        self.daemon
            .try_lock()
            .ok()
            .and_then(|d| d.as_ref().and_then(Backend::live))
            .map_or("unknown", |client| health_word(client.health()))
    }

    /// A person's press of Stop everything (item 153f) or a degraded helper's Restart (item 153i), rule S9: the one way the
    /// helper's programs are ended on purpose. It ends exactly as many as the card named. The helper's own list is read
    /// first, and a different number means no press was made on these programs, so nothing is ended and the answer names
    /// the number that runs now, for the card to name next. Each running program is hung up (the helper checks each one's
    /// own process before it signals) and its terminal on the page hears that it ended; an ended one is let go of as well,
    /// since its screen is not wanted once the person has said everything and a helper that keeps one cannot end. When
    /// none runs the empty helper is asked to end, and the next kept terminal starts a fresh one from this app's own
    /// context. A helper this launch is not connected to yet (it adopted nothing) is reached by its key, never started.
    pub(crate) fn stop_helper(&self, named: usize) -> StopResult {
        let reached = self.daemon.lock().ok().and_then(|mut d| d.as_mut().and_then(Backend::existing));
        let Some(client) = reached else { return StopResult::NoHelper };
        let running = |client: &Client| -> Option<Vec<String>> {
            Some(client.list().ok()?.into_iter().filter(|r| matches!(r.status, SessionState::Running {})).map(|r| r.id).collect())
        };
        let Ok(records) = client.list() else { return StopResult::NoHelper };
        let ids: Vec<String> = records.iter().filter(|r| matches!(r.status, SessionState::Running {})).map(|r| r.id.clone()).collect();
        if ids.len() != named {
            return StopResult::CountChanged { now: ids.len() };
        }
        for id in &ids {
            client.hang_up(id);
        }
        for record in records.iter().filter(|r| !matches!(r.status, SessionState::Running {})) {
            client.close(&record.id);
        }
        if let Err(left) = until_none_run(ids.len(), Instant::now() + Duration::from_secs(5), || running(&client).map(|r| r.len())) {
            return StopResult::StillRunning { left };
        }
        client.shutdown();
        if let Ok(mut daemon) = self.daemon.lock() {
            if let Some(backend) = daemon.as_mut() {
                backend.reset();
            }
        }
        StopResult::Stopped { ended: ids.len() }
    }

    /// Lets go of every terminal the helper keeps without ending any of them: a quit that keeps them, and a page load,
    /// whose new page adopts them again. Explicit Stop uses close_all. A detach is a message and never a signal, so the
    /// programs run on and the helper's ring takes their output.
    pub(crate) fn detach_kept(&self) {
        let remotes: Vec<_> = self
            .remote
            .lock()
            .unwrap()
            .drain()
            .map(|(_, r)| r)
            .collect();
        let client = remotes.first().map(|r| r.client.clone());
        for remote in remotes {
            let _ = remote.client.detach(&remote.record.id);
        }
        // The helper tells only attached peers that a program ended, so a program that ends while detached would keep its file
        // until a page adopted it. A watch asks the helper what ended and releases those files, whether or not a page comes.
        if let Some(client) = client {
            self.sweep_held_when_ended(client);
        }
    }

    /// Release the files of programs the helper says ended, every [`HELD_SWEEP`], until none is held, the helper no longer
    /// answers, or another watch already does this (one thread serves every page load).
    fn sweep_held_when_ended(&self, client: Arc<crate::term_daemon::client::Client>) {
        if self.held.lock().unwrap().is_empty() || self.sweeping.swap(true, Ordering::SeqCst) {
            return;
        }
        let held = self.held.clone();
        let sweeping = self.sweeping.clone();
        let spawned = std::thread::Builder::new().name("manut-held-sweep".into()).spawn({
            let sweeping = sweeping.clone();
            move || {
                loop {
                    // The ids are noted before the list is asked for: a terminal opened while the helper answers is not in that
                    // answer, and its file must not be released as if it had ended.
                    let before: std::collections::HashSet<String> = held.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect();
                    let Ok(records) = client.list() else { break };
                    let running: std::collections::HashSet<&str> =
                        records.iter().filter(|r| !matches!(r.status, SessionState::Exited { .. })).map(|r| r.id.as_str()).collect();
                    let mut map = held.lock().unwrap_or_else(|e| e.into_inner());
                    release_ended(&mut map, &before, &running);
                    // The emptiness check and the clearing of the flag are one step under the map's lock: a registration
                    // blocks on that lock, so it either lands before the check (the sweep goes on) or after the clear
                    // (its own detach starts a new watch). Clearing after the lock was dropped left a window for neither.
                    if finish_if_empty(&map, &sweeping) {
                        return;
                    }
                    drop(map);
                    std::thread::sleep(HELD_SWEEP);
                }
                // The helper no longer answers: nothing can be released, so the next detach may try again.
                let _held = held.lock().unwrap_or_else(|e| e.into_inner());
                sweeping.store(false, Ordering::SeqCst);
            }
        });
        if spawned.is_err() {
            sweeping.store(false, Ordering::SeqCst);
        }
    }

    /// End every program the helper holds: the ones this app has attached, and the ones nobody has (a quit that stops
    /// ends what the person was told was still running, not only what this page happened to have open). Ended ones are
    /// let go of too.
    pub(crate) fn close_kept(&self) {
        let attached: Vec<_> = self
            .remote
            .lock()
            .unwrap()
            .drain()
            .map(|(_, r)| r)
            .collect();
        let mut closed = std::collections::HashSet::new();
        for remote in attached {
            remote.client.close(&remote.record.id);
            closed.insert(remote.record.id.clone());
        }
        self.held.lock().unwrap().clear();
        let client = self
            .daemon
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|backend| backend.existing());
        if let Some(client) = client {
            for record in client.list().unwrap_or_default() {
                if !closed.contains(&record.id) {
                    client.close(&record.id);
                }
            }
        }
    }

    /// What the helper holds now, read from the helper itself, or `None` where this app has none to ask (the switch is
    /// off, no helper runs, the key is refused). Never starts a helper.
    pub(crate) fn held_records(&self) -> Option<Vec<SessionRecord>> {
        let client = self
            .daemon
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|backend| backend.existing())?;
        client.list().ok()
    }

    /// The shell's id for each program of the helper's this app holds now, by the helper's name for it.
    pub(crate) fn local_ids(&self) -> std::collections::HashMap<String, u32> {
        self.remote
            .lock()
            .unwrap()
            .iter()
            .map(|(id, r)| (r.record.id.clone(), *id))
            .collect()
    }

    /// The terminals and the agents (a program that is not the person's shell) the helper keeps running, for the quit
    /// card and Settings. Ended ones are not counted: nothing runs in them.
    pub(crate) fn kept_running(&self) -> (usize, usize) {
        let mut counts = (0, 0);
        for record in self.held_records().unwrap_or_default() {
            if matches!(record.status, SessionState::Running {}) {
                if record.label == "shell" {
                    counts.0 += 1;
                } else {
                    counts.1 += 1;
                }
            }
        }
        counts
    }

    /// Attach the kept terminal the helper names `daemon_id` to a new page's terminal. The replay and the modes come
    /// back to the caller, which hands them to the page whole; only the output after them reaches `sink`, so the page
    /// can draw the replay before any live byte. `Err("gone")` when the helper no longer has it (a restart of the Mac, a
    /// stop), which leaves the connection and every other terminal as they were.
    pub(crate) fn adopt<F>(&self, daemon_id: &str, mut sink: F) -> Result<(u32, Attached), String>
    where
        F: FnMut(Output) + Send + 'static,
    {
        if !valid_id(daemon_id) {
            return Err("not a kept terminal".into());
        }
        let client = self
            .daemon
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|backend| backend.existing())
            .ok_or("terminal helper unavailable")?;
        let exited = Arc::new(AtomicBool::new(false));
        let end = exited.clone();
        let held = self.held.clone();
        let held_id = daemon_id.to_owned();
        let attached = client.attach_page(daemon_id, move |output| {
            if matches!(output, Output::Exit(_)) {
                end.store(true, Ordering::SeqCst);
            }
            sink(output);
        })?;
        // As in `spawn_remote`: only the helper's report that the program ended releases the file. One that had ended already is
        // let go of now, since its exit will not come again.
        if matches!(attached.record.status, SessionState::Exited { .. }) {
            held.lock().unwrap_or_else(|e| e.into_inner()).remove(&held_id);
        } else {
            let release = held_id.clone();
            client.on_process_end(&held_id, move || {
                held.lock().unwrap_or_else(|e| e.into_inner()).remove(&release);
            });
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut remote = self.remote.lock().unwrap();
            // A page that reloaded still holds this terminal under the id its old page was given. That id is let go of,
            // never closed: the program is the same one.
            remote.retain(|_, r| r.record.id != daemon_id);
            remote.insert(
                id,
                Remote {
                    record: attached.record.clone(),
                    client: client.clone(),
                    exited,
                },
            );
        }
        // The helper counted the replay as sent and not yet acknowledged. It reaches the page in this answer and not on
        // its output channel, so its credit is returned here, once, for exactly the bytes handed over.
        let bytes: u64 = attached.replay.iter().map(|chunk| chunk.len() as u64).sum();
        if bytes > 0 {
            let _ = client.send(
                crate::term_daemon::messages::Message::Ack {
                    id: daemon_id.into(),
                    bytes,
                },
                &[],
            );
        }
        Ok((id, attached))
    }
}

/// Waits until `until` for none of the programs a stop hung up to run: `Ok` when none does, `Err` with how many still do at
/// the deadline. A helper whose list cannot be read says nothing of whether they ended, so that is `Err` too, with the last
/// count: a dead connection is never taken for "the helper ended", and the backend is not reset while they may run (153i review).
fn until_none_run(mut left: usize, until: Instant, mut running: impl FnMut() -> Option<usize>) -> Result<(), usize> {
    while left > 0 {
        if Instant::now() >= until {
            return Err(left);
        }
        match running() {
            Some(now) => left = now,
            None => return Err(left),
        }
        if left > 0 {
            thread::sleep(Duration::from_millis(25));
        }
    }
    Ok(())
}

/// The word the page is told for a helper's health (item 153i).
fn health_word(health: Health) -> &'static str {
    match health {
        Health::Healthy => "healthy",
        Health::Degraded => "degraded",
    }
}

/// Drop the held entries that were held before the list was asked for and that the list does not show running. Entries added
/// after that moment are kept, since the list could not have known them.
fn release_ended<V>(map: &mut HashMap<String, V>, before: &std::collections::HashSet<String>, running: &std::collections::HashSet<&str>) {
    map.retain(|id, _| !before.contains(id) || running.contains(id.as_str()));
}

/// Ends the sweep when nothing is held, clearing `sweeping` while the caller still holds the map's lock (see the sweep loop).
fn finish_if_empty<V>(map: &HashMap<String, V>, sweeping: &std::sync::atomic::AtomicBool) -> bool {
    if map.is_empty() {
        sweeping.store(false, Ordering::SeqCst);
    }
    map.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sweep_clears_its_flag_only_when_nothing_is_held_and_under_the_lock() {
        let flag = std::sync::atomic::AtomicBool::new(true);
        let mut map: HashMap<String, ()> = HashMap::new();
        map.insert("held".into(), ());
        assert!(!finish_if_empty(&map, &flag));
        assert!(flag.load(Ordering::SeqCst));
        map.clear();
        assert!(finish_if_empty(&map, &flag));
        assert!(!flag.load(Ordering::SeqCst));
    }

    #[test]
    fn a_terminal_held_after_the_list_was_asked_for_keeps_its_file() {
        let mut map: HashMap<String, ()> = ["ended", "running"].iter().map(|id| (id.to_string(), ())).collect();
        let before: std::collections::HashSet<String> = map.keys().cloned().collect();
        map.insert("opened-meanwhile".into(), ());
        release_ended(&mut map, &before, &std::iter::once("running").collect());
        let mut left: Vec<_> = map.keys().cloned().collect();
        left.sort();
        assert_eq!(left, ["opened-meanwhile", "running"]);
    }
    use crate::term_daemon::terminals::{test_client, test_client_with, tests::request};
    fn remote() -> Sessions {
        let s = Sessions::default();
        *s.daemon.lock().unwrap() = Some(Backend::connected(test_client()));
        s
    }
    fn wait(mut f: impl FnMut() -> bool) {
        // A minute, not seconds: CI's macOS runner, three cores under the whole suite, missed ten seconds once. A real stall
        // still fails, only later.
        let until = Instant::now() + Duration::from_secs(60);
        while !f() {
            assert!(Instant::now() < until);
            thread::sleep(Duration::from_millis(5));
        }
    }
    #[test]
    fn daemon_backend_forwards_input_resize_foreground_and_roots_from_the_list() {
        let s = remote();
        let out = Arc::new(Mutex::new(Vec::<u8>::new()));
        let seen = out.clone();
        let id = s
            .spawn_kept(
                "shell",
                command_for(
                    vec![
                        "/bin/sh".into(),
                        "-c".into(),
                        "stty -echo; read line; stty size; printf 'got:%s\\n' \"$line\"; read end"
                            .into(),
                    ],
                    Path::new("/private/tmp"),
                    None,
                    &[],
                ),
                Path::new("/private/tmp"),
                &[],
                80,
                24,
                move |o| {
                    if let Output::Data(b) = o {
                        seen.lock().unwrap().extend(b);
                    }
                },
            )
            .unwrap();
        let record = s.remote_session(id).unwrap().record;
        assert!(record.keep);
        assert!(s
            .remote_session(id)
            .unwrap()
            .client
            .foreground(&record.id)
            .is_some());
        assert_eq!(
            s.roots(),
            vec![(
                id,
                record.process.pid,
                PathBuf::from("/private/tmp"),
                Some(record.process.started)
            )]
        );
        s.resize(id, 111, 37).unwrap();
        thread::sleep(Duration::from_millis(100));
        s.write(id, b"yes\n").unwrap();
        wait(|| String::from_utf8_lossy(&out.lock().unwrap()).contains("got:yes"));
        let text = String::from_utf8_lossy(&out.lock().unwrap()).into_owned();
        assert!(text.contains("37 111"), "{text}");
        s.ack(id, out.lock().unwrap().len() as u64);
        s.close_all();
        assert!(s.roots().is_empty());
    }
    #[test]
    fn keep_detaches_without_close_and_native_attach_restores_the_mapping() {
        let s = remote();
        let id = s
            .spawn_kept(
                "shell",
                command_for(
                    vec!["/bin/sh".into(), "-c".into(), "read end".into()],
                    Path::new("/private/tmp"),
                    None,
                    &[],
                ),
                Path::new("/private/tmp"),
                &[],
                80,
                24,
                |_| {},
            )
            .unwrap();
        let remote = s.remote_session(id).unwrap();
        s.detach_kept();
        assert!(s.remote.lock().unwrap().is_empty());
        let records = remote.client.list().unwrap();
        assert_eq!(records.len(), 1);
        assert!(!records[0].attached);
        assert!(matches!(records[0].status, SessionState::Running {}));
        let (restored, attached) = s.adopt(&records[0].id, |_| {}).unwrap();
        assert_eq!(attached.record.id, records[0].id);
        assert_eq!(s.roots()[0].0, restored);
        s.close_all();
    }

    #[test]
    fn socket_receipt_is_not_page_credit_and_page_ack_releases_the_program() {
        let s = remote();
        let count = Arc::new(AtomicU64::new(0));
        let seen = count.clone();
        let id = s
            .spawn_kept(
                "shell",
                command_for(
                    vec!["/usr/bin/yes".into(), "x".into()],
                    Path::new("/private/tmp"),
                    None,
                    &[],
                ),
                Path::new("/private/tmp"),
                &[],
                80,
                24,
                move |o| {
                    if let Output::Data(b) = o {
                        seen.fetch_add(b.len() as u64, Ordering::Relaxed);
                    }
                },
            )
            .unwrap();
        wait(|| count.load(Ordering::Relaxed) >= FLOW_HIGH);
        thread::sleep(Duration::from_millis(100));
        let stalled = count.load(Ordering::Relaxed);
        thread::sleep(Duration::from_millis(100));
        assert_eq!(stalled, count.load(Ordering::Relaxed));
        s.ack(id, stalled);
        wait(|| count.load(Ordering::Relaxed) > stalled);
        s.close_all();
    }
    #[test]
    fn a_rows_shell_runs_in_the_helper_and_the_panels_in_the_app_so_a_reload_leaves_none_without_an_owner() {
        let home = std::env::temp_dir().join(format!("manut-153f-panel-{}", crate::terminal_status::new_key()));
        std::fs::create_dir_all(&home).unwrap();
        let s = remote();
        let row = s.start_shell_as(Some(home.to_str().unwrap()), None, &home, 80, 24, true, |_| {}).unwrap().0;
        let panel = s.start_shell_as(Some(home.to_str().unwrap()), None, &home, 80, 24, false, |_| {}).unwrap().0;
        assert!(s.remote_session(row).is_some(), "a row's shell is kept, for a later page to take up");
        assert!(s.remote_session(panel).is_none() && s.live.lock().unwrap().contains_key(&panel), "the panel's runs in the app");
        // a page load: the row's is let go of and runs on in the helper, the panel's ends with the page as it always did
        s.close_unkept();
        assert!(s.live.lock().unwrap().is_empty());
        let held = s.held_records().unwrap();
        assert_eq!(held.iter().filter(|r| matches!(r.status, SessionState::Running {})).count(), 1, "only the row's runs on");
        s.close_all();
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_locally_kept_panel_shell_never_enters_the_helper_and_survives_a_load_that_names_it() {
        let home = std::env::temp_dir().join(format!("manut-214b-panel-remote-{}", crate::terminal_status::new_key()));
        std::fs::create_dir_all(&home).unwrap();
        let s = remote();
        let panel = s.start_shell_with(Some(home.to_str().unwrap()), None, || home.clone(), 80, 24, super::ShellKeep::Local, |_| {}).unwrap().0;
        assert!(s.remote_session(panel).is_none(), "a panel shell never enters the helper");
        let name = s.local_name(panel).expect("the panel shell has a local keep name");
        s.close_unkept_keeping(&[name.clone()]);
        assert!(s.live.lock().unwrap().contains_key(&panel), "a load naming the panel shell keeps it locally");
        assert!(s.held_records().unwrap().is_empty(), "the helper holds nothing for the panel shell");
        // Quit with Keep ends local-only panel shells so none ever lingers without a row.
        s.quit(true);
        assert!(s.live.lock().unwrap().is_empty());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn off_or_unavailable_helper_falls_back_before_open_and_direct_spawn_stays_local() {
        let home = std::env::temp_dir().join(format!(
            "manut-153e-fallback-{}",
            crate::terminal_status::new_key()
        ));
        std::fs::create_dir_all(&home).unwrap();
        let s = Sessions::for_app(home.clone());
        let id = s
            .start_shell(Some(home.to_str().unwrap()), None, &home, 80, 24, |_| {})
            .unwrap()
            .0;
        assert!(s.live.lock().unwrap().contains_key(&id));
        s.close_all();
        let s = remote();
        let id = s
            .spawn(
                vec!["/bin/sh".into(), "-c".into(), "read line".into()],
                &home,
                None,
                &[],
                80,
                24,
                |_| {},
            )
            .unwrap();
        assert!(s.live.lock().unwrap().contains_key(&id));
        assert!(s.remote.lock().unwrap().is_empty());
        s.close_all();
        // A connected backend that has failed also falls back before a new open.
        let (stream, other) = std::os::unix::net::UnixStream::pair().unwrap();
        let dead = Client::from_stream(stream).unwrap();
        drop(other);
        wait(|| !dead.alive());
        let fallback = Sessions::default();
        *fallback.daemon.lock().unwrap() = Some(Backend::connected(dead));
        let id = fallback
            .start_shell(Some(home.to_str().unwrap()), None, &home, 80, 24, |_| {})
            .unwrap()
            .0;
        assert!(fallback.live.lock().unwrap().contains_key(&id));
        fallback.close_all();
        std::fs::remove_dir_all(home).unwrap();
    }

    fn through(client: &Arc<Client>) -> Sessions {
        let s = Sessions::default();
        *s.daemon.lock().unwrap() = Some(Backend::connected(client.clone()));
        s
    }
    fn sh(script: &str) -> CommandBuilder {
        command_for(
            vec!["/bin/sh".into(), "-c".into(), script.into()],
            Path::new("/private/tmp"),
            None,
            &[],
        )
    }
    /// A terminal this app holds in `client`'s helper, as one started before the helper's health was known.
    fn hold(s: &Sessions, client: &Arc<Client>) -> u32 {
        s.spawn_remote("shell", sh("read end"), Path::new("/private/tmp"), 80, 24, client.clone(), |_| {}).unwrap()
    }
    fn running(client: &Client) -> usize {
        client.list().unwrap().iter().filter(|r| matches!(r.status, SessionState::Running {})).count()
    }
    fn switch_home(tag: &str, on: bool) -> PathBuf {
        let home = std::env::temp_dir().join(format!("manut-153i-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".manut")).unwrap();
        std::fs::write(home.join(".manut/term-daemon.json"), format!("{{\"on\":{on}}}")).unwrap();
        home
    }

    #[test]
    fn s9_a_degraded_helper_keeps_every_terminal_and_is_given_no_new_one() {
        let client = test_client_with(Health::Degraded);
        let s = through(&client);
        let held = hold(&s, &client);
        let local = s
            .spawn_kept("shell", sh("read end"), Path::new("/private/tmp"), &[], 80, 24, |_| {})
            .unwrap();
        assert!(s.remote_session(local).is_none(), "a new terminal must not start in a degraded helper");
        assert!(s.live.lock().unwrap().contains_key(&local), "it runs in the app instead");
        // nothing ended because of the health: the helper is up and its terminal still runs
        assert!(client.alive());
        assert_eq!(running(&client), 1);
        assert!(s.remote_session(held).is_some_and(|r| !r.exited.load(Ordering::SeqCst)));
        s.close_all();
    }

    #[test]
    fn a_degraded_helper_that_keeps_nothing_is_asked_to_end_and_the_terminal_runs_in_the_app() {
        let client = test_client_with(Health::Degraded);
        let s = through(&client);
        let id = s.spawn_kept("shell", sh("read end"), Path::new("/private/tmp"), &[], 80, 24, |_| {}).unwrap();
        assert!(s.remote_session(id).is_none());
        assert!(!client.alive(), "an empty degraded helper is replaced, not kept");
        s.close_all();
    }

    #[test]
    fn s9_a_degraded_helper_still_hands_back_what_it_keeps() {
        let client = test_client_with(Health::Degraded);
        let record = client.open(request(1, "read end", true), |_| {}).unwrap();
        client.detach(&record.id).unwrap();
        let s = through(&client);
        // item 153f's adoption took the place of `attach_terminal`, the hook this test first drove: a page takes up what a
        // degraded helper keeps all the same
        let (id, attached) = s.adopt(&record.id, |_| {}).unwrap();
        assert_eq!(attached.record.id, record.id);
        assert!(s.remote_session(id).is_some_and(|r| !r.exited.load(Ordering::SeqCst)));
        assert!(client.alive());
        s.close_all();
    }

    #[test]
    fn a_healthy_helper_still_gets_the_terminal() {
        let client = test_client_with(Health::Healthy);
        let s = through(&client);
        let id = s.spawn_kept("shell", sh("read end"), Path::new("/private/tmp"), &[], 80, 24, |_| {}).unwrap();
        assert!(s.remote_session(id).is_some());
        assert_eq!(running(&client), 1);
        s.close_all();
    }

    /// Item crfj: the helper answers a close before the program ends and never reports that end to the app, so a waiting close of a
    /// terminal it keeps cannot be confirmed and says so (false), however long it is given. The close itself still goes to the helper.
    #[test]
    fn a_waiting_close_of_a_terminal_the_helper_keeps_is_never_confirmed() {
        let client = test_client_with(Health::Healthy);
        let s = through(&client);
        let id = s.spawn_kept("shell", sh("read end"), Path::new("/private/tmp"), &[], 80, 24, |_| {}).unwrap();
        assert!(s.remote_session(id).is_some());
        assert!(!s.close_waiting(id, crate::sessions::CLOSE_EXIT_LIMIT));
        assert!(s.remote_session(id).is_none(), "the app lets go of it all the same");
        wait(|| running(&client) == 0);
        s.close_all();
    }

    #[test]
    fn s9_stop_ends_exactly_the_named_count_or_nothing() {
        let client = test_client_with(Health::Degraded);
        let s = through(&client);
        let a = hold(&s, &client);
        let b = hold(&s, &client);
        for stale in [0, 1, 3] {
            assert_eq!(s.stop_helper(stale), StopResult::CountChanged { now: 2 });
        }
        assert_eq!(running(&client), 2, "a card that named another number must end nothing");
        assert!(client.alive());
        assert_eq!(s.stop_helper(2), StopResult::Stopped { ended: 2 });
        assert!(!client.alive());
        for id in [a, b] {
            let remote = s.remote_session(id).unwrap();
            wait(|| remote.exited.load(Ordering::SeqCst));
        }
        // forgotten, so the next kept terminal may start a fresh helper; and with none to stop there is nothing to say
        assert!(s.daemon.lock().unwrap().as_ref().unwrap().live().is_none());
        assert_eq!(s.stop_helper(0), StopResult::NoHelper);
    }

    #[test]
    fn a_stops_wait_never_takes_a_list_it_cannot_read_for_the_helper_having_ended() {
        let until = Instant::now() + Duration::from_secs(5);
        let mut answers = vec![Some(2), None].into_iter();
        assert_eq!(until_none_run(3, until, || answers.next().flatten()), Err(2));
        let mut answers = vec![Some(1), Some(0)].into_iter();
        assert_eq!(until_none_run(3, until, || answers.next().flatten()), Ok(()));
        assert_eq!(until_none_run(2, Instant::now(), || Some(2)), Err(2));
        assert_eq!(until_none_run(0, Instant::now(), || None), Ok(()));
    }

    #[test]
    fn helper_status_reads_health_and_this_apps_count_without_connecting() {
        let home = switch_home("status", true);
        let client = test_client_with(Health::Degraded);
        let s = through(&client);
        hold(&s, &client);
        hold(&s, &client);
        let status = s.helper_status(&home);
        assert_eq!((status.enabled, status.health, status.sessions), (true, "degraded", 2));
        // rule S12: what the page is given holds words and counts, never this Mac's paths
        let shown = serde_json::to_value(&status).unwrap();
        assert!(shown.as_object().unwrap().values().all(|v| v.as_str().is_none_or(|s| s.len() <= 32 && !s.contains('/'))), "{shown}");
        // with no connection there is nothing to ask, and a status read never makes one
        let alone = Sessions::default();
        let status = alone.helper_status(&home);
        assert_eq!((status.enabled, status.health, status.sessions), (true, "unknown", 0));
        // the switch off: nothing of the helper, whatever this app holds
        std::fs::write(home.join(".manut/term-daemon.json"), r#"{"on":false}"#).unwrap();
        assert_eq!(s.helper_status(&home), Status::off());
        s.close_all();
        let _ = std::fs::remove_dir_all(&home);
    }

    /// What the page's commands do with a real helper behind the same framed client as production (item 153f).
    mod for_the_page {
        use super::*;
        use crate::term_daemon::page::{adopt, stop, Held};

        /// A page's sessions over a real helper, for the test's whole length: it holds its turn (`term_daemon::serial`).
        struct Turn {
            s: Arc<Sessions>,
            _turn: std::sync::MutexGuard<'static, ()>,
        }
        impl std::ops::Deref for Turn {
            type Target = Sessions;
            fn deref(&self) -> &Sessions {
                &self.s
            }
        }
        fn sessions() -> Turn {
            let turn = crate::term_daemon::serial();
            let s = Sessions::new();
            *s.daemon.lock().unwrap() = Some(Backend::connected(test_client()));
            Turn { s, _turn: turn }
        }
        fn start(s: &Sessions, script: &str, sink: impl FnMut(Output) + Send + 'static) -> u32 {
            let dir = std::path::Path::new("/private/tmp");
            s.spawn_kept(
                "shell",
                command_for(
                    vec!["/bin/sh".into(), "-c".into(), script.into()],
                    dir,
                    None,
                    &[],
                ),
                dir,
                &[],
                80,
                24,
                sink,
            )
            .unwrap()
        }
        fn wait_for(mut f: impl FnMut() -> bool) {
            // a minute: CI's Mac, three cores under the whole suite, is several times slower than a person's
            let until = Instant::now() + Duration::from_secs(60);
            while !f() {
                assert!(Instant::now() < until, "timed out");
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        fn collect() -> (Arc<Mutex<Vec<u8>>>, impl FnMut(Output) + Send + 'static) {
            let seen = Arc::new(Mutex::new(Vec::new()));
            let into = seen.clone();
            (seen, move |o| {
                if let Output::Data(b) = o {
                    into.lock().unwrap().extend(b);
                }
            })
        }
        fn text(seen: &Arc<Mutex<Vec<u8>>>) -> String {
            String::from_utf8_lossy(&seen.lock().unwrap()).into_owned()
        }

        /// Stands for the MCP file a program reads: a flag says whether it was released.
        struct File(Arc<std::sync::atomic::AtomicBool>);
        impl Drop for File {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }
        fn hold_file(s: &Sessions, id: u32) -> Arc<std::sync::atomic::AtomicBool> {
            let released = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let daemon_id = s.remote_session(id).unwrap().record.id;
            s.held.lock().unwrap().insert(daemon_id, Box::new(File(released.clone())));
            released
        }

        #[test]
        fn a_page_that_reloads_and_adopts_does_not_release_the_file_of_a_program_that_runs_on() {
            let s = sessions();
            let (_, sink) = collect();
            let id = start(&s, "read x; exit 0", sink);
            let daemon_id = s.remote_session(id).unwrap().record.id;
            let released = hold_file(&s, id);
            // the reload lets go of the page; the adopting page is the one the old sink hears a synthetic Exit(None) for
            let (_, old) = collect();
            s.close_unkept();
            let (local, _) = adopt(&s, &daemon_id, old).unwrap();
            let (_, again) = collect();
            let (local2, _) = adopt(&s, &daemon_id, again).unwrap();
            assert!(local != local2);
            std::thread::sleep(Duration::from_millis(300));
            assert!(!released.load(Ordering::SeqCst), "a synthetic exit released the file while the program runs");
            // the program really ends: the helper says so and the file goes
            s.write(local2, b"\n").unwrap();
            wait_for(|| released.load(Ordering::SeqCst));
            s.close_all();
        }

        #[test]
        fn a_program_that_ends_while_detached_releases_its_file_though_no_page_adopts_it() {
            let s = sessions();
            let (_, sink) = collect();
            let id = start(&s, "sleep 1; exit 0", sink);
            let released = hold_file(&s, id);
            s.close_unkept();
            assert!(!released.load(Ordering::SeqCst), "a reload alone releases nothing");
            // no page is attached to hear the end, so the helper tells nobody: the watch asks it
            wait_for(|| released.load(Ordering::SeqCst));
            s.close_all();
        }

        #[test]
        fn what_is_kept_is_named_without_a_path_key_or_descriptor() {
            let s = sessions();
            let (_, sink) = collect();
            let id = start(&s, "read end", sink);
            let held = s
                .held_records()
                .unwrap()
                .iter()
                .map(|r| Held::of(r, None))
                .collect::<Vec<_>>();
            assert_eq!(held.len(), 1);
            assert!(held[0].running && held[0].attached && held[0].exit_code.is_none());
            assert_eq!(held[0].label, "shell");
            // the page can match the helper's name with the id it already uses, and only for what this app holds
            assert_eq!(s.local_ids().get(&held[0].id), Some(&id));
            s.detach_kept();
            assert!(s.local_ids().is_empty());
            assert_eq!(s.kept_running(), (1, 0));
            s.close_all();
        }

        #[test]
        fn adopting_hands_over_the_replay_and_modes_whole_and_only_later_output_follows_on_the_channel(
        ) {
            let s = sessions();
            let (_, first) = collect();
            let id = start(
                &s,
                "printf 'first\\n'; read line; printf 'later:%s\\n' \"$line\"; read end",
                first,
            );
            let daemon_id = s.remote_session(id).unwrap().record.id;
            wait_for(|| s.held_records().is_some());
            // the page reloads: the reset lets go of the kept terminal and ends nothing
            std::thread::sleep(Duration::from_millis(150));
            s.close_unkept();
            assert!(s
                .held_records()
                .unwrap()
                .iter()
                .all(|r| matches!(r.status, SessionState::Running {}) && !r.attached));
            let (live, sink) = collect();
            let (local, bytes) = adopt(&s, &daemon_id, sink).unwrap();
            assert_ne!(
                local, id,
                "the new page is given a new id; the old one is let go of"
            );
            assert!(s.remote_session(id).is_none() && s.remote_session(local).is_some());
            // the answer: length, JSON, replay
            let meta = u32::from_be_bytes(bytes[..4].try_into().unwrap()) as usize;
            let meta: serde_json::Value = serde_json::from_slice(&bytes[4..4 + meta]).unwrap();
            assert_eq!(meta["id"], local);
            assert_eq!(meta["label"], "shell");
            assert_eq!(meta["cols"], 80);
            assert_eq!(meta["modes"]["version"], 1);
            let replay = String::from_utf8_lossy(
                &bytes[4 + u32::from_be_bytes(bytes[..4].try_into().unwrap()) as usize..],
            )
            .into_owned();
            assert!(replay.contains("first"), "{replay}");
            assert!(
                text(&live).is_empty(),
                "nothing of the replay reaches the channel: {}",
                text(&live)
            );
            // input reaches the program through the existing commands, and its answer arrives live, not in the replay
            s.write(local, b"typed\n").unwrap();
            wait_for(|| text(&live).contains("later:typed"));
            assert!(!text(&live).contains("first"));
            s.close_all();
        }

        #[test]
        fn adopting_a_program_the_helper_no_longer_has_is_gone_and_leaves_the_connection_and_the_others_alone(
        ) {
            let s = sessions();
            let (_, sink) = collect();
            let id = start(&s, "read end", sink);
            let (_, quiet) = collect();
            assert_eq!(
                s.adopt("s99-0123456789abcdef", quiet).err().as_deref(),
                Some("gone")
            );
            assert_eq!(
                s.adopt("not-an-id", |_| {}).err().as_deref(),
                Some("not a kept terminal")
            );
            assert!(s.remote_session(id).is_some());
            assert_eq!(s.kept_running(), (1, 0), "the connection still serves");
            s.close_all();
        }

        #[test]
        fn adopting_an_ended_terminal_gives_its_last_screen_and_then_its_exit() {
            let s = sessions();
            let (_, sink) = collect();
            let id = start(&s, "printf 'bye\\n'; exit 7", sink);
            let daemon_id = s.remote_session(id).unwrap().record.id;
            wait_for(|| {
                s.held_records()
                    .unwrap()
                    .iter()
                    .all(|r| matches!(r.status, SessionState::Exited { .. }))
            });
            s.close_unkept();
            let exits = Arc::new(Mutex::new(Vec::new()));
            let seen = exits.clone();
            let (local, bytes) = adopt(&s, &daemon_id, move |o| {
                if let Output::Exit(code) = o {
                    seen.lock().unwrap().push(code);
                }
            })
            .unwrap();
            let meta_len = u32::from_be_bytes(bytes[..4].try_into().unwrap()) as usize;
            let meta: serde_json::Value = serde_json::from_slice(&bytes[4..4 + meta_len]).unwrap();
            // the page is told it ended, so it sends it no size
            assert_eq!(meta["running"], false);
            assert!(String::from_utf8_lossy(&bytes[4 + meta_len..]).contains("bye"));
            wait_for(|| !exits.lock().unwrap().is_empty());
            assert_eq!(*exits.lock().unwrap(), vec![Some(7)]);
            // and a size sent anyway (a window resized after the end) is let through as nothing: the helper would refuse it, and a
            // refusal fails the whole connection
            s.resize(local, 90, 20).unwrap();
            assert!(s.kept_running() == (0, 0));
            assert!(s.held_records().is_some(), "the connection still serves");
            s.close(local);
            s.close_all();
        }

        #[test]
        fn s9_stop_everything_stops_nothing_unless_the_number_the_card_named_is_the_number_that_runs(
        ) {
            let s = sessions();
            let (_, a) = collect();
            let (_, b) = collect();
            let first = start(&s, "read end", a);
            start(&s, "read end", b);
            assert_eq!(stop(&s, 1), StopResult::CountChanged { now: 2 });
            assert_eq!(stop(&s, 3), StopResult::CountChanged { now: 2 });
            assert_eq!(stop(&s, 0), StopResult::CountChanged { now: 2 });
            assert_eq!(
                s.kept_running(),
                (2, 0),
                "a card for another number stopped nothing"
            );
            assert!(s.remote_session(first).is_some());
            assert_eq!(stop(&s, 2), StopResult::Stopped { ended: 2 });
            wait_for(|| s.kept_running() == (0, 0));
            // and with no helper at all there is nothing to stop
            assert_eq!(stop(&Sessions::default(), 0), StopResult::NoHelper);
        }

        #[test]
        fn stopping_everything_tells_each_terminal_it_ended() {
            let s = sessions();
            let ended = Arc::new(Mutex::new(Vec::new()));
            let seen = ended.clone();
            start(&s, "read end", move |o| {
                if let Output::Exit(code) = o {
                    seen.lock().unwrap().push(code);
                }
            });
            assert_eq!(stop(&s, 1), StopResult::Stopped { ended: 1 });
            assert_eq!(
                *ended.lock().unwrap(),
                vec![None],
                "the row hears one exit, with no code"
            );
        }

        #[test]
        fn s9_a_page_load_and_a_quit_that_keeps_end_nothing_the_helper_holds_and_a_quit_that_stops_ends_it(
        ) {
            let s = sessions();
            let (_, a) = collect();
            let id = start(&s, "read end", a);
            // a local session (a script, a sign-in) is the app's own and ends with a reset, as it always has
            let local = s
                .spawn(
                    vec!["/bin/sh".into(), "-c".into(), "read end".into()],
                    std::path::Path::new("/private/tmp"),
                    None,
                    &[],
                    80,
                    24,
                    |_| {},
                )
                .unwrap();
            s.close_unkept();
            assert!(
                s.live.lock().unwrap().get(&local).is_none(),
                "an unkept session ended"
            );
            assert_eq!(
                s.kept_running(),
                (1, 0),
                "a reload did not end the kept one"
            );
            // a quit that keeps
            let (_, b) = collect();
            let again = start(&s, "read end", b);
            s.quit(true);
            assert!(s.remote.lock().unwrap().is_empty(), "let go of");
            assert_eq!(s.kept_running(), (2, 0), "a quit with Keep ends nothing");
            assert!(id != again);
            // a quit that stops
            let (_, c) = collect();
            start(&s, "read end", c);
            s.quit(false);
            wait_for(|| s.kept_running() == (0, 0));
        }
    }
}
