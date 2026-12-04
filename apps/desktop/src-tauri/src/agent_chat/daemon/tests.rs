use super::*;
use crate::term_daemon::client::{LANE_INPUT_MAX, LANE_TAPE_MAX};

fn seed(agent: &str) -> Seed {
    Seed::new(agent, Path::new("/private/tmp"), None, None, false, "s153").unwrap().with_account(&[])
}
fn tape(seed: &Seed, entries: &[Entry]) -> Vec<u8> {
    let mut out = Vec::new();
    let blobs = std::iter::once(serde_json::to_vec(seed).unwrap())
        .chain(entries.iter().map(|e| serde_json::to_vec(e).unwrap()));
    for blob in blobs {
        out.extend_from_slice(&(blob.len() as u32).to_be_bytes());
        out.extend(blob);
    }
    out
}
fn input(offset: u64, input: Input) -> Entry {
    Entry::Input {
        offset,
        saved: SavedInput::new(input),
    }
}
fn replay(seed: &Seed, tape: &[u8], history: &[u8], complete: bool) -> (State, Vec<Event>) {
    let (mut state, _) = State::new(seed.clone(), true).unwrap();
    state.id = "lane-s153-0123456789abcdef".into();
    state.tape = tape.to_vec();
    state.history = history.to_vec();
    let events = state.replay(complete).unwrap();
    (state, events)
}
fn ask_line() -> String {
    json!({"type":"control_request","request_id":"agent-request-17","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"git push"},"tool_use_id":"tool-17"}}).to_string()+"\n"
}
fn kept(events: &[Event]) -> &Event {
    events.iter().find(|e| s(e, "event") == "session.kept").unwrap()
}

/// A folder for one stand-in agent, removed afterwards.
struct Scratch(PathBuf);
impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "manut-153h-{name}-{}",
            crate::terminal_status::new_key()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir.canonicalize().unwrap())
    }
    fn wait(&self, name: &str) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !self.0.join(name).exists() {
            assert!(Instant::now() < deadline, "stand-in did not reach {name}");
            thread::sleep(Duration::from_millis(5));
        }
    }
    fn len(&self, name: &str) -> u64 {
        std::fs::metadata(self.0.join(name)).map(|m| m.len()).unwrap_or(0)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn connected() -> (ChatSessions, Arc<Client>) {
    let client = crate::term_daemon::terminals::test_client();
    let chats = ChatSessions::default();
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::connected(client.clone()));
    (chats, client)
}
type Seen = Arc<Mutex<Vec<ChatOut>>>;
fn collect(out: Seen) -> Sink {
    Arc::new(Mutex::new(Box::new(move |o| out.lock().unwrap().push(o))))
}
fn events(seen: &Seen) -> Vec<Event> {
    seen.lock()
        .unwrap()
        .iter()
        .filter_map(|o| match o {
            ChatOut::Event(e) => Some(e.clone()),
            _ => None,
        })
        .collect()
}
fn cards(seen: &Seen) -> Vec<Event> {
    events(seen)
        .into_iter()
        .filter(|e| s(e, "event") == "approval.request")
        .collect()
}
fn spawn(chats: &ChatSessions, client: &Arc<Client>, home: &Path, key: &str, script: &str, seen: Seen) -> u32 {
    let seed = Seed::new("claude", home, None, None, false, key).unwrap().with_account(&[]);
    chats
        .spawn_lane(
            seed,
            vec!["/bin/sh".into(), "-c".into(), script.into()],
            home,
            None,
            &[],
            client.clone(),
            move |o| seen.lock().unwrap().push(o),
        )
        .unwrap()
}

/// Claude Code's start as a stand-in: answer `initialize`, take the context query it causes, then the person's message.
const STANDIN_START: &str = r#"
IFS= read -r initialize
printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"manut-init-1","response":{"models":[]}}}'
IFS= read -r context
: > ready
IFS= read -r user
: > sent
"#;

#[test]
fn s3_fresh_adapters_replay_one_native_request_without_writes_and_answer_once() {
    let seed = seed("claude");
    let initial = r#"{"type":"control_response","response":{"subtype":"success","request_id":"manut-init-1","response":{"models":[]}}}"#.to_string()+"\n";
    let at = initial.len() as u64;
    let entries = [
        Entry::Automatic { offset: 0 },
        Entry::Automatic { offset: at },
        input(at, Input::send("work")),
    ];
    let tape = tape(&seed, &entries);
    let history = (initial + &ask_line()).into_bytes();
    let (mut first, events) = replay(&seed, &tape, &history, true);
    let (_, again) = replay(&seed, &tape, &history, true);
    assert_eq!(events, again);
    let cards: Vec<_> = events
        .iter()
        .filter(|e| s(e, "event") == "approval.request")
        .collect();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0]["request_id"], "agent-request-17");
    assert_eq!(cards[0]["replay"], true);
    assert!(!first.history_missing);
    // Replay's return type contains events only, and no transport exists in this pure reconstruction path.
    let answer = Input::Approve {
        request_id: "agent-request-17".into(),
        choice: "once".into(),
    };
    let step = first.adapter.on_input(answer.clone()).unwrap();
    assert_eq!(step.write.len(), 1);
    let wire: Value = serde_json::from_str(&step.write[0]).unwrap();
    assert_eq!(wire["response"]["request_id"], "agent-request-17");
    assert!(first.adapter.on_input(answer).is_err());
}

/// The mutation check for S3's one card (M-S3b, "replay keeps settled asks") drops the replay's filter against the
/// adapter's open requests: the answered request then comes back as a second card, and this test fails.
#[test]
fn replayed_settled_asks_do_not_return_even_when_their_tool_is_still_running() {
    let seed = seed("claude");
    let history = ask_line();
    let entries = [
        Entry::Automatic { offset: 0 },
        input(0, Input::send("work")),
        input(
            history.len() as u64,
            Input::Approve {
                request_id: "agent-request-17".into(),
                choice: "once".into(),
            },
        ),
    ];
    let (state, events) = replay(&seed, &tape(&seed, &entries), history.as_bytes(), true);
    assert!(!state.history_missing);
    assert!(state.adapter.in_turn());
    assert!(!events.iter().any(|e| s(e, "event") == "approval.request"));
}

#[test]
fn codex_replay_preserves_input_driven_rpc_correlation_and_next_request_number() {
    let seed = seed("codex");
    let initialized = "{\"id\":1,\"result\":{}}\n";
    let opened = "{\"id\":2,\"result\":{\"thread\":{\"id\":\"01a1c3b9-4b7f-7542-900c-c5f4dc80eefa\"},\"model\":\"m\"}}\n";
    let prefix = initialized.to_string() + opened;
    let at = prefix.len() as u64;
    let entries = [
        Entry::Automatic { offset: 0 },
        Entry::Automatic {
            offset: initialized.len() as u64,
        },
        input(
            at,
            Input::Mode {
                mode: "read-only".into(),
            },
        ),
        input(
            at,
            Input::Model {
                model: "picked".into(),
            },
        ),
        input(at, Input::send("work")),
    ];
    let running = "{\"method\":\"turn/started\",\"params\":{\"threadId\":\"01a1c3b9-4b7f-7542-900c-c5f4dc80eefa\",\"turn\":{\"id\":\"turn-1\"}}}\n";
    let request = "{\"id\":17,\"method\":\"item/commandExecution/requestApproval\",\"params\":{\"threadId\":\"01a1c3b9-4b7f-7542-900c-c5f4dc80eefa\",\"command\":\"git push\"}}\n";
    let history = prefix + running + request;
    let (mut state, events) = replay(&seed, &tape(&seed, &entries), history.as_bytes(), true);
    assert!(!state.history_missing);
    assert_eq!(
        events
            .iter()
            .filter(|e| s(e, "event") == "approval.request")
            .count(),
        1
    );
    assert_eq!(state.adapter.pending_requests(), ["codex-17"]);
    let interrupt = state.adapter.on_input(Input::Interrupt).unwrap();
    let wire: Value = serde_json::from_str(&interrupt.write[0]).unwrap();
    assert_eq!(wire["id"], 6);
    assert_eq!(wire["params"]["turnId"], "turn-1");
    assert_eq!(
        wire["params"]["threadId"],
        "01a1c3b9-4b7f-7542-900c-c5f4dc80eefa"
    );
    let answer = state
        .adapter
        .on_input(Input::Approve {
            request_id: "codex-17".into(),
            choice: "once".into(),
        })
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&answer.write[0]).unwrap(),
        json!({"id":17,"result":{"decision":"accept"}})
    );
}

/// Resume's two cases. A turn that ended while the app was closed hands back live, since the only unsent write is
/// the app's own read of the context, which the agent never waits for. An idle agent blocked on a reply the replay
/// may not send is resumed; one with background work, or a history that no longer reaches back, is never stopped by
/// itself and runs without history until the person presses Stop or Resume.
#[test]
fn a_turn_finished_while_detached_hands_back_live_and_resume_is_only_for_proven_idle() {
    let seed = seed("claude");
    let entries = [
        Entry::Automatic { offset: 0 },
        input(0, Input::send("work")),
    ];
    let done = b"{\"type\":\"result\",\"is_error\":false}\n".to_vec();
    let (state, events) = replay(&seed, &tape(&seed, &entries), &done, true);
    assert!(!state.history_missing);
    assert!(!state.adapter.in_turn());
    assert_eq!(kept(&events)["history_missing"], false);
    assert!(events.iter().any(|e| s(e, "event") == "turn.end"));
    assert!(events.iter().any(|e| s(e, "event") == "session.live"));

    // Claude Code asked something manut answers itself (a refusal) while the app was closed, after the turn ended.
    let hook = [done.as_slice(), b"{\"type\":\"control_request\",\"request_id\":\"hook-1\",\"request\":{\"subtype\":\"hook_callback\"}}\n"].concat();
    let (state, events) = replay(&seed, &tape(&seed, &entries), &hook, true);
    assert!(state.history_missing);
    assert_eq!(kept(&events)["idle"], true);
    assert!(!events.iter().any(|e| s(e, "event") == "session.live"));

    let background = [hook.as_slice(), b"{\"type\":\"system\",\"subtype\":\"background_tasks_changed\",\"tasks\":[{\"task_type\":\"local_bash\",\"task_id\":\"bg-1\"}]}\n"].concat();
    let (_, events) = replay(&seed, &tape(&seed, &entries), &background, true);
    assert_eq!(kept(&events)["history_missing"], true);
    assert_eq!(kept(&events)["idle"], false);

    // Mid-turn with a history that no longer reaches back: no card can be trusted and nothing is resumed by itself.
    let (_, events) = replay(&seed, &tape(&seed, &entries), &ask_line().into_bytes(), false);
    assert_eq!(kept(&events)["history_missing"], true);
    assert_eq!(kept(&events)["idle"], false);
    assert!(!events.iter().any(|e| s(e, "event") == "approval.request"));
}

#[test]
fn missing_or_misaligned_tape_and_account_changes_refuse_replay() {
    let seed = seed("claude");
    let (mut state, _) = State::new(seed.clone(), true).unwrap();
    assert!(state.replay(true).is_err());
    state.tape = tape(
        &seed,
        &[
            Entry::Automatic { offset: 0 },
            input(1, Input::send("work")),
        ],
    );
    state.history = b"{}\n".to_vec();
    assert!(state.replay(true).is_err());
    state.tape = tape(
        &seed
            .clone()
            .with_account(&[("CLAUDE_CONFIG_DIR".into(), "/fake/account".into())]),
        &[],
    );
    assert!(state.replay(true).is_err());
    assert!(blobs(&[0, 0, 0, 8, 1]).is_err());
    for key in ["s", "s1/2", "../s1", "lane-1"] {
        assert!(!valid_lane_key(key));
    }
    for agent in ["pi", "omo", "omp", "opencode", "grok", "not-an-agent"] {
        assert!(Seed::new(agent, Path::new("/private/tmp"), None, None, false, "s1").is_none());
    }
}

#[test]
fn a_tape_keeps_a_pictures_path_and_type_but_never_its_bytes() {
    let original = Input::Send {
        text: "look".into(),
        images: vec![Picture {
            path: "/deleted/fake.png".into(),
            mime: "image/png".into(),
            data: "c3ludGhldGljLWltYWdl".into(),
        }],
        id: "m1".into(),
    };
    let saved = serde_json::to_vec(&SavedInput::new(original)).unwrap();
    assert!(!String::from_utf8_lossy(&saved).contains("c3ludGhldGljLWltYWdl"));
    let restored: SavedInput = serde_json::from_slice(&saved).unwrap();
    let Input::Send { images, text, .. } = restored.restore() else {
        panic!("not a message")
    };
    assert_eq!(text, "look");
    assert_eq!(
        images,
        [Picture {
            path: "/deleted/fake.png".into(),
            mime: "image/png".into(),
            data: String::new(),
        }]
    );
}

/// 153h review, blocker: a start or Resume of a session whose lane the helper keeps never runs a local agent beside it when the
/// helper cannot be asked, and a degraded helper (item 153i), which keeps what it holds, still hands its lane back.
#[test]
fn a_kept_lanes_start_never_runs_a_second_agent_when_the_helper_cannot_be_reached() {
    let home = Scratch::new("unreachable");
    let (chats, client) = connected();
    // the stand-in agent the helper keeps for session s8, waiting
    spawn(&chats, &client, &home.0, "s8", "IFS= read -r init; while :; do sleep 1; done", Arc::new(Mutex::new(vec![])));
    // The app then cannot reach the helper: the switch turned off, a refused hand-over, two failed starts. A backend with no
    // switch saved is all of those to `get_existing`, and so is no backend at all.
    for away in [ChatSessions::default(), {
        let c = ChatSessions::default();
        *c.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::new(home.0.clone()));
        c
    }] {
        for (adopt_only, kept) in [(false, true), (true, false), (true, true)] {
            let err = away
                .start_lane_with("claude", &home.0, None, &[], None, false, None, false, Some("s8"), adopt_only, kept, |_| {})
                .unwrap_err();
            assert_eq!(err, KEPT_UNREACHABLE, "adopt_only {adopt_only}, kept {kept}");
            assert_eq!(away.count(), 0, "no agent was started in the app beside the kept one");
        }
    }
    assert_eq!(client.list().unwrap().iter().filter(|r| matches!(r.status, SessionState::Running {})).count(), 1);
    // A degraded helper keeps its lane and hands it back: a Resume reaches it, as a new terminal would not
    let degraded = crate::term_daemon::terminals::test_client_with(crate::term_daemon::messages::Health::Degraded);
    let owner = ChatSessions::default();
    *owner.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::connected(degraded.clone()));
    spawn(&owner, &degraded, &home.0, "s9", "IFS= read -r init; while :; do sleep 1; done", Arc::new(Mutex::new(vec![])));
    owner.reset();
    let back = ChatSessions::default();
    *back.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::connected(degraded.clone()));
    let shown: Seen = Arc::new(Mutex::new(vec![]));
    back.try_attach_lane("claude", &home.0, "s9", &[], false, true, collect(shown)).unwrap().unwrap();
    back.close_all();
    chats.close_all();
}

/// Train 18 review: the one answer after which the page lets go of a session's kept flag is a helper that was asked and keeps no
/// lane of it at all. The page compares with this text (`KEPT_GONE` in `sessions/term/daemon.ts`); any other failure keeps the flag.
#[test]
fn an_adoption_of_a_session_the_helper_keeps_no_lane_of_answers_gone_and_starts_nothing() {
    let home = Scratch::new("gone");
    let (chats, client) = connected();
    for kept in [false, true] {
        let err = chats
            .start_lane_with("claude", &home.0, None, &[], None, false, None, false, Some("s11"), true, kept, |_| {})
            .unwrap_err();
        assert_eq!(err, ChatSessions::KEPT_GONE, "kept {kept}");
        assert_eq!(chats.count(), 0, "an adoption never starts an agent");
    }
    assert!(client.list().unwrap().is_empty());
}

#[test]
fn lane_backend_preserves_allowlist_and_permission_refusals_before_any_open() {
    let client = crate::term_daemon::terminals::test_client();
    for daemon in [false, true] {
        let chats = ChatSessions::default();
        if daemon { *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::connected(client.clone())); }
        let cwd = Path::new("/private/tmp");
        let mine = crate::providers::Stored::default();
        for (agent, mode, resume, fork) in [
            ("not-an-agent", None, None, false),
            ("pi", None, None, false),
            ("omo", None, None, false),
            ("claude", Some("bypassPermissions"), None, false),
            ("codex", Some("danger-full-access"), None, false),
            ("codex", None, Some("--yolo"), false),
            ("claude", None, Some("not-a-uuid"), true),
        ] {
            assert!(chats.start_agent_fork_for_lane(agent, cwd, resume, &[], None, false, mode, fork, &mine, Some("s1"), |_|{}).is_err(), "{agent}");
            assert!(chats.start_lane_with(agent, cwd, resume, &[], None, false, mode, fork, Some("s1"), true, false, |_|{}).is_err(), "{agent} adoption");
        }
        let off = crate::providers::Stored { off: true, ..Default::default() };
        assert!(chats.start_agent_fork_for_lane("claude",cwd,None,&[],None,false,None,false,&off,Some("s1"),|_|{}).unwrap_err().contains("turned off"));
        assert_eq!(chats.count(),0);
        assert!(client.list().unwrap().is_empty());
        assert!(chats.start_lane_with("claude",cwd,None,&[],None,false,None,false,Some("s1"),true,false,|_|{}).is_err());
        assert_eq!(chats.count(),0,"adopt-only never launches when the helper has no matching lane");
    }
}

/// The row's stand-in agent test for S2 and S3, through the real adapter, client, framing and pipes. One ask is open
/// when the app detaches and one comes while it is away; every byte reaching the agent's standard input after that
/// is recorded. The mutation check M-S3a ("adoption writes its start") sends the fresh adapter's `initialize` on
/// attach, as a new start would: the record then holds that line, and this test fails.
#[test]
fn s2_s3_standin_waits_with_zero_bytes_while_detached_and_two_fresh_replays_answer_once() {
    let home = Scratch::new("standin");
    let (chats, client) = connected();
    let script = format!(
        "{STANDIN_START}{}",
        r#"
printf '%s\n' '{"type":"control_request","request_id":"standin-ask-a","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"git push"},"tool_use_id":"tool-a"}}'
: > asked-a
while ! test -f go; do sleep 0.01; done
printf '%s\n' '{"type":"control_request","request_id":"standin-ask-b","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"rm -rf build"},"tool_use_id":"tool-b"}}'
: > asked-b
exec cat >> received
"#
    );
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &client, &home.0, "s153", &script, live.clone());
    home.wait("ready");
    chats.input(id, Input::send("work")).unwrap();
    home.wait("asked-a");
    let deadline = Instant::now() + Duration::from_secs(5);
    while cards(&live).is_empty() {
        assert!(Instant::now() < deadline, "the live card never came");
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(cards(&live)[0]["request_id"], "standin-ask-a");
    assert!(cards(&live)[0].get("replay").is_none());
    let daemon_id = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();

    // The app quits with Keep while the agent asks, and the agent asks again while it is away.
    chats.reset();
    assert_eq!(chats.count(), 0);
    std::fs::write(home.0.join("go"), b"go").unwrap();
    home.wait("asked-b");
    home.wait("received");
    thread::sleep(Duration::from_millis(300));
    assert_eq!(home.len("received"), 0, "S2: a byte reached the agent while no app was attached");

    let mut seen = vec![];
    for _ in 0..2 {
        let replayed: Seen = Arc::new(Mutex::new(vec![]));
        let attached = chats
            .try_attach_lane("claude", &home.0, "s153", &[], true, true, collect(replayed.clone()))
            .unwrap()
            .unwrap();
        let ids: Vec<_> = cards(&replayed).iter().map(|c| s(c, "request_id")).collect();
        assert_eq!(ids, ["standin-ask-a", "standin-ask-b"], "S3: one card for each open request");
        assert!(cards(&replayed).iter().all(|c| c["replay"] == true));
        thread::sleep(Duration::from_millis(150));
        assert_eq!(home.len("received"), 0, "S3: a replay wrote to the agent");
        assert_eq!(chats.remote.lock().unwrap().get(&attached).unwrap().record.id, daemon_id);
        seen.push((attached, cards(&replayed)));
        if seen.len() < 2 {
            chats.reset();
        }
    }
    assert_eq!(seen[0].1, seen[1].1);
    let attached = seen[1].0;
    let allow = Input::Approve { request_id: "standin-ask-a".into(), choice: "once".into() };
    chats.input(attached, allow.clone()).unwrap();
    assert!(chats.input(attached, allow).is_err(), "a second answer to one request");
    chats
        .input(attached, Input::Approve { request_id: "standin-ask-b".into(), choice: "deny".into() })
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while String::from_utf8_lossy(&std::fs::read(home.0.join("received")).unwrap()).lines().count() < 2 {
        assert!(Instant::now() < deadline, "the answers never reached the agent");
        thread::sleep(Duration::from_millis(5));
    }
    thread::sleep(Duration::from_millis(200));
    let received = String::from_utf8(std::fs::read(home.0.join("received")).unwrap()).unwrap();
    let answers: Vec<Value> = received.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(answers.len(), 2, "each answer reaches the agent once: {received}");
    assert_eq!(answers[0]["response"]["request_id"], "standin-ask-a");
    assert_eq!(answers[0]["response"]["response"]["behavior"], "allow");
    assert_eq!(answers[1]["response"]["request_id"], "standin-ask-b");
    assert_eq!(answers[1]["response"]["response"]["behavior"], "deny");
    chats.close_all();
}

#[test]
fn a_new_start_clears_ended_or_closed_records_but_never_runs_beside_a_running_lane() {
    let home = Scratch::new("records");
    let (chats, client) = connected();
    let records = |key: &str| -> Vec<SessionRecord> {
        let prefix = format!("lane-{key}-");
        client.list().unwrap().into_iter().filter(|r| r.id.starts_with(&prefix)).collect()
    };
    // A running kept lane is someone's work: a second start for its session is refused.
    let first = spawn(&chats, &client, &home.0, "s7", "IFS= read -r init; while :; do sleep 1; done", Arc::new(Mutex::new(vec![])));
    assert!(chats.free_lane_key(&client, "s7").unwrap_err().contains("already uses this session"));
    // The person's Stop lets Restart go ahead while the old process is still being ended.
    chats.close_checked(first).unwrap();
    chats.free_lane_key(&client, "s7").unwrap();
    // A lane that ended by itself leaves a record; an attach that may show endings hands it back with its exit.
    let ended: Seen = Arc::new(Mutex::new(vec![]));
    let second = spawn(&chats, &client, &home.0, "s7", "IFS= read -r init; exit 4", ended.clone());
    let deadline = Instant::now() + Duration::from_secs(5);
    while !ended.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))) {
        assert!(Instant::now() < deadline, "the stand-in did not end");
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(chats.input(second, Input::send("late")).unwrap_err(), "the agent has ended");
    assert!(!events(&ended).iter().any(|e| s(e, "event") == "session.kept" && e["history_missing"] == true));
    chats.reset();
    let blank: Seen = Arc::new(Mutex::new(vec![]));
    assert!(chats.try_attach_lane("claude", &home.0, "s7", &[], false, false, collect(blank.clone())).is_none());
    let shown: Seen = Arc::new(Mutex::new(vec![]));
    chats.try_attach_lane("claude", &home.0, "s7", &[], true, true, collect(shown.clone())).unwrap().unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !shown.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(Some(4), _))) {
        assert!(Instant::now() < deadline, "the ended lane's exit was not handed back");
        thread::sleep(Duration::from_millis(5));
    }
    // Restart after it: the ended record goes, and a fresh lane starts for the same session.
    chats.free_lane_key(&client, "s7").unwrap();
    assert!(records("s7").iter().all(|r| matches!(r.status, SessionState::Running {}) && chats.closed_lanes.lock().unwrap().contains(&r.id)));
    spawn(&chats, &client, &home.0, "s7", "IFS= read -r init; while :; do sleep 1; done", Arc::new(Mutex::new(vec![])));
    assert!(chats.free_lane_key(&client, "s7").is_err());
    chats.close_all();
}

#[test]
fn a_large_lane_input_arrives_whole_in_bounded_frames_and_an_oversize_one_sends_nothing() {
    let home = Scratch::new("large");
    let client = crate::term_daemon::terminals::test_client();
    let received = home.0.join("received");
    let record = client
        .open_lane(
            OpenRequest {
                id: "lane-s9-0123456789abcdef".into(),
                kind: SessionKind::Lane,
                label: "claude".into(),
                folder: home.0.to_str().unwrap().into(),
                size: Size { rows: 24, cols: 80 },
                keep: true,
                meta: Metadata::default(),
                launch: LaunchPlan {
                    argv: vec!["/bin/sh".into(), "-c".into(), format!("exec /bin/cat > '{}'", received.display())],
                    env: Environment::from([("PATH".into(), "/usr/bin:/bin".into())]),
                },
                reconstruction: b"seed".to_vec(),
            },
            |_| {},
        )
        .unwrap();
    // Three and a bit frames' worth, as a pasted picture or a large tool input's approval would be.
    let big = vec![b'p'; 3 * 512 * 1024 + 17];
    client.lane_input(&record.id, &big, b"entry").unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while std::fs::metadata(&received).map(|m| m.len()).unwrap_or(0) < big.len() as u64 {
        assert!(Instant::now() < deadline, "the large input did not arrive");
        thread::sleep(Duration::from_millis(5));
    }
    // Over a limit: refused before any frame leaves, so the connection and the agent see nothing.
    assert!(client.lane_input(&record.id, &vec![b'q'; LANE_INPUT_MAX + 1], b"x").is_err());
    assert!(client.lane_input(&record.id, b"q", &vec![b't'; LANE_TAPE_MAX + 1]).is_err());
    thread::sleep(Duration::from_millis(200));
    assert_eq!(std::fs::read(&received).unwrap(), big);
    assert!(client.alive());
    // The entry was kept once, after the whole input reached the agent.
    client.detach(&record.id).unwrap();
    let tape = Arc::new(Mutex::new(vec![]));
    let into = tape.clone();
    client
        .attach_lane(&record.id, move |out| {
            if let LaneOut::Data(Stream::Reconstruction, data) = out {
                into.lock().unwrap().extend(data);
            }
        })
        .unwrap();
    assert_eq!(*tape.lock().unwrap(), b"\0\0\0\x04seed\0\0\0\x05entry");
    client.close_checked(&record.id).unwrap();
}

#[test]
fn an_input_that_cannot_reach_the_daemon_leaves_the_lane_without_history_and_shows_nothing_sent() {
    let home = Scratch::new("unsent");
    let (chats, client) = connected();
    let seen: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &client, &home.0, "s8", STANDIN_START, seen.clone());
    home.wait("ready");
    let daemon_id = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();
    // The daemon has taken this attachment away (another app attached, or credit ran out).
    client.detach(&daemon_id).unwrap();
    let before = events(&seen).len();
    assert!(chats.input(id, Input::send("hello")).is_err());
    let after = events(&seen)[before..].to_vec();
    assert!(!after.iter().any(|e| s(e, "event") == "turn.start"), "an unsent message started a turn");
    assert_eq!(after.iter().filter(|e| s(e, "event") == "session.kept").count(), 1);
    assert_eq!(kept(&after)["history_missing"], true);
    assert!(chats.input(id, Input::Interrupt).unwrap_err().contains("without history"));
    thread::sleep(Duration::from_millis(150));
    assert!(!home.0.join("sent").exists());
    chats.close_all();
}

/// 153h review: an input whose write could pass the lane's limit is refused before the adapter takes it, as its tape entry is,
/// so the lane stays live and its next message goes. Two pictures of 3 MiB, sent inline by Claude Code, pass 8 MiB in base64.
#[test]
fn an_oversize_input_is_refused_before_the_adapter_takes_it_and_the_lane_stays_live() {
    let home = Scratch::new("oversize");
    let (chats, client) = connected();
    let id = spawn(&chats, &client, &home.0, "s10", STANDIN_START, Arc::new(Mutex::new(vec![])));
    home.wait("ready");
    let picture = |n: u8| crate::agent_chat::Picture { path: format!("/h/.manut/session-files/s10/{n}.png"), mime: "image/png".into(), data: "A".repeat(LANE_INPUT_MAX / 2 + 1) };
    let big = Input::Send { text: "look".into(), images: vec![picture(1), picture(2)], id: String::new() };
    assert_eq!(chats.input(id, big).unwrap_err(), "lane input is too large for the terminal helper");
    thread::sleep(Duration::from_millis(150));
    assert!(!home.0.join("sent").exists(), "nothing reached the agent");
    // the adapter is as it was: the lane is live, and the next message is the one the agent takes
    chats.input(id, Input::send("small")).unwrap();
    home.wait("sent");
    chats.close_all();
}

/// Claude Code's `rate_limit_event`, with a reset far ahead so the record keeps its window.
const RATE_EVENT: &str = r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","unifiedWindows":{"seven_day":{"utilization":0.06,"resetsAt":4102444800,"status":"allowed"}}}}"#;

/// 153h review: a Claude Code lane in the helper keeps its usage record, as a local chat does through `UsageTap`, so the
/// sidebar's meter goes on with the switch on. The stand-in prints Claude Code's rate-limit line once it is told to.
#[test]
fn a_daemon_claude_lane_records_its_live_usage_as_a_local_chat_does() {
    let home = Scratch::new("usage");
    let (chats, client) = connected();
    let script = format!("{STANDIN_START}while [ ! -e go ]; do sleep 0.02; done; printf '%s\\n' '{RATE_EVENT}'; while :; do sleep 1; done");
    let id = spawn(&chats, &client, &home.0, "s11", &script, Arc::new(Mutex::new(vec![])));
    home.wait("ready");
    // the record goes to this test's own folder, never the person's
    let records = home.0.join("records");
    chats.remote.lock().unwrap().get(&id).unwrap().state.lock().unwrap().usage = Some((records.clone(), "default".into()));
    chats.input(id, Input::send("hi")).unwrap();
    home.wait("sent");
    std::fs::write(home.0.join("go"), b"").unwrap();
    let file = crate::claude_usage::record_path(&records, "default").unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !file.exists() {
        assert!(Instant::now() < deadline, "the lane's usage was not recorded");
        thread::sleep(Duration::from_millis(5));
    }
    let record: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(record["windows"]["seven_day"]["used_percent"], json!(6.0));
    chats.close_all();
}

/// A replay rebuilds a lane from its history: an old usage line in it is not recorded again as if it were new.
#[test]
fn a_replayed_usage_line_is_not_recorded_and_a_live_one_is() {
    let records = Scratch::new("usage-replay");
    let (mut state, _) = State::new(seed("claude"), true).unwrap();
    state.usage = Some((records.0.clone(), "default".into()));
    let file = crate::claude_usage::record_path(&records.0, "default").unwrap();
    state.lines(format!("{RATE_EVENT}\n").as_bytes(), false);
    assert!(!file.exists(), "a replayed line was recorded");
    state.lines(format!("{RATE_EVENT}\n").as_bytes(), true);
    assert!(file.exists(), "a live line was not recorded");
}

/// Slice b of Manut AI's own MCP servers: a Codex lane's thread is handed the app's servers as a chat's is, from the seed
/// the lane's adapter is made from; the lane's record never keeps them (a replay discards what its adapter writes, and a
/// record that another version of the app reads has no field it does not know); a Claude Code lane's seed takes none, since
/// its servers are in its file.
#[test]
fn a_codex_lanes_thread_is_handed_the_apps_servers_and_its_record_keeps_none() {
    let mut config = serde_json::Map::new();
    config.insert("mcp_servers.shop-db".into(), json!({"command": "/bin/sh", "env_vars": ["MANUT_MCP_1"]}));
    let codex = seed("codex").with_servers(&config);
    let (mut state, _) = State::new(codex.clone(), true).unwrap();
    let thread = state
        .lines(b"{\"id\":1,\"result\":{}}\n", true)
        .into_iter()
        .flat_map(|(_, step)| step.write)
        .filter_map(|w| serde_json::from_str::<Value>(&w).ok())
        .find(|w| w["method"] == "thread/start")
        .expect("a thread is started");
    assert_eq!(thread["params"]["config"], Value::Object(config.clone()));
    let record = serde_json::to_string(&codex).unwrap();
    assert!(!record.contains("mcp_servers") && !record.contains("MANUT_MCP_"), "{record}");
    let read_back: Seed = serde_json::from_str(&record).unwrap();
    assert!(read_back.servers.is_empty());
    assert!(seed("claude").with_servers(&config).servers.is_empty());
}
