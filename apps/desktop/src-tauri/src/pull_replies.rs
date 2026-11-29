//! Item 158. Only an exact, settled approval can claim an immutable write plan.
use std::{collections::HashMap, path::{Path, PathBuf}, sync::Mutex, time::Instant};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use crate::tasks::{self, Source};

const BODY_MAX: usize = 16 * 1024;
const RAW_MAX: u64 = 4 * 1024 * 1024;
const THREAD: &str = "query($id:ID!){node(id:$id){... on PullRequestReviewThread{id isResolved pullRequest{number repository{nameWithOwner}} comments(first:1){nodes{id}}}}}";
const REPLY: &str = "mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}}";
const RESOLVE: &str = "mutation($thread:ID!){resolveReviewThread(input:{threadId:$thread}){thread{id isResolved}}}";
const UNRESOLVE: &str = "mutation($thread:ID!){unresolveReviewThread(input:{threadId:$thread}){thread{id isResolved}}}";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Reply { thread: String, comment: String, body: String },
    Resolve { thread: String, comment: String },
    Unresolve { thread: String, comment: String },
    Lines { path: String, start: u32, line: u32, side: Side, body: String },
    Close,
    Reopen,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub enum Side { LEFT, RIGHT }
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Request { pub repo: String, pub number: u32, pub action: Action }
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Ask { pub id: String, pub request: Request, pub head: String }
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Done { pub outcome: String, pub error: String }
struct Entry { ask: Ask, exe: PathBuf, made: Instant, claimed: bool, consumed: bool }
#[derive(Default)]
pub struct Ledger { entries: Mutex<HashMap<String, Entry>>, cli: Option<PathBuf> }

fn node_id(id: &str) -> bool {
    (4..=200).contains(&id.len()) && id.as_bytes()[0].is_ascii_alphanumeric() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-=+".contains(&b))
}
fn words(body: &str) -> Result<String, String> {
    if body.trim().is_empty() || body.len() > BODY_MAX || body.chars().any(|c| c.is_control() && c != '\n' && c != '\t') { return Err("bad_words".into()); }
    let masked = tasks::mask_secrets(body);
    if masked.len() > BODY_MAX { return Err("bad_words".into()); }
    Ok(masked)
}
fn checked(mut r: Request) -> Result<Request, String> {
    crate::pull_review::request_number(r.number)?;
    if r.repo.trim() != r.repo { return Err("bad_repo".into()); }
    r.repo = tasks::check_repo(Source::Github, &r.repo)?;
    match &mut r.action {
        Action::Reply { thread, comment, body } => {
            if !node_id(thread) || !node_id(comment) { return Err("bad_id".into()); }
            *body = words(body)?;
        }
        Action::Resolve { thread, comment } | Action::Unresolve { thread, comment } => {
            if !node_id(thread) || !node_id(comment) { return Err("bad_id".into()); }
        }
        Action::Lines { path, start, line, body, .. } => {
            if path.is_empty() || path.len() > 2000 || path.starts_with('/') || path.contains('\\') || path.chars().any(char::is_control) || path.split('/').any(|s| s.is_empty() || s == "." || s == "..") || tasks::mask_secrets(path) != *path { return Err("bad_path".into()); }
            if *start == 0 || *start > *line || *line > i32::MAX as u32 { return Err("bad_lines".into()); }
            *body = words(body)?;
        }
        _ => {}
    }
    Ok(r)
}
fn api(endpoint: &str, method: &str) -> Vec<String> {
    ["api", endpoint, "--hostname", "github.com", "--method", method].map(str::to_string).to_vec()
}
fn field(a: &mut Vec<String>, flag: &str, key: &str, value: &str) { a.extend([flag.into(), format!("{key}={value}")]); }
fn graphql(query: &str) -> Vec<String> {
    let mut a = api("graphql", "POST");
    field(&mut a, "-f", "query", query);
    a
}
fn call(exe: &Path, argv: &[String]) -> Result<Value, String> {
    let r = tasks::run_capped(exe, argv, tasks::TIMEOUT, RAW_MAX + 1)?;
    if r.code != Some(0) { return Err(tasks::error_line(&r.err)); }
    if r.out.len() as u64 > RAW_MAX { return Err("review_too_large".into()); }
    let v: Value = serde_json::from_str(&r.out).map_err(|_| "review_unread")?;
    if let Some(errors) = v.get("errors").filter(|e| !e.as_array().is_some_and(Vec::is_empty)) {
        let code = if errors.as_array().is_some_and(|es| es.iter().any(|e| e["type"] == "NOT_FOUND")) { "thread_gone" }
            else if errors.as_array().is_some_and(|es| es.iter().any(|e| e["type"] == "FORBIDDEN")) { "not_permitted" }
            else { "review_unread" };
        return Err(code.into());
    }
    Ok(v)
}
fn pull(exe: &Path, r: &Request) -> Result<Value, String> {
    let v = call(exe, &api(&format!("repos/{}/pulls/{}", r.repo, r.number), "GET"))?;
    if v["number"].as_u64() != Some(r.number as u64) || !matches!(v["state"].as_str(), Some("open" | "closed")) || !v["merged"].is_boolean() { return Err("review_unread".into()); }
    if v["merged"] == true { return Err("merged".into()); }
    let expected = if matches!(r.action, Action::Reopen) { "closed" } else { "open" };
    if v["state"] != expected { return Err(if expected == "open" { "closed" } else { "already_open" }.into()); }
    Ok(v)
}
fn thread_check(exe: &Path, r: &Request) -> Result<(), String> {
    let (id, comment) = match &r.action {
        Action::Reply { thread, comment, .. } | Action::Resolve { thread, comment } | Action::Unresolve { thread, comment } => (thread, comment),
        _ => return Ok(()),
    };
    let mut a = graphql(THREAD);
    field(&mut a, "-f", "id", id);
    let v = call(exe, &a)?;
    let n = &v["data"]["node"];
    if n["id"] != *id || n["pullRequest"]["number"].as_u64() != Some(r.number as u64) || n["pullRequest"]["repository"]["nameWithOwner"].as_str().is_none_or(|s| !s.eq_ignore_ascii_case(&r.repo)) || n["comments"]["nodes"][0]["id"] != *comment || !n["isResolved"].is_boolean() { return Err("thread_gone".into()); }
    if matches!(r.action, Action::Resolve { .. }) && n["isResolved"] == true || matches!(r.action, Action::Unresolve { .. }) && n["isResolved"] == false { return Err("changed".into()); }
    Ok(())
}
fn write_argv(ask: &Ask) -> Vec<String> {
    let r = &ask.request;
    match &r.action {
        Action::Reply { thread, body, .. } => { let mut a = graphql(REPLY); field(&mut a, "-f", "thread", thread); field(&mut a, "-f", "body", body); a }
        Action::Resolve { thread, .. } | Action::Unresolve { thread, .. } => { let mut a = graphql(if matches!(r.action, Action::Resolve { .. }) { RESOLVE } else { UNRESOLVE }); field(&mut a, "-f", "thread", thread); a }
        Action::Lines { path, start, line, side, body } => {
            let mut a = api(&format!("repos/{}/pulls/{}/comments", r.repo, r.number), "POST");
            for (k, v) in [("body", body), ("path", path), ("commit_id", &ask.head)] { field(&mut a, "-f", k, v); }
            let side = if *side == Side::LEFT { "LEFT" } else { "RIGHT" };
            field(&mut a, "-F", "line", &line.to_string()); field(&mut a, "-f", "side", side);
            if start != line { field(&mut a, "-F", "start_line", &start.to_string()); field(&mut a, "-f", "start_side", side); }
            a
        }
        Action::Close | Action::Reopen => { let mut a = api(&format!("repos/{}/pulls/{}", r.repo, r.number), "PATCH"); field(&mut a, "-f", "state", if matches!(r.action, Action::Close) { "closed" } else { "open" }); a }
    }
}
// A zero exit alone cannot prove that a write succeeded: GraphQL may return a null mutation.
fn confirm_write(ask: &Ask, v: &Value) -> Result<(), String> {
    let good = match &ask.request.action {
        Action::Reply { .. } => v["data"]["addPullRequestReviewThreadReply"]["comment"]["id"].as_str().is_some_and(node_id),
        Action::Resolve { thread, .. } => v["data"]["resolveReviewThread"]["thread"]["id"] == *thread && v["data"]["resolveReviewThread"]["thread"]["isResolved"] == true,
        Action::Unresolve { thread, .. } => v["data"]["unresolveReviewThread"]["thread"]["id"] == *thread && v["data"]["unresolveReviewThread"]["thread"]["isResolved"] == false,
        Action::Lines { .. } => v["id"].as_u64().is_some_and(|n| n > 0),
        Action::Close => v["state"] == "closed",
        Action::Reopen => v["state"] == "open",
    };
    if good { Ok(()) } else { Err("review_unread".into()) }
}
impl Ledger {
    pub fn ask(&self, r: Request) -> Result<Ask, String> { self.ask_with(r, self.exe()?) }
    fn exe(&self) -> Result<PathBuf, String> { self.cli.clone().or_else(|| tasks::find("gh")).ok_or("not_installed".into()) }
    fn ask_with(&self, r: Request, exe: PathBuf) -> Result<Ask, String> {
        let r = checked(r)?;
        let p = pull(&exe, &r)?;
        thread_check(&exe, &r)?;
        let head = if matches!(r.action, Action::Lines { .. }) {
            p["head"]["sha"].as_str().filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit())).ok_or("review_unread")?.to_string()
        } else { String::new() };
        let ask = Ask { id: crate::review::new_id(), request: r, head };
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        // As item 75 does, keep pending work and discard terminal records first. IDs are never reused.
        if entries.len() >= 200 {
            entries.retain(|_, e| !e.claimed && e.made.elapsed() <= crate::review::ASK_LIFE);
            if entries.len() >= 200 { return Err("too_many_asks".into()); }
        }
        entries.insert(ask.id.clone(), Entry { ask: ask.clone(), exe, made: Instant::now(), claimed: false, consumed: false });
        Ok(ask)
    }
    pub fn withdraw(&self, id: &str) {
        if let Some(e) = self.entries.lock().unwrap_or_else(|e| e.into_inner()).get_mut(id) { e.claimed = true; }
    }
    pub fn settle(&self, approval: Value) -> Result<Done, String> {
        let id = approval["request"]["id"].as_str().ok_or("not_found")?;
        let (ask, exe) = {
            let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
            let e = entries.get_mut(id).ok_or("not_found")?;
            if e.claimed { return Err("already_decided".into()); }
            if e.made.elapsed() > crate::review::ASK_LIFE { return Err("expired".into()); }
            let d = &approval["decision"];
            let r = &approval["request"];
            if approval["status"] != "decided" || r["kind"] != "public_post" || r["revision"] != 1 || r["detail"] != json!(e.ask) || r["options"] != json!([{"id":"yes","label":"yes","effect":"approve"},{"id":"no","label":"no","effect":"decline"}]) || d["requestId"] != id || d["seenRevision"] != 1 || d["role"] != "owner" || d["decidedBy"] != "this-mac" || !matches!(d["optionId"].as_str(), Some("yes" | "no")) { return Err("approval_mismatch".into()); }
            e.claimed = true;
            if d["optionId"] == "no" { return Ok(Done { outcome: "declined".into(), error: String::new() }); }
            (e.ask.clone(), e.exe.clone())
        };
        let result: Result<(), String> = (|| {
            let p = pull(&exe, &ask.request)?;
            thread_check(&exe, &ask.request)?;
            if !ask.head.is_empty() && p["head"]["sha"] != ask.head { return Err("changed".into()); }
            let answer = call(&exe, &write_argv(&ask))?;
            confirm_write(&ask, &answer)?;
            Ok(())
        })();
        match result {
            Ok(()) => {
                self.entries.lock().unwrap_or_else(|e| e.into_inner()).get_mut(id).unwrap().consumed = true;
                Ok(Done { outcome: "done".into(), error: String::new() })
            }
            Err(error) => Ok(Done { outcome: "refused".into(), error: tasks::mask_secrets(&error) }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use crate::pulls::tests::{temp, stand_in};
    fn request(action: Action) -> Request { Request { repo: "o/r".into(), number: 12, action } }
    fn actions() -> Vec<Action> {
        vec![Action::Reply { thread: "PRRT_thread".into(), comment: "PRRC_comment".into(), body: "@file\n$(touch nope); ' \" exact words".into() }, Action::Resolve { thread: "PRRT_thread".into(), comment: "PRRC_comment".into() }, Action::Unresolve { thread: "PRRT_thread".into(), comment: "PRRC_comment".into() }, Action::Lines { path: "src/cart.ts".into(), start: 2, line: 5, side: Side::RIGHT, body: "Check these lines\nwhole words".into() }, Action::Close, Action::Reopen]
    }
    fn fixture(name: &str, action: &Action) -> (PathBuf, Ledger) {
        let d = temp(name);
        fs::write(d.join("pull.json"), json!({"number":12,"state":if matches!(action, Action::Reopen) {"closed"} else {"open"},"merged":false,"head":{"sha":"a".repeat(40)}}).to_string()).unwrap();
        fs::write(d.join("thread.json"), json!({"data":{"node":{"id":"PRRT_thread","isResolved":matches!(action, Action::Unresolve {..}),"pullRequest":{"number":12,"repository":{"nameWithOwner":"o/r"}},"comments":{"nodes":[{"id":"PRRC_comment"}]}}}}).to_string()).unwrap();
        let answer = match action {
            Action::Reply {..} => json!({"data":{"addPullRequestReviewThreadReply":{"comment":{"id":"PRRC_reply"}}}}),
            Action::Resolve {..} => json!({"data":{"resolveReviewThread":{"thread":{"id":"PRRT_thread","isResolved":true}}}}),
            Action::Unresolve {..} => json!({"data":{"unresolveReviewThread":{"thread":{"id":"PRRT_thread","isResolved":false}}}}),
            Action::Lines {..} => json!({"id":123}),
            Action::Close => json!({"state":"closed"}),
            Action::Reopen => json!({"state":"open"}),
        };
        fs::write(d.join("write.json"), answer.to_string()).unwrap();
        let gh = stand_in(&d, &format!(r#"
[ "$GH_PROMPT_DISABLED" = 1 ] && [ "$NO_COLOR" = 1 ] || exit 8
if read value; then exit 9; fi
printf '%s\0' "$@" >> '{dir}/argv'
printf '\0' >> '{dir}/argv'
case "$2" in
 graphql) case "$8" in query=query*) cat '{dir}/thread.json';; *) if [ -f '{dir}/refuse' ]; then printf 'permission denied' >&2; exit 1; fi; cat '{dir}/write.json';; esac;;
 *) if [ "$6" = GET ]; then cat '{dir}/pull.json'; else if [ -f '{dir}/refuse' ]; then printf 'permission denied' >&2; exit 1; fi; cat '{dir}/write.json'; fi;;
esac
"#, dir = d.display()));
        (d, Ledger { cli: Some(gh), ..Default::default() })
    }
    fn calls(d: &Path) -> Vec<Vec<String>> {
        let raw = fs::read(d.join("argv")).unwrap_or_default();
        let s = String::from_utf8(raw).unwrap();
        s.split("\0\0").filter(|s| !s.is_empty()).map(|s| s.split('\0').map(str::to_string).collect()).collect()
    }
    fn writes(d: &Path) -> Vec<Vec<String>> {
        calls(d).into_iter().filter(|a| a[5] != "GET" && !(a[1] == "graphql" && a[7].starts_with("query=query"))).collect()
    }
    fn approval(a: &Ask) -> Value {
        json!({"status":"decided","request":{"id":a.id,"kind":"public_post","revision":1,"detail":a,"options":[{"id":"yes","label":"yes","effect":"approve"},{"id":"no","label":"no","effect":"decline"}]},"decision":{"requestId":a.id,"optionId":"yes","seenRevision":1,"role":"owner","decidedBy":"this-mac","decidedAt":1}})
    }
    #[test]
    fn item158_each_action_sends_only_the_asked_argv_once() {
        for (i, action) in actions().into_iter().enumerate() {
            let (d, l) = fixture(&format!("158-argv-{i}"), &action);
            let ask = l.ask(request(action)).unwrap();
            assert!(writes(&d).is_empty());
            let p = approval(&ask);
            assert_eq!(l.settle(p.clone()).unwrap().outcome, "done");
            assert!(l.entries.lock().unwrap()[&ask.id].consumed);
            let string = |s: &[&str]| s.iter().map(|s| s.to_string()).collect::<Vec<_>>();
            let expected = match i {
                0 => string(&["api", "graphql", "--hostname", "github.com", "--method", "POST", "-f", &format!("query={REPLY}"), "-f", "thread=PRRT_thread", "-f", "body=@file\n$(touch nope); ' \" exact words"]),
                1 | 2 => string(&["api", "graphql", "--hostname", "github.com", "--method", "POST", "-f", &format!("query={}", if i == 1 { RESOLVE } else { UNRESOLVE }), "-f", "thread=PRRT_thread"]),
                3 => string(&["api", "repos/o/r/pulls/12/comments", "--hostname", "github.com", "--method", "POST", "-f", "body=Check these lines\nwhole words", "-f", "path=src/cart.ts", "-f", &format!("commit_id={}", "a".repeat(40)), "-F", "line=5", "-f", "side=RIGHT", "-F", "start_line=2", "-f", "start_side=RIGHT"]),
                _ => string(&["api", "repos/o/r/pulls/12", "--hostname", "github.com", "--method", "PATCH", "-f", if i == 4 { "state=closed" } else { "state=open" }]),
            };
            assert_eq!(writes(&d), vec![expected]);
            assert_eq!(l.settle(p), Err("already_decided".into()));
            assert_eq!(writes(&d).len(), 1, "consumption must stop replay");
            let a = &writes(&d)[0];
            assert_eq!(&a[..6], &api(if matches!(ask.request.action, Action::Reply {..} | Action::Resolve {..} | Action::Unresolve {..}) {"graphql"} else if matches!(ask.request.action, Action::Lines {..}) {"repos/o/r/pulls/12/comments"} else {"repos/o/r/pulls/12"}, if matches!(ask.request.action, Action::Close | Action::Reopen) {"PATCH"} else {"POST"}));
            if let Action::Reply {body,..} | Action::Lines {body,..} = &ask.request.action {
                assert!(a.windows(2).any(|p| p == ["-f", &format!("body={body}")]));
                assert!(a.iter().filter(|s| s.starts_with("query=")).all(|s| !s.contains(body)));
            }
            fs::remove_dir_all(d).unwrap();
        }
    }
    #[test]
    fn item158_exact_words_action_and_target_must_match_the_settled_approval() {
        let (d, l) = fixture("158-exact", &actions()[0]);
        let ask = l.ask(request(actions()[0].clone())).unwrap();
        let good = approval(&ask);
        for (path, value) in [
            (vec!["status"], json!("pending")), (vec!["decision","optionId"], json!("always")), (vec!["decision","role"], json!("helper")),
            (vec!["request","revision"], json!(2)), (vec!["decision","seenRevision"], json!(2)), (vec!["decision","requestId"], json!("other")),
            (vec!["request","detail","request","repo"], json!("other/repo")), (vec!["request","detail","request","number"], json!(13)),
            (vec!["request","detail","request","action","body"], json!("changed word")), (vec!["request","detail","request","action","kind"], json!("close")),
            (vec!["request","detail","request","action","thread"], json!("PRRT_other")), (vec!["request","detail","request","action","comment"], json!("PRRC_other")),
        ] {
            let mut p = good.clone(); let mut at = &mut p;
            for key in &path[..path.len()-1] { at = &mut at[*key]; }
            at[path[path.len()-1]] = value;
            assert_eq!(l.settle(p), Err("approval_mismatch".into()), "{path:?}");
        }
        assert_eq!(l.settle(json!({})), Err("not_found".into()));
        assert!(writes(&d).is_empty());
        assert!(!l.entries.lock().unwrap()[&ask.id].consumed);
        assert_eq!(l.settle(good).unwrap().outcome, "done");
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item158_numbers_ids_paths_and_lines_are_checked_before_any_call() {
        let (d, l) = fixture("158-validation", &Action::Close);
        for n in [0, 1_000_000_000, u32::MAX] { assert!(l.ask(Request { number:n, ..request(Action::Close) }).is_err()); }
        for n in [json!("12"), json!(-1), json!(1.5)] { assert!(serde_json::from_value::<Request>(json!({"repo":"o/r","number":n,"action":{"kind":"close"}})).is_err()); }
        for id in ["", "a", "--exec=x", "PRRT_x/y", "PRRT_x\n", "PRRT_$(x)"] {
            for action in [Action::Resolve {thread:id.into(),comment:"PRRC_ok".into()},Action::Reply {thread:"PRRT_ok".into(),comment:id.into(),body:"hello".into()}] { assert!(l.ask(request(action)).is_err()); }
        }
        for repo in ["o/r/x", "--x/r", "o/r?x", "o/r\n"] { assert!(l.ask(Request {repo:repo.into(), ..request(Action::Close)}).is_err()); }
        for path in ["../x", "/x", "a/../x", "a\\b", "", "a\nb"] { assert!(l.ask(request(Action::Lines {path:path.into(),start:1,line:2,side:Side::LEFT,body:"hi".into()})).is_err()); }
        for (start,line) in [(0,1),(2,1),(1,u32::MAX)] { assert!(l.ask(request(Action::Lines {path:"x".into(),start,line,side:Side::LEFT,body:"hi".into()})).is_err()); }
        assert!(calls(&d).is_empty());
        assert!(checked(Request {number:999_999_999,..request(Action::Close)}).is_ok());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item158_cancel_withdraw_expiry_and_refusals_consume_no_write() {
        for reason in ["no", "withdraw", "expired", "closed", "thread_gone", "permission"] {
            let (d,l) = fixture(&format!("158-{reason}"), &actions()[0]);
            let ask = l.ask(request(actions()[0].clone())).unwrap();
            let mut p = approval(&ask);
            match reason {
                "no" => p["decision"]["optionId"] = json!("no"),
                "withdraw" => l.withdraw(&ask.id),
                "expired" => l.entries.lock().unwrap().get_mut(&ask.id).unwrap().made = Instant::now() - crate::review::ASK_LIFE - std::time::Duration::from_secs(1),
                "closed" => { fs::write(d.join("pull.json"), r#"{"number":12,"state":"closed","merged":false}"#).unwrap(); }
                "thread_gone" => { fs::write(d.join("thread.json"), r#"{"data":{"node":null}}"#).unwrap(); }
                _ => { fs::write(d.join("refuse"), "").unwrap(); }
            }
            let result = l.settle(p.clone());
            assert!(!l.entries.lock().unwrap()[&ask.id].consumed, "{reason}");
            if matches!(reason,"withdraw"|"expired") { assert!(result.is_err()); } else { assert_eq!(result.unwrap().outcome, if reason == "no" {"declined"} else {"refused"}); }
            if reason != "permission" { assert!(writes(&d).is_empty()); }
            assert!(l.settle(p).is_err(), "a refusal cannot retry the write");
            fs::remove_dir_all(d).unwrap();
        }
    }
    #[test]
    fn item158_masked_words_are_whole_and_line_comments_pin_the_head() {
        let (d,l) = fixture("158-mask", &actions()[3]);
        let fake = format!("ghp_{}", "A".repeat(36));
        let ask = l.ask(request(Action::Lines {path:"x".into(),start:3,line:3,side:Side::LEFT,body:format!("before {fake}\nafter")})).unwrap();
        let Action::Lines {body,..} = &ask.request.action else {panic!()};
        assert!(!body.contains(&fake)); assert!(body.starts_with("before ") && body.ends_with("\nafter"));
        assert!(!write_argv(&ask).iter().any(|s| s.starts_with("start_line=")));
        fs::write(d.join("pull.json"), json!({"number":12,"state":"open","merged":false,"head":{"sha":"b".repeat(40)}}).to_string()).unwrap();
        assert_eq!(l.settle(approval(&ask)).unwrap(), Done {outcome:"refused".into(),error:"changed".into()});
        assert!(writes(&d).is_empty());
        assert!(words(&"x".repeat(BODY_MAX+1)).is_err());
        assert!(words(" \n").is_err());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item158_changed_words_alone_authorize_nothing() {
        let (d,l) = fixture("158-words-only", &actions()[0]);
        let ask = l.ask(request(actions()[0].clone())).unwrap();
        let mut changed = approval(&ask);
        changed["request"]["detail"]["request"]["action"]["body"] = json!("one changed word");
        assert_eq!(l.settle(changed), Err("approval_mismatch".into()));
        assert!(writes(&d).is_empty());
        assert!(!l.entries.lock().unwrap()[&ask.id].consumed);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item158_an_unreadable_success_is_not_consumed_as_done() {
        let (d,l) = fixture("158-unreadable", &Action::Close);
        let ask = l.ask(request(Action::Close)).unwrap();
        // Exit zero alone is insufficient proof that GitHub performed the requested action.
        fs::write(d.join("write.json"), r#"{"unread":true}"#).unwrap();
        assert_eq!(l.settle(approval(&ask)).unwrap().outcome, "refused");
        assert!(!l.entries.lock().unwrap()[&ask.id].consumed);
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn item158_two_concurrent_answers_claim_only_one_write() {
        let (d,l) = fixture("158-concurrent", &actions()[0]);
        let ask = l.ask(request(actions()[0].clone())).unwrap();
        let p = approval(&ask);
        std::thread::scope(|scope| {
            let first = scope.spawn(|| l.settle(p.clone()));
            let second = scope.spawn(|| l.settle(p.clone()));
            let results = [first.join().unwrap(), second.join().unwrap()];
            assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
            assert_eq!(results.iter().filter(|r| **r == Err("already_decided".into())).count(), 1);
        });
        assert_eq!(writes(&d).len(), 1);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item158_other_request_threads_and_changed_line_targets_cannot_be_written() {
        for (name, node) in [("wrong-request", json!({"id":"PRRT_thread","isResolved":false,"pullRequest":{"number":13,"repository":{"nameWithOwner":"o/r"}},"comments":{"nodes":[{"id":"PRRC_comment"}]}})), ("wrong-repository", json!({"id":"PRRT_thread","isResolved":false,"pullRequest":{"number":12,"repository":{"nameWithOwner":"other/repo"}},"comments":{"nodes":[{"id":"PRRC_comment"}]}}))] {
            let (d,l) = fixture(name, &actions()[0]);
            fs::write(d.join("thread.json"), json!({"data":{"node":node}}).to_string()).unwrap();
            assert_eq!(l.ask(request(actions()[0].clone())), Err("thread_gone".into()));
            assert!(writes(&d).is_empty());
            fs::remove_dir_all(d).unwrap();
        }
        let (d,l) = fixture("158-lines-target", &actions()[3]);
        let ask = l.ask(request(actions()[3].clone())).unwrap();
        for (key, value) in [("path",json!("other.ts")),("start",json!(1)),("line",json!(6)),("side",json!("LEFT"))] {
            let mut p = approval(&ask); p["request"]["detail"]["request"]["action"][key] = value;
            assert_eq!(l.settle(p), Err("approval_mismatch".into()));
        }
        assert!(writes(&d).is_empty());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item158_the_shell_exposes_no_unapproved_write_entry_point() {
        let lib = include_str!("lib.rs");
        let used: std::collections::BTreeSet<&str> = lib.match_indices("pull_replies::").map(|(i,_)| lib[i+14..].split(|c:char| !c.is_alphanumeric() && c != '_').next().unwrap_or("")).collect();
        assert_eq!(used.into_iter().collect::<Vec<_>>(), vec!["Ask", "Done", "Ledger", "Request"]);
        assert!(!lib.contains("write_argv("));
    }

}
