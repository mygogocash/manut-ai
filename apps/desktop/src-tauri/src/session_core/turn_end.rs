//! What the core does itself when a chat's turn ends (item 219): it keeps the turn's Rewind point (`turn_files.rs`'s `end`,
//! which the page used to ask for as it heard the end) and raises the page's work in the outbox ([`super::outbox`]). Both
//! happen on the chat's reader, before the end reaches any page, so they happen whether or not a page listens, and once.

use super::outbox::{Kind, Outbox};
use serde_json::{Value, json};
use std::sync::Arc;

/// Keeps a session's files as its turn left them (`turn_files::Book::end`), given the page's SESSIONS id.
pub type Rewind = Box<dyn Fn(&str) + Send + Sync>;

pub struct TurnEnd {
    pub outbox: Arc<Outbox>,
    rewind: Option<Rewind>,
}

impl TurnEnd {
    pub fn new(outbox: Arc<Outbox>, rewind: Option<Rewind>) -> TurnEnd {
        TurnEnd { outbox, rewind }
    }

    /// Keeps session `session`'s files as its turn left them. It scans the workspace, which can be slow, so the chat's recorder
    /// calls it BEFORE it takes the chat record's lock (`agent_chat/adopt.rs`), and a page that reloads meanwhile is not held up
    /// by it. The end is published only after this returns, so a page that sends the next message after hearing the end always
    /// snapshots after the kept point, as the page's own queue of those calls did.
    ///
    /// `replayed`: the end comes from a history the daemon replays to a page that attaches, not from the agent now. The session's
    /// files then are not the files at that end, so no Rewind point is taken (it would replace the real one).
    pub fn rewind(&self, session: &str, replayed: bool) {
        if let Some(keep) = self.rewind.as_ref().filter(|_| !replayed) {
            keep(session);
        }
    }

    /// Session `session`'s turn ended at ordinal `turn` with `outcome`: the effects only the page can run are raised, the finished
    /// mark, the agent's title and the branch read again, and a title run for an answer that finished (as the page ran them,
    /// `sessions.ts`). Returns their ids, which the end carries to the page. Raising is idempotent by session, turn and kind, even
    /// after the page finished the work (the outbox remembers what was done), so an end replayed twice is worked once, and an
    /// end that came while the app was closed is heard here first and still worked once.
    ///
    /// `pulls`: the turn's commands that may have opened a pull request ([`pull_candidate`]). When there are any, a pull request's
    /// link is raised too, carrying them, so the page links the chat to its request even when it heard none of those commands live
    /// (item 218b): a page that reloads mid-turn redraws them from a replay, and a replay is state only.
    ///
    /// `tests`: the turn's test-run commands and any file-change markers after them ([`test_candidate`], [`is_lane_change`]). When
    /// there are any, `test_lines` is raised too so the lane's Tests view still reflects the turn even if later output pushes the
    /// command past the 16 MiB replay bound (item 219a).
    pub fn ended(&self, session: &str, turn: u64, outcome: &str, pulls: &[Value], tests: &[Value]) -> Vec<String> {
        let mut kinds = vec![Kind::Finished, Kind::AgentTitle, Kind::Branch];
        if outcome == "done" {
            kinds.push(Kind::TitleRun);
        }
        let mut ids = self.outbox.raise(session, turn, outcome, &kinds);
        if !pulls.is_empty() {
            ids.push(self.outbox.post(session, turn, Kind::PullLink, outcome, Some(json!({ "commands": pulls }))));
        }
        if !tests.is_empty() {
            ids.push(self.outbox.post(session, turn, Kind::TestLines, outcome, Some(json!({ "events": tests }))));
        }
        ids
    }
}

/// The most commands one turn's pull request link carries. A turn that opens more requests than this is not one the app links.
pub const PULL_COMMANDS: usize = 8;
/// How much of a command's output is carried, from its end: `gh pr create` prints the request's address last, and the page reads
/// the last address it finds (`chatPull.ts`, `pullAddress`).
pub const PULL_OUTPUT: usize = 4096;

/// The most test-run commands one turn's `test_lines` effect carries.
pub const TEST_COMMANDS: usize = 8;
/// How much of a test command's output is carried, from its end (matching `OUTPUT_KEEP` in `code/lane.ts`).
pub const TEST_OUTPUT: usize = 12_000;

/// A `tool.end` that may have opened a pull or merge request, as the page needs it to link one (`noteChatPull`): its command, the
/// end of its output and whether it ran. None for anything else. The check here is only a coarse one, so the outbox does not carry
/// every command of every turn; the page applies the exact rule (`opensPull`, the address, the chat's own branch and repository).
pub fn pull_candidate(e: &Value) -> Option<Value> {
    let text = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or_default();
    if text("event") != "tool.end" || e.get("ok") == Some(&Value::Bool(false)) || e.get("declined") == Some(&Value::Bool(true)) {
        return None;
    }
    let command = text("command");
    let words: Vec<&str> = command.split(|c: char| c.is_whitespace() || ";&|()".contains(c)).filter(|w| !w.is_empty()).collect();
    let opens = words.windows(3).any(|w| matches!(w, ["gh", "pr", "create"] | ["glab", "mr", "create"]));
    if !opens {
        return None;
    }
    let output = text("output");
    let start = output.len().saturating_sub(PULL_OUTPUT);
    let start = (start..=output.len()).find(|i| output.is_char_boundary(*i)).unwrap_or(output.len());
    Some(json!({ "event": "tool.end", "command": command, "output": &output[start..] }))
}

/// A `tool.end` that may have run the lane's tests, carried for `Kind::TestLines` (item 219a). Coarse check here so the outbox
/// does not hold every shell command; the page still applies `runsTests`, `ownRun`, masking and `readTestOutput` (`code/lane.ts`).
pub fn test_candidate(e: &Value) -> Option<Value> {
    let text = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or_default();
    if text("event") != "tool.end" || e.get("declined") == Some(&Value::Bool(true)) {
        return None;
    }
    let command = text("command");
    if command.is_empty() {
        return None;
    }
    let words: Vec<&str> = command
        .split(|c: char| c.is_whitespace() || ";&|()".contains(c))
        .filter(|w| !w.is_empty())
        .map(|w| w.rsplit('/').next().unwrap_or(w))
        .collect();
    let direct = words.iter().any(|w| {
        matches!(
            *w,
            "vitest" | "jest" | "pytest" | "mocha" | "ava" | "uvu" | "rspec" | "phpunit" | "playwright" | "cypress" | "ctest" | "gotestsum" | "unittest"
        )
    });
    let runner_with_test = words.iter().any(|w| {
        matches!(
            *w,
            "cargo" | "go" | "npm" | "pnpm" | "yarn" | "bun" | "deno" | "dotnet" | "mvn" | "gradle" | "swift" | "mix" | "flutter" | "zig" | "node" | "make" | "just" | "uv"
        )
    }) && words.iter().any(|w| matches!(*w, "test" | "nextest" | "--test" | "test:unit" | "test:e2e"));
    if !direct && !runner_with_test {
        return None;
    }
    let output = text("output");
    let start = output.len().saturating_sub(TEST_OUTPUT);
    let start = (start..=output.len()).find(|i| output.is_char_boundary(*i)).unwrap_or(output.len());
    let mut out = serde_json::Map::new();
    out.insert("event".into(), json!("tool.end"));
    out.insert("command".into(), json!(command));
    out.insert("output".into(), json!(&output[start..]));
    if let Some(ok) = e.get("ok").and_then(Value::as_bool) {
        out.insert("ok".into(), json!(ok));
    }
    let tool_id = text("tool_id");
    if !tool_id.is_empty() {
        out.insert("tool_id".into(), json!(tool_id));
    }
    Some(Value::Object(out))
}

/// Whether `e` marks a file change in the lane (`code/lane.ts` `changed`), so a test run recorded earlier in the same turn stays
/// marked stale if a file was edited after it.
pub fn is_lane_change(e: &Value) -> bool {
    match e.get("event").and_then(Value::as_str) {
        Some("tool.diff") => true,
        Some("tool.start") => e.get("name").and_then(Value::as_str) == Some("patch"),
        Some("subagent") => e.get("diff").and_then(Value::as_array).is_some_and(|a| !a.is_empty()),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn a_turns_end_keeps_its_rewind_point_before_it_raises_the_pages_work() {
        let outbox = Arc::new(Outbox::default());
        let order: Arc<Mutex<Vec<String>>> = Arc::default();
        let (o2, b2) = (order.clone(), outbox.clone());
        let te = TurnEnd::new(outbox.clone(), Some(Box::new(move |s: &str| {
            // when the Rewind point is kept, nothing of the turn is in the outbox yet
            o2.lock().unwrap().push(format!("rewind {s} {}", b2.holds(s, 3)));
        })));
        te.rewind("s1", false);
        let ids = te.ended("s1", 3, "done", &[], &[]);
        assert_eq!(*order.lock().unwrap(), ["rewind s1 false"]);
        assert_eq!(ids.len(), 4);
        let kinds: Vec<Kind> = outbox.take("main", "s1").iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Finished, Kind::AgentTitle, Kind::Branch, Kind::TitleRun]);
    }

    #[test]
    fn an_end_replayed_from_history_takes_no_rewind_point_but_still_raises_its_work_once() {
        let outbox = Arc::new(Outbox::default());
        let kept: Arc<Mutex<u32>> = Arc::default();
        let k2 = kept.clone();
        let te = TurnEnd::new(outbox.clone(), Some(Box::new(move |_: &str| *k2.lock().unwrap() += 1)));
        te.rewind("s1", true);
        let first = te.ended("s1", 3, "done", &[], &[]);
        assert_eq!(*kept.lock().unwrap(), 0, "the files now are not the files at that end");
        // the same end heard again changes nothing
        assert_eq!(te.ended("s1", 3, "done", &[], &[]), first);
        let taken = outbox.take("main", "s1");
        assert_eq!(taken.len(), 4, "the work is raised once");
        // the page finishes it all, then the very same end is replayed again: nothing is raised a second time
        let done: Vec<String> = taken.iter().map(|e| e.id.clone()).collect();
        outbox.done("main", &done);
        assert_eq!(te.ended("s1", 3, "done", &[], &[]), first);
        assert!(outbox.take("main", "s1").is_empty(), "finished work is not queued again");
    }

    #[test]
    fn a_turn_that_did_not_finish_runs_no_title() {
        let te = TurnEnd::new(Arc::new(Outbox::default()), None);
        te.ended("s1", 3, "interrupted", &[], &[]);
        let kinds: Vec<Kind> = te.outbox.take("main", "s1").iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Finished, Kind::AgentTitle, Kind::Branch]);
    }

    #[test]
    fn a_turn_that_ran_a_pull_request_command_raises_its_link_with_the_command_and_one_that_did_not_raises_none() {
        let te = TurnEnd::new(Arc::new(Outbox::default()), None);
        let pull = pull_candidate(&json!({"event": "tool.end", "command": "git push -u origin feat/x && gh pr create --fill", "output": "https://github.com/o/r/pull/7\n", "ok": true})).unwrap();
        let ids = te.ended("s1", 3, "done", &[pull.clone()], &[]);
        assert_eq!(ids.last().unwrap(), "s1:3:pull_link");
        let taken = te.outbox.take("main", "s1");
        let link = taken.iter().find(|e| e.kind == Kind::PullLink).unwrap();
        assert_eq!(link.class, super::super::outbox::Class::Reads, "linking records what is already so, so it may run again");
        assert_eq!(link.payload, Some(json!({"commands": [pull]})));
        te.ended("s1", 4, "done", &[], &[]);
        assert!(te.outbox.take("main", "s1").iter().all(|e| e.kind != Kind::PullLink));
    }

    #[test]
    fn a_turn_that_ran_tests_raises_test_lines_with_trailing_change_and_one_without_raises_none() {
        let te = TurnEnd::new(Arc::new(Outbox::default()), None);
        let run = test_candidate(&json!({"event": "tool.end", "command": "pnpm test", "output": "5 passed\n", "ok": true, "tool_id": "t1"})).unwrap();
        assert!(is_lane_change(&json!({"event": "tool.diff"})));
        assert!(is_lane_change(&json!({"event": "tool.start", "name": "patch"})));
        assert!(!is_lane_change(&json!({"event": "tool.start", "name": "terminal"})));
        let events = vec![run.clone(), json!({"event": "tool.diff"})];
        let ids = te.ended("s1", 3, "done", &[], &events);
        assert_eq!(ids.last().unwrap(), "s1:3:test_lines");
        let taken = te.outbox.take("main", "s1");
        let tl = taken.iter().find(|e| e.kind == Kind::TestLines).unwrap();
        assert_eq!(tl.class, super::super::outbox::Class::Reads);
        assert_eq!(tl.payload, Some(json!({"events": events})));
        te.ended("s1", 4, "done", &[], &[]);
        assert!(te.outbox.take("main", "s1").iter().all(|e| e.kind != Kind::TestLines));
    }

    #[test]
    fn test_candidate_picks_test_commands_and_truncates_output_at_char_boundary() {
        assert!(test_candidate(&json!({"event": "tool.end", "command": "pnpm exec vitest run", "output": "ok", "ok": true})).is_some());
        assert!(test_candidate(&json!({"event": "tool.end", "command": "cargo test --locked", "output": "ok", "ok": false})).is_some());
        assert!(test_candidate(&json!({"event": "tool.end", "command": "git status", "output": "clean", "ok": true})).is_none());
        assert!(test_candidate(&json!({"event": "tool.end", "command": "pnpm test", "output": "no", "declined": true})).is_none());
        let long = format!("{}3 passed", "é".repeat(TEST_OUTPUT));
        let got = test_candidate(&json!({"event": "tool.end", "command": "pytest", "output": long, "ok": true})).unwrap();
        let out = got["output"].as_str().unwrap();
        assert!(out.len() <= TEST_OUTPUT && out.ends_with("3 passed"));
    }

    #[test]
    fn only_a_command_that_may_open_a_request_and_ran_is_carried_with_the_end_of_its_output() {
        let end = |command: &str, extra: Value| {
            let mut e = json!({"event": "tool.end", "command": command, "output": "done"});
            if let (Some(o), Some(x)) = (e.as_object_mut(), extra.as_object()) {
                o.extend(x.clone());
            }
            pull_candidate(&e)
        };
        assert!(end("gh pr create --fill", json!({})).is_some());
        assert!(end("cd app;glab mr create -f", json!({})).is_some());
        assert!(end("(gh pr create)", json!({})).is_some());
        assert!(end("gh pr view 7", json!({})).is_none());
        assert!(end("echo gh pr", json!({})).is_none());
        assert!(end("gh pr create", json!({"ok": false})).is_none(), "a command that failed opened nothing");
        assert!(end("gh pr create", json!({"declined": true})).is_none(), "nor one the person declined");
        assert!(pull_candidate(&json!({"event": "tool.start", "command": "gh pr create"})).is_none());
        // a long output keeps its end, cut at a character's edge, where the address is
        let long = format!("{}https://github.com/o/r/pull/9", "é".repeat(PULL_OUTPUT));
        let got = end("gh pr create", json!({"output": long})).unwrap();
        let out = got["output"].as_str().unwrap();
        assert!(out.len() <= PULL_OUTPUT && out.ends_with("/pull/9"), "{}", out.len());
        assert_eq!(got.as_object().unwrap().len(), 3, "only what the page reads is carried");
    }
}
