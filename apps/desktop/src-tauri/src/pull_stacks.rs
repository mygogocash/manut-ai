//! Item 159: bounded stack reads and one immutable, head-pinned merge plan per settled approval.
use std::{collections::{HashMap, HashSet}, path::{Path, PathBuf}, sync::Mutex, time::{Duration, Instant}};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use crate::tasks::{self, Source};

const RAW_MAX: u64 = 4 * 1024 * 1024;
const FIELDS: &str = "id number title url state isDraft isCrossRepository headRefName headRefOid baseRefName mergeable mergeStateStatus reviewDecision updatedAt isMergeQueueEnabled mergeQueueEntry{position state}";
const MERGE: &str = "mutation($id:ID!,$head:GitObjectID!,$method:PullRequestMergeMethod!){mergePullRequest(input:{pullRequestId:$id,expectedHeadOid:$head,mergeMethod:$method}){pullRequest{id number merged headRefOid}}}";
const QUEUE: &str = "mutation($id:ID!,$head:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$head}){mergeQueueEntry{pullRequest{id number headRefOid}}}}";
// GitHub moves a request onto the base of the one below it only once that branch is deleted, a moment after the merge, so a
// request above the first is read again a few times, two seconds apart, before it is refused as not moved.
const MOVE_TRIES: u32 = 8;
const MOVE_PAUSE: Duration = Duration::from_secs(2);
const QUEUE_METHOD: &str = "query($owner:String!,$name:String!,$branch:String!){repository(owner:$owner,name:$name){mergeQueue(branch:$branch){configuration{mergeMethod}}}}";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Request { pub repo: String, pub numbers: Vec<u32>, pub method: String }
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Layer { pub number: u32, pub node: String, pub head: String, pub branch: String, pub base: String, pub method: String, pub queue: bool }
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Ask { pub id: String, pub repo: String, pub layers: Vec<Layer> }
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Done { pub outcome: String, pub completed: Vec<u32>, pub stopped: Option<u32>, pub error: String }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot { pub nodes: Vec<Value>, pub default_branch: String, pub methods: Vec<String> }
struct Entry { ask: Ask, exe: PathBuf, made: Instant, claimed: bool }
#[derive(Default)]
pub struct Ledger { entries: Mutex<HashMap<String, Entry>>, cli: Option<PathBuf>, pause: Option<Duration> }
fn safe(s: &str) -> bool { !s.is_empty() && s.len() <= 1000 && !s.chars().any(char::is_control) && tasks::mask_secrets(s) == s }
fn sha(s: &str) -> bool { s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()) }
fn repo(r: &str) -> Result<String, String> {
    if r.trim() != r { return Err("bad_repo".into()); }
    tasks::check_repo(Source::Github, r)
}
fn graph(query: &str, r: &str) -> Vec<String> {
    let (owner, name) = r.split_once('/').unwrap();
    ["api", "graphql", "--hostname", "github.com", "--method", "POST", "-f", &format!("query={query}"), "-f", &format!("owner={owner}"), "-f", &format!("name={name}")].map(str::to_string).to_vec()
}
fn field(a: &mut Vec<String>, k: &str, v: &str) { a.extend(["-f".into(), format!("{k}={v}")]); }
fn call(exe: &Path, argv: &[String]) -> Result<Value, String> {
    let r = tasks::run_capped(exe, argv, tasks::TIMEOUT, RAW_MAX + 1)?;
    if r.code != Some(0) { return Err(tasks::error_line(&r.err)); }
    if r.out.len() as u64 > RAW_MAX { return Err("stack_too_large".into()); }
    let v: Value = serde_json::from_str(&r.out).map_err(|_| "stack_unread")?;
    if v.get("errors").is_some_and(|e| !e.as_array().is_some_and(Vec::is_empty)) { return Err("stack_unread".into()); }
    Ok(v)
}
fn valid_node(n: &Value) -> bool {
    n["number"].as_u64().is_some_and(|x| (1..=999_999_999).contains(&x)) &&
    ["id", "headRefName", "baseRefName"].iter().all(|k| n[k].as_str().is_some_and(safe)) &&
    n["headRefOid"].as_str().is_some_and(sha) && n["isDraft"].is_boolean() &&
    n["isCrossRepository"].is_boolean() && n["isMergeQueueEnabled"].is_boolean() &&
    matches!(n["state"].as_str(), Some("OPEN" | "MERGED" | "CLOSED")) &&
    matches!(n["mergeable"].as_str(), Some("MERGEABLE" | "CONFLICTING" | "UNKNOWN"))
}
fn read(exe: &Path, r: &str) -> Result<Snapshot, String> {
    let r = repo(r)?;
    let query = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){defaultBranchRef{name} mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed pullRequests(states:[OPEN],first:100){pageInfo{hasNextPage} nodes{FIELDS}}}}".replace("FIELDS", FIELDS);
    let answer = call(exe, &graph(&query, &r))?;
    let p = &answer["data"]["repository"];
    if p["pullRequests"]["pageInfo"]["hasNextPage"] != false { return Err("stack_incomplete".into()); }
    let nodes = p["pullRequests"]["nodes"].as_array().filter(|ns| ns.len() <= 100).ok_or("stack_unread")?;
    if !nodes.iter().all(valid_node) { return Err("stack_unread".into()); }
    let default_branch = p["defaultBranchRef"]["name"].as_str().filter(|s| safe(s)).ok_or("stack_unread")?.to_string();
    let mut methods = Vec::new();
    for (key, method) in [("mergeCommitAllowed", "merge"), ("squashMergeAllowed", "squash"), ("rebaseMergeAllowed", "rebase")] {
        if p[key].as_bool().ok_or("stack_unread")? { methods.push(method.to_string()); }
    }
    let nodes = nodes.iter().map(|n| {
        let mut n = n.clone();
        // Titles are display-only. Branches and IDs above must survive masking unchanged.
        for k in ["title", "url", "updatedAt", "mergeStateStatus", "reviewDecision"] {
            if let Some(s) = n[k].as_str() { n[k] = json!(tasks::mask_secrets(s)); }
        }
        n
    }).collect();
    Ok(Snapshot { nodes, default_branch, methods })
}
fn queue_method(exe: &Path, r: &str, base: &str) -> Result<String, String> {
    let mut a = graph(QUEUE_METHOD, r); field(&mut a, "branch", base);
    let v = call(exe, &a)?;
    let method = v["data"]["repository"]["mergeQueue"]["configuration"]["mergeMethod"].as_str().ok_or("queue_unread")?.to_lowercase();
    if !["merge", "squash", "rebase"].contains(&method.as_str()) { return Err("queue_unread".into()); }
    Ok(method)
}
fn make_layers(exe: &Path, r: &Request, snapshot: &Snapshot) -> Result<Vec<Layer>, String> {
    if !(2..=25).contains(&r.numbers.len()) || !snapshot.methods.contains(&r.method) { return Err("bad_stack".into()); }
    let mut seen = HashSet::new(); let mut branches = HashSet::new(); let mut layers = Vec::<Layer>::new();
    for number in &r.numbers {
        crate::pull_review::request_number(*number)?;
        if !seen.insert(*number) { return Err("bad_stack".into()); }
        let n = snapshot.nodes.iter().find(|n| n["number"] == *number).ok_or("changed")?;
        if n["state"] != "OPEN" || n["isCrossRepository"] != false || n["isDraft"] != false { return Err("bad_stack".into()); }
        let branch = n["headRefName"].as_str().unwrap().to_string(); let base = n["baseRefName"].as_str().unwrap().to_string();
        if !branches.insert(branch.clone()) || branch == base || branch == snapshot.default_branch { return Err("bad_stack".into()); }
        if layers.last().is_some_and(|prev| prev.branch != base) { return Err("bad_stack".into()); }
        let queue = n["isMergeQueueEnabled"] == true;
        let method = if queue { queue_method(exe, &r.repo, &base)? } else { r.method.clone() };
        if !snapshot.methods.contains(&method) { return Err("bad_method".into()); }
        layers.push(Layer { number: *number, node: n["id"].as_str().unwrap().into(), head: n["headRefOid"].as_str().unwrap().into(), branch, base, method, queue });
    }
    topology(&layers, snapshot)?;
    Ok(layers)
}
fn topology(layers: &[Layer], snapshot: &Snapshot) -> Result<(), String> {
    // Fresh descendants and split chains cannot silently turn a whole-stack ask into a prefix.
    for (i, layer) in layers.iter().enumerate() {
        if snapshot.nodes.iter().filter(|n| n["isCrossRepository"] == false && n["headRefName"] == layer.branch).count() != 1 { return Err("bad_stack".into()); }
        if i == 0 && snapshot.nodes.iter().any(|n| n["isCrossRepository"] == false && n["headRefName"] == layer.base) { return Err("bad_stack".into()); }
        let children: Vec<_> = snapshot.nodes.iter().filter(|n| n["isCrossRepository"] == false && n["baseRefName"] == layer.branch).collect();
        let expected = layers.get(i + 1).map(|l| l.number);
        if children.len() != usize::from(expected.is_some()) || children.first().is_some_and(|n| n["number"].as_u64() != expected.map(u64::from)) { return Err("stack_changed".into()); }
    }
    Ok(())
}
fn write_argv(ask: &Ask, layer: &Layer) -> Vec<String> {
    let mut a = graph(if layer.queue { QUEUE } else { MERGE }, &ask.repo);
    field(&mut a, "id", &layer.node); field(&mut a, "head", &layer.head);
    if !layer.queue { field(&mut a, "method", &layer.method.to_uppercase()); }
    a
}
fn same_head(n: &Value, layer: &Layer) -> bool { n["headRefOid"] == layer.head }
impl Ledger {
    fn exe(&self) -> Result<PathBuf, String> { self.cli.clone().or_else(|| tasks::find("gh")).ok_or("not_installed".into()) }
    pub fn read(&self, r: &str) -> Result<Snapshot, String> { read(&self.exe()?, r) }
    pub fn ask(&self, mut r: Request) -> Result<Ask, String> {
        r.repo = repo(&r.repo)?;
        for n in &r.numbers { crate::pull_review::request_number(*n)?; }
        if !(2..=25).contains(&r.numbers.len()) || !["merge", "squash", "rebase"].contains(&r.method.as_str()) { return Err("bad_stack".into()); }
        let exe = self.exe()?; let snap = read(&exe, &r.repo)?;
        let layers = make_layers(&exe, &r, &snap)?;
        let ask = Ask { id: crate::review::new_id(), repo: r.repo, layers };
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        if entries.len() >= 200 { entries.retain(|_, e| !e.claimed && e.made.elapsed() <= crate::review::ASK_LIFE); }
        if entries.len() >= 200 { return Err("too_many_asks".into()); }
        entries.insert(ask.id.clone(), Entry { ask: ask.clone(), exe, made: Instant::now(), claimed: false });
        Ok(ask)
    }
    pub fn withdraw(&self, id: &str) { if let Some(e) = self.entries.lock().unwrap_or_else(|e| e.into_inner()).get_mut(id) { e.claimed = true; } }
    pub fn settle(&self, approval: Value) -> Result<Done, String> {
        let id = approval["request"]["id"].as_str().ok_or("not_found")?;
        let (ask, exe) = {
            let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
            let e = entries.get_mut(id).ok_or("not_found")?;
            if e.claimed { return Err("already_decided".into()); }
            if e.made.elapsed() > crate::review::ASK_LIFE { return Err("expired".into()); }
            let d = &approval["decision"]; let r = &approval["request"];
            if approval["status"] != "decided" || r["kind"] != "public_post" || r["revision"] != 1 || r["detail"] != json!(e.ask) || r["options"] != json!([{"id":"yes","label":"yes","effect":"approve"},{"id":"no","label":"no","effect":"decline"}]) || d["requestId"] != id || d["seenRevision"] != 1 || d["role"] != "owner" || d["decidedBy"] != "this-mac" || !matches!(d["optionId"].as_str(), Some("yes" | "no")) { return Err("approval_mismatch".into()); }
            e.claimed = true;
            if d["optionId"] == "no" { return Ok(Done { outcome: "declined".into(), completed: vec![], stopped: None, error: String::new() }); }
            (e.ask.clone(), e.exe.clone())
        };
        let mut done = Done { outcome: "done".into(), completed: vec![], stopped: None, error: String::new() };
        // Validate every approved head before the first write, including layers above a failing one.
        let preflight = (|| -> Result<(), (u32, String)> {
            let snap = read(&exe, &ask.repo).map_err(|e| (ask.layers[0].number, e))?;
            topology(&ask.layers, &snap).map_err(|e| (ask.layers[0].number, e))?;
            for layer in &ask.layers {
                let n = snap.nodes.iter().find(|n| n["number"] == layer.number).ok_or((layer.number, "changed".into()))?;
                if n["state"] != "OPEN" || !same_head(n, layer) || n["headRefName"] != layer.branch || n["baseRefName"] != layer.base || n["id"] != layer.node || n["isCrossRepository"] != false || n["isDraft"] != false || n["isMergeQueueEnabled"] != layer.queue || !snap.methods.contains(&layer.method) { return Err((layer.number, "changed".into())); }
                if layer.queue && queue_method(&exe, &ask.repo, &layer.base).map_err(|e| (layer.number, e))? != layer.method { return Err((layer.number, "changed".into())); }
            }
            Ok(())
        })();
        if let Err((n, e)) = preflight { return Ok(Done { outcome: "refused".into(), completed: vec![], stopped: Some(n), error: tasks::mask_secrets(&e) }); }
        // Every request above the first lands on the first one's base, the trunk. GitHub moves a request onto the base of the one
        // below it only once that branch is deleted, so a request still on its old base is waited for a little and then refused:
        // merged there it would sit on a branch that has already merged and never reach the trunk. This app never moves a base.
        let trunk = ask.layers[0].base.clone();
        for (i, layer) in ask.layers.iter().enumerate() {
            let want = if i == 0 { &layer.base } else { &trunk };
            let result = (|| -> Result<(), String> {
                let mut waited = 0;
                let snap = loop {
                    let snap = read(&exe, &ask.repo)?;
                    let n = snap.nodes.iter().find(|n| n["number"] == layer.number).ok_or("changed")?;
                    // Only the old base is worth waiting for; any other base is a change nobody approved.
                    if i == 0 || n["baseRefName"] == *want || n["baseRefName"] != layer.base { break snap; }
                    waited += 1;
                    if waited == MOVE_TRIES { return Err("not_moved".into()); }
                    std::thread::sleep(self.pause.unwrap_or(MOVE_PAUSE));
                };
                let n = snap.nodes.iter().find(|n| n["number"] == layer.number).ok_or("changed")?;
                if n["state"] != "OPEN" || !same_head(n, layer) || n["baseRefName"] != *want || n["headRefName"] != layer.branch || n["id"] != layer.node || n["isDraft"] != false || n["isCrossRepository"] != false || n["isMergeQueueEnabled"] != layer.queue || !snap.methods.contains(&layer.method) { return Err("changed".into()); }
                if layer.queue && queue_method(&exe, &ask.repo, want)? != layer.method { return Err("changed".into()); }
                let answer = call(&exe, &write_argv(&ask, layer))?;
                let p = if layer.queue { &answer["data"]["enqueuePullRequest"]["mergeQueueEntry"]["pullRequest"] } else { &answer["data"]["mergePullRequest"]["pullRequest"] };
                if p["id"] != layer.node || p["number"] != layer.number || p["headRefOid"] != layer.head || (!layer.queue && p["merged"] != true) { return Err("stack_unread".into()); }
                Ok(())
            })();
            if let Err(e) = result { done.outcome = "refused".into(); done.stopped = Some(layer.number); done.error = tasks::mask_secrets(&e); break; }
            done.completed.push(layer.number);
            if layer.queue { done.outcome = "queued".into(); done.stopped = Some(layer.number); break; }
        }
        Ok(done)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use crate::pulls::tests::{temp, stand_in};
    fn node(n: u32) -> Value {
        json!({"id":format!("PR_{n}"),"number":n,"title":format!("Request {n}"),"url":"","state":"OPEN","isDraft":false,"isCrossRepository":false,"headRefName":format!("b{n}"),"baseRefName":if n==1 {"main".into()} else {format!("b{}",n-1)},"headRefOid":format!("{n:040x}"),"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"APPROVED","updatedAt":"2026-11-29T00:00:00Z","isMergeQueueEnabled":false,"mergeQueueEntry":null})
    }
    fn snapshot(nodes: Vec<Value>) -> Value {
        json!({"data":{"repository":{"defaultBranchRef":{"name":"main"},"mergeCommitAllowed":true,"squashMergeAllowed":true,"rebaseMergeAllowed":false,"pullRequests":{"pageInfo":{"hasNextPage":false},"nodes":nodes}}}})
    }
    /// The open requests once `n` has merged and GitHub, having deleted its branch, has moved the next one onto main.
    fn after(n: u32) -> Value {
        let mut nodes: Vec<Value> = ((n + 1)..=3).map(node).collect();
        nodes[0]["baseRefName"] = json!("main");
        snapshot(nodes)
    }
    fn request() -> Request { Request { repo: "o/r".into(), numbers: vec![1,2,3], method: "squash".into() } }
    fn fixture(name: &str) -> (PathBuf, Ledger) {
        let d = temp(name); fs::write(d.join("snapshot"), snapshot(vec![node(1),node(2),node(3)]).to_string()).unwrap();
        for n in [1, 2] { fs::write(d.join(format!("after-{n}")), after(n).to_string()).unwrap(); }
        let gh = stand_in(&d, &format!(r#"
[ "$GH_PROMPT_DISABLED" = 1 ] && [ "$NO_COLOR" = 1 ] || exit 8
if read value; then exit 9; fi
printf '%s\0' "$@" >> '{dir}/argv'
printf '\0' >> '{dir}/argv'
case "$8" in
 query=query*mergeQueue\(*) printf '%s' '{{"data":{{"repository":{{"mergeQueue":{{"configuration":{{"mergeMethod":"SQUASH"}}}}}}}}}}';;
 query=query*)
 if [ -f '{dir}/pending' ]; then w=$(cat '{dir}/wait'); if [ "$w" -le 0 ]; then mv '{dir}/pending' '{dir}/snapshot'; else echo $((w-1)) > '{dir}/wait'; fi; fi
 cat '{dir}/snapshot';;
 *)
 id=''; head=''
 for arg in "$@"; do case "$arg" in id=*) id=${{arg#id=}};; head=*) head=${{arg#head=}};; esac; done
 number=${{id#PR_}}
 printf '%s\n' "$number" >> '{dir}/writes'
 if [ -f '{dir}/fail-'"$number" ]; then printf 'permission denied' >&2; exit 1; fi
 if [ -f '{dir}/malformed' ]; then printf '{{}}'; exit 0; fi
 if [ -f '{dir}/after-'"$number" ]; then cp '{dir}/after-'"$number" '{dir}/pending'; cat '{dir}/delay' > '{dir}/wait' 2>/dev/null || echo 0 > '{dir}/wait'; fi
 case "$8" in
 *enqueuePullRequest*) printf '{{"data":{{"enqueuePullRequest":{{"mergeQueueEntry":{{"pullRequest":{{"id":"%s","number":%s,"headRefOid":"%s"}}}}}}}}}}' "$id" "$number" "$head";;
 *) printf '{{"data":{{"mergePullRequest":{{"pullRequest":{{"id":"%s","number":%s,"headRefOid":"%s","merged":true}}}}}}}}' "$id" "$number" "$head";;
 esac;;
esac
"#,dir=d.display()));
        (d, Ledger { cli: Some(gh), pause: Some(Duration::ZERO), ..Default::default() })
    }
    fn approval(a: &Ask) -> Value {
        json!({"status":"decided","request":{"id":a.id,"kind":"public_post","revision":1,"detail":a,"options":[{"id":"yes","label":"yes","effect":"approve"},{"id":"no","label":"no","effect":"decline"}]},"decision":{"requestId":a.id,"optionId":"yes","seenRevision":1,"role":"owner","decidedBy":"this-mac"}})
    }
    fn writes(d: &Path) -> Vec<u32> { fs::read_to_string(d.join("writes")).unwrap_or_default().lines().map(|s| s.parse().unwrap()).collect() }
    fn calls(d: &Path) -> Vec<Vec<String>> {
        fs::read_to_string(d.join("argv")).unwrap().split("\0\0").filter(|s| !s.is_empty()).map(|s| s.split('\0').map(str::to_string).collect::<Vec<_>>()).collect()
    }
    fn write_calls(d: &Path) -> Vec<Vec<String>> { calls(d).into_iter().filter(|a| a[7].starts_with("query=mutation")).collect() }
    /// How many times the open requests were read.
    fn reads(d: &Path) -> usize { calls(d).iter().filter(|a| a[7].contains("pullRequests(states")).count() }
    #[test]
    fn item159_merges_bottom_first_once_with_exact_head_pinned_argv() {
        let (d,l) = fixture("159-once"); let a=l.ask(request()).unwrap();
        assert!(writes(&d).is_empty());
        assert_eq!(l.settle(approval(&a)).unwrap().completed, vec![1,2,3]);
        assert_eq!(writes(&d), vec![1,2,3]);
        for (argv, layer) in write_calls(&d).iter().zip(&a.layers) {
            let mut expected = graph(MERGE, "o/r"); field(&mut expected, "id", &layer.node); field(&mut expected, "head", &layer.head); field(&mut expected, "method", "SQUASH");
            assert_eq!(argv, &expected);
            assert!(argv[7].contains("expectedHeadOid:$head"), "the mutation itself must pin the head");
            assert!(argv.iter().any(|a| a == &format!("head={}", layer.head)), "every write pins the approved head");
        }
        assert_eq!(l.settle(approval(&a)), Err("already_decided".into()));
        assert_eq!(writes(&d), vec![1,2,3], "settle once must prevent another merge"); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_changed_upper_head_merges_nothing() {
        let (d,l) = fixture("159-head"); let a=l.ask(request()).unwrap();
        let mut changed=node(3); changed["headRefOid"]=json!("f".repeat(40));
        fs::write(d.join("snapshot"),snapshot(vec![node(1),node(2),changed]).to_string()).unwrap();
        let done=l.settle(approval(&a)).unwrap();
        assert_eq!(done.outcome,"refused"); assert_eq!(done.stopped,Some(3));
        assert!(writes(&d).is_empty(), "a changed upper head must merge nothing");
        assert_eq!(l.settle(approval(&a)),Err("already_decided".into())); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_stops_at_first_failure_and_never_retries() {
        let (d,l)=fixture("159-fail"); let a=l.ask(request()).unwrap(); fs::write(d.join("fail-2"),"").unwrap();
        let done=l.settle(approval(&a)).unwrap(); assert_eq!(done.completed,vec![1]); assert_eq!(done.stopped,Some(2)); assert_eq!(writes(&d),vec![1,2]);
        assert_eq!(l.settle(approval(&a)),Err("already_decided".into())); assert_eq!(writes(&d),vec![1,2]); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_queue_is_an_exact_enqueue_and_stops_dependent_layers() {
        let (d,l)=fixture("159-queue"); let mut first=node(1); first["isMergeQueueEnabled"]=json!(true);
        fs::write(d.join("snapshot"),snapshot(vec![first,node(2),node(3)]).to_string()).unwrap();
        let a=l.ask(request()).unwrap(); assert!(a.layers[0].queue); assert_eq!(a.layers[0].method,"squash");
        let done=l.settle(approval(&a)).unwrap(); assert_eq!(done.outcome,"queued"); assert_eq!(done.completed,vec![1]); assert_eq!(writes(&d),vec![1]);
        let mut expected=graph(QUEUE,"o/r"); field(&mut expected,"id","PR_1"); field(&mut expected,"head",&format!("{:040x}",1));
        let sent=write_calls(&d); assert_eq!(sent,vec![expected]);
        // the expected argv is built from the same constant, so the document itself is checked for the pin too
        assert!(sent[0][7].contains("expectedHeadOid:$head"), "the enqueue itself must pin the head");
        assert!(sent[0].contains(&format!("head={:040x}",1)), "the enqueue sends the approved head"); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_exact_plan_decline_withdraw_expiry_and_concurrency() {
        let (d,l)=fixture("159-contract"); let a=l.ask(request()).unwrap();
        for path in ["repo", "method", "head", "base", "number", "queue"] {
            let mut p=approval(&a);
            if path=="repo" {p["request"]["detail"][path]=json!("other/repo");} else {p["request"]["detail"]["layers"][0][path]=json!("changed");}
            assert_eq!(l.settle(p),Err("approval_mismatch".into()));
        }
        let mut p=approval(&a); p["decision"]["optionId"]=json!("no"); assert_eq!(l.settle(p).unwrap().outcome,"declined"); assert!(writes(&d).is_empty());
        let a=l.ask(request()).unwrap(); l.withdraw(&a.id); assert_eq!(l.settle(approval(&a)),Err("already_decided".into()));
        let a=l.ask(request()).unwrap(); l.entries.lock().unwrap().get_mut(&a.id).unwrap().made=Instant::now()-crate::review::ASK_LIFE-std::time::Duration::from_secs(1);
        assert_eq!(l.settle(approval(&a)),Err("expired".into()));
        let a=l.ask(request()).unwrap(); std::thread::scope(|s| { let one=s.spawn(|| l.settle(approval(&a))); let two=s.spawn(|| l.settle(approval(&a))); let results=[one.join().unwrap(),two.join().unwrap()]; assert_eq!(results.iter().filter(|r| r.is_ok()).count(),1); });
        assert_eq!(writes(&d),vec![1,2,3]); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_rejects_partial_forks_cycles_bad_methods_and_untyped_numbers() {
        let (d,l)=fixture("159-input");
        for r in [Request{repo:"--x/r".into(),..request()},Request{numbers:vec![0,2],..request()},Request{numbers:vec![1,1_000_000_000],..request()},Request{numbers:vec![1,1],..request()},Request{numbers:vec![2,3],..request()},Request{numbers:vec![1,2],..request()},Request{numbers:vec![3,2,1],..request()},Request{method:"rebase".into(),..request()}] { assert!(l.ask(r).is_err()); }
        assert!(serde_json::from_value::<Request>(json!({"repo":"o/r","numbers":["1",2],"method":"merge"})).is_err());
        let mut v=snapshot(vec![node(1),node(2),node(3)]); v["data"]["repository"]["pullRequests"]["pageInfo"]["hasNextPage"]=json!(true);
        fs::write(d.join("snapshot"),v.to_string()).unwrap(); assert!(l.ask(request()).is_err()); assert!(writes(&d).is_empty()); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_each_request_above_the_first_merges_onto_the_trunk_once_github_has_moved_it() {
        // GitHub is slow: it shows each next request on its old base for two more reads before it moves it onto main.
        let (d,l)=fixture("159-slow"); fs::write(d.join("delay"),"2").unwrap(); let a=l.ask(request()).unwrap();
        let done=l.settle(approval(&a)).unwrap();
        assert_eq!((done.outcome.as_str(), done.completed, done.stopped), ("done", vec![1,2,3], None));
        assert_eq!(writes(&d),vec![1,2,3]);
        // one read when the ask was made, one before the first write, one before each write, and two more for each request
        // above the first that GitHub had not moved yet
        assert_eq!(reads(&d), 1 + 1 + 3 + 2 * 2); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_never_merges_a_request_onto_the_old_base_github_did_not_move() {
        let (d,l)=fixture("159-unmoved"); fs::remove_file(d.join("after-1")).unwrap(); let a=l.ask(request()).unwrap();
        let done=l.settle(approval(&a)).unwrap();
        assert_eq!((done.outcome.as_str(), done.completed, done.stopped, done.error.as_str()), ("refused", vec![1], Some(2), "not_moved"));
        assert_eq!(writes(&d),vec![1], "request 2 must never merge onto b1, which has already merged");
        // the wait is bounded: one read when the ask was made, one before the first write, one before request 1's write and
        // MOVE_TRIES for the request that did not move
        assert_eq!(reads(&d), 3 + MOVE_TRIES as usize);
        assert_eq!(l.settle(approval(&a)),Err("already_decided".into())); assert_eq!(writes(&d),vec![1]); fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn item159_a_request_that_changes_after_the_first_merge_stops_there() {
        for mode in ["head","base","closed"] {
            let (d,l)=fixture(&format!("159-after-{mode}")); let a=l.ask(request()).unwrap();
            let mut v=after(1);
            match mode {
                "head" => v["data"]["repository"]["pullRequests"]["nodes"][0]["headRefOid"]=json!("f".repeat(40)),
                "base" => v["data"]["repository"]["pullRequests"]["nodes"][0]["baseRefName"]=json!("elsewhere"),
                _ => { v["data"]["repository"]["pullRequests"]["nodes"].as_array_mut().unwrap().remove(0); }
            }
            fs::write(d.join("after-1"),v.to_string()).unwrap();
            let done=l.settle(approval(&a)).unwrap();
            assert_eq!((done.outcome.as_str(), done.completed, done.stopped, done.error.as_str()), ("refused", vec![1], Some(2), "changed"), "{mode}");
            assert_eq!(writes(&d),vec![1], "{mode}: nothing above the first may merge");
            // a base nobody approved is not waited for: the ask's read, the first write's two, and one for request 2
            if mode=="base" { assert_eq!(reads(&d),4); }
            fs::remove_dir_all(d).unwrap();
        }
    }
    #[test]
    fn item159_changed_base_queue_method_or_unread_success_stops() {
        for mode in ["base","queue","method","malformed","draft","fork"] {
            let (d,l)=fixture(&format!("159-state-{mode}")); let a=l.ask(request()).unwrap(); let mut v=snapshot(vec![node(1),node(2),node(3)]);
            match mode {"base"=>v["data"]["repository"]["pullRequests"]["nodes"][1]["baseRefName"]=json!("elsewhere"),"queue"=>v["data"]["repository"]["pullRequests"]["nodes"][0]["isMergeQueueEnabled"]=json!(true),"method"=>v["data"]["repository"]["squashMergeAllowed"]=json!(false),"draft"=>v["data"]["repository"]["pullRequests"]["nodes"][2]["isDraft"]=json!(true),"fork"=>v["data"]["repository"]["pullRequests"]["nodes"][2]["isCrossRepository"]=json!(true),_=>{fs::write(d.join("malformed"),"").unwrap();}}
            fs::write(d.join("snapshot"),v.to_string()).unwrap(); let done=l.settle(approval(&a)).unwrap(); assert_eq!(done.outcome,"refused"); assert!(done.completed.is_empty()); assert_eq!(writes(&d).len(),if mode=="malformed"{1}else{0}); fs::remove_dir_all(d).unwrap();
        }
    }
}
