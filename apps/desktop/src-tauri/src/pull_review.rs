//! Item 151's read-only GitHub review. No request text is ever a command or a mutation.
//! The fixed GraphQL query reads thread resolution (REST review comments do not carry it), replies,
//! conversation comments and review summaries. Each connection is bounded and says when it has more.
use std::path::Path;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use crate::lane_diff::LaneFile;
use crate::tasks::{self, Source};

const RAW_MAX: usize = 4 * 1024 * 1024;
const FILE_MAX: usize = 256 * 1024;
const TOTAL_MAX: usize = 1024 * 1024;
const FILES_MAX: usize = 100;
const THREADS_MAX: usize = 100;
const COMMENTS_MAX: usize = 50;
const BODY_MAX: usize = 16 * 1024;

// This is a read query even though GraphQL transports queries over HTTP POST. No query comes from the page.
const QUERY: &str = r#"query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
reviewThreads(first:100){pageInfo{hasNextPage} nodes{id isResolved path line originalLine comments(first:50){pageInfo{hasNextPage} nodes{id author{login} body url createdAt}}}}
comments(first:50){pageInfo{hasNextPage} nodes{id author{login} body url createdAt}}
reviews(first:50){pageInfo{hasNextPage} nodes{id author{login} body url createdAt state}}
}}}"#;

#[derive(Deserialize)]
pub struct Request {
    pub repo: String,
    pub number: u32,
}

pub(crate) fn request_number(number: u32) -> Result<(), String> {
    if !(1..=999_999_999).contains(&number) { return Err("bad_request".into()); }
    Ok(())
}

pub fn diff_argv(r: &Request) -> Result<Vec<String>, String> {
    request_number(r.number)?;
    let repo = tasks::check_repo(Source::Github, &r.repo)?;
    Ok(vec!["pr".into(), "diff".into(), r.number.to_string(), "--repo".into(), repo, "--color=never".into()])
}

pub fn comments_argv(r: &Request) -> Result<Vec<String>, String> {
    request_number(r.number)?;
    let repo = tasks::check_repo(Source::Github, &r.repo)?;
    let (owner, name) = repo.split_once('/').ok_or("bad_repo")?;
    Ok(vec!["api".into(), "graphql".into(), "--method".into(), "POST".into(), "-f".into(), format!("query={QUERY}"), "-f".into(), format!("owner={owner}"), "-f".into(), format!("name={name}"), "-F".into(), format!("number={}", r.number)])
}

fn answer(exe: &Path, argv: &[String]) -> Result<String, String> {
    let ran = tasks::run_capped(exe, argv, tasks::TIMEOUT, (RAW_MAX + 1) as u64)?;
    // Never mask a truncated field: a cut credential could cease to match the shared masker.
    if ran.out.len() > RAW_MAX { return Err("review_too_large".into()); }
    if ran.code != Some(0) { return Err(tasks::error_line(&ran.err)); }
    Ok(ran.out)
}

pub fn diff(r: Request) -> Result<Diff, String> {
    let argv = diff_argv(&r)?;
    let exe = tasks::find("gh").ok_or("gh is not installed")?;
    read_diff(&exe, &argv)
}

fn read_diff(exe: &Path, argv: &[String]) -> Result<Diff, String> {
    match answer(exe, argv) {
        Ok(out) => Ok(parse_diff(&out)),
        Err(e) if e == "review_too_large" => Ok(Diff { too_large: true, ..Default::default() }),
        Err(e) => Err(e),
    }
}

pub fn comments(r: Request) -> Result<Comments, String> {
    let argv = comments_argv(&r)?;
    let exe = tasks::find("gh").ok_or("gh is not installed")?;
    parse_comments(&answer(&exe, &argv)?)
}

#[derive(Default, Serialize, Debug)]
pub struct Diff {
    pub files: Vec<LaneFile>,
    pub more_files: usize,
    pub too_large: bool,
}

// git quotes non-ASCII path bytes as octal, not JSON's Unicode escapes. Decode only this display
// identifier; it is never read from disk or passed to another command.
fn path_word(t: &str) -> String {
    if !t.starts_with('"') { return t.to_string(); }
    let mut bytes = Vec::new();
    let mut it = t.as_bytes()[1..].iter().copied().peekable();
    while let Some(b) = it.next() {
        if b == b'"' { break; }
        if b != b'\\' { bytes.push(b); continue; }
        let Some(b) = it.next() else { break };
        if (b'0'..=b'7').contains(&b) {
            let mut n = (b - b'0') as u16;
            for _ in 0..2 {
                if !it.peek().is_some_and(|b| (b'0'..=b'7').contains(b)) { break; }
                n = n * 8 + (it.next().unwrap() - b'0') as u16;
            }
            bytes.push(n as u8);
        } else { bytes.push(match b { b't' => b'\t', b'n' => b'\n', b'r' => b'\r', _ => b }); }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn header_path(header: &str) -> String {
    let rest = header.strip_prefix("diff --git ").unwrap_or("");
    let second = if rest.starts_with('"') {
        let mut escaped = false;
        let end = rest.char_indices().skip(1).find_map(|(i, c)| {
            if escaped { escaped = false; return None; }
            if c == '\\' { escaped = true; return None; }
            (c == '"').then_some(i + 1)
        }).unwrap_or(rest.len());
        rest[end..].trim_start()
    } else {
        // Spaces need no git quoting. A literal " b/" in the filename is not the header separator.
        rest.match_indices(" b/").find_map(|(i, _)| {
            let left = rest[..i].strip_prefix("a/")?;
            let right = &rest[i + 3..];
            (left == right).then_some(&rest[i + 1..])
        }).unwrap_or_else(|| rest.find(" b/").map(|i| &rest[i + 1..]).unwrap_or(""))
    };
    let word = path_word(second);
    word.strip_prefix("b/").unwrap_or(&word).to_string()
}

pub fn parse_diff(out: &str) -> Diff {
    let mut result = Diff::default();
    if out.len() > RAW_MAX { result.too_large = true; return result; }
    let mut starts: Vec<usize> = out.match_indices("diff --git ").filter(|(i, _)| *i == 0 || out.as_bytes()[i - 1] == b'\n').map(|(i, _)| i).collect();
    starts.push(out.len());
    let mut total = 0;
    for pair in starts.windows(2) {
        let patch = &out[pair[0]..pair[1]];
        if result.files.len() >= FILES_MAX { result.more_files += 1; continue; }
        let mut path = header_path(patch.lines().next().unwrap_or(""));
        let mut from = None;
        let mut state = "changed";
        let mut binary = false;
        for line in patch.lines().take_while(|line| !line.starts_with("@@")) {
            if line.starts_with("new file mode ") { state = "new"; }
            if line.starts_with("deleted file mode ") { state = "deleted"; }
            if let Some(p) = line.strip_prefix("rename from ") { from = Some(path_word(p)); state = "renamed"; }
            if let Some(p) = line.strip_prefix("rename to ") { path = path_word(p); }
            if let Some(p) = line.strip_prefix("--- ") {
                if state == "deleted" { let p = path_word(p); path = p.strip_prefix("a/").unwrap_or(&p).to_string(); }
            }
            if let Some(p) = line.strip_prefix("+++ ") {
                if p != "/dev/null" { let p = path_word(p); path = p.strip_prefix("b/").unwrap_or(&p).to_string(); }
            }
            if line.starts_with("Binary files ") || line == "GIT binary patch" { binary = true; }
        }
        let note = if binary { Some("binary") } else if patch.len() > FILE_MAX { Some("too_large") } else if total + patch.len() > TOTAL_MAX { Some("left_out") } else { None };
        let diff = if note.is_none() { total += patch.len(); tasks::mask_secrets(patch) } else { String::new() };
        result.files.push(LaneFile { path: tasks::mask_secrets(&path), from: from.map(|p| tasks::mask_secrets(&p)), state: state.into(), diff, note: note.map(str::to_string) });
    }
    result
}

#[derive(Serialize, Debug)]
pub struct Comment {
    id: String,
    author: String,
    body: String,
    url: String,
    created: i64,
    kind: String,
    state: String,
}
#[derive(Serialize, Debug)]
pub struct Thread {
    id: String,
    path: String,
    line: Option<u64>,
    resolved: bool,
    comments: Vec<Comment>,
    more: bool,
}
#[derive(Serialize, Debug)]
pub struct Comments {
    pub threads: Vec<Thread>,
    pub comments: Vec<Comment>,
    pub more: bool,
}

fn field(v: &Value, key: &str, max: usize) -> String {
    let raw = v.get(key).and_then(Value::as_str).unwrap_or("");
    tasks::mask_secrets(raw).chars().take(max).collect()
}
fn nodes(v: &Value) -> &[Value] { v.get("nodes").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) }
fn more(v: &Value, cap: usize) -> bool { v["pageInfo"]["hasNextPage"] == true || nodes(v).len() > cap }
fn comment(v: &Value, kind: &str) -> Comment {
    Comment { id: field(v, "id", 200), author: field(&v["author"], "login", 200), body: field(v, "body", BODY_MAX), url: tasks::web_url(&field(v, "url", 2000)), created: tasks::epoch(v["createdAt"].as_str().unwrap_or("")), kind: kind.into(), state: field(v, "state", 30) }
}

pub fn parse_comments(out: &str) -> Result<Comments, String> {
    if out.len() > RAW_MAX { return Err("review_too_large".into()); }
    let v: Value = serde_json::from_str(out).map_err(|_| "review_unread")?;
    if v.get("errors").is_some_and(|e| !e.as_array().is_some_and(Vec::is_empty)) { return Err("review_unread".into()); }
    let pr = &v["data"]["repository"]["pullRequest"];
    if !pr.is_object() || !pr["reviewThreads"].is_object() || !pr["comments"].is_object() || !pr["reviews"].is_object() { return Err("review_unread".into()); }
    let mut truncated = more(&pr["reviewThreads"], THREADS_MAX) || more(&pr["comments"], COMMENTS_MAX) || more(&pr["reviews"], COMMENTS_MAX);
    let mut threads = Vec::new();
    for t in nodes(&pr["reviewThreads"]).iter().take(THREADS_MAX) {
        let cs = &t["comments"];
        let cut = more(cs, COMMENTS_MAX) || nodes(cs).iter().any(|c| c["body"].as_str().is_some_and(|s| s.chars().count() > BODY_MAX));
        truncated |= cut;
        threads.push(Thread { id: field(t, "id", 200), path: field(t, "path", 2000), line: t["line"].as_u64().or_else(|| t["originalLine"].as_u64()), resolved: t["isResolved"] == true, comments: nodes(cs).iter().take(COMMENTS_MAX).map(|v| comment(v, "comment")).collect(), more: cut });
    }
    threads.sort_by_key(|t| t.resolved);
    let mut comments = Vec::new();
    for (key, kind) in [("comments", "comment"), ("reviews", "review")] {
        for c in nodes(&pr[key]).iter().take(COMMENTS_MAX) {
            truncated |= c["body"].as_str().is_some_and(|s| s.chars().count() > BODY_MAX);
            if !c["body"].as_str().unwrap_or("").trim().is_empty() { comments.push(comment(c, kind)); }
        }
    }
    Ok(Comments { threads, comments, more: truncated })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use crate::pulls::tests::{temp, stand_in, log_lines};

    #[test]
    fn item151_number_is_a_positive_json_integer_of_at_most_nine_digits() {
        for value in [json!("12"), json!(-1), json!(12.5)] {
            assert!(serde_json::from_value::<Request>(json!({"repo":"o/r", "number":value})).is_err());
        }
        for bad in [0, 1_000_000_000, u32::MAX] {
            assert!(request_number(bad).is_err(), "{bad}");
            let r = Request { repo: "o/r".into(), number: bad };
            assert!(diff_argv(&r).is_err() && comments_argv(&r).is_err());
        }
        for good in [1, 12, 999_999_999] { assert!(request_number(good).is_ok()); }
    }

    fn fixture() -> Value { json!({"data":{"repository":{"pullRequest":{
        "reviewThreads":{"nodes":[],"pageInfo":{"hasNextPage":false}}, "comments":{"nodes":[]}, "reviews":{"nodes":[]}
    }}}}) }

    #[test]
    fn item151_every_read_has_fixed_argv_and_the_runner_disables_prompts_and_stdin() {
        let d = temp("151-argv");
        let gh = stand_in(&d, "[ \"$GH_PROMPT_DISABLED\" = 1 ] && [ \"$GLAB_NO_PROMPT\" = 1 ] && [ \"$NO_COLOR\" = 1 ] || exit 8\nif read value; then exit 9; fi\nprintf '{}' ");
        let r = Request { repo: "shop/site".into(), number: 12 };
        let a = diff_argv(&r).unwrap();
        assert_eq!(a, ["pr", "diff", "12", "--repo", "shop/site", "--color=never"]);
        answer(&gh, &a).unwrap();
        let a = comments_argv(&r).unwrap();
        assert_eq!(a, ["api", "graphql", "--method", "POST", "-f", &format!("query={QUERY}"), "-f", "owner=shop", "-f", "name=site", "-F", "number=12"]);
        assert!(!QUERY.contains("mutation"));
        answer(&gh, &a).unwrap();
        let log = log_lines(&d).join("\n");
        assert!(log.starts_with("pr diff 12 --repo shop/site --color=never"));
        assert!(log.contains("owner=shop -f name=site -F number=12"));
        for repo in ["--exec/x", "o/r/x", "o/r?x", "o/r\n"] {
            let r = Request { repo: repo.into(), number: 12 };
            assert!(diff_argv(&r).is_err() && comments_argv(&r).is_err());
        }
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn item151_diff_is_masked_split_by_file_and_bounded_without_partial_secrets() {
        let fake = format!("ghp_{}", "A".repeat(36));
        let patch = |path: &str, body: &str| format!("diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-old\n+{body}\n");
        let d = parse_diff(&patch("one.ts", &fake));
        assert_eq!(d.files[0].path, "one.ts");
        assert!(!d.files[0].diff.contains(&fake));
        let d = parse_diff(&patch("big", &"x".repeat(FILE_MAX)));
        assert_eq!(d.files[0].note.as_deref(), Some("too_large"));
        assert!(d.files[0].diff.is_empty());
        let d = parse_diff(&(0..110).map(|i| patch(&format!("{i}"), "x")).collect::<String>());
        assert_eq!((d.files.len(), d.more_files), (100, 10));
        let d = parse_diff(&(0..8).map(|i| patch(&format!("{i}"), &"x".repeat(200_000))).collect::<String>());
        assert!(d.files.iter().any(|f| f.note.as_deref() == Some("left_out")));
        assert!(d.files.iter().map(|f| f.diff.len()).sum::<usize>() <= TOTAL_MAX);
        assert!(parse_diff(&"x".repeat(RAW_MAX + 1)).too_large);
    }

    #[test]
    fn item151_diff_handles_deleted_renamed_binary_and_quoted_paths() {
        let d = parse_diff("diff --git a/gone b/gone\ndeleted file mode 100644\n--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\ndiff --git a/old b/new name\nsimilarity index 100%\nrename from old\nrename to new name\ndiff --git a/pic b/pic\nBinary files a/pic and b/pic differ\ndiff --git \"a/\\346\\227\\245.txt\" \"b/\\346\\227\\245.txt\"\n--- \"a/\\346\\227\\245.txt\"\n+++ \"b/\\346\\227\\245.txt\"\n@@ -1 +1 @@\n-x\n+y\n");
        assert_eq!((d.files[0].path.as_str(), d.files[0].state.as_str()), ("gone", "deleted"));
        assert_eq!((d.files[1].path.as_str(), d.files[1].from.as_deref()), ("new name", Some("old")));
        assert_eq!(d.files[2].note.as_deref(), Some("binary"));
        assert_eq!(d.files[3].path, "日.txt");
        let d = parse_diff("diff --git a/dir b/pic b/dir b/pic\nBinary files a/dir b/pic and b/dir b/pic differ\n");
        assert_eq!(d.files[0].path, "dir b/pic");
        let d = parse_diff("diff --git a/b/pic b/b/pic\nBinary files a/b/pic and b/b/pic differ\n");
        assert_eq!(d.files[0].path, "b/pic");
    }

    #[test]
    fn item151_comments_keep_thread_replies_resolution_locations_and_masks() {
        let fake = format!("ghp_{}", "A".repeat(36));
        let c = json!({"id":"c", "author":{"login":"noi"}, "body":fake, "url":"https://github.com/o/r/pull/12#discussion_r1", "createdAt":"2026-11-29T00:00:00Z"});
        let mut v = fixture();
        let pr = &mut v["data"]["repository"]["pullRequest"];
        pr["reviewThreads"]["nodes"] = json!([
            {"id":"resolved", "isResolved":true, "path":"old", "line":null,"originalLine":7,"comments":{"nodes":[c.clone()]}},
            {"id":"open", "isResolved":false,"path":fake,"line":9,"comments":{"nodes":[c.clone(),c.clone()],"pageInfo":{"hasNextPage":true}}}
        ]);
        pr["comments"]["nodes"] = json!([c.clone()]);
        pr["reviews"]["nodes"] = json!([{ "id":"review", "body":"Please check", "state":"CHANGES_REQUESTED" }]);
        let got = parse_comments(&v.to_string()).unwrap();
        assert_eq!(got.threads[0].id, "open");
        assert_eq!(got.threads[0].comments.len(), 2);
        assert_eq!(got.threads[1].line, Some(7));
        assert!(got.threads[1].resolved && got.more);
        assert_eq!(got.comments.len(), 2);
        assert!(!serde_json::to_string(&got).unwrap().contains(&fake));
        assert!(parse_comments("{}").is_err());
        v["errors"] = json!([{"message":"private"}]);
        assert_eq!(parse_comments(&v.to_string()).unwrap_err(), "review_unread");
    }

    #[test]
    fn item151_comments_and_transport_caps_are_enforced() {
        let mut v = fixture();
        let c = json!({"body":"x"});
        v["data"]["repository"]["pullRequest"]["reviewThreads"]["nodes"] = json!(vec![json!({"comments":{"nodes":vec![c; 51]}});101]);
        let got = parse_comments(&v.to_string()).unwrap();
        assert!(got.more && got.threads[0].more);
        assert_eq!(got.threads.len(), THREADS_MAX);
        assert_eq!(got.threads[0].comments.len(), COMMENTS_MAX);
        let fake = format!("ghp_{}", "A".repeat(36));
        let body = format!("{} {fake}", "x".repeat(BODY_MAX - 10));
        v["data"]["repository"]["pullRequest"]["reviewThreads"]["nodes"] = json!([]);
        v["data"]["repository"]["pullRequest"]["comments"]["nodes"] = json!([{"body":body}]);
        let got = parse_comments(&v.to_string()).unwrap();
        assert!(got.more);
        assert!(got.comments[0].body.chars().count() <= BODY_MAX);
        assert!(!got.comments[0].body.contains("ghp_"));
        assert!(parse_comments(&" ".repeat(RAW_MAX + 1)).is_err());
        let d = temp("151-cap");
        let gh = stand_in(&d, &format!("head -c {} /dev/zero | tr '\\000' x", RAW_MAX + 100));
        assert!(read_diff(&gh, &[]).unwrap().too_large);
        std::fs::remove_dir_all(d).unwrap();
    }
}
