//! The app owns launch policy. The daemon receives this final command, never a program named by the page.
use super::*;
use crate::term_daemon::{
    client::Client,
    messages::{LaunchPlan, OpenRequest},
    records::*,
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
    use crate::term_daemon::{client::Backend, terminals::test_client};
    fn remote() -> Sessions {
        let s = Sessions::default();
        *s.daemon.lock().unwrap() = Some(Backend::connected(test_client()));
        s
    }
    fn wait(mut f: impl FnMut() -> bool) {
        // A deadline for a stuck test, not a measure of speed: CI's macOS runner, running every test at once, has
        // needed most of the old ten seconds to move two megabytes.
        let until = Instant::now() + Duration::from_secs(30);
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
            .and_then(|backend| backend.get())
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
