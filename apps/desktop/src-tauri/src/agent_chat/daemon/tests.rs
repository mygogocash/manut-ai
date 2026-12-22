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
            None,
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
# Ultracode off, which every Claude Code chat asks for at its start (item 287)
IFS= read -r ultracode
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

/// A stderr line still being dropped when the replay ends goes on being dropped: the flag travels with the buffer
/// (CodeRabbit on #934), so the line's next read does not become the second half of a value.
#[test]
fn replay_keeps_a_stderr_line_that_is_still_being_discarded() {
    let seed = seed("claude");
    let (mut state, _) = State::new(seed.clone(), true).unwrap();
    state.id = "lane-s153-0123456789abcdef".into();
    state.tape = tape(&seed, &[]);
    state.history = Vec::new();
    state.stderr_discarding = true;
    state.replay(true).unwrap();
    assert!(state.stderr_discarding);
    crate::agent_chat::subagents::push_tail(&mut state.stderr, &mut state.stderr_discarding, "second half of a cut line", 4000);
    assert!(state.stderr.is_empty());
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
    // pi and OmO never ask, DeepSeek Harness and Oh My Hermes run no process to keep, and an id no agent could have stays out
    for agent in ["pi", "omo", "dsh", "omh", "Not An Agent", ""] {
        assert!(Seed::new(agent, Path::new("/private/tmp"), None, None, false, "s1").is_none(), "{agent}");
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

// ---- Item 268: the replays of oh-my-pi, the ACP agents and the custom agents, each proved before it is kept --------------

/// One thing that happened to a live lane, in order: a line the agent printed whose automatic reply (if any) reached it, a
/// line whose automatic reply had not been sent when the app detached, or something the person did.
enum Act {
    Line(String),
    Unsent(String),
    Do(Input),
}

fn acp_lines(name: &str) -> Vec<String> {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("acp").join(name);
    std::fs::read_to_string(p).unwrap().lines().filter(|l| !l.trim().is_empty()).map(String::from).collect()
}
fn omp_lines(name: &str) -> Vec<String> {
    crate::agent_chat::tests::real(name)
}
fn lines(all: &[String], range: std::ops::RangeInclusive<usize>) -> Vec<Act> {
    all[range].iter().cloned().map(Act::Line).collect()
}

const LANE_ID: &str = "lane-s153-0123456789abcdef";

/// The live lane as `spawn_lane`, `receive` and `remote_input` drive it: the adapter, every event stamped as they stamp it, and
/// the tape and history the helper keeps for it.
fn record(seed: &Seed, acts: Vec<Act>) -> (State, Vec<u8>, Vec<u8>, Vec<Event>) {
    let (mut live, first) = State::new(seed.clone(), false).unwrap();
    live.id = LANE_ID.into();
    let mut entries = vec![];
    if !first.write.is_empty() {
        entries.push(Entry::Automatic { offset: 0 });
    }
    let mut events = live.stamp(first.events);
    let mut history = vec![];
    for act in acts {
        match act {
            Act::Line(line) => {
                let bytes = format!("{line}\n").into_bytes();
                history.extend_from_slice(&bytes);
                for (offset, step) in live.lines(&bytes, false) {
                    if !step.write.is_empty() {
                        entries.push(Entry::Automatic { offset });
                    }
                    let stamped = live.stamp(step.events);
                    events.extend(stamped);
                }
            }
            Act::Unsent(line) => {
                let bytes = format!("{line}\n").into_bytes();
                history.extend_from_slice(&bytes);
                for (_, step) in live.lines(&bytes, false) {
                    assert!(!step.write.is_empty(), "an unsent line must be one the adapter answers");
                    let stamped = live.stamp(step.events);
                    events.extend(stamped);
                }
            }
            Act::Do(input) => {
                entries.push(Entry::Input { offset: live.offset, saved: SavedInput::new(input.clone()) });
                let step = live.adapter.on_input(input).unwrap();
                let stamped = live.stamp(step.events);
                events.extend(stamped);
            }
        }
    }
    (live, tape(seed, &entries), history, events)
}

/// An event as compared between the live lane and its replay: without the replay's mark, and without a step's measured time,
/// which the clock decides and nothing else reads.
fn norm(event: &Event) -> Event {
    let mut e = event.clone();
    if let Some(m) = e.as_object_mut() {
        m.remove("replay");
        m.remove("ms");
    }
    e
}
/// A card the page is shown: an ask, but not a question a replay left out for the chat's stream alone (item 221k).
fn is_ask(e: &Event) -> bool {
    matches!(s(e, "event").as_str(), "approval.request" | "clarify.request") && !for_the_stream(e)
}
/// A question a replay left out, marked for the chat's journal gate's stream alone (item 221k, `adopt::STREAM_ONLY`).
fn for_the_stream(e: &Event) -> bool {
    e.get(crate::agent_chat::adopt::STREAM_ONLY) == Some(&json!(true))
}
fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v
}

/// The proof item 268 asks for before an agent is kept: two fresh adapters made from the tape alone rebuild the live one. Every
/// event but the asks comes back in order with the ordinal the live lane gave it; the cards are exactly the requests still
/// open, each once, as the live card was; and the replay is live. Returns the live state and the replayed one, so a test can
/// check that the person's next input writes the same bytes through both.
fn prove(seed: &Seed, acts: Vec<Act>) -> (State, State, Vec<Event>) {
    let (live, tape, history, live_events) = record(seed, acts);
    let (replayed, events) = replay(seed, &tape, &history, true);
    let (_, again) = replay(seed, &tape, &history, true);
    assert_eq!(events.iter().map(norm).collect::<Vec<_>>(), again.iter().map(norm).collect::<Vec<_>>(), "two replays of one tape differ");
    assert!(!replayed.history_missing);
    assert_eq!(kept(&events)["history_missing"], false);
    assert!(events.iter().any(|e| s(e, "event") == "session.live"));
    let rebuilt: Vec<Event> =
        events.iter().filter(|e| !is_ask(e) && !for_the_stream(e) && !matches!(s(e, "event").as_str(), "session.kept" | "session.live")).map(norm).collect();
    let shown: Vec<Event> = live_events.iter().filter(|e| !is_ask(e)).map(norm).collect();
    assert_eq!(rebuilt, shown, "the replay's events are not the live ones");
    let open = sorted(live.adapter.pending_requests());
    // A question the replay leaves out goes on for the chat's stream alone (item 221k): one the live lane asked, as it asked it and at
    // its ordinal, that is no longer open.
    for q in events.iter().filter(|e| for_the_stream(e)) {
        assert_eq!((s(q, "event").as_str(), &q["replay"]), ("clarify.request", &json!(true)));
        assert!(!open.contains(&s(q, "request_id")), "an open question is a card");
        let mut bare = norm(q);
        bare.as_object_mut().unwrap().remove(crate::agent_chat::adopt::STREAM_ONLY);
        assert!(live_events.iter().any(|e| norm(e) == bare), "the question is not one the live lane asked");
    }
    assert_eq!(sorted(events.iter().filter(|e| is_ask(e)).map(|e| s(e, "request_id")).collect()), open, "one card for each open request");
    assert_eq!(sorted(replayed.adapter.pending_requests()), open);
    for card in events.iter().filter(|e| is_ask(e)) {
        assert_eq!(card["replay"], true);
        let was = live_events.iter().rev().find(|e| is_ask(e) && e["request_id"] == card["request_id"]).unwrap();
        assert_eq!(norm(card), norm(was), "the card is not the one the live lane showed");
    }
    (live, replayed, events)
}

/// The person's next input writes the same bytes to the agent through the live adapter and the replayed one: the request ids,
/// call numbers and conversation the replay rebuilt are the agent's own.
fn same_next(live: &mut State, replayed: &mut State, input: Input) -> Vec<String> {
    let a = live.adapter.on_input(input.clone()).unwrap();
    let b = replayed.adapter.on_input(input).unwrap();
    assert_eq!(a.write, b.write);
    assert_eq!(a.events.iter().map(norm).collect::<Vec<_>>(), b.events.iter().map(norm).collect::<Vec<_>>());
    b.write
}

fn approve(id: &str, choice: &str) -> Input {
    Input::Approve { request_id: id.into(), choice: choice.into() }
}

fn custom_seed(key: &str, cwd: &Path) -> Seed {
    let c = crate::custom_agents::CustomAgent { id: "my-agent".into(), label: "My Agent".into(), program: "my-agent".into(), args: vec![], install: String::new(), registry: String::new() };
    Seed::new("my-agent", cwd, None, None, false, key).unwrap().with_account(&[]).with_custom(&c).with_mcp(&crate::acp_mcp::Approved::default())
}
fn acp_seed(agent: &str) -> Seed {
    seed(agent).with_mcp(&crate::acp_mcp::Approved::default())
}

#[test]
fn item_268_seeds_name_each_audited_agent_and_read_the_tapes_written_before() {
    // the agents item 268 audited, and a custom agent's id (one the person may have added)
    for agent in ["omp", "opencode", "grok", "agy", "gemini", "my-agent"] {
        assert!(Seed::new(agent, Path::new("/private/tmp"), None, None, false, "s1").is_some(), "{agent}");
    }
    // a seed written before item 268 still reads, and a Claude Code seed written now is the same bytes as before
    let old = json!({"version": 1, "agent": "claude", "cwd": "/private/tmp", "resume": null, "mode": null, "fork": false, "key": "s1", "account_home": null});
    let read: Seed = serde_json::from_value(old.clone()).unwrap();
    assert!(read.adapter().is_ok());
    let now = serde_json::to_value(Seed::new("claude", Path::new("/private/tmp"), None, None, false, "s1").unwrap()).unwrap();
    assert_eq!(now, old);
    // each agent's account home comes from its own variable, and an agent without accounts has none
    let env = [("GROK_HOME".to_string(), "/acct/grok".to_string()), ("CLAUDE_CONFIG_DIR".to_string(), "/acct/claude".to_string())];
    assert_eq!(seed("grok").with_account(&env).account_home.as_deref(), Some("/acct/grok"));
    assert_eq!(seed("opencode").with_account(&env).account_home, None);
    // the replay refuses what no start of that agent makes: a custom agent with nothing recorded of it, MCP notes on Claude
    // Code, a copy of an oh-my-pi conversation, an oh-my-pi conversation to resume, a conversation id of the wrong form
    let cwd = Path::new("/private/tmp");
    let bad = [
        Seed::new("my-agent", cwd, None, None, false, "s1").unwrap(),
        seed("claude").with_mcp(&crate::acp_mcp::Approved::default()),
        Seed::new("omp", cwd, None, None, true, "s1").unwrap(),
        Seed::new("omp", cwd, Some("01a1c3b9-4b7f-7542-900c-c5f4dc80eefa"), None, false, "s1").unwrap(),
        Seed::new("opencode", cwd, Some("ses 1; rm"), None, false, "s1").unwrap(),
        Seed::new("opencode", cwd, None, Some("plan"), false, "s1").unwrap(),
    ];
    for seed in bad {
        assert!(seed.adapter().is_err(), "{seed:?}");
    }
    assert!(Seed::new("opencode", cwd, Some("ses_e34e2534cffe0WvMzCFxar3FpH"), None, false, "s1").unwrap().adapter().is_ok());
}

/// An ACP lane's seed keeps the names its start said of its MCP servers, and nothing else of them: the replay's first
/// events are then the live ones, with the same ordinals.
#[test]
fn item_268_an_acp_seed_keeps_only_the_names_of_its_mcp_notes() {
    let mcp = crate::acp_mcp::Approved::differing(&["shop-db"]);
    let seed = seed("opencode").with_mcp(&mcp);
    let text = serde_json::to_string(&seed).unwrap();
    assert!(text.contains("\"mcp\":{\"differs\":[\"shop-db\"],\"lane_files\":[]}"), "{text}");
    let all = acp_lines("opencode-1-plain.jsonl");
    let (_, _, events) = prove(&seed, lines(&all, 0..=1));
    let note = events.iter().find(|e| s(e, "event") == "session.note").unwrap();
    assert_eq!(note["names"], json!(["shop-db"]));
    let lane_files = seed_with_lane_files();
    let (_, _, events) = prove(&lane_files, lines(&all, 0..=1));
    assert_eq!(events.iter().find(|e| s(e, "event") == "session.note").unwrap()["kind"], "mcp_lane_files");
}
fn seed_with_lane_files() -> Seed {
    seed("opencode").with_mcp(&crate::acp_mcp::Approved::lane_files_of(&["build-tool"]))
}

/// oh-my-pi's replay: its start-up queries, the person's message, a tool approval it asks as a dialog. The card that is open
/// comes back once, with oh-my-pi's own id; one already answered never comes back; the answer goes once.
#[test]
fn item_268_oh_my_pi_replays_its_start_and_its_open_dialog_once() {
    let seed = seed("omp");
    let init = omp_lines("omp-init.jsonl");
    let turn = omp_lines("omp-2-approvals.jsonl");
    let opening = || {
        let mut acts = lines(&init, 0..=1);
        acts.push(Act::Do(Input::send("ls")));
        acts.extend(lines(&turn, 0..=11));
        acts
    };
    let (mut live, mut replayed, events) = prove(&seed, opening());
    assert_eq!(events.iter().filter(|e| is_ask(e)).map(|e| s(e, "request_id")).collect::<Vec<_>>(), ["15c83d5cc8f4cc2c"]);
    assert!(replayed.adapter.in_turn());
    let wire = same_next(&mut live, &mut replayed, approve("15c83d5cc8f4cc2c", "once"));
    assert_eq!(serde_json::from_str::<Value>(&wire[0]).unwrap(), json!({"type": "extension_ui_response", "id": "15c83d5cc8f4cc2c", "value": "Approve"}));
    assert!(replayed.adapter.on_input(approve("15c83d5cc8f4cc2c", "once")).is_err(), "a second answer to one dialog");

    // the first dialog answered before the app went, the second open: only the second comes back
    let mut acts = opening();
    acts.push(Act::Do(approve("15c83d5cc8f4cc2c", "deny")));
    acts.extend(lines(&turn, 12..=23));
    let (_, mut replayed, events) = prove(&seed, acts);
    assert_eq!(events.iter().filter(|e| is_ask(e)).map(|e| s(e, "request_id")).collect::<Vec<_>>(), ["15c83d5ccab4cc2d"]);
    assert!(replayed.adapter.on_input(approve("15c83d5cc8f4cc2c", "once")).is_err(), "an answered dialog reopened");

    // the whole turn, its usage read after the end not yet sent when the app went: that read waits on nothing, so the lane is
    // handed back live and proven idle
    let mut acts = opening();
    acts.push(Act::Do(approve("15c83d5cc8f4cc2c", "deny")));
    acts.extend(lines(&turn, 12..=23));
    acts.push(Act::Do(approve("15c83d5ccab4cc2d", "once")));
    acts.extend(lines(&turn, 24..=35));
    acts.push(Act::Do(approve("15c83d5cdb74cc2e", "session")));
    acts.extend(lines(&turn, 36..=45));
    acts.push(Act::Unsent(turn[46].clone()));
    acts.extend(lines(&turn, 47..=47));
    let (_, replayed, events) = prove(&seed, acts);
    assert!(!events.iter().any(is_ask));
    assert!(!replayed.adapter.in_turn());
    assert!(replayed.adapter.safe_idle());
}

/// A kept lane never runs again a step that waited on an ask, and never sends a reply the agent waits for. oh-my-pi asked for
/// an editor (which the app always cancels) while the app was away: that reply was never sent, so the replay cannot know what
/// the agent did next, shows no card and is not live; the person's Stop or Resume decides.
#[test]
fn item_268_an_unsent_reply_oh_my_pi_waits_for_leaves_the_lane_without_history() {
    let seed = seed("omp");
    let mut acts = lines(&omp_lines("omp-init.jsonl"), 0..=1);
    acts.push(Act::Do(Input::send("ls")));
    acts.extend(lines(&omp_lines("omp-2-approvals.jsonl"), 0..=11));
    acts.push(Act::Unsent(json!({"type": "extension_ui_request", "id": "ed-1", "method": "editor", "title": "Edit"}).to_string()));
    let (_, tape, history, _) = record(&seed, acts);
    let (state, events) = replay(&seed, &tape, &history, true);
    assert!(state.history_missing);
    assert_eq!(kept(&events)["history_missing"], true);
    assert_eq!(kept(&events)["idle"], false, "a turn with an open dialog is never closed by itself");
    assert!(!events.iter().any(is_ask));
    assert!(!events.iter().any(|e| s(e, "event") == "session.live"));
}

/// OpenCode's replay (an ACP agent): `initialize`, `session/new` and the person's prompt, then a permission request. The open card
/// comes back once with the agent's own JSON-RPC id, and the answer goes once; after the whole turn nothing comes back and the
/// lane is proven idle.
#[test]
fn item_268_opencode_replays_its_conversation_and_its_open_permission_once() {
    let seed = acp_seed("opencode");
    let all = acp_lines("opencode-2-allow-once.jsonl");
    let opening = || {
        let mut acts = lines(&all, 0..=1);
        acts.push(Act::Do(Input::send("run pwd")));
        acts.extend(lines(&all, 2..=5));
        acts
    };
    let (mut live, mut replayed, events) = prove(&seed, opening());
    assert_eq!(events.iter().filter(|e| is_ask(e)).map(|e| s(e, "request_id")).collect::<Vec<_>>(), ["acp-0"]);
    let wire = same_next(&mut live, &mut replayed, approve("acp-0", "once"));
    let answer: Value = serde_json::from_str(&wire[0]).unwrap();
    assert_eq!((answer["id"].clone(), answer["result"]["outcome"]["outcome"].clone()), (json!(0), json!("selected")));
    assert!(replayed.adapter.on_input(approve("acp-0", "once")).is_err(), "a second answer to one request");
    // Stop goes with the agent's own conversation id, so the replay rebuilt the conversation the agent holds
    let (mut live, mut replayed, _) = prove(&seed, opening());
    let stop = same_next(&mut live, &mut replayed, Input::Interrupt);
    assert!(stop.iter().any(|l| l.contains("session/cancel") && l.contains("ses_e34e2534cffe0WvMzCFxar3FpH")));

    let mut acts = opening();
    acts.push(Act::Do(approve("acp-0", "once")));
    acts.extend(lines(&all, 6..=10));
    let (_, replayed, events) = prove(&seed, acts);
    assert!(!events.iter().any(is_ask));
    assert!(!replayed.adapter.in_turn());
    assert!(replayed.adapter.safe_idle());
}

/// A generic ACP agent held to its asking mode (Antigravity). It left that mode while the app was away, with a card open: the app's
/// switch back and its cancel of the card were not sent, so the replay never sends them, shows no card and is not live.
#[test]
fn item_268_an_acp_agent_that_left_its_asking_mode_while_away_is_never_answered_by_the_replay() {
    let seed = acp_seed("agy");
    let all = acp_lines("agy-2-allow-once.jsonl");
    let opening = || {
        let mut acts = lines(&all, 0..=1);
        acts.push(Act::Do(Input::send("run pwd")));
        acts.extend(lines(&all, 2..=7));
        acts
    };
    // proved first: with the card open and nothing unsent, the card comes back once
    let (_, _, events) = prove(&seed, opening());
    assert_eq!(events.iter().filter(|e| is_ask(e)).count(), 1);
    let mut acts = opening();
    let left = json!({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "0b8f2c1e-5d6a-4c3b-9e7f-1a2b3c4d5e6f", "update": {"sessionUpdate": "current_mode_update", "currentModeId": "accept-edits"}}});
    acts.push(Act::Unsent(left.to_string()));
    let (_, tape, history, _) = record(&seed, acts);
    let (state, events) = replay(&seed, &tape, &history, true);
    assert!(state.history_missing);
    assert!(!events.iter().any(is_ask));
    assert!(!events.iter().any(|e| s(e, "event") == "session.live"));
    // an unsupported request the app refuses by itself is a reply the agent waits for too
    let mut acts = lines(&all, 0..=1);
    acts.push(Act::Unsent(json!({"jsonrpc": "2.0", "id": 9, "method": "fs/read_text_file", "params": {}}).to_string()));
    let (_, tape, history, _) = record(&seed, acts);
    assert!(replay(&seed, &tape, &history, true).0.history_missing);
}

/// A custom agent's replay is made from what its seed recorded of it (its name and program), never from Settings › Agents as it
/// is now: the same OpenCode conversation run as a custom agent proves the same way.
#[test]
fn item_268_a_custom_agent_replays_from_its_seed_alone() {
    let seed = custom_seed("s153", Path::new("/private/tmp"));
    let all = acp_lines("opencode-2-allow-once.jsonl");
    let mut acts = lines(&all, 0..=1);
    acts.push(Act::Do(Input::send("run pwd")));
    acts.extend(lines(&all, 2..=5));
    let (mut live, mut replayed, events) = prove(&seed, acts);
    assert_eq!(events.iter().filter(|e| is_ask(e)).map(|e| s(e, "request_id")).collect::<Vec<_>>(), ["acp-0"]);
    same_next(&mut live, &mut replayed, approve("acp-0", "deny"));
    // a signed-out answer names the agent by the name the seed recorded, through the row the replay made
    let mut acts = lines(&all, 0..=0);
    acts.push(Act::Line(r#"{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"auth"}}"#.into()));
    let (_, _, signed_out) = prove(&seed, acts);
    let error = signed_out.iter().find(|e| s(e, "event") == "session.error").unwrap();
    assert!(s(error, "message").starts_with("My Agent"), "{error}");
}

/// The stand-ins for item 268, through the real adapter, client, framing and pipes: oh-my-pi, OpenCode and a custom agent each ask
/// while the app is attached, the app quits with Keep, and nothing reaches the agent while it is away or while a fresh adapter
/// replays it. The card comes back once with the agent's own id, and the person's one answer reaches the agent once.
#[test]
fn item_268_standins_keep_their_ask_through_a_detach_and_take_one_answer() {
    const OMP: &str = r#"
IFS= read -r a; IFS= read -r b; IFS= read -r c; IFS= read -r d
: > ready
IFS= read -r prompt
printf '%s\n' '{"type":"agent_start"}'
printf '%s\n' '{"type":"extension_ui_request","id":"ui-1","method":"select","title":"Allow tool: bash\nCommand: git push","options":["Approve","Deny"]}'
: > asked
exec cat >> received
"#;
    const ACP: &str = r#"
IFS= read -r initialize
printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{}}}'
IFS= read -r open
printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"ses_standin"}}'
: > ready
IFS= read -r prompt
printf '%s\n' '{"jsonrpc":"2.0","id":0,"method":"session/request_permission","params":{"sessionId":"ses_standin","toolCall":{"toolCallId":"t1","title":"git push","kind":"execute","rawInput":{"command":"git push"}},"options":[{"optionId":"allow","kind":"allow_once","name":"Allow"},{"optionId":"reject","kind":"reject_once","name":"Reject"}]}}'
: > asked
exec cat >> received
"#;
    let cases: [(&str, &str, &str, Value); 3] = [
        ("omp", OMP, "ui-1", json!({"type": "extension_ui_response", "id": "ui-1", "value": "Approve"})),
        ("opencode", ACP, "acp-0", json!({"jsonrpc": "2.0", "id": 0, "result": {"outcome": {"outcome": "selected", "optionId": "allow"}}})),
        ("my-agent", ACP, "acp-0", json!({"jsonrpc": "2.0", "id": 0, "result": {"outcome": {"outcome": "selected", "optionId": "allow"}}})),
    ];
    for (agent, script, request, want) in cases {
        let home = Scratch::new(&format!("268-{agent}"));
        let (chats, client) = connected();
        let seed = match agent {
            "my-agent" => custom_seed("s268", &home.0),
            "opencode" => Seed::new(agent, &home.0, None, None, false, "s268").unwrap().with_account(&[]).with_mcp(&crate::acp_mcp::Approved::default()),
            _ => Seed::new(agent, &home.0, None, None, false, "s268").unwrap().with_account(&[]),
        };
        let live: Seen = Arc::new(Mutex::new(vec![]));
        let sink = live.clone();
        let id = chats
            .spawn_lane(seed, None, vec!["/bin/sh".into(), "-c".into(), script.into()], &home.0, None, &[], client.clone(), move |o| sink.lock().unwrap().push(o))
            .unwrap();
        home.wait("ready");
        chats.input(id, Input::send("work")).unwrap();
        home.wait("asked");
        let deadline = Instant::now() + Duration::from_secs(5);
        while cards(&live).is_empty() {
            assert!(Instant::now() < deadline, "{agent}: the live card never came");
            thread::sleep(Duration::from_millis(5));
        }
        // the app quits with Keep while the agent asks
        chats.reset();
        thread::sleep(Duration::from_millis(200));
        assert_eq!(home.len("received"), 0, "{agent}: a byte reached the agent while no app was attached");
        let replayed: Seen = Arc::new(Mutex::new(vec![]));
        let attached = chats.try_attach_lane(agent, &home.0, "s268", &[], true, true, collect(replayed.clone())).unwrap().unwrap();
        let ids: Vec<_> = cards(&replayed).iter().map(|c| s(c, "request_id")).collect();
        assert_eq!(ids, [request], "{agent}: one card for the open request");
        assert!(events(&replayed).iter().any(|e| s(e, "event") == "session.live"), "{agent}: handed back live");
        thread::sleep(Duration::from_millis(150));
        assert_eq!(home.len("received"), 0, "{agent}: the replay wrote to the agent");
        let allow = approve(request, "once");
        chats.input(attached, allow.clone()).unwrap();
        assert!(chats.input(attached, allow).is_err(), "{agent}: a second answer to one request");
        let deadline = Instant::now() + Duration::from_secs(5);
        while home.len("received") == 0 {
            assert!(Instant::now() < deadline, "{agent}: the answer never reached the agent");
            thread::sleep(Duration::from_millis(5));
        }
        thread::sleep(Duration::from_millis(150));
        let received = String::from_utf8(std::fs::read(home.0.join("received")).unwrap()).unwrap();
        let answers: Vec<Value> = received.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(answers, [want], "{agent}: the answer reaches the agent once");
        chats.close_all();
    }
}

// ---- Item 268b: a kept ACP lane's MCP servers, handed in memory at its start and asked again when it is reopened -------------

/// A made-up secret in an approved server's variable, which must reach only the agent's own `session/new`.
const MCP_SECRET: &str = "ghp_PLANTED_secret_of_an_approved_server";

fn approved_github() -> crate::acp_mcp::Approved {
    let mcp = json!({"mcpServers": {"github": {"command": "gh-mcp", "env": {"TOKEN": MCP_SECRET}}}});
    crate::acp_mcp::all_of(&mcp, &|_| None)
}
const ACP_INITIALIZED: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{}}}"#;

/// The names of the servers in the conversation-opening write among `write`.
fn opened_with(write: &[String]) -> Vec<String> {
    let open: Value = write
        .iter()
        .map(|l| serde_json::from_str::<Value>(l).unwrap())
        .find(|v| matches!(v["method"].as_str(), Some("session/new" | "session/load" | "session/resume")))
        .expect("a conversation-opening write");
    open["params"]["mcpServers"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap().to_string()).collect()
}

/// The owner's choice of 6 Dec 2026: a kept ACP lane's start hands its approved servers to the agent's first `session/new` from
/// memory, its seed (and so the helper's tape) keeps none of a server but the names its first events show, and a reopening hands
/// on what the app asks again then, after the replay: a server approved since is handed, one whose approval was taken back is not.
#[test]
fn item_268b_a_kept_acp_lane_hands_its_servers_from_memory_and_asks_again_when_reopened() {
    for seed in [acp_seed("opencode"), custom_seed("s153", Path::new("/private/tmp"))] {
        // the start's own read, as `start_lane_with` passes it: the seed takes its names-only notes, the live state its servers
        let seed = seed.with_mcp(&approved_github());
        let kept = String::from_utf8(serde_json::to_vec(&seed).unwrap()).unwrap();
        assert!(!kept.contains(MCP_SECRET) && !kept.contains("github") && !kept.contains("gh-mcp"), "the seed keeps no server: {kept}");
        let (mut live, first) = State::new(seed.clone(), false).unwrap();
        live.hand_servers(approved_github());
        let step = live.lines(format!("{ACP_INITIALIZED}\n").as_bytes(), true).remove(0).1;
        assert_eq!(opened_with(&step.write), ["github"], "the first session/new carries the approved server");
        assert!(step.write.iter().any(|l| l.contains(MCP_SECRET)), "with its values, in the agent's own write");
        assert!(!serde_json::to_string(&step.events).unwrap().contains(MCP_SECRET), "and never in an event");
        assert!(!first.write.iter().any(|l| l.contains(MCP_SECRET)));
        // The app closed before the agent answered `initialize`. Reopened, the servers are asked again: what is approved then
        // goes to the conversation the agent opens after the replay, and the replay itself writes nothing.
        let tape = tape(&seed, &[Entry::Automatic { offset: 0 }]);
        for (now, want) in [(approved_github(), vec!["github"]), (crate::acp_mcp::Approved::default(), vec![])] {
            let (mut back, _) = State::new(seed.clone(), true).unwrap();
            back.id = LANE_ID.into();
            back.hand_servers(now);
            back.tape = tape.clone();
            let replayed = back.replay(true).unwrap();
            assert!(!back.history_missing && replayed.iter().any(|e| s(e, "event") == "session.live"));
            let step = back.lines(format!("{ACP_INITIALIZED}\n").as_bytes(), true).remove(0).1;
            assert_eq!(opened_with(&step.write), want, "the servers asked again at the reopening, and no other");
        }
        // with nothing handed (a reopening that read no approval) the conversation opens with none, as before item 268b
        let (mut bare, _) = State::new(seed.clone(), false).unwrap();
        let step = bare.lines(format!("{ACP_INITIALIZED}\n").as_bytes(), true).remove(0).1;
        assert!(opened_with(&step.write).is_empty());
    }
}

/// The same through the real client, framing and pipes, for a custom agent: its kept lane's start hands the agent the servers its
/// start read; and a lane reopened while its agent had not yet opened its conversation is handed the app's servers read again at
/// the reopening (here the app's own list, changed while the app was away), never the ones its start read.
#[test]
fn item_268b_standin_opens_its_conversation_with_the_servers_of_its_start_or_its_reopening() {
    const ACP: &str = r#"
IFS= read -r initialize
: > ready
while [ ! -e go ]; do sleep 0.02; done
printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{}}}'
IFS= read -r open
printf '%s\n' "$open" > opening
: > opened
exec cat >> received
"#;
    for reopen in [false, true] {
        let home = Scratch::new(&format!("268b-{reopen}"));
        let (mut chats, client) = connected();
        let seed = custom_seed("s268", &home.0).with_mcp(&approved_github());
        let live: Seen = Arc::new(Mutex::new(vec![]));
        let sink = live.clone();
        chats
            .spawn_lane(seed, Some(approved_github()), vec!["/bin/sh".into(), "-c".into(), ACP.into()], &home.0, None, &[], client.clone(), move |o| sink.lock().unwrap().push(o))
            .unwrap();
        home.wait("ready");
        if reopen {
            // the app quits with Keep before the agent answers, and the app's own list changes while it is away
            chats.reset();
            let list_home = home.0.clone();
            chats.app_servers = Some(Arc::new(move |_: &Path| crate::mcp_servers::testing::list(&list_home, "/usr/local/bin/shop-mcp", false)));
            let replayed: Seen = Arc::new(Mutex::new(vec![]));
            chats.try_attach_lane("my-agent", &home.0, "s268", &[], true, true, collect(replayed.clone())).unwrap().unwrap();
            assert!(events(&replayed).iter().any(|e| s(e, "event") == "session.live"), "handed back live");
        }
        std::fs::write(home.0.join("go"), "").unwrap();
        home.wait("opened");
        let opening = std::fs::read_to_string(home.0.join("opening")).unwrap();
        let open: Value = serde_json::from_str(opening.trim()).unwrap();
        assert_eq!(open["method"], "session/new");
        let names: Vec<&str> = open["params"]["mcpServers"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
        if reopen {
            assert_eq!(names, ["shop-db"], "the servers asked again at the reopening");
            assert!(opening.contains(crate::mcp_servers::testing::VALUE) && !opening.contains(MCP_SECRET));
        } else {
            assert_eq!(names, ["github"], "the servers its start read");
            assert!(opening.contains(MCP_SECRET));
        }
        chats.close_all();
    }
}

/// A start of a kept-able session whose helper cannot be asked starts nothing beside the lane it may keep, for every agent item
/// 268 lets into the helper, as for Claude Code and Codex.
#[test]
fn item_268_a_kept_session_of_a_new_agent_starts_nothing_when_the_helper_cannot_be_reached() {
    let home = Scratch::new("268-unreachable");
    let away = ChatSessions::default();
    for agent in ["omp", "opencode", "agy"] {
        let err = away.start_lane_with(agent, &home.0, None, &[], None, false, None, false, Some("s8"), false, true, |_| {}).unwrap_err();
        assert_eq!(err, KEPT_UNREACHABLE, "{agent}");
        assert_eq!(away.count(), 0, "{agent}: no agent was started in the app beside the kept one");
    }
    // oh-my-pi has no conversation the app resumes, so a start naming one is refused before the helper is asked
    assert_eq!(away.start_lane_with("omp", &home.0, Some("01a1c3b9-4b7f-7542-900c-c5f4dc80eefa"), &[], None, false, None, false, Some("s8"), false, true, |_| {}).unwrap_err(), "not a conversation id");
}

/// An unsent read that waits on nothing must not stand in the queue ahead of a later reply the helper did send: the receipt
/// for that reply names its own offset, and the replay matches it past the read (review of #389).
#[test]
fn item_268_an_unsent_read_does_not_hide_a_later_receipted_reply() {
    let seed = seed("omp");
    let turn = omp_lines("omp-2-approvals.jsonl");
    let mut acts = lines(&omp_lines("omp-init.jsonl"), 0..=1);
    acts.push(Act::Do(Input::send("ls")));
    acts.extend(lines(&turn, 0..=11));
    acts.push(Act::Do(approve("15c83d5cc8f4cc2c", "deny")));
    acts.extend(lines(&turn, 12..=23));
    acts.push(Act::Do(approve("15c83d5ccab4cc2d", "once")));
    acts.extend(lines(&turn, 24..=35));
    acts.push(Act::Do(approve("15c83d5cdb74cc2e", "session")));
    acts.extend(lines(&turn, 36..=45));
    // the usage read after the turn's end was never sent, then oh-my-pi asked for an editor, which the app cancelled and sent
    acts.push(Act::Unsent(turn[46].clone()));
    acts.push(Act::Line(json!({"type": "extension_ui_request", "id": "ed-1", "method": "editor", "title": "Edit"}).to_string()));
    let (_, tape, history, _) = record(&seed, acts);
    let (state, events) = replay(&seed, &tape, &history, true);
    assert!(!state.history_missing, "the unsent read hid the receipt that followed it");
    assert!(events.iter().any(|e| s(e, "event") == "session.live"));
}

/// An ACP agent that can neither resume nor load a conversation starts a new one on Resume, so closing its lane would lose
/// the conversation: it is never reported idle (review of #389).
#[test]
fn item_268_an_acp_agent_that_cannot_reopen_its_conversation_is_never_idle() {
    let seed = acp_seed("opencode");
    let all = acp_lines("opencode-1-plain.jsonl");
    let (_, replayed, _) = prove(&seed, lines(&all, 0..=1));
    assert!(replayed.adapter.safe_idle(), "the stand-in agent can resume");
    let mut bare = all.clone();
    bare[0] = json!({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": 1, "agentCapabilities": {}}}).to_string();
    let (_, replayed, _) = prove(&seed, lines(&bare, 0..=1));
    assert!(!replayed.adapter.safe_idle(), "nothing could continue its conversation");
}

/// The stand-in of the S2 and S3 test, asking once before its connection ends and once while it is down, then recording every
/// byte that reaches its standard input.
fn two_asks() -> String {
    format!(
        "{STANDIN_START}{}",
        r#"
printf '%s\n' '{"type":"control_request","request_id":"standin-ask-a","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"git push"},"tool_use_id":"tool-a"}}'
: > asked-a
while ! test -f go; do sleep 0.01; done
printf '%s\n' '{"type":"control_request","request_id":"standin-ask-b","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"rm -rf build"},"tool_use_id":"tool-b"}}'
: > asked-b
exec cat >> received
"#
    )
}
fn until(what: &str, mut done: impl FnMut() -> bool) {
    // a minute: CI's Mac, three cores under the whole suite, is several times slower than a person's
    let deadline = Instant::now() + Duration::from_secs(60);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        thread::sleep(Duration::from_millis(5));
    }
}
fn kept_events(seen: &Seen) -> Vec<Event> {
    events(seen).into_iter().filter(|e| s(e, "event") == "session.kept").collect()
}

/// Item 267: a lane whose connection to the helper ends is taken up again in the same run, under the id the page has, through the
/// same attach and replay as a page that comes back. The ask that came while the connection was down reaches the row once, the
/// one it had already shown keeps its number (the page drops it as seen), not one byte reaches the agent until the person answers,
/// and no second agent is started.
#[test]
fn item_267_a_lane_whose_connection_ends_is_reattached_and_replayed_without_a_byte_of_input() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("reconnect");
    let helper = Arc::new(crate::term_daemon::terminals::TestHelper::new());
    let first = helper.connect();
    let chats = ChatSessions::new();
    // The helper is reached again only once the agent has asked while the connection was down, so that ask is the replay's.
    let (dial, asked) = (helper.clone(), home.0.join("asked-b"));
    let dials = Arc::new(AtomicU32::new(0));
    let counted = dials.clone();
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(first.clone(), move || {
        counted.fetch_add(1, Ordering::SeqCst);
        asked.exists().then(|| dial.connect())
    }));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &first, &home.0, "s267", &two_asks(), live.clone());
    home.wait("ready");
    chats.input(id, Input::send("work")).unwrap();
    home.wait("asked-a");
    until("the live card", || !cards(&live).is_empty());
    let shown_a = cards(&live)[0].clone();
    assert!(shown_a.get("replay").is_none());
    let daemon_id = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();

    helper.cut();
    until("the reconnecting row", || kept_events(&live).iter().any(|e| e["reconnecting"] == true));
    assert!(!first.alive());
    assert!(
        chats.input(id, Input::Approve { request_id: "standin-ask-a".into(), choice: "once".into() }).is_err(),
        "a lane being reconnected takes no input"
    );
    std::fs::write(home.0.join("go"), b"go").unwrap();
    home.wait("received");
    until("the replay to end", || events(&live).iter().filter(|e| s(e, "event") == "session.live").count() >= 2);
    assert!(dials.load(Ordering::SeqCst) >= 1);

    let kept = kept_events(&live);
    let back = kept.last().unwrap();
    assert_eq!((back["history_missing"].clone(), back["adopted"].clone()), (json!(false), json!(true)), "{kept:?}");
    assert!(back.get("reconnecting").is_none());
    // the ask shown before has the number it had, so the page drops its replay as seen; the one from while it was down is new
    let replayed: Vec<Event> = cards(&live).into_iter().filter(|c| c["replay"] == true).collect();
    let ids: Vec<_> = replayed.iter().map(|c| s(c, "request_id")).collect();
    assert_eq!(ids, ["standin-ask-a", "standin-ask-b"], "one card for each open request");
    assert_eq!(replayed[0]["daemon_event"], shown_a["daemon_event"]);
    thread::sleep(Duration::from_millis(200));
    assert_eq!(home.len("received"), 0, "the reconnect sent the agent a byte");

    // the same lane under the same id, on the new connection, and the helper still runs exactly one agent
    let remote = chats.remote.lock().unwrap().get(&id).cloned().unwrap();
    assert_eq!(remote.record.id, daemon_id);
    assert!(!Arc::ptr_eq(&remote.client, &first) && remote.client.alive());
    let records = remote.client.list().unwrap();
    assert_eq!(records.iter().filter(|r| matches!(r.status, SessionState::Running {})).count(), 1, "{records:?}");
    assert_eq!(chats.count(), 1);

    // and it is live: the person's answers reach the agent once each
    let allow = Input::Approve { request_id: "standin-ask-a".into(), choice: "once".into() };
    chats.input(id, allow.clone()).unwrap();
    assert!(chats.input(id, allow).is_err(), "a second answer to one request");
    chats.input(id, Input::Approve { request_id: "standin-ask-b".into(), choice: "deny".into() }).unwrap();
    until("the answers", || {
        String::from_utf8_lossy(&std::fs::read(home.0.join("received")).unwrap()).lines().count() >= 2
    });
    thread::sleep(Duration::from_millis(200));
    let received = String::from_utf8(std::fs::read(home.0.join("received")).unwrap()).unwrap();
    let answers: Vec<Value> = received.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(answers.len(), 2, "each answer reaches the agent once: {received}");
    assert_eq!(answers[0]["response"]["request_id"], "standin-ask-a");
    assert_eq!(answers[1]["response"]["request_id"], "standin-ask-b");

    // a second end is reconnected as the first was
    helper.cut();
    until("the second replay", || events(&live).iter().filter(|e| s(e, "event") == "session.live").count() >= 3);
    assert!(chats.remote.lock().unwrap().get(&id).unwrap().client.alive());
    chats.close_all();
}

/// Item 267: when the helper cannot be reached again within the reconnect's time, the lane says it runs without history, as every
/// lane did before this item, keeps refusing input, and nothing is started: its agent still runs in the helper.
#[test]
fn item_267_a_helper_that_cannot_be_reached_again_leaves_the_lane_without_history_and_starts_nothing() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("redial-fails");
    let helper = crate::term_daemon::terminals::TestHelper::new();
    let first = helper.connect();
    let chats = ChatSessions::new();
    *chats.redial_window.lock().unwrap() = Some(Duration::from_millis(300));
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(first.clone(), || None));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &first, &home.0, "s268", "IFS= read -r init; IFS= read -r ultracode; : > ready; exec cat >> received", live.clone());
    home.wait("ready");
    helper.cut();
    until("the lane to give up", || {
        let kept = kept_events(&live);
        kept.iter().any(|e| e["reconnecting"] == true) && kept.last().is_some_and(|e| e.get("reconnecting").is_none() && e["history_missing"] == true)
    });
    assert!(chats.input(id, Input::send("hello")).unwrap_err().contains("without history"));
    assert_eq!(chats.count(), 1, "the row keeps its lane for the person's Stop or Resume");
    let other = helper.connect();
    let records = other.list().unwrap();
    assert_eq!(records.iter().filter(|r| matches!(r.status, SessionState::Running {})).count(), 1, "nothing was started beside it");
    assert_eq!(home.len("received"), 0);
    for r in records {
        other.close(&r.id);
    }
}

/// Item 267: a ChatSessions not made by `ChatSessions::new` (no handle on itself) asks for no reconnect, so a lost connection says
/// at once that its lane runs without history, as before; the one hook a connection takes is never asked for twice.
#[test]
fn item_267_without_a_reconnect_the_lane_says_at_once_that_it_runs_without_history() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("no-reconnect");
    let helper = crate::term_daemon::terminals::TestHelper::new();
    let first = helper.connect();
    let chats = ChatSessions::default();
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::connected(first.clone()));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    spawn(&chats, &first, &home.0, "s269", "IFS= read -r init; : > ready; exec sleep 30", live.clone());
    home.wait("ready");
    assert!(!first.watched());
    helper.cut();
    until("without history", || kept_events(&live).last().is_some_and(|e| e["history_missing"] == true));
    assert!(kept_events(&live).iter().all(|e| e.get("reconnecting").is_none()));
    let other = helper.connect();
    for r in other.list().unwrap() {
        other.close(&r.id);
    }
}

/// A client whose connection has already ended, as one the helper hung up on before the app used it.
fn ended_client() -> Arc<Client> {
    let (app, helper) = std::os::unix::net::UnixStream::pair().unwrap();
    let client = Client::from_stream(app).unwrap();
    drop(helper);
    until("the connection to end", || !client.alive());
    client
}
fn lost_state(home: &Path) -> Arc<Mutex<State>> {
    let seed = Seed::new("claude", home, None, None, false, "s270").unwrap().with_account(&[]);
    Arc::new(Mutex::new(State::new(seed, true).unwrap().0))
}

/// Item 267 review: a lane the helper released to another attach (a `detach` frame) is never one to reconnect, even when the
/// connection also ends while that is delivered; a lane that merely lost its connection is.
#[test]
fn item_267_a_lane_the_helper_released_is_not_reconnected_when_the_connection_ends_too() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("released");
    let client = ended_client();
    client.on_end_once(|| {});
    assert!(client.watched() && !client.alive());
    for (output, lost) in [(LaneOut::Released, false), (LaneOut::Unavailable, true)] {
        let seen: Seen = Arc::new(Mutex::new(vec![]));
        let state = lost_state(&home.0);
        receive(&state, &collect(seen.clone()), &client, "x", output);
        assert_eq!(state.lock().unwrap().lost, lost);
        let kept = kept_events(&seen);
        assert_eq!(kept.last().unwrap()["reconnecting"] == true, lost, "{kept:?}");
    }
}

/// Item 267 review: a connection that ends after a lane attaches and before the lane is listed has already run its one reconnect
/// hook against an empty list. Listing the lane asks again, so the row does not say "reconnecting" with nothing ever coming.
#[test]
fn item_267_a_connection_that_ended_before_its_lane_was_listed_still_reconnects_it() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("unlisted");
    let helper = crate::term_daemon::terminals::TestHelper::new();
    let first = helper.connect();
    let chats = ChatSessions::new();
    *chats.redial_window.lock().unwrap() = Some(Duration::from_millis(100));
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(first.clone(), || None));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &first, &home.0, "s271", "IFS= read -r init; : > ready; exec sleep 30", live.clone());
    home.wait("ready");
    let record = chats.remote.lock().unwrap().get(&id).unwrap().record.clone();
    // the lane's connection ended, and was told so, before the lane reached the list
    let dead = ended_client();
    let (state, seen) = (lost_state(&home.0), Arc::new(Mutex::new(vec![])));
    state.lock().unwrap().lost = true;
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(dead.clone(), || None));
    chats.publish(77, Remote { key: "s271".into(), record, client: dead, state: state.clone(), sink: collect(seen.clone()) });
    until("the lane to be taken up or given up", || !state.lock().unwrap().lost);
    until("the row to say it runs without history", || kept_events(&seen).last().is_some_and(|e| e["history_missing"] == true && e.get("reconnecting").is_none()));
    chats.close_all();
    let other = helper.connect();
    for r in other.list().unwrap() {
        other.close(&r.id);
    }
}

/// 267b review: when a reattached lane's replay tells the page it is live, the page's id already routes to the lane on the new
/// connection, so an answer pressed at once reaches the agent instead of being refused by the dead lane after the page's ask record
/// has settled it. The sink looks at the list at the very moment each `session.live` reaches it.
#[test]
fn item_267b_a_reattached_lane_is_live_only_once_its_id_routes_to_the_new_connection() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("live-routes");
    let helper = Arc::new(crate::term_daemon::terminals::TestHelper::new());
    let first = helper.connect();
    let chats = ChatSessions::new();
    let dial = helper.clone();
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(first.clone(), move || Some(dial.connect())));
    let page = Arc::new(AtomicU32::new(0));
    let routed = Arc::new(Mutex::new(Vec::<bool>::new()));
    let (me, at, heard, old) = (Arc::downgrade(&chats), page.clone(), routed.clone(), first.clone());
    let seed = Seed::new("claude", &home.0, None, None, false, "s272").unwrap().with_account(&[]);
    let script = "IFS= read -r init; : > ready; exec sleep 30";
    let id = chats
        .spawn_lane(seed, None, vec!["/bin/sh".into(), "-c".into(), script.into()], &home.0, None, &[], first.clone(), move |o| {
            let (ChatOut::Event(e), Some(chats)) = (o, me.upgrade()) else { return };
            let id = at.load(Ordering::SeqCst);
            if s(&e, "event") == "session.live" && id != 0 {
                let new = chats.remote.lock().unwrap().get(&id).is_some_and(|r| !Arc::ptr_eq(&r.client, &old) && r.client.alive());
                heard.lock().unwrap().push(new);
            }
        })
        .unwrap();
    page.store(id, Ordering::SeqCst);
    home.wait("ready");
    helper.cut();
    until("the reattach's session.live", || !routed.lock().unwrap().is_empty());
    assert_eq!(*routed.lock().unwrap(), [true], "the page heard it was live while its id still routed to the dead lane");
    let remote = chats.remote.lock().unwrap().get(&id).cloned().unwrap();
    assert!(!remote.state.lock().unwrap().history_missing, "the lane takes input once it is live");
    chats.close_all();
}

/// 267b review: a new connection that ends while a lane is being reattached on it (here before its list) refused nothing, so the
/// lane stays lost and the helper is reached again within the window, instead of the lane being left without history.
#[test]
fn item_267b_a_replacement_that_ends_under_the_reattach_is_dialed_past() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("replacement-ends");
    let helper = Arc::new(crate::term_daemon::terminals::TestHelper::new());
    let first = helper.connect();
    let chats = ChatSessions::new();
    let dials = Arc::new(AtomicU32::new(0));
    let (counted, dial) = (dials.clone(), helper.clone());
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(first.clone(), move || {
        // the first connection made again ends before the reattach can use it; the next one serves
        Some(if counted.fetch_add(1, Ordering::SeqCst) == 0 { ended_client() } else { dial.connect() })
    }));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &first, &home.0, "s273", "IFS= read -r init; : > ready; exec sleep 30", live.clone());
    home.wait("ready");
    helper.cut();
    until("the lane to be live again or given up", || {
        kept_events(&live).last().is_some_and(|e| e["history_missing"] == true && e.get("reconnecting").is_none())
            || events(&live).iter().filter(|e| s(e, "event") == "session.live").count() >= 2
    });
    let kept = kept_events(&live);
    assert_eq!(kept.last().unwrap()["history_missing"], false, "the lane was left without history: {kept:?}");
    assert!(dials.load(Ordering::SeqCst) >= 2);
    let remote = chats.remote.lock().unwrap().get(&id).cloned().unwrap();
    assert!(!Arc::ptr_eq(&remote.client, &first) && remote.client.alive());
    assert!(!remote.state.lock().unwrap().history_missing);
    chats.close_all();
}

/// 267b review: a reply the page's input makes goes to the page's sink directly, so while a reattach hands on what it held, that
/// sink stays locked for the whole drain. A reply that got in between two held events would carry a higher ordinal than the event
/// after it, and the page drops that one as stale.
#[test]
fn item_267b_a_reply_never_slips_between_the_events_a_reattach_hands_on() {
    let seen = Arc::new(Mutex::new(Vec::<String>::new()));
    let log = seen.clone();
    let started = Arc::new(AtomicBool::new(false));
    let begun = started.clone();
    let to: Sink = Arc::new(Mutex::new(Box::new(move |out| {
        if let ChatOut::Event(e) = out {
            log.lock().unwrap().push(s(&e, "event").to_string());
            begun.store(true, Ordering::SeqCst);
        }
    })));
    let gate = Gate::new(to.clone());
    let held = gate.sink();
    for _ in 0..2000 {
        (held.lock().unwrap())(ChatOut::Event(json!({"event": "held"})));
    }
    let racer = {
        let (to, started) = (to.clone(), started.clone());
        thread::spawn(move || loop {
            // A reply is given at the first moment the destination is free once the drain has begun, as the page's input would.
            if !started.load(Ordering::SeqCst) {
                thread::yield_now();
                continue;
            }
            if let Ok(mut sink) = to.try_lock() {
                (*sink)(ChatOut::Event(json!({"event": "reply"})));
                return;
            }
            thread::yield_now();
        })
    };
    gate.open();
    racer.join().unwrap();
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 2001);
    assert_eq!(seen.iter().filter(|e| *e == "held").count(), 2000);
    assert_eq!(seen.last().map(String::as_str), Some("reply"), "the reply came before the end of the drain");
}

/// CodeRabbit on #600: between a reattach listing the new lane and opening its gate, the page's input can already emit. Its events
/// go through the gate's own sink, so they arrive after the held replay and not ahead of it.
#[test]
fn item_267b_an_input_event_before_the_gate_opens_arrives_after_the_held_replay() {
    let seen = Arc::new(Mutex::new(Vec::<String>::new()));
    let log = seen.clone();
    let to: Sink = Arc::new(Mutex::new(Box::new(move |out| {
        if let ChatOut::Event(e) = out {
            log.lock().unwrap().push(s(&e, "event").to_string());
        }
    })));
    let gate = Gate::new(to);
    let replay = gate.sink();
    let input = gate.sink();
    (replay.lock().unwrap())(ChatOut::Event(json!({"event": "replayed"})));
    (input.lock().unwrap())(ChatOut::Event(json!({"event": "input"})));
    gate.open();
    (input.lock().unwrap())(ChatOut::Event(json!({"event": "after"})));
    assert_eq!(*seen.lock().unwrap(), ["replayed", "input", "after"]);
}

// ---- Item 221k: a kept lane's turns carry row ids of their own, the same live and in every replay ------------------------------

/// A Claude Code line of streamed words.
fn words(text: &str) -> String {
    json!({"type": "stream_event", "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}}).to_string()
}
const RESULT: &str = r#"{"type":"result","subtype":"success","is_error":false}"#;

/// Each `turn.start` and `turn.end` among `events`, with the row id it carries ("" for none).
fn turn_ids(events: &[Event]) -> Vec<(String, String)> {
    events
        .iter()
        .filter(|e| matches!(s(e, "event").as_str(), "turn.start" | "turn.end"))
        .map(|e| (s(e, "event"), s(e, "turn_id")))
        .collect()
}

fn row(n: u64) -> String {
    crate::session_core::turns::lane_row_id(LANE_ID, n)
}

/// Item 221k: a kept lane numbers its turns from its history's start, live and in every replay of its tape, so a turn has the same
/// row id however often the app attaches again (a reconnect, a reload, a restart): a turn the person started, one Claude Code started
/// by itself, and one still running. A replay leaves the count where the live lane has it, so the running turn's end and the next
/// turn are numbered alike through both.
#[test]
fn item_221k_a_kept_lanes_turns_have_the_same_row_ids_live_and_in_every_replay() {
    let seed = seed("claude");
    let acts = vec![
        Act::Do(Input::send("one")),
        Act::Line(words("Hi")),
        Act::Line(RESULT.into()),
        // a turn Claude Code starts by itself, which no input of the app's begins
        Act::Line(r#"{"type":"assistant","parent_tool_use_id":null,"message":{"id":"m2","content":[{"type":"text","text":"The task finished."}]}}"#.into()),
        Act::Line(r#"{"type":"result","subtype":"success","is_error":false,"terminal_reason":"completed","origin":{"kind":"task-notification"}}"#.into()),
        Act::Do(Input::send("three")),
        Act::Line(words("Wor")),
    ];
    let named: Vec<(String, String)> = [("turn.start", 1), ("turn.end", 1), ("turn.start", 2), ("turn.end", 2), ("turn.start", 3)]
        .into_iter()
        .map(|(kind, n)| (kind.to_string(), row(n)))
        .collect();
    let (mut live, tape, history, live_events) = record(&seed, acts);
    assert_eq!(turn_ids(&live_events), named);
    // the running turn ends, and the person's next message starts the fourth
    let next = |st: &mut State| {
        let mut events = vec![];
        for (_, step) in st.lines(format!("{RESULT}\n").as_bytes(), false) {
            events.extend(st.stamp(step.events));
        }
        let step = st.adapter.on_input(Input::send("four")).unwrap();
        events.extend(st.stamp(step.events));
        turn_ids(&events)
    };
    let after = [("turn.end".to_string(), row(3)), ("turn.start".to_string(), row(4))];
    // each attach rebuilds a fresh adapter from the tape alone, whether a reconnect, a reload or a restarted app asked for it
    for attach in ["first", "second"] {
        let (mut replayed, events) = replay(&seed, &tape, &history, true);
        assert_eq!(turn_ids(&events), named, "the {attach} replay");
        assert!(events.iter().filter(|e| s(e, "event").starts_with("turn.")).all(|e| e["replay"] == true));
        assert_eq!(next(&mut replayed), after, "after the {attach} replay");
    }
    assert_eq!(next(&mut live), after);
}

/// Item 221k: a turn's own `turn_id`, which no adapter should set, is never kept: only the core names a row. An end before any start
/// names none.
#[test]
fn item_221k_only_the_core_names_a_kept_lanes_turn() {
    let (mut state, _) = State::new(seed("claude"), false).unwrap();
    state.id = LANE_ID.into();
    let stamped = state.stamp(vec![ev("turn.end", json!({"outcome": "done", "turn_id": "ct-0000000000000001-1"}))]);
    assert_eq!(turn_ids(&stamped), [("turn.end".to_string(), String::new())]);
    let stamped = state.stamp(vec![ev("turn.start", json!({"turn_id": "ct-0000000000000001-9"}))]);
    assert_eq!(turn_ids(&stamped), [("turn.start".to_string(), row(1))]);
}

/// Item 221k: an agent that ends in the middle of a turn ends that turn's row: the end the lane gives for it names the turn, as the
/// turn's own end would have.
#[test]
fn item_221k_an_exit_in_the_middle_of_a_turn_ends_that_turns_row() {
    let _turn = crate::term_daemon::serial();
    let (mut state, _) = State::new(seed("claude"), false).unwrap();
    state.id = LANE_ID.into();
    let started = state.adapter.on_input(Input::send("go")).unwrap();
    assert_eq!(turn_ids(&state.stamp(started.events)), [("turn.start".to_string(), row(1))]);
    let seen: Seen = Arc::new(Mutex::new(vec![]));
    receive(&Arc::new(Mutex::new(state)), &collect(seen.clone()), &ended_client(), LANE_ID, LaneOut::Exit(Some(1)));
    assert_eq!(turn_ids(&events(&seen)), [("turn.end".to_string(), row(1))]);
    assert!(seen.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))));
}

/// Item 221k (CodeRabbit on #1073): a question the person answered in the turn comes back in the replay as no card, yet still goes on,
/// marked for the chat's stream alone, at the ordinal the live lane gave it, so a reloaded page's stream counts it as the live one did.
/// Claude Code's own recording of a question (`claude-5-question.jsonl`), asked, answered and the turn ended.
#[test]
fn item_221k_a_question_answered_in_the_turn_is_replayed_for_the_stream_alone() {
    let claude = seed("claude");
    let lines = crate::agent_chat::tests::real("claude-5-question.jsonl");
    let at = lines.iter().position(|l| l.contains("\"can_use_tool\"")).unwrap();
    let asked = || {
        let mut acts = vec![Act::Do(Input::send("ask"))];
        acts.extend(lines[..=at].iter().cloned().map(Act::Line));
        acts
    };
    let (_, _, _, so_far) = record(&claude, asked());
    let question = so_far.iter().find(|e| s(e, "event") == "clarify.request").expect("the question").clone();
    let mut acts = asked();
    acts.push(Act::Do(Input::Clarify { request_id: s(&question, "request_id"), answer: json!("hi") }));
    acts.extend(lines[at + 1..].iter().cloned().map(Act::Line));
    let (_, _, events) = prove(&claude, acts);
    let left: Vec<&Event> = events.iter().filter(|e| for_the_stream(e)).collect();
    assert_eq!(left.len(), 1, "{events:?}");
    assert_eq!((s(left[0], "request_id"), s(left[0], "daemon_event")), (s(&question, "request_id"), s(&question, "daemon_event")));
    assert!(!events.iter().any(is_ask), "no card comes back of an answered question");
}

/// Claude Code's start as a stand-in, then a turn that streams words, more words once `go` is there (the test makes it while the
/// connection is down), and the turn's end once `end` is there.
fn streaming_turn() -> String {
    format!(
        "{STANDIN_START}{}",
        r#"
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello "}}}'
: > said-hello
while ! test -f go; do sleep 0.01; done
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"wor"}}}'
: > said-wor
while ! test -f end; do sleep 0.01; done
printf '%s\n' '{"type":"result","subtype":"success","is_error":false}'
exec cat >> received
"#
    )
}

/// Item 221k with item 267: a turn keeps its row id through a reconnect in the middle of it. The replay names the running turn as the
/// live lane did, the words said while the connection was down come in it after the ones heard live, the turn's end names the same
/// turn, and the next turn is the second.
#[test]
fn item_221k_a_turn_keeps_its_row_id_through_a_reconnect_in_the_middle_of_it() {
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("turn-ids");
    let helper = Arc::new(crate::term_daemon::terminals::TestHelper::new());
    let first = helper.connect();
    let chats = ChatSessions::new();
    // the helper is reached again only once the agent has said more while the connection was down, so those words are the replay's
    let (dial, said) = (helper.clone(), home.0.join("said-wor"));
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(first.clone(), move || said.exists().then(|| dial.connect())));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &first, &home.0, "s221", &streaming_turn(), live.clone());
    home.wait("ready");
    chats.input(id, Input::send("work")).unwrap();
    home.wait("said-hello");
    until("the live words", || events(&live).iter().any(|e| s(e, "event") == "delta"));
    let lane = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();
    let start = events(&live).into_iter().find(|e| s(e, "event") == "turn.start").unwrap();
    assert_eq!(s(&start, "turn_id"), crate::session_core::turns::lane_row_id(&lane, 1));
    let hello = events(&live).into_iter().find(|e| s(e, "event") == "delta").unwrap();

    helper.cut();
    until("the reconnecting row", || kept_events(&live).iter().any(|e| e["reconnecting"] == true));
    std::fs::write(home.0.join("go"), b"go").unwrap();
    home.wait("said-wor");
    until("the replay to end", || events(&live).iter().filter(|e| s(e, "event") == "session.live").count() >= 2);
    let replayed: Vec<Event> = events(&live).into_iter().filter(|e| e["replay"] == true).collect();
    let starts: Vec<&Event> = replayed.iter().filter(|e| s(e, "event") == "turn.start").collect();
    assert_eq!(starts.len(), 1, "{replayed:?}");
    assert_eq!((&starts[0]["turn_id"], &starts[0]["daemon_event"]), (&start["turn_id"], &start["daemon_event"]), "named as the live lane named it");
    let said: Vec<(String, String)> = replayed.iter().filter(|e| s(e, "event") == "delta").map(|e| (s(e, "text"), s(e, "daemon_event"))).collect();
    let ordinal = |e: &str| e.rsplit_once(':').unwrap().1.parse::<u64>().unwrap();
    assert_eq!(said.iter().map(|(t, _)| t.as_str()).collect::<Vec<_>>(), ["Hello ", "wor"]);
    assert_eq!(said[0].1, s(&hello, "daemon_event"), "the words heard live keep their ordinal");
    assert_eq!(ordinal(&said[1].1), ordinal(&said[0].1) + 1);

    std::fs::write(home.0.join("end"), b"end").unwrap();
    until("the turn's end", || events(&live).iter().any(|e| s(e, "event") == "turn.end"));
    let end = events(&live).into_iter().find(|e| s(e, "event") == "turn.end").unwrap();
    assert!(end.get("replay").is_none());
    assert_eq!(end["turn_id"], start["turn_id"]);
    chats.input(id, Input::send("next")).unwrap();
    let next = events(&live).into_iter().filter(|e| s(e, "event") == "turn.start").last().unwrap();
    assert_eq!(s(&next, "turn_id"), crate::session_core::turns::lane_row_id(&lane, 2));
    chats.close_all();
}

/// Stand-in Claude Code script for item 221l: records user prompts and interrupt control requests, replies to interrupts
/// with an aborted result so the adapter leaves its turn, finishes turns sent with "FINISH", and exits on "EXIT".
fn stoppable_turn() -> String {
    r#"
IFS= read -r initialize
IFS= read -r ultracode
printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"manut-init-1","response":{"models":[]}}}'
IFS= read -r context
: > ready
while IFS= read -r line; do
  case "$line" in
    *'"subtype":"interrupt"'*)
      printf 'interrupt\n' >> interrupts
      printf '%s\n' '{"type":"result","subtype":"error_during_execution","is_error":true,"terminal_reason":"aborted_tools"}'
      ;;
    *'"type":"user"'*)
      printf 'user\n' >> users
      case "$line" in
        *'"FINISH"'*)
          printf '%s\n' '{"type":"result","subtype":"success","is_error":false}'
          ;;
        *'"EXIT"'*)
          exit 0
          ;;
      esac
      ;;
  esac
done
"#
    .into()
}

fn line_count(dir: &Path, name: &str) -> usize {
    std::fs::read_to_string(dir.join(name))
        .map(|text| text.lines().count())
        .unwrap_or(0)
}

/// Item 221l: a lane window's Stop of a kept lane stops only the named `cl-` turn while it runs, re-checking `shows` right
/// before writing the interrupt; it refuses idle, ended, newer-turn, wrong-lane, exited, and malformed targets without writing.
#[test]
fn item_221l_window_stop_stops_running_kept_lane_turn_and_refuses_stale_idle_and_not_shown() {
    use crate::session_core::lane_commands::LaneReceipt;
    use crate::session_core::turns::lane_row_id;
    use std::sync::atomic::{AtomicBool, Ordering};
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("221l-stop");
    let (chats, client) = connected();
    let seen: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &client, &home.0, "s221", &stoppable_turn(), seen.clone());
    home.wait("ready");
    let lane = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();
    let row_1 = lane_row_id(&lane, 1);
    let row_2 = lane_row_id(&lane, 2);
    let other_lane_row = lane_row_id("lane-s221-fedcba9876543210", 1);
    let shown = AtomicBool::new(true);
    let shows = || shown.load(Ordering::SeqCst);

    // Idle before any turn starts: nothing to stop.
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &shows), LaneReceipt::refused("not_running"));
    assert_eq!(chats.lane_stop_target("s999", None, Some(&row_1), &shows), LaneReceipt::refused("gone"));
    assert_eq!(chats.lane_stop_target("s221", Some(1), None, &shows), LaneReceipt::refused("gone"), "numeric turn never stops a kept daemon lane");
    assert_eq!(chats.lane_stop_target("s221", None, None, &shows), LaneReceipt::refused("invalid"));
    assert_eq!(chats.lane_stop_target("s221", Some(1), Some(&row_1), &shows), LaneReceipt::refused("invalid"));
    assert_eq!(chats.lane_stop_target("s221", None, Some("ct-0123456789abcdef-1"), &shows), LaneReceipt::refused("invalid"));
    assert_eq!(line_count(&home.0, "interrupts"), 0);

    // Turn 1 starts: wrong turn number, another lane's id, and a hidden window all refuse without writing.
    chats.input(id, Input::send("work")).unwrap();
    until("first user message", || line_count(&home.0, "users") == 1);
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_2), &shows), LaneReceipt::refused("ended"));
    assert_eq!(chats.lane_stop_target("s221", None, Some(&other_lane_row), &shows), LaneReceipt::refused("ended"));
    shown.store(false, Ordering::SeqCst);
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &shows), LaneReceipt::refused("not_shown"));
    shown.store(true, Ordering::SeqCst);
    assert_eq!(line_count(&home.0, "interrupts"), 0);

    // Matching turn_id stops turn 1; once turn 1 ends, stopping it again says not_running.
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &shows), LaneReceipt::Stopped);
    until("first interrupt", || line_count(&home.0, "interrupts") == 1);
    until("turn 1 ended", || events(&seen).iter().any(|e| s(e, "event") == "turn.end" && s(e, "turn_id") == row_1));
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &shows), LaneReceipt::refused("not_running"));

    // Turn 2 starts: a late Stop naming turn 1 is refused `ended` and never touches turn 2; naming turn 2 stops it.
    chats.input(id, Input::send("second")).unwrap();
    until("second user message", || line_count(&home.0, "users") == 2);
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &shows), LaneReceipt::refused("ended"));
    assert_eq!(line_count(&home.0, "interrupts"), 1);
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_2), &shows), LaneReceipt::Stopped);
    until("second interrupt", || line_count(&home.0, "interrupts") == 2);
    until("turn 2 ended", || events(&seen).iter().any(|e| s(e, "event") == "turn.end" && s(e, "turn_id") == row_2));

    // After the agent exits mid-turn, Stop reports not_running and writes nothing.
    let row_3 = lane_row_id(&lane, 3);
    chats.input(id, Input::send("EXIT")).unwrap();
    until("agent exited", || seen.lock().unwrap().iter().any(|o| matches!(o, ChatOut::Exit(..))));
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_3), &shows), LaneReceipt::refused("not_running"));
    assert_eq!(line_count(&home.0, "interrupts"), 2);
    chats.close_all();
}

/// Item 221l: a kept lane that is still replaying or running without its full history refuses Stop as `not_taken` without
/// writing to the helper.
#[test]
fn item_221l_window_stop_refuses_replaying_and_history_missing_kept_lane() {
    use crate::session_core::lane_commands::LaneReceipt;
    use crate::session_core::turns::lane_row_id;
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("221l-missing");
    let (chats, client) = connected();
    let seen: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &client, &home.0, "s221", &stoppable_turn(), seen.clone());
    home.wait("ready");
    let remote = chats.remote.lock().unwrap().get(&id).unwrap().clone();
    let row_1 = lane_row_id(&remote.record.id, 1);
    chats.input(id, Input::send("work")).unwrap();
    until("user message", || line_count(&home.0, "users") == 1);

    remote.state.lock().unwrap().replaying = true;
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &|| true), LaneReceipt::refused("not_taken"));
    remote.state.lock().unwrap().replaying = false;

    remote.state.lock().unwrap().history_missing = true;
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &|| true), LaneReceipt::refused("not_taken"));
    assert_eq!(line_count(&home.0, "interrupts"), 0);
    chats.close_all();
}

/// Item 221l: Stop still matches the running turn after a daemon reconnect mid-turn (refusing while disconnected), and a
/// stale `cl-` row id from a closed lane never stops a newly started kept lane of the same session.
#[test]
fn item_221l_window_stop_works_after_reconnect_mid_turn_and_never_stops_resumed_lane() {
    use crate::session_core::lane_commands::LaneReceipt;
    use crate::session_core::turns::lane_row_id;
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("221l-reconnect");
    let helper = Arc::new(crate::term_daemon::terminals::TestHelper::new());
    let first = helper.connect();
    let chats = ChatSessions::new();
    let allow_redial = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (dial, gate) = (helper.clone(), allow_redial.clone());
    *chats.daemon.lock().unwrap() = Some(crate::term_daemon::client::Backend::redialing(
        first.clone(),
        move || gate.load(std::sync::atomic::Ordering::SeqCst).then(|| dial.connect()),
    ));
    let live: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &first, &home.0, "s221", &stoppable_turn(), live.clone());
    home.wait("ready");
    let lane_1 = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();
    let row_1 = lane_row_id(&lane_1, 1);
    chats.input(id, Input::send("work")).unwrap();
    until("first message", || line_count(&home.0, "users") == 1);

    // Cut the connection: while reconnecting (`history_missing`), Stop refuses `not_taken` without touching anything.
    helper.cut();
    until("reconnecting", || kept_events(&live).iter().any(|e| e["reconnecting"] == true));
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &|| true), LaneReceipt::refused("not_taken"));

    // Allow reconnect: once replay completes, the same `cl-` row id stops the running turn cleanly.
    allow_redial.store(true, std::sync::atomic::Ordering::SeqCst);
    until("reconnected", || events(&live).iter().filter(|e| s(e, "event") == "session.live").count() >= 2);
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &|| true), LaneReceipt::Stopped);
    until("interrupted after reconnect", || line_count(&home.0, "interrupts") == 1);
    until("turn 1 ended", || events(&live).iter().any(|e| s(e, "event") == "turn.end" && s(e, "turn_id") == row_1));

    // Close the lane and start a new kept lane for the same session key (a Resume): the old lane's row id must not stop it.
    chats.close(id);
    let _ = std::fs::remove_file(home.0.join("ready"));
    let second_client = helper.connect();
    let live_2: Seen = Arc::new(Mutex::new(vec![]));
    let id_2 = spawn(&chats, &second_client, &home.0, "s221", &stoppable_turn(), live_2.clone());
    home.wait("ready");
    let lane_2 = chats.remote.lock().unwrap().get(&id_2).unwrap().record.id.clone();
    assert_ne!(lane_2, lane_1);
    chats.input(id_2, Input::send("fresh")).unwrap();
    until("second lane message", || line_count(&home.0, "users") == 2);
    assert_eq!(chats.lane_stop_target("s221", None, Some(&row_1), &|| true), LaneReceipt::refused("ended"));
    assert_eq!(line_count(&home.0, "interrupts"), 1);
    chats.close_all();
}

/// Item 221l (rule 4 and rule 8): a kept-lane Stop and a concurrent send serialize on the chat's stop gate in both orders,
/// so a stale Stop waits for an in-flight send to finish and then sees the new turn (`ended`), and a concurrent send waits
/// while Stop checks `shows` and writes `Input::Interrupt`.
#[test]
fn item_221l_window_stop_serializes_with_concurrent_remote_send_under_stop_gate() {
    use crate::session_core::lane_commands::LaneReceipt;
    use crate::session_core::turns::lane_row_id;
    let _turn = crate::term_daemon::serial();
    let home = Scratch::new("221l-gate");
    let (chats, client) = connected();
    let seen: Seen = Arc::new(Mutex::new(vec![]));
    let id = spawn(&chats, &client, &home.0, "s221", &stoppable_turn(), seen.clone());
    home.wait("ready");
    let lane = chats.remote.lock().unwrap().get(&id).unwrap().record.id.clone();
    let row_1 = lane_row_id(&lane, 1);
    let row_2 = lane_row_id(&lane, 2);

    // Finish turn 1 cleanly so the lane is idle before turn 2 begins.
    chats.input(id, Input::send("FINISH")).unwrap();
    until("turn 1 finished", || events(&seen).iter().any(|e| s(e, "event") == "turn.end" && s(e, "turn_id") == row_1));

    // Order A: Send holds the stop gate while starting turn 2; a concurrent stale Stop for turn 1 must wait and then see `ended`.
    let (entered_tx, entered_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let entered_tx = Mutex::new(entered_tx);
    let release_rx = Mutex::new(release_rx);
    *chats.in_send.lock().unwrap() = Some(Arc::new(move |chat_id| {
        if chat_id == id {
            let _ = entered_tx.lock().unwrap().send(());
            let _ = release_rx.lock().unwrap().recv_timeout(Duration::from_secs(30));
        }
    }));
    std::thread::scope(|scope| {
        let chats = &chats;
        let sending = scope.spawn(|| chats.input(id, Input::send("turn two")));
        entered_rx.recv_timeout(Duration::from_secs(10)).expect("send entered stop gate");
        let (stop_tx, stop_rx) = std::sync::mpsc::channel();
        let row_1_ref = &row_1;
        scope.spawn(move || {
            let _ = stop_tx.send(chats.lane_stop_target("s221", None, Some(row_1_ref), &|| true));
        });
        assert!(stop_rx.recv_timeout(Duration::from_millis(100)).is_err(), "Stop waits on the chat's stop gate");
        release_tx.send(()).unwrap();
        assert!(sending.join().unwrap().is_ok());
        assert_eq!(stop_rx.recv_timeout(Duration::from_secs(10)).unwrap(), LaneReceipt::refused("ended"));
    });
    *chats.in_send.lock().unwrap() = None;
    assert_eq!(line_count(&home.0, "interrupts"), 0);

    // Order B: Stop holds the stop gate for active turn 2 inside `shows`; a concurrent Send waits until Interrupt is written.
    let (in_shows_tx, in_shows_rx) = std::sync::mpsc::channel::<()>();
    let (allow_stop_tx, allow_stop_rx) = std::sync::mpsc::channel::<()>();
    let (send_done_tx, send_done_rx) = std::sync::mpsc::channel::<Result<(), String>>();
    std::thread::scope(|scope| {
        let chats = &chats;
        let row_2_ref = &row_2;
        let stopping = scope.spawn(move || {
            chats.lane_stop_target("s221", None, Some(row_2_ref), &|| {
                let _ = in_shows_tx.send(());
                let _ = allow_stop_rx.recv_timeout(Duration::from_secs(30));
                true
            })
        });
        in_shows_rx.recv_timeout(Duration::from_secs(10)).expect("Stop reached shows under stop gate");
        scope.spawn(move || {
            let _ = send_done_tx.send(chats.input(id, Input::send("turn three")));
        });
        assert!(send_done_rx.recv_timeout(Duration::from_millis(100)).is_err(), "Send waits while Stop holds the stop gate");
        allow_stop_tx.send(()).unwrap();
        assert_eq!(stopping.join().unwrap(), LaneReceipt::Stopped);
        assert!(send_done_rx.recv_timeout(Duration::from_secs(10)).unwrap().is_ok());
    });
    until("turn 2 interrupt delivered", || line_count(&home.0, "interrupts") == 1);
    chats.close_all();
}
