//! The app owns launch policy. The daemon receives this final command, never a program named by the page.
use super::*;
use crate::term_daemon::{
    client::{Backend, Client},
    messages::{Health, LaunchPlan, OpenRequest},
    records::*,
    settings::{Status, StopResult},
};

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
                launch: LaunchPlan { argv, env },
            },
            move |output| {
                if matches!(output, Output::Exit(_)) {
                    end.store(true, Ordering::SeqCst);
                }
                sink(output);
            },
        )?;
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
    pub(crate) fn helper_status(&self, home: &Path) -> Status {
        let mut status = crate::term_daemon::settings::status(home);
        if !status.enabled {
            return status;
        }
        let live = self.daemon.try_lock().ok().and_then(|d| d.as_ref().and_then(Backend::live));
        if let Some(client) = live {
            status.health = match client.health() {
                Health::Healthy => "healthy",
                Health::Degraded => "degraded",
            };
            status.sessions = self.remote.lock().unwrap().values().filter(|r| !r.exited.load(Ordering::SeqCst)).count();
        }
        status
    }

    /// A person's press of Stop everything or a degraded helper's Restart (rule S9): the one way a helper's terminals are
    /// ended on purpose. It ends exactly as many as the card named. The helper's own list is read first, and a different
    /// number means no press was made on these terminals, so nothing is ended and the card is shown again with the new
    /// number. Each running terminal is hung up (the helper checks each one's own process before it signals), the page
    /// hears each `exit` through the sink it already has, and when none runs the empty helper is asked to end. The next
    /// kept terminal then starts a fresh one, from this app's own context.
    pub(crate) fn stop_helper(&self, named: usize) -> StopResult {
        let live = self.daemon.lock().ok().and_then(|d| d.as_ref().and_then(Backend::live));
        let Some(client) = live else { return StopResult::NoHelper };
        let running = |client: &Client| -> Option<Vec<String>> {
            Some(client.list().ok()?.into_iter().filter(|r| matches!(r.status, SessionState::Running {})).map(|r| r.id).collect())
        };
        let Some(ids) = running(&client) else { return StopResult::NoHelper };
        if ids.len() != named {
            return StopResult::CountChanged { now: ids.len() };
        }
        for id in &ids {
            client.hang_up(id);
        }
        let until = Instant::now() + Duration::from_secs(5);
        let mut left = ids.len();
        while left > 0 && Instant::now() < until {
            // A connection that has ended means the helper has: nothing is left to see.
            left = running(&client).map_or(0, |r| r.len());
            if left > 0 {
                thread::sleep(Duration::from_millis(25));
            }
        }
        if left > 0 {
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

    /// 153f calls this for Keep. Explicit Stop continues to use close_all.
    pub(crate) fn detach_kept(&self) {
        let remotes: Vec<_> = self
            .remote
            .lock()
            .unwrap()
            .drain()
            .map(|(_, r)| r)
            .collect();
        for remote in remotes {
            let _ = remote.client.detach(&remote.record.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::term_daemon::{
        client::Backend,
        terminals::{test_client, test_client_with, tests::request},
    };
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
        let (restored, replay) = s.attach_terminal(records[0].clone(), |_| {}).unwrap();
        assert!(matches!(
            replay,
            crate::term_daemon::messages::Message::ReplayEnd { .. }
        ));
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
        let (id, replay) = s.attach_terminal(record, |_| {}).unwrap();
        assert!(matches!(replay, crate::term_daemon::messages::Message::ReplayEnd { .. }));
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
}

impl Sessions {
    /// Native restoration hook for 153f. The caller gates replay/live output until its fresh xterm has modes.
    pub(crate) fn attach_terminal<F>(
        &self,
        record: SessionRecord,
        mut sink: F,
    ) -> Result<(u32, crate::term_daemon::messages::Message), String>
    where
        F: FnMut(Output) + Send + 'static,
    {
        let client = self
            .daemon
            .lock()
            .unwrap()
            .as_mut()
            .and_then(|backend| backend.get_existing())
            .ok_or("terminal helper unavailable")?;
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let exited = Arc::new(AtomicBool::new(false));
        let end = exited.clone();
        let replay = client.attach(&record.id, move |output| {
            if matches!(output, Output::Exit(_)) {
                end.store(true, Ordering::SeqCst);
            }
            sink(output);
        })?;
        self.remote.lock().unwrap().insert(
            id,
            Remote {
                record,
                client,
                exited,
            },
        );
        Ok((id, replay))
    }
}
