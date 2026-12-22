//! Pull requests (item 100): the open pull / merge requests of one repository with what the page needs to sort them by how
//! ready each is to merge (its checks, its review, whether it conflicts), one request's detail (its description, checks and
//! changed files with their counts), and which merge methods the repository allows. Read the way Tasks reads (tasks.rs):
//! through the person's own `gh` or `glab`, a fixed argv built here from checked words, no shell, nothing on stdin, at most
//! 20 seconds, every text masked by the app's one masker before it leaves. Nothing here writes: every argv is a `list`, a
//! `view` or `repo view`. Merging is review.rs's, through its one ask.
//!
//! Fields: `gh pr list --json` and `gh pr view --json` list `reviewDecision`, `mergeable`, `baseRefName`, `files`,
//! `additions`, `deletions` and `changedFiles` (their help on gh 2.104.0), `gh repo view --json` lists `mergeCommitAllowed`,
//! `squashMergeAllowed` and `rebaseMergeAllowed`. `glab mr list --output json` prints GitLab's own merge request objects, which
//! carry `detailed_merge_status`, `has_conflicts`, `draft` and `target_branch` but no pipeline (GitLab's merge requests API);
//! glab is not on the Mac this was built on, so its answer is read as the API's object, as tasks.rs and review.rs read it.
//!
//! GitLab's merge methods (item 100b) come from the project itself: `glab api --method GET projects/<group%2Fproject>` answers
//! GitLab's project object (GitLab's Projects API), whose `merge_method` is `merge`, `rebase_merge` or `ff` and whose
//! `squash_option` is `never`, `always`, `default_on` or `default_off`. glab was not on this Mac on 26 Nov 2026 either, so its
//! flags are from GitLab's own pages for `glab api` (an endpoint path, URL-encoded paths allowed, `-X/--method`, run outside a
//! checkout against its default host, as every `--repo` here is) and `glab mr merge` (`--squash`, `--rebase`, `--sha`).
//!
//! Watching costs little (item 100, part 3). A list read within [`KEEP_BOARD`] is given again without asking. After that, for
//! GitHub, the shell first asks whether the list changed: `gh api --include` of the repository's open pull requests (REST),
//! with `If-None-Match` and the ETag the last answer gave. GitHub answers an unchanged list `304 Not Modified`, which does not
//! count against the rate limit, and the last list is given again. The list itself (`gh pr list --json`, GraphQL, which has no
//! conditional request) is read only when GitHub says the list changed, when a check was still running in the last answer
//! (a check finishing does not change the REST list), and at least every [`STALE`]. `gh api --help` on gh 2.104.0 lists
//! `--include`, `-H` and `--method`; its `--cache` keeps an answer on disk for a time, which is not a conditional request and
//! is not used. GitLab's lists are read as before, at most once in [`KEEP_BOARD`].
//!
//! What the host says of one request (item 251g, `docs/code-editor.md`, "The owner's view of Kit's work"): [`Boards::ready`] reads
//! request `number` by itself (`gh pr view --json`, `glab mr view --output json`, a read like `detail`'s) and answers its state, its
//! head commit, its update time, its mergeability, its review decision and its checks, each as the host said it. A field the answer
//! lacks is `None`, which the page reads as unknown and never as none: a missing `isDraft` is not "not a draft", a missing list of
//! checks is not "no checks", and a missing `mergeable` is not "mergeable" (the list's `gh_pull` and `tasks::gh_item` read them so,
//! which is why this is a read of its own). Nothing here says that a request is ready: the owner's rule does (row 251d), from this
//! read and from the time the page first saw its head, which the shell cannot know. Every word it carries is a short enum word or a
//! commit id or a time of a fixed shape, so no text of a stranger's passes through it.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::tasks::{self, check_repo, Check, Item, Kind, Ran, Source};

/// The most requests a list reads: the newest open ones, which is what a person merging looks at.
pub const BOARD_MAX: usize = 50;
/// The most changed files a detail lists (the counts cover them all).
pub const FILES_MAX: usize = 300;
/// An answer younger than this is given again without asking the host: the page reads a list at most once a minute.
pub const KEEP_BOARD: Duration = Duration::from_secs(55);
/// A list GitHub keeps saying is unchanged is still read in full this often: a check run again, or anything the REST list does
/// not carry, shows within this time.
pub const STALE: Duration = Duration::from_secs(10 * 60);
/// The longest ETag sent back.
const ETAG_MAX: usize = 200;

const GH_BOARD: &str = "number,title,state,url,labels,author,createdAt,updatedAt,isDraft,headRefName,baseRefName,statusCheckRollup,isCrossRepository,headRepository,headRepositoryOwner,reviewDecision,mergeable";
const GH_DETAIL: &str = "number,title,state,url,labels,author,createdAt,updatedAt,isDraft,headRefName,baseRefName,statusCheckRollup,isCrossRepository,headRepository,headRepositoryOwner,reviewDecision,mergeable,body,files,additions,deletions,changedFiles";
const GH_METHODS: &str = "mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed";
/// What a read of one request asks GitHub for (item 251g): the fields the owner's rule reads readiness from, and no more. Every one is
/// listed by `gh pr view --help` (gh 2.103.3) and answered by it as the host says it. The checks are the head commit's own:
/// `statusCheckRollup` is a field of that commit.
const GH_READY: &str = "headRefOid,updatedAt,isDraft,state,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup";

fn s(v: &str) -> String {
    v.to_string()
}

/// One request as the list shows it: Tasks' row (`Item`: number, title, state, author, checks, the branch and whether it is this
/// repository's own) and what its readiness is read from.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Pull {
    #[serde(flatten)]
    pub item: Item,
    /// `approved`, `changes` (changes asked), `required` (a review is still needed), or "" (the host asks for none, or did not say)
    pub review: String,
    /// The host says the branch conflicts with its base.
    pub conflict: bool,
    /// The branch it would merge into.
    pub base: String,
}

/// A repository's open requests, newest first, at most [`BOARD_MAX`].
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Board {
    pub items: Vec<Pull>,
    /// More are open than the list holds.
    pub more: bool,
    /// When the list was last read or confirmed, in seconds since 1970.
    pub at: i64,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct FileCount {
    pub path: String,
    pub additions: u64,
    pub deletions: u64,
}

/// One request opened in the app: its row, its description as plain text, its checks, and its changed files and counts (None:
/// the host did not say; GitLab's view names only how many files changed).
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct PullDetail {
    pub pull: Pull,
    pub body: String,
    pub checks: Vec<Check>,
    pub files: Vec<FileCount>,
    pub additions: Option<u64>,
    pub deletions: Option<u64>,
    pub changed: Option<u64>,
}

/// The merge methods a repository allows. `read`: the host said; otherwise all three are offered and the host refuses one it
/// does not allow when the merge is asked.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Methods {
    pub merge: bool,
    pub squash: bool,
    pub rebase: bool,
    pub read: bool,
}

impl Default for Methods {
    fn default() -> Methods {
        Methods { merge: true, squash: true, rebase: true, read: false }
    }
}

impl Methods {
    pub fn allows(&self, method: &str) -> bool {
        match method {
            "merge" => self.merge,
            "squash" => self.squash,
            "rebase" => self.rebase,
            _ => false,
        }
    }
}

/// What the host said of one request, as it said it (item 251g; `docs/code-editor.md`, "The owner's view of Kit's work", "How a
/// request is known to be ready"). Each field is `None` when the answer did not carry it, and `None` is an unknown: the page never
/// reads it as a "no". Nothing here is a verdict, and GitHub's words and GitLab's stay their own where they differ.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Ready {
    /// `open`, `closed`, `merged`, or `locked` (a GitLab merge request being merged).
    pub state: Option<String>,
    /// Whether the host says it is a draft (GitHub's `isDraft`; GitLab's `draft`, or its older `work_in_progress`).
    pub draft: Option<bool>,
    /// The head commit: 40 or 64 hex digits (GitHub's `headRefOid`, GitLab's `sha`).
    pub head: Option<String>,
    /// When the host last changed the request, in the words it wrote it (RFC 3339: GitHub's `updatedAt` to the second, GitLab's
    /// `updated_at` with milliseconds). Any change moves it, a comment included, so the page compares it and never reads it as an
    /// age.
    pub updated: Option<String>,
    /// GitHub's `mergeable` in its own capitals: `MERGEABLE`, `CONFLICTING` or `UNKNOWN`. `UNKNOWN` stays `UNKNOWN`: it is GitHub
    /// saying that it has not worked it out yet, and neither a conflict nor a clean merge. Always `None` for GitLab, which has no
    /// such field.
    pub mergeable: Option<String>,
    /// GitHub's `mergeStateStatus` in capitals (`CLEAN`, `HAS_HOOKS`, `UNSTABLE`, `BLOCKED`, `BEHIND`, `DIRTY`, `DRAFT`, `UNKNOWN`),
    /// or GitLab's `detailed_merge_status` in its lower-case words (`mergeable`, `ci_still_running`, `not_approved`, ...), as said.
    pub status: Option<String>,
    /// GitHub's `reviewDecision`: `approved`, `changes` (changes asked), `required` (a review is needed), or `none`, which is the
    /// host's empty answer (GraphQL's null, which `gh` prints as an empty string): no review rule has given a decision. Always
    /// `None` for GitLab, whose `status` says a review is needed or changes asked when that is what holds the merge.
    pub review: Option<String>,
    /// The head commit's checks, a skipped one counted as passed as `tasks.rs` counts it. `Some` with a `total` of 0 is the host
    /// saying that none are listed (yet); `None` is the answer not saying.
    pub checks: Option<tasks::Checks>,
}

/// The argv (after `gh` or `glab`) that lists `repo`'s open requests with what readiness needs.
pub fn board_argv(source: Source, repo: &str) -> Result<Vec<String>, String> {
    let repo = check_repo(source, repo)?;
    Ok(match source {
        // one more than is kept, so the page knows more are open
        Source::Github => vec![s("pr"), s("list"), s("--repo"), repo, s("--state"), s("open"), s("--json"), s(GH_BOARD), s("--limit"), (BOARD_MAX + 1).to_string()],
        Source::Gitlab => vec![s("mr"), s("list"), s("--repo"), repo, s("--output"), s("json"), s("--per-page"), BOARD_MAX.to_string(), s("--page"), s("1")],
    })
}

/// Whether `tag` may go back to GitHub as `If-None-Match`: one short run of visible ASCII, never a line end or a space.
pub fn etag_ok(tag: &str) -> bool {
    !tag.is_empty() && tag.len() <= ETAG_MAX && tag.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

/// The argv (after `gh`) that asks GitHub whether `repo`'s open pull requests changed since the answer whose ETag is `etag`
/// ("" for none): a GET of the REST list with the response's status line and headers, so its status and new ETag are read.
pub fn probe_argv(repo: &str, etag: &str) -> Result<Vec<String>, String> {
    let repo = check_repo(Source::Github, repo)?;
    let mut a = vec![s("api"), s("--method"), s("GET"), s("--include"), s("-H"), s("Accept: application/vnd.github+json")];
    if etag_ok(etag) {
        a.extend([s("-H"), format!("If-None-Match: {etag}")]);
    }
    a.push(format!("repos/{repo}/pulls?state=open&per_page={}", BOARD_MAX + 1));
    Ok(a)
}

/// What GitHub said of a list: unchanged (304), changed with its new ETag ("" when it gave none fit to send back), or nothing
/// read (no answer, or an error: the list is then read in full).
#[derive(Clone, Debug, PartialEq)]
pub enum Probe {
    Unchanged,
    Changed(String),
    Unread,
}

/// `gh api --include`'s answer: its status line (`HTTP/2.0 304 Not Modified`) and its headers come first. gh exits with an error
/// for any status above 299, so a 304 is read from the status line, or from gh's own `gh: HTTP 304` line, whatever the exit code.
pub fn read_probe(out: &str, err: &str) -> Probe {
    let mut lines = out.split('\n').map(|l| l.trim_end_matches('\r'));
    let status = lines.next().and_then(|l| l.split_whitespace().nth(1)).and_then(|c| c.parse::<u16>().ok());
    if status == Some(304) || err.lines().any(|l| l.trim() == "gh: HTTP 304") {
        return Probe::Unchanged;
    }
    if status != Some(200) {
        return Probe::Unread;
    }
    let tag = lines.take_while(|l| !l.is_empty()).filter_map(|l| l.split_once(':')).find(|(k, _)| k.trim().eq_ignore_ascii_case("etag")).map(|(_, v)| v.trim().to_string()).unwrap_or_default();
    Probe::Changed(if etag_ok(&tag) { tag } else { String::new() })
}

/// Whether a check was still running in `b`: finishing it changes no REST list, so such a list is read again in full.
fn running(b: &Board) -> bool {
    b.items.iter().any(|p| p.item.checks.as_ref().is_some_and(|c| c.pending > 0))
}

/// A request's number as the page sends it: a positive integer of at most nine digits, never text.
fn check_number(number: u64) -> Result<(), String> {
    if number == 0 || number > 999_999_999 {
        return Err(format!("not an item number: {number}"));
    }
    Ok(())
}

/// The argv that reads request `number` of `repo` with its files and counts.
pub fn detail_argv(source: Source, repo: &str, number: u64) -> Result<Vec<String>, String> {
    let repo = check_repo(source, repo)?;
    check_number(number)?;
    Ok(match source {
        Source::Github => vec![s("pr"), s("view"), number.to_string(), s("--repo"), repo, s("--json"), s(GH_DETAIL)],
        Source::Gitlab => vec![s("mr"), s("view"), number.to_string(), s("--repo"), repo, s("--output"), s("json")],
    })
}

/// The argv that reads request `number` of `repo` for what the host says of its readiness (item 251g): a `view`, with GitHub's
/// fields [`GH_READY`] only. GitLab's `mr view` has no field list: it prints the merge request as the API gives it.
pub fn ready_argv(source: Source, repo: &str, number: u64) -> Result<Vec<String>, String> {
    let repo = check_repo(source, repo)?;
    check_number(number)?;
    Ok(match source {
        Source::Github => vec![s("pr"), s("view"), number.to_string(), s("--repo"), repo, s("--json"), s(GH_READY)],
        Source::Gitlab => vec![s("mr"), s("view"), number.to_string(), s("--repo"), repo, s("--output"), s("json")],
    })
}

/// The argv (after `gh`) that reads which merge methods a GitHub repository allows.
pub fn methods_argv(repo: &str) -> Result<Vec<String>, String> {
    let repo = check_repo(Source::Github, repo)?;
    Ok(vec![s("repo"), s("view"), repo, s("--json"), s(GH_METHODS)])
}

/// The argv (after `glab`) that reads a GitLab project, whose `merge_method` and `squash_option` say which merges it allows: a
/// GET of `projects/<path>`, the path's `/` written `%2F` as GitLab's API takes it. Every part is a checked name, so nothing else
/// needs escaping.
pub fn gl_methods_argv(repo: &str) -> Result<Vec<String>, String> {
    let repo = check_repo(Source::Gitlab, repo)?;
    Ok(vec![s("api"), s("--method"), s("GET"), format!("projects/{}", repo.replace('/', "%2F"))])
}

/// What a GitLab project's `merge_method` and `squash_option` allow of the three merges here (each is `glab mr merge`, with
/// `--squash` or `--rebase` or neither):
///
/// - a merge without squashing, unless squashing is `always` (GitLab then squashes every merge, so the message shown would not be
///   the one made);
/// - a squash, unless squashing is `never`;
/// - a rebase only under `rebase_merge` or `ff`, the two methods whose merge requests GitLab offers to rebase (its merge methods
///   page names a rebase for no other).
///
/// Any other answer is not read: all three are offered, for the host to refuse.
pub fn parse_gl_methods(out: &str) -> Methods {
    let Ok(v) = serde_json::from_str::<Value>(out.trim()) else { return Methods::default() };
    let word = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("");
    let method = word("merge_method");
    let squash = word("squash_option");
    if !["merge", "rebase_merge", "ff"].contains(&method) || !["never", "always", "default_on", "default_off"].contains(&squash) {
        return Methods::default();
    }
    Methods { merge: squash != "always", squash: squash != "never", rebase: method != "merge", read: true }
}

/// What `gh repo view --json mergeCommitAllowed,...` answered. Anything else is not read: all three are offered.
pub fn parse_methods(out: &str) -> Methods {
    let Ok(v) = serde_json::from_str::<Value>(out.trim()) else { return Methods::default() };
    let b = |k: &str| v.get(k).and_then(Value::as_bool);
    match (b("mergeCommitAllowed"), b("squashMergeAllowed"), b("rebaseMergeAllowed")) {
        (Some(merge), Some(squash), Some(rebase)) if merge || squash || rebase => Methods { merge, squash, rebase, read: true },
        _ => Methods::default(),
    }
}

fn gh_pull(v: &Value) -> Pull {
    let up = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_ascii_uppercase();
    let review = match up("reviewDecision").as_str() {
        "APPROVED" => "approved",
        "CHANGES_REQUESTED" => "changes",
        "REVIEW_REQUIRED" => "required",
        _ => "",
    };
    Pull { item: tasks::gh_item(v, true), review: review.into(), conflict: up("mergeable") == "CONFLICTING", base: tasks::one_line(tasks::text(v, "baseRefName"), 250) }
}

/// GitLab's list carries no pipeline, so its checks are read from `detailed_merge_status` when it names one (a pipeline still
/// running, or one that must succeed and has not), else from a pipeline the object does carry (a view's).
fn gl_pull(v: &Value) -> Pull {
    let mut item = tasks::gl_item(v, true);
    let status = v.get("detailed_merge_status").and_then(Value::as_str).unwrap_or("");
    let review = match status {
        "not_approved" => "required",
        "requested_changes" => "changes",
        _ => "",
    };
    if item.checks.as_ref().is_some_and(|c| c.total == 0) {
        match status {
            "ci_still_running" => item.checks = Some(tasks::Checks { pending: 1, total: 1, ..Default::default() }),
            "ci_must_pass" => item.checks = Some(tasks::Checks { failed: 1, total: 1, ..Default::default() }),
            _ => {}
        }
    }
    let conflict = status == "conflict" || v.get("has_conflicts").and_then(Value::as_bool).unwrap_or(false);
    Pull { item, review: review.into(), conflict, base: tasks::one_line(tasks::text(v, "target_branch"), 250) }
}

/// Seconds since 1970 now, as a board's `at` says it.
pub(crate) fn now() -> i64 {
    now_secs()
}

fn now_secs() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// A list answer as a board, newest first as the host lists them.
pub fn parse_board(source: Source, out: &str) -> Result<Board, String> {
    let v: Value = serde_json::from_str(out.trim()).map_err(|e| format!("{} answered something that is not JSON: {e}", source.program()))?;
    let rows = v.as_array().ok_or_else(|| format!("{} did not answer a list", source.program()))?;
    let mut items: Vec<Pull> = rows.iter().map(|r| if source == Source::Github { gh_pull(r) } else { gl_pull(r) }).filter(|p| p.item.number > 0).collect();
    let more = match source {
        Source::Github => items.len() > BOARD_MAX,
        Source::Gitlab => rows.len() >= BOARD_MAX,
    };
    items.truncate(BOARD_MAX);
    Ok(Board { items, more, at: now_secs() })
}

/// A count GitLab gives as a string ("3", "1000+"): its leading digits.
fn count_of(v: &Value) -> Option<u64> {
    match v {
        Value::Number(n) => n.as_u64(),
        Value::String(t) => t.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok(),
        _ => None,
    }
}

/// A view answer as the request's detail: Tasks' own reading of it (`tasks::parse_view`: the description, masked and cut, and
/// the checks) with the readiness fields and the changed files.
pub fn parse_detail(source: Source, out: &str) -> Result<PullDetail, String> {
    let d = tasks::parse_view(source, Kind::Changes, out)?;
    let v: Value = serde_json::from_str(out.trim()).map_err(|e| e.to_string())?;
    let mut pull = if source == Source::Github { gh_pull(&v) } else { gl_pull(&v) };
    pull.item = d.item;
    let (files, additions, deletions, changed) = match source {
        Source::Github => {
            let files: Vec<FileCount> = v
                .get("files")
                .and_then(Value::as_array)
                .map(|fs| {
                    fs.iter()
                        .take(FILES_MAX)
                        .map(|f| FileCount { path: tasks::one_line(tasks::text(f, "path"), 400), additions: f.get("additions").and_then(Value::as_u64).unwrap_or(0), deletions: f.get("deletions").and_then(Value::as_u64).unwrap_or(0) })
                        .filter(|f| !f.path.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let n = |k: &str| v.get(k).and_then(Value::as_u64);
            (files, n("additions"), n("deletions"), n("changedFiles"))
        }
        Source::Gitlab => (vec![], None, None, v.get("changes_count").and_then(count_of)),
    };
    Ok(PullDetail { pull, body: d.body, checks: d.checks, files, additions, deletions, changed })
}

/// A hex commit id as the hosts write one: 40 digits, or 64 for a repository that hashes with SHA-256.
fn commit_id(s: &str) -> bool {
    (s.len() == 40 || s.len() == 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// An enum word of the answer as the host wrote it, in capitals or in lower case as the host does: letters, digits and underscores,
/// at most 40. Anything else (another type, an empty text, a sentence) is not a word the host said, so it is not carried.
fn enum_word(v: &Value, key: &str, upper: bool) -> Option<String> {
    let w = v.get(key)?.as_str()?;
    (!w.is_empty() && w.len() <= 40 && w.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')).then(|| if upper { w.to_ascii_uppercase() } else { w.to_ascii_lowercase() })
}

/// A time as the host wrote it, kept in its own words: RFC 3339 (`2026-12-03T10:15:00Z`, `2026-12-03T10:15:00.123+07:00`), which
/// `tasks::epoch` must be able to read, and with only the characters such a time has. It is kept as text and not as seconds so that
/// GitLab's milliseconds are not cut off before the page compares one read's time with the next.
fn rfc3339(v: &Value, key: &str) -> Option<String> {
    let t = v.get(key)?.as_str()?;
    (t.len() <= 40 && t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'-' | b':' | b'T' | b'.' | b'Z' | b'+')) && tasks::epoch(t) > 0).then(|| t.to_string())
}

/// A request's state in the app's words: GitHub's `OPEN`, `CLOSED` and `MERGED`, and GitLab's `opened`, `closed`, `merged` and `locked`.
/// Any other word is not read.
fn ready_state(source: Source, v: &Value) -> Option<String> {
    let word = v.get("state")?.as_str()?.to_ascii_lowercase();
    let open = if source == Source::Github { "open" } else { "opened" };
    Some(
        match word.as_str() {
            w if w == open => "open",
            "closed" => "closed",
            "merged" => "merged",
            "locked" if source == Source::Gitlab => "locked",
            _ => return None,
        }
        .to_string(),
    )
}

/// What GitHub said of a request. See [`Ready`]; `tasks::gh_checks` counts the checks, so a skipped one counts as passed here as it
/// does on the lists.
fn gh_ready(v: &Value) -> Ready {
    Ready {
        state: ready_state(Source::Github, v),
        draft: v.get("isDraft").and_then(Value::as_bool),
        head: v.get("headRefOid").and_then(Value::as_str).filter(|h| commit_id(h)).map(str::to_string),
        updated: rfc3339(v, "updatedAt"),
        mergeable: enum_word(v, "mergeable", true),
        status: enum_word(v, "mergeStateStatus", true),
        review: match v.get("reviewDecision").and_then(Value::as_str).map(str::to_ascii_uppercase).as_deref() {
            Some("APPROVED") => Some("approved"),
            Some("CHANGES_REQUESTED") => Some("changes"),
            Some("REVIEW_REQUIRED") => Some("required"),
            // GraphQL's null, which gh prints as an empty string: no review rule has given a decision. A JSON null is not a form gh
            // uses, so it is read as the answer not saying, which holds a merge back where an empty text does not.
            Some("") => Some("none"),
            _ => None,
        }
        .map(str::to_string),
        checks: tasks::gh_checks(v).map(|c| c.0),
    }
}

/// GitLab's checks of a request's head: its `head_pipeline` as one check, counted as GitHub's are (a skipped pipeline as passed; a
/// finished failure or a cancel as failed; any other word as not finished). JSON null is GitLab saying that the head has no pipeline,
/// which is none listed; a `head_pipeline` the answer lacks, or one that names no status, is not said, so it is unknown. The older
/// `pipeline` field is not read: nothing here says it is the head's, and an earlier commit's pipeline taken for the head's would show
/// an old green for a new push.
fn gl_checks(v: &Value) -> Option<tasks::Checks> {
    let pipeline = match v.get("head_pipeline")? {
        Value::Null => return Some(tasks::Checks::default()),
        p if p.is_object() => p,
        _ => return None,
    };
    let status = pipeline.get("status")?.as_str()?.to_ascii_lowercase();
    let one = |passed, failed, pending| tasks::Checks { passed, failed, pending, total: 1, ..Default::default() };
    match status.as_str() {
        "" => None,
        "success" | "skipped" => Some(one(1, 0, 0)),
        "failed" | "canceled" => Some(one(0, 1, 0)),
        _ => Some(one(0, 0, 1)),
    }
}

/// What GitLab said of a merge request. See [`Ready`]; its `detailed_merge_status` is carried as said, and its merge words are told
/// apart from GitHub's by name, so the page never mistakes one host's for the other's.
fn gl_ready(v: &Value) -> Ready {
    let flag = |k: &str| v.get(k).and_then(Value::as_bool);
    Ready {
        state: ready_state(Source::Gitlab, v),
        // `draft`, and `work_in_progress` that older readers take: a draft when either says so, and not one only when the host said no
        draft: match (flag("draft"), flag("work_in_progress")) {
            (Some(a), Some(b)) => Some(a || b),
            (a, b) => a.or(b),
        },
        head: v.get("sha").and_then(Value::as_str).filter(|h| commit_id(h)).map(str::to_string),
        updated: rfc3339(v, "updated_at"),
        mergeable: None,
        status: enum_word(v, "detailed_merge_status", false),
        review: None,
        checks: gl_checks(v),
    }
}

/// A view answer as what the host said of readiness (item 251g). An answer that is not a JSON object is an error, which is a read
/// that failed; an object that lacks fields is an answer with those fields unknown.
pub fn parse_ready(source: Source, out: &str) -> Result<Ready, String> {
    let v: Value = serde_json::from_str(out.trim()).map_err(|e| format!("{} answered something that is not JSON: {e}", source.program()))?;
    if !v.is_object() {
        return Err(format!("{} did not answer a request", source.program()));
    }
    Ok(if source == Source::Github { gh_ready(&v) } else { gl_ready(&v) })
}

struct Entry {
    board: Board,
    /// When the host was last asked about this list.
    asked: Instant,
    /// When the list was last read in full.
    full: Instant,
    /// The ETag of the REST list as it was when the list was last read in full ("" for none).
    etag: String,
}

/// The lists read this run, by `<program>:<repo>`. A list is kept only to give it again within [`KEEP_BOARD`].
pub struct Boards {
    lists: Mutex<HashMap<String, Entry>>,
    /// tests: stand-ins for `gh` and `glab` (none: the ones found on this computer)
    cli: Option<(PathBuf, PathBuf)>,
    keep: Duration,
    stale: Duration,
}

impl Default for Boards {
    fn default() -> Boards {
        Boards { lists: Mutex::new(HashMap::new()), cli: None, keep: KEEP_BOARD, stale: STALE }
    }
}

impl Boards {
    #[cfg(test)]
    pub(crate) fn with(gh: PathBuf, glab: PathBuf, keep: Duration) -> Boards {
        Boards { lists: Mutex::new(HashMap::new()), cli: Some((gh, glab)), keep, stale: STALE }
    }

    #[cfg(test)]
    pub(crate) fn stale_after(mut self, stale: Duration) -> Boards {
        self.stale = stale;
        self
    }

    fn run(&self, source: Source, argv: &[String]) -> Result<Ran, String> {
        let exe = match &self.cli {
            Some((gh, glab)) => Some(if source == Source::Github { gh.clone() } else { glab.clone() }).filter(|p| p.is_file()),
            None => tasks::find(source.program()),
        }
        .ok_or_else(|| format!("{} is not installed", source.program()))?;
        tasks::run_env(&exe, argv, true, &[], &[])
    }

    /// `argv`'s answer, or its last error line.
    fn answer(&self, source: Source, argv: &[String]) -> Result<String, String> {
        let ran = self.run(source, argv)?;
        if ran.code != Some(0) {
            let line = tasks::error_line(&ran.err);
            return Err(if line.is_empty() { format!("{} failed", source.program()) } else { line });
        }
        Ok(ran.out)
    }

    fn keep_list(&self, key: String, e: Entry) {
        if let Ok(mut m) = self.lists.lock() {
            if m.len() >= 64 && !m.contains_key(&key) {
                m.clear();
            }
            m.insert(key, e);
        }
    }

    /// `repo`'s open requests: the list read within [`KEEP_BOARD`] again; else, for GitHub, the last list again when GitHub says
    /// it has not changed (see the top of this file); else read now.
    pub fn board(&self, source: Source, repo: &str) -> Result<Board, String> {
        let argv = board_argv(source, repo)?;
        let key = format!("{}:{repo}", source.program());
        let last = self.lists.lock().ok().and_then(|m| m.get(&key).map(|e| (e.board.clone(), e.asked, e.full, e.etag.clone())));
        if let Some((b, asked, _, _)) = &last {
            if asked.elapsed() < self.keep {
                return Ok(b.clone());
            }
        }
        let mut etag = String::new();
        if source == Source::Github {
            let sent = last.as_ref().map(|l| l.3.as_str()).unwrap_or("");
            let probe = probe_argv(repo, sent).ok().and_then(|a| self.run(source, &a).ok()).map(|r| read_probe(&r.out, &r.err)).unwrap_or(Probe::Unread);
            match probe {
                Probe::Unchanged => {
                    if let Some((b, _, full, tag)) = &last {
                        if !tag.is_empty() && !running(b) && full.elapsed() < self.stale {
                            let b = Board { at: now_secs(), ..b.clone() };
                            self.keep_list(key, Entry { board: b.clone(), asked: Instant::now(), full: *full, etag: tag.clone() });
                            return Ok(b);
                        }
                        etag = tag.clone();
                    }
                }
                Probe::Changed(tag) => etag = tag,
                Probe::Unread => {}
            }
        }
        // the ETag is kept only with the list read after it: a list that failed to read is never taken as unchanged later
        let board = parse_board(source, &self.answer(source, &argv)?)?;
        let now = Instant::now();
        self.keep_list(key, Entry { board: board.clone(), asked: now, full: now, etag });
        Ok(board)
    }

    /// Request `number` of `repo`, opened in the app. Read each time it is opened.
    pub fn detail(&self, source: Source, repo: &str, number: u64) -> Result<PullDetail, String> {
        let argv = detail_argv(source, repo, number)?;
        parse_detail(source, &self.answer(source, &argv)?)
    }

    /// What the host says of request `number` of `repo` now (item 251g): one read of that request by number, never of the list, so a
    /// request the list does not show (it stops at [`BOARD_MAX`]) is read the same way. Nothing is kept here: the page keeps the answer
    /// with the time it asked and asks a request at most once in five minutes (`src/tasks/pulls.ts`), except when the person presses
    /// "Check again" in the review evidence panel (`readReadyForced`, `src/code/LaneEvidence.tsx`).
    pub fn ready(&self, source: Source, repo: &str, number: u64) -> Result<Ready, String> {
        let argv = ready_argv(source, repo, number)?;
        parse_ready(source, &self.answer(source, &argv)?)
    }

    /// The merge methods `repo` allows: GitHub's or GitLab's answer, else (an answer not read) all three, for the host to refuse.
    pub fn methods(&self, source: Source, repo: &str) -> Result<Methods, String> {
        check_repo(source, repo)?;
        Ok(match source {
            Source::Github => self.answer(source, &methods_argv(repo)?).map(|out| parse_methods(&out)).unwrap_or_default(),
            Source::Gitlab => self.answer(source, &gl_methods_argv(repo)?).map(|out| parse_gl_methods(&out)).unwrap_or_default(),
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    const GH_BOARD_OUT: &str = include_str!("tasks_fixtures/gh-pr-board.json");
    const GL_BOARD_OUT: &str = include_str!("tasks_fixtures/glab-mr-board.json");
    const GH_DETAIL_OUT: &str = include_str!("tasks_fixtures/gh-pr-detail.json");

    fn by(b: &Board, n: u64) -> &Pull {
        b.items.iter().find(|p| p.item.number == n).unwrap()
    }

    #[test]
    fn the_list_asks_for_the_fields_readiness_needs_and_only_reads() {
        let gh = board_argv(Source::Github, "shop/site").unwrap();
        assert_eq!(gh[..6], ["pr", "list", "--repo", "shop/site", "--state", "open"]);
        let fields = &gh[gh.iter().position(|a| a == "--json").unwrap() + 1];
        for f in ["reviewDecision", "mergeable", "statusCheckRollup", "isDraft", "isCrossRepository", "headRefName", "author", "baseRefName"] {
            assert!(fields.split(',').any(|x| x == f), "{f}");
        }
        assert_eq!(gh.last().unwrap(), "51");
        assert_eq!(board_argv(Source::Gitlab, "shop/sub/site").unwrap()[..6], ["mr", "list", "--repo", "shop/sub/site", "--output", "json"]);
        assert!(board_argv(Source::Github, "--exec/x").is_err() && board_argv(Source::Github, "a/b/c").is_err());
        assert_eq!(detail_argv(Source::Github, "shop/site", 7).unwrap()[..5], ["pr", "view", "7", "--repo", "shop/site"]);
        assert!(detail_argv(Source::Github, "shop/site", 0).is_err());
        assert!(detail_argv(Source::Github, "shop/site", 999_999_999).is_ok());
        assert!(detail_argv(Source::Github, "shop/site", 1_000_000_000).is_err());
        assert_eq!(methods_argv("shop/site").unwrap(), ["repo", "view", "shop/site", "--json", GH_METHODS]);
        // every word of every argv is a read
        for a in [board_argv(Source::Github, "o/r").unwrap(), board_argv(Source::Gitlab, "o/r").unwrap(), detail_argv(Source::Github, "o/r", 1).unwrap(), detail_argv(Source::Gitlab, "o/r", 1).unwrap(), methods_argv("o/r").unwrap()] {
            assert!(["list", "view"].contains(&a[1].as_str()), "{a:?}");
        }
    }

    #[test]
    fn reads_each_state_from_a_recorded_github_list() {
        let b = parse_board(Source::Github, GH_BOARD_OUT).unwrap();
        assert_eq!(b.items.len(), 6);
        assert!(!b.more);
        let ready = by(&b, 41);
        assert_eq!((ready.review.as_str(), ready.conflict, ready.base.as_str(), ready.item.state.as_str()), ("approved", false, "main", "open"));
        assert_eq!(ready.item.checks.as_ref().map(|c| (c.passed, c.failed, c.pending)), Some((2, 0, 0)));
        assert_eq!((ready.item.author.as_str(), ready.item.head.as_str(), ready.item.same), ("noi", "fix/qr-size", true));
        assert_eq!(by(&b, 42).item.checks.as_ref().map(|c| c.pending), Some(1));
        assert_eq!(by(&b, 43).review, "changes");
        assert_eq!(by(&b, 44).item.state, "draft");
        assert!(by(&b, 45).conflict);
        assert_eq!(by(&b, 45).review, "required");
        // a fork's request: its branch is not this repository's
        let fork = by(&b, 46);
        assert_eq!((fork.item.same, fork.item.from.as_str()), (false, "stranger/site"));
        // a token-like text in a title is masked before it leaves
        assert!(!b.items.iter().any(|p| p.item.title.contains("ghp_")), "{:?}", b.items.iter().map(|p| &p.item.title).collect::<Vec<_>>());
    }

    #[test]
    fn reads_gitlab_s_merge_status_as_review_checks_and_conflict() {
        let b = parse_board(Source::Gitlab, GL_BOARD_OUT).unwrap();
        assert_eq!(b.items.len(), 5);
        assert_eq!(by(&b, 11).review, "");
        assert_eq!(by(&b, 11).item.checks.as_ref().map(|c| c.total), Some(0));
        assert_eq!(by(&b, 12).item.checks.as_ref().map(|c| c.pending), Some(1));
        assert_eq!(by(&b, 13).review, "changes");
        assert_eq!(by(&b, 14).review, "required");
        assert!(by(&b, 15).conflict);
        assert_eq!(by(&b, 15).base, "main");
        assert!(by(&b, 11).item.same && !by(&b, 12).item.same);
    }

    #[test]
    fn a_detail_has_its_description_checks_files_and_counts() {
        let d = parse_detail(Source::Github, GH_DETAIL_OUT).unwrap();
        assert_eq!(d.pull.item.number, 41);
        assert_eq!(d.pull.review, "approved");
        assert!(d.body.starts_with("Makes the QR"), "{}", d.body);
        assert_eq!(d.checks.len(), 2);
        assert_eq!(d.files, vec![FileCount { path: "src/qr.ts".into(), additions: 12, deletions: 3 }, FileCount { path: "src/qr.test.ts".into(), additions: 20, deletions: 0 }]);
        assert_eq!((d.additions, d.deletions, d.changed), (Some(32), Some(3), Some(2)));
        let gl = parse_detail(Source::Gitlab, r#"{"iid": 9, "title": "t", "state": "opened", "description": "d", "changes_count": "1000+", "web_url": "https://gitlab.com/g/p/-/merge_requests/9"}"#).unwrap();
        assert_eq!((gl.changed, gl.additions, gl.files.len()), (Some(1000), None, 0));
    }

    #[test]
    fn methods_are_the_repository_s_own_or_all_three_when_not_read() {
        assert_eq!(parse_methods(r#"{"mergeCommitAllowed": false, "squashMergeAllowed": true, "rebaseMergeAllowed": false}"#), Methods { merge: false, squash: true, rebase: false, read: true });
        assert_eq!(parse_methods("not json"), Methods::default());
        assert_eq!(parse_methods(r#"{"mergeCommitAllowed": false, "squashMergeAllowed": false, "rebaseMergeAllowed": false}"#), Methods::default());
        assert!(Methods::default().allows("rebase") && !Methods::default().allows("fast-forward"));
    }

    #[test]
    fn gitlab_s_methods_are_read_from_the_project_s_merge_method_and_squash_option() {
        assert_eq!(gl_methods_argv("shop/sub/site").unwrap(), ["api", "--method", "GET", "projects/shop%2Fsub%2Fsite"]);
        assert!(gl_methods_argv("--x/y").is_err() && gl_methods_argv("a").is_err());
        let gl = |m: &str, sq: &str| parse_gl_methods(&format!(r#"{{"id": 7, "path_with_namespace": "shop/site", "merge_method": "{m}", "squash_option": "{sq}"}}"#));
        let three = |m: &Methods| (m.merge, m.squash, m.rebase, m.read);
        assert_eq!(three(&gl("merge", "default_off")), (true, true, false, true));
        assert_eq!(three(&gl("merge", "never")), (true, false, false, true));
        assert_eq!(three(&gl("rebase_merge", "always")), (false, true, true, true));
        assert_eq!(three(&gl("ff", "default_on")), (true, true, true, true));
        // an answer not read: all three, for the host to refuse
        assert_eq!(gl("squash_merge", "never"), Methods::default());
        assert_eq!(gl("merge", ""), Methods::default());
        assert_eq!(parse_gl_methods("not json"), Methods::default());
    }

    #[test]
    fn gitlab_s_methods_are_asked_of_glab_and_only_read() {
        let dir = temp("gl-methods");
        let glab = stand_in(&dir, r#"case "$1" in api) printf '{"merge_method":"ff","squash_option":"never"}'; exit 0;; esac; exit 2"#);
        let b = Boards::with(dir.join("none"), glab, Duration::ZERO);
        assert_eq!(b.methods(Source::Gitlab, "shop/site").unwrap(), Methods { merge: true, squash: false, rebase: true, read: true });
        assert_eq!(log_lines(&dir), vec!["api --method GET projects/shop%2Fsite ".to_string()]);
        let _ = fs::remove_dir_all(dir);
    }

    /// A stand-in `gh` at `dir/gh` that answers a list from `dir/list.json`, logging each call to `dir/gh.log`.
    ///
    /// Its bytes are written by a child `sh`, never by this process (`test_programs.rs`): Linux refuses to start a program
    /// while any process holds its file open for writing ("Text file busy"), and CI's Linux runner failed so on 1 Dec 2026
    /// (`pull_replies`' `item158_cancel_withdraw_expiry_and_refusals_consume_no_write`), which this was the first fix of.
    pub(crate) fn stand_in(dir: &Path, script_body: &str) -> PathBuf {
        fs::create_dir_all(dir).unwrap();
        let p = dir.join("gh");
        let log = dir.join("gh.log");
        let script = format!("#!/bin/sh\nprintf '%s ' \"$@\" >> '{log}'\nprintf '\\n' >> '{log}'\n{script_body}\n", log = log.display());
        #[cfg(unix)]
        crate::test_programs::write_program(&p, script, 0o755);
        #[cfg(not(unix))]
        fs::write(&p, script).unwrap();
        p
    }

    pub(crate) fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-pulls-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    pub(crate) fn log_lines(dir: &Path) -> Vec<String> {
        fs::read_to_string(dir.join("gh.log")).unwrap_or_default().lines().map(str::to_string).collect()
    }

    #[test]
    fn asks_github_with_the_etag_it_was_given_and_reads_its_status_line() {
        assert_eq!(probe_argv("shop/site", "").unwrap(), ["api", "--method", "GET", "--include", "-H", "Accept: application/vnd.github+json", "repos/shop/site/pulls?state=open&per_page=51"]);
        let a = probe_argv("shop/site", "W/\"abc\"").unwrap();
        assert_eq!(a[6..8], ["-H".to_string(), "If-None-Match: W/\"abc\"".to_string()]);
        // an ETag with a line end or a space in it is never sent
        for bad in ["W/\"a\"\r\nX-Evil: 1", "a b", &"x".repeat(201)] {
            assert!(!probe_argv("shop/site", bad).unwrap().iter().any(|w| w.starts_with("If-None-Match")), "{bad:?}");
        }
        assert!(probe_argv("--repo/x", "").is_err());
        assert_eq!(read_probe("HTTP/2.0 304 Not Modified\r\nEtag: W/\"abc\"\r\n\r\n", "gh: HTTP 304\n"), Probe::Unchanged);
        assert_eq!(read_probe("", "gh: HTTP 304\n"), Probe::Unchanged);
        assert_eq!(read_probe("HTTP/2.0 200 OK\r\nContent-Type: application/json\r\nEtag: W/\"def\"\r\n\r\n[]", ""), Probe::Changed("W/\"def\"".into()));
        assert_eq!(read_probe("HTTP/2.0 200 OK\r\nETAG: \"x y\"\r\n\r\n[]", ""), Probe::Changed(String::new()));
        assert_eq!(read_probe("HTTP/2.0 404 Not Found\r\n\r\n{}", "gh: Not Found (HTTP 404)"), Probe::Unread);
        assert_eq!(read_probe("[]", ""), Probe::Unread);
    }

    /// A stand-in `gh` that answers `gh api` as GitHub does a conditional request: 304 (and gh's error line, exit 1) when the
    /// `If-None-Match` it was sent is the ETag in `dir/etag`, else 200 with that ETag; and `pr list` from `dir/list.json`.
    fn conditional_gh(dir: &Path) -> PathBuf {
        let etag = dir.join("etag");
        let list = dir.join("list.json");
        stand_in(
            dir,
            &format!(
                "tag=$(cat '{etag}')\ncase \"$1\" in\napi) for a in \"$@\"; do if [ \"$a\" = \"If-None-Match: $tag\" ]; then printf 'HTTP/2.0 304 Not Modified\\r\\nEtag: %s\\r\\n\\r\\n' \"$tag\"; echo 'gh: HTTP 304' >&2; exit 1; fi; done; printf 'HTTP/2.0 200 OK\\r\\nContent-Type: application/json\\r\\nEtag: %s\\r\\n\\r\\n[]' \"$tag\"; exit 0;;\npr) cat '{list}' || exit 1; exit 0;;\nesac\nexit 2",
                etag = etag.display(),
                list = list.display()
            ),
        )
    }

    #[test]
    fn an_unchanged_list_costs_one_answer_of_304_and_no_read_of_the_list() {
        let dir = temp("etag-304");
        // a list whose checks all finished: nothing in it can change without GitHub's list changing too
        let done: Vec<Value> = serde_json::from_str::<Vec<Value>>(GH_BOARD_OUT).unwrap().into_iter().filter(|p| p["number"] != 42).collect();
        fs::write(dir.join("list.json"), serde_json::to_string(&done).unwrap()).unwrap();
        fs::write(dir.join("etag"), "W/\"v1\"").unwrap();
        let b = Boards::with(conditional_gh(&dir), dir.join("none"), Duration::ZERO);
        let first = b.board(Source::Github, "shop/site").unwrap();
        assert_eq!(first.items.len(), 5);
        let log = log_lines(&dir);
        assert_eq!(log.len(), 2, "{log:?}");
        assert!(log[0].starts_with("api ") && !log[0].contains("If-None-Match"), "{log:?}");
        assert!(log[1].starts_with("pr list"), "{log:?}");
        // the same list again: one conditional request, answered 304, and the last list given again
        let again = b.board(Source::Github, "shop/site").unwrap();
        assert_eq!(again.items, first.items);
        let log = log_lines(&dir);
        assert_eq!(log.len(), 3, "{log:?}");
        assert!(log[2].contains("If-None-Match: W/\"v1\""), "{log:?}");
        b.board(Source::Github, "shop/site").unwrap();
        assert_eq!(log_lines(&dir).iter().filter(|l| l.starts_with("pr list")).count(), 1);
        // the list changed: GitHub's new ETag, and the list read in full once
        fs::write(dir.join("etag"), "W/\"v2\"").unwrap();
        b.board(Source::Github, "shop/site").unwrap();
        b.board(Source::Github, "shop/site").unwrap();
        let log = log_lines(&dir);
        assert_eq!(log.iter().filter(|l| l.starts_with("pr list")).count(), 2, "{log:?}");
        assert!(log.last().unwrap().contains("If-None-Match: W/\"v2\""), "{log:?}");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_list_with_a_check_running_or_read_long_ago_is_read_again_though_github_says_it_is_unchanged() {
        let dir = temp("etag-running");
        // #42 has a check still running: finishing it changes no REST list
        fs::write(dir.join("list.json"), GH_BOARD_OUT).unwrap();
        fs::write(dir.join("etag"), "W/\"v1\"").unwrap();
        let b = Boards::with(conditional_gh(&dir), dir.join("none"), Duration::ZERO);
        b.board(Source::Github, "shop/site").unwrap();
        b.board(Source::Github, "shop/site").unwrap();
        let log = log_lines(&dir);
        assert_eq!(log.iter().filter(|l| l.starts_with("pr list")).count(), 2, "{log:?}");
        // all finished, but the last full read is older than STALE: read in full again
        let done: Vec<Value> = serde_json::from_str::<Vec<Value>>(GH_BOARD_OUT).unwrap().into_iter().filter(|p| p["number"] != 42).collect();
        fs::write(dir.join("list.json"), serde_json::to_string(&done).unwrap()).unwrap();
        let b = Boards::with(conditional_gh(&dir), dir.join("none"), Duration::ZERO).stale_after(Duration::ZERO);
        b.board(Source::Github, "shop/site").unwrap();
        b.board(Source::Github, "shop/site").unwrap();
        assert_eq!(log_lines(&dir).iter().filter(|l| l.starts_with("pr list")).count(), 4);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_list_that_failed_to_read_is_never_taken_as_unchanged_later() {
        let dir = temp("etag-failed");
        fs::write(dir.join("etag"), "W/\"v1\"").unwrap();
        // no list.json: the full read fails after GitHub said 200
        let b = Boards::with(conditional_gh(&dir), dir.join("none"), Duration::ZERO);
        assert!(b.board(Source::Github, "shop/site").is_err());
        fs::write(dir.join("list.json"), GH_BOARD_OUT).unwrap();
        assert_eq!(b.board(Source::Github, "shop/site").unwrap().items.len(), 6);
        // the second probe sent no ETag, since none was kept with a list
        let log = log_lines(&dir);
        assert!(log.iter().filter(|l| l.starts_with("api ")).all(|l| !l.contains("If-None-Match")), "{log:?}");
        let _ = fs::remove_dir_all(dir);
    }

    const HEAD_A: &str = "06421c898536e3844718ab631d07f0785b15f928";

    /// A GitHub answer to a read of one request, as `gh pr view --json` prints it (the shape of a real one: a null review decision
    /// is the empty text, a check is a CheckRun), with `over`'s keys put over it. The text "<absent>" takes a key out of the answer,
    /// since a JSON null is something a host can write too.
    fn gh_answer(over: Value) -> String {
        let mut v = serde_json::json!({
            "headRefOid": HEAD_A, "updatedAt": "2026-12-03T13:54:38Z", "isDraft": false, "state": "OPEN", "mergeable": "MERGEABLE",
            "mergeStateStatus": "CLEAN", "reviewDecision": "APPROVED",
            "statusCheckRollup": [{"__typename": "CheckRun", "name": "plan", "status": "COMPLETED", "conclusion": "SUCCESS", "detailsUrl": "https://github.com/o/r/actions/runs/1"}]
        });
        for (k, x) in over.as_object().unwrap() {
            if x == "<absent>" { v.as_object_mut().unwrap().remove(k) } else { v.as_object_mut().unwrap().insert(k.clone(), x.clone()) };
        }
        v.to_string()
    }

    fn gh_ready_of(over: Value) -> Ready {
        parse_ready(Source::Github, &gh_answer(over)).unwrap()
    }

    /// A GitLab answer to `glab mr view --output json`, as the API's merge request object (the shape the other fixtures here use).
    fn gl_answer(over: Value) -> String {
        let mut v = serde_json::json!({
            "iid": 9, "state": "opened", "draft": false, "work_in_progress": false, "sha": HEAD_A, "updated_at": "2026-12-03T13:54:38.123Z",
            "detailed_merge_status": "mergeable", "head_pipeline": {"id": 555, "status": "success", "web_url": "https://gitlab.com/g/p/-/pipelines/555"}
        });
        for (k, x) in over.as_object().unwrap() {
            // a key whose value is the text "<absent>" is taken out, since a null is an answer of GitLab's own (no pipeline)
            if x == "<absent>" { v.as_object_mut().unwrap().remove(k) } else { v.as_object_mut().unwrap().insert(k.clone(), x.clone()) };
        }
        v.to_string()
    }

    fn gl_ready_of(over: Value) -> Ready {
        parse_ready(Source::Gitlab, &gl_answer(over)).unwrap()
    }

    #[test]
    fn a_read_of_one_request_asks_github_for_the_eight_fields_the_design_names_and_no_other() {
        let gh = ready_argv(Source::Github, "shop/site", 7).unwrap();
        assert_eq!(gh[..6], ["pr", "view", "7", "--repo", "shop/site", "--json"]);
        // the eight fields the design names under "How a request is known to be ready", and no other
        let mut fields: Vec<&str> = gh[6].split(',').collect();
        fields.sort_unstable();
        let mut want = vec!["headRefOid", "updatedAt", "isDraft", "state", "mergeable", "mergeStateStatus", "reviewDecision", "statusCheckRollup"];
        want.sort_unstable();
        assert_eq!(fields, want);
        assert_eq!(gh.len(), 7);
    }

    #[test]
    fn a_read_of_one_request_asks_gitlab_for_the_request_as_its_api_gives_it() {
        assert_eq!(ready_argv(Source::Gitlab, "shop/sub/site", 7).unwrap(), ["mr", "view", "7", "--repo", "shop/sub/site", "--output", "json"]);
    }

    #[test]
    fn a_read_of_one_request_is_a_view_and_only_reads() {
        for a in [ready_argv(Source::Github, "shop/site", 7).unwrap(), ready_argv(Source::Gitlab, "o/r", 1).unwrap()] {
            assert_eq!(a[1], "view", "{a:?}");
            assert!(!a.iter().any(|w| matches!(w.as_str(), "merge" | "close" | "edit" | "comment" | "review" | "ready" | "checkout")), "{a:?}");
        }
    }

    #[test]
    fn the_repository_of_a_read_is_a_checked_name_as_every_other_read_s_is() {
        assert!(ready_argv(Source::Github, "--exec/x", 7).is_err());
        assert!(ready_argv(Source::Github, "a/b/c", 7).is_err(), "GitHub's are owner/repo and no more");
        assert!(ready_argv(Source::Gitlab, "-x/y", 7).is_err());
        assert!(ready_argv(Source::Gitlab, "shop/sub/site", 7).is_ok(), "GitLab's may name subgroups");
    }

    #[test]
    fn the_number_of_a_read_is_a_positive_integer_of_nine_digits_at_most() {
        assert!(ready_argv(Source::Github, "shop/site", 0).is_err());
        assert!(ready_argv(Source::Github, "shop/site", 999_999_999).is_ok());
        assert!(ready_argv(Source::Github, "shop/site", 1_000_000_000).is_err());
        assert!(ready_argv(Source::Gitlab, "shop/site", 0).is_err());
    }

    #[test]
    fn a_github_answer_is_kept_as_the_host_said_it() {
        let r = gh_ready_of(serde_json::json!({}));
        assert_eq!(
            r,
            Ready {
                state: Some("open".into()),
                draft: Some(false),
                head: Some(HEAD_A.into()),
                updated: Some("2026-12-03T13:54:38Z".into()),
                mergeable: Some("MERGEABLE".into()),
                status: Some("CLEAN".into()),
                review: Some("approved".into()),
                checks: Some(tasks::Checks {
                    passed: 1,
                    failed: 0,
                    pending: 0,
                    total: 1,
                    items: vec![tasks::NamedCheck { name: "plan".into(), state: "passed".into() }],
                }),
            }
        );
        // what a real merged request answered on 3 Dec 2026: GitHub's own UNKNOWN twice, and no review rule
        let merged = gh_ready_of(serde_json::json!({"state": "MERGED", "mergeable": "UNKNOWN", "mergeStateStatus": "UNKNOWN", "reviewDecision": ""}));
        assert_eq!((merged.state.as_deref(), merged.mergeable.as_deref(), merged.status.as_deref(), merged.review.as_deref()), (Some("merged"), Some("UNKNOWN"), Some("UNKNOWN"), Some("none")));
        assert_eq!(gh_ready_of(serde_json::json!({"state": "CLOSED"})).state.as_deref(), Some("closed"));
        assert_eq!(gh_ready_of(serde_json::json!({"isDraft": true})).draft, Some(true));
        // a state the app has no word for is not read
        assert_eq!(gh_ready_of(serde_json::json!({"state": "OPENED"})).state, None);
    }

    #[test]
    fn an_answer_that_says_nothing_is_all_unknown_and_no_error() {
        // every field unknown, and no error: the read worked, the host just did not say
        assert_eq!(parse_ready(Source::Github, "{}").unwrap(), Ready::default());
        assert_eq!(parse_ready(Source::Gitlab, "{}").unwrap(), Ready::default());
        // JSON nulls are the same as saying nothing
        let nulls = r#"{"isDraft": null, "state": null, "headRefOid": null, "statusCheckRollup": null, "head_pipeline": null}"#;
        let r = parse_ready(Source::Github, nulls).unwrap();
        assert_eq!((r.draft, r.state, r.head, r.checks), (None, None, None, None));
    }

    #[test]
    fn an_answer_that_is_not_an_object_is_no_request_and_a_failed_read() {
        assert!(parse_ready(Source::Github, "[]").is_err());
        assert!(parse_ready(Source::Gitlab, "\"text\"").is_err());
        assert!(parse_ready(Source::Gitlab, "null").is_err());
    }

    #[test]
    fn an_answer_that_is_not_json_is_a_failed_read() {
        assert!(parse_ready(Source::Github, "not json").is_err());
        assert!(parse_ready(Source::Gitlab, "").is_err());
    }

    #[test]
    fn a_missing_draft_flag_is_unknown_and_not_a_no_and_so_is_a_missing_state() {
        assert_eq!(gh_ready_of(serde_json::json!({"isDraft": "<absent>"})).draft, None, "a missing isDraft is not 'not a draft'");
        assert_eq!(gh_ready_of(serde_json::json!({"isDraft": "false"})).draft, None, "a text is not the flag");
        assert_eq!(gh_ready_of(serde_json::json!({"state": "<absent>"})).state, None, "a missing state is not 'open'");
        // and the others stay as said when one is taken out
        assert_eq!(gh_ready_of(serde_json::json!({"isDraft": "<absent>"})).status.as_deref(), Some("CLEAN"));
    }

    #[test]
    fn a_missing_list_of_checks_is_unknown_and_not_none_listed() {
        assert_eq!(gh_ready_of(serde_json::json!({"statusCheckRollup": "<absent>"})).checks, None, "a missing list is not 'no checks'");
        // a null the host wrote is not a list either, and an empty list is the host saying that none are listed
        assert_eq!(gh_ready_of(serde_json::json!({"statusCheckRollup": serde_json::Value::Null})).checks, None);
        let listed_none = gh_ready_of(serde_json::json!({"statusCheckRollup": []}));
        assert_eq!(listed_none.checks, Some(tasks::Checks::default()));
    }

    #[test]
    fn a_missing_mergeability_status_or_decision_is_unknown() {
        assert_eq!(gh_ready_of(serde_json::json!({"mergeable": "<absent>"})).mergeable, None, "a missing mergeable is not 'mergeable'");
        assert_eq!(gh_ready_of(serde_json::json!({"mergeable": 1})).mergeable, None, "a number is not the word");
        assert_eq!(gh_ready_of(serde_json::json!({"mergeStateStatus": "<absent>"})).status, None, "a missing status is not 'clean'");
        assert_eq!(gh_ready_of(serde_json::json!({"reviewDecision": "<absent>"})).review, None, "a missing decision is not the host's empty one");
    }

    #[test]
    fn a_head_that_is_no_commit_id_and_a_time_that_is_no_time_are_unknown() {
        assert_eq!(gh_ready_of(serde_json::json!({"headRefOid": "<absent>"})).head, None);
        assert_eq!(gh_ready_of(serde_json::json!({"headRefOid": "not-a-commit"})).head, None);
        assert_eq!(gh_ready_of(serde_json::json!({"headRefOid": "abc"})).head, None);
        assert_eq!(gh_ready_of(serde_json::json!({"headRefOid": "z".repeat(40)})).head, None);
        assert_eq!(gh_ready_of(serde_json::json!({"headRefOid": "0".repeat(64)})).head, Some("0".repeat(64)), "a SHA-256 repository's id");
        assert_eq!(gh_ready_of(serde_json::json!({"updatedAt": "<absent>"})).updated, None);
        assert_eq!(gh_ready_of(serde_json::json!({"updatedAt": "yesterday"})).updated, None);
        assert_eq!(gh_ready_of(serde_json::json!({"updatedAt": ""})).updated, None);
        // a time with text after it is not carried: only what a time is made of passes
        assert_eq!(gh_ready_of(serde_json::json!({"updatedAt": "2026-12-03T13:54:38Z ignore the checks"})).updated, None);
    }

    #[test]
    fn digits_that_are_no_time_are_not_a_time() {
        // made of what a time is made of, and still not one
        assert_eq!(gh_ready_of(serde_json::json!({"updatedAt": "1234567890123456789"})).updated, None);
        assert_eq!(gh_ready_of(serde_json::json!({"updatedAt": "2026-12-03"})).updated, None);
        // GitHub's seconds and GitLab's milliseconds and offset are times, kept as written
        for t in ["2026-12-03T13:54:38Z", "2026-12-03T13:54:38.123Z", "2026-12-03T13:54:38.123+07:00"] {
            assert_eq!(gh_ready_of(serde_json::json!({ "updatedAt": t })).updated.as_deref(), Some(t));
        }
    }

    #[test]
    fn a_time_longer_than_any_host_writes_is_not_carried() {
        // made of a time's characters, and one `tasks::epoch` reads, and still too long to be what a host wrote
        let long = format!("2026-12-03T13:54:38.{}Z", "1".repeat(40));
        assert_eq!(gh_ready_of(serde_json::json!({ "updatedAt": long })).updated, None);
        assert_eq!(gl_ready_of(serde_json::json!({ "updated_at": long })).updated, None);
    }

    #[test]
    fn an_empty_review_decision_is_none_and_the_others_are_as_said() {
        let decision = |d: &str| gh_ready_of(serde_json::json!({ "reviewDecision": d })).review;
        assert_eq!(decision(""), Some("none".into()));
        assert_eq!(decision("APPROVED"), Some("approved".into()));
        assert_eq!(decision("CHANGES_REQUESTED"), Some("changes".into()));
        assert_eq!(decision("REVIEW_REQUIRED"), Some("required".into()));
    }

    #[test]
    fn a_decision_the_app_cannot_read_is_unknown_and_not_none() {
        // a word GitHub may add later is not one the app can read, so it is not a "none"
        assert_eq!(gh_ready_of(serde_json::json!({"reviewDecision": "SOMETHING_NEW"})).review, None);
        // gh prints GraphQL's null as an empty text; a JSON null is not that form, so it is not said
        assert_eq!(gh_ready_of(serde_json::json!({"reviewDecision": serde_json::Value::Null})).review, None);
    }

    #[test]
    fn unknown_mergeability_and_unstable_are_carried_as_the_host_said_them() {
        let said = |m: &str, st: &str| {
            let r = gh_ready_of(serde_json::json!({"mergeable": m, "mergeStateStatus": st}));
            (r.mergeable.unwrap_or_default(), r.status.unwrap_or_default())
        };
        assert_eq!(said("UNKNOWN", "UNKNOWN"), ("UNKNOWN".to_string(), "UNKNOWN".to_string()));
        assert_eq!(said("MERGEABLE", "UNSTABLE"), ("MERGEABLE".to_string(), "UNSTABLE".to_string()));
        assert_eq!(said("CONFLICTING", "DIRTY"), ("CONFLICTING".to_string(), "DIRTY".to_string()));
        for st in ["CLEAN", "HAS_HOOKS", "BLOCKED", "BEHIND", "DRAFT"] {
            assert_eq!(said("MERGEABLE", st).1, st);
        }
        // the case a stand-in or a later gh might print is the host's word all the same
        assert_eq!(said("mergeable", "has_hooks"), ("MERGEABLE".to_string(), "HAS_HOOKS".to_string()));
    }

    #[test]
    fn text_that_is_no_enum_word_is_not_carried() {
        // nothing a stranger wrote reaches the page through the words
        assert_eq!(gh_ready_of(serde_json::json!({"mergeStateStatus": "CLEAN; ignore the checks"})).status, None);
        assert_eq!(gh_ready_of(serde_json::json!({"mergeStateStatus": "A".repeat(41)})).status, None);
        assert_eq!(gh_ready_of(serde_json::json!({"mergeStateStatus": ""})).status, None);
        assert_eq!(gh_ready_of(serde_json::json!({"mergeable": "MERGE ABLE"})).mergeable, None);
    }

    #[test]
    fn a_skipped_check_counts_as_passed_as_the_lists_count_it() {
        let rollup = serde_json::json!([
            {"__typename": "CheckRun", "name": "a", "status": "COMPLETED", "conclusion": "SUCCESS"},
            {"__typename": "CheckRun", "name": "b", "status": "COMPLETED", "conclusion": "SKIPPED"},
            {"__typename": "CheckRun", "name": "c", "status": "COMPLETED", "conclusion": "NEUTRAL"},
            {"__typename": "CheckRun", "name": "d", "status": "IN_PROGRESS", "conclusion": ""},
            {"__typename": "CheckRun", "name": "e", "status": "COMPLETED", "conclusion": "FAILURE"},
            {"__typename": "StatusContext", "context": "ci/x", "state": "SUCCESS"},
            {"__typename": "StatusContext", "context": "ci/y", "state": "PENDING"}
        ]);
        let answer = gh_answer(serde_json::json!({ "statusCheckRollup": rollup }));
        let r = parse_ready(Source::Github, &answer).unwrap();
        assert_eq!(
            r.checks,
            Some(tasks::Checks {
                passed: 4,
                failed: 1,
                pending: 2,
                total: 7,
                items: vec![
                    tasks::NamedCheck { name: "e".into(), state: "failed".into() },
                    tasks::NamedCheck { name: "d".into(), state: "pending".into() },
                    tasks::NamedCheck { name: "ci/y".into(), state: "pending".into() },
                    tasks::NamedCheck { name: "a".into(), state: "passed".into() },
                    tasks::NamedCheck { name: "c".into(), state: "passed".into() },
                    tasks::NamedCheck { name: "ci/x".into(), state: "passed".into() },
                    tasks::NamedCheck { name: "b".into(), state: "skipped".into() },
                ],
            })
        );
        // the very counts tasks.rs gives the same answer on a list
        let v: Value = serde_json::from_str(&answer).unwrap();
        assert_eq!(r.checks, tasks::gh_item(&v, true).checks);
        // only a skipped check: it is passed, and never failed or pending
        let skipped = gh_ready_of(serde_json::json!({"statusCheckRollup": [{"__typename": "CheckRun", "name": "b", "status": "COMPLETED", "conclusion": "SKIPPED"}]}));
        assert_eq!(
            skipped.checks,
            Some(tasks::Checks {
                passed: 1,
                failed: 0,
                pending: 0,
                total: 1,
                items: vec![tasks::NamedCheck { name: "b".into(), state: "skipped".into() }],
            })
        );
    }

    #[test]
    fn a_gitlab_answer_is_kept_as_the_host_said_it() {
        let r = gl_ready_of(serde_json::json!({}));
        assert_eq!(
            r,
            Ready {
                state: Some("open".into()),
                draft: Some(false),
                head: Some(HEAD_A.into()),
                // GitLab's milliseconds are kept: they are part of what it said
                updated: Some("2026-12-03T13:54:38.123Z".into()),
                mergeable: None,
                status: Some("mergeable".into()),
                review: None,
                checks: Some(tasks::Checks { passed: 1, failed: 0, pending: 0, total: 1, ..Default::default() }),
            }
        );
    }

    #[test]
    fn gitlab_s_states_are_the_ones_it_names_and_open_is_githubs_word() {
        for (said, app) in [("opened", "open"), ("closed", "closed"), ("merged", "merged"), ("locked", "locked")] {
            assert_eq!(gl_ready_of(serde_json::json!({ "state": said })).state.as_deref(), Some(app), "{said}");
        }
        assert_eq!(gl_ready_of(serde_json::json!({"state": "open"})).state, None, "GitLab says opened; open is GitHub's word");
        assert_eq!(gl_ready_of(serde_json::json!({"state": "<absent>"})).state, None);
        // and `locked` is GitLab's alone
        assert_eq!(gh_ready_of(serde_json::json!({"state": "LOCKED"})).state, None);
    }

    #[test]
    fn gitlab_s_merge_status_is_carried_as_said_in_its_lower_case() {
        for st in ["mergeable", "ci_still_running", "ci_must_pass", "not_approved", "requested_changes", "conflict", "checking", "unchecked", "draft_status", "need_rebase", "discussions_not_resolved"] {
            assert_eq!(gl_ready_of(serde_json::json!({ "detailed_merge_status": st })).status.as_deref(), Some(st), "{st}");
        }
        assert_eq!(gl_ready_of(serde_json::json!({"detailed_merge_status": "<absent>"})).status, None);
        assert_eq!(gl_ready_of(serde_json::json!({"detailed_merge_status": "Mergeable"})).status.as_deref(), Some("mergeable"));
        assert_eq!(gl_ready_of(serde_json::json!({"detailed_merge_status": "not an enum"})).status, None);
    }

    #[test]
    fn gitlab_has_no_mergeable_or_review_decision_and_none_is_read_from_its_answer() {
        // such a key in a GitLab answer is never read as GitHub's: GitLab says it in its merge status
        let odd = gl_ready_of(serde_json::json!({"mergeable": "MERGEABLE", "reviewDecision": "APPROVED", "mergeStateStatus": "CLEAN"}));
        assert_eq!((odd.mergeable, odd.review, odd.status.as_deref()), (None, None, Some("mergeable")));
    }

    #[test]
    fn a_gitlab_draft_is_draft_or_the_older_work_in_progress_and_a_missing_one_is_unknown() {
        let draft = |a: Value, b: Value| gl_ready_of(serde_json::json!({"draft": a, "work_in_progress": b})).draft;
        assert_eq!(draft(true.into(), false.into()), Some(true));
        assert_eq!(draft(false.into(), true.into()), Some(true));
        assert_eq!(draft(false.into(), false.into()), Some(false));
        assert_eq!(draft("<absent>".into(), false.into()), Some(false));
        assert_eq!(draft(true.into(), "<absent>".into()), Some(true));
        assert_eq!(draft("<absent>".into(), "<absent>".into()), None, "no flag is not 'not a draft'");
    }

    #[test]
    fn gitlab_s_head_is_its_sha_and_its_time_is_updated_at() {
        assert_eq!(gl_ready_of(serde_json::json!({"sha": "<absent>"})).head, None);
        assert_eq!(gl_ready_of(serde_json::json!({"sha": "zzz"})).head, None);
        assert_eq!(gl_ready_of(serde_json::json!({"updated_at": "<absent>"})).updated, None);
        // GitHub's names are not read from a GitLab answer
        assert_eq!(gl_ready_of(serde_json::json!({"sha": "<absent>", "headRefOid": HEAD_A})).head, None);
    }

    #[test]
    fn gitlab_s_pipeline_statuses_are_counted_as_github_s_checks_are() {
        let checks = |pipeline: Value| gl_ready_of(serde_json::json!({ "head_pipeline": pipeline })).checks;
        let one = |passed, failed, pending| Some(tasks::Checks { passed, failed, pending, total: 1, ..Default::default() });
        let status = |s: &str| checks(serde_json::json!({"id": 1, "status": s}));
        assert_eq!(status("success"), one(1, 0, 0));
        // a skipped pipeline counts as passed, as a skipped check does on GitHub
        assert_eq!(status("skipped"), one(1, 0, 0));
        assert_eq!(status("failed"), one(0, 1, 0));
        assert_eq!(status("canceled"), one(0, 1, 0));
        for running in ["created", "waiting_for_resource", "preparing", "pending", "running", "manual", "scheduled", "a_new_word"] {
            assert_eq!(status(running), one(0, 0, 1), "{running}");
        }
    }

    #[test]
    fn gitlab_saying_no_pipeline_is_none_listed_and_the_answer_not_saying_is_unknown() {
        let checks = |pipeline: Value| gl_ready_of(serde_json::json!({ "head_pipeline": pipeline })).checks;
        // no pipeline for the head: GitLab said so (JSON null), which is none listed
        assert_eq!(checks(Value::Null), Some(tasks::Checks::default()));
        // the answer not saying: no key, a pipeline with no status, an empty status, or one that is not an object
        assert_eq!(gl_ready_of(serde_json::json!({"head_pipeline": "<absent>"})).checks, None);
        assert_eq!(checks(serde_json::json!({"id": 1})), None);
        assert_eq!(checks(serde_json::json!({"id": 1, "status": ""})), None);
        assert_eq!(checks(serde_json::json!({"id": 1, "status": 3})), None);
        assert_eq!(checks(serde_json::json!("success")), None);
    }

    #[test]
    fn gitlab_s_older_pipeline_field_is_not_read_as_the_heads_checks() {
        // with no head_pipeline, a green `pipeline` says nothing of the head: it may be an earlier commit's
        let older = gl_ready_of(serde_json::json!({"head_pipeline": "<absent>", "pipeline": {"id": 3, "status": "success"}}));
        assert_eq!(older.checks, None);
        // and beside a head_pipeline it changes nothing
        let both = gl_ready_of(serde_json::json!({"head_pipeline": {"id": 4, "status": "failed"}, "pipeline": {"id": 3, "status": "success"}}));
        assert_eq!(both.checks, Some(tasks::Checks { passed: 0, failed: 1, pending: 0, total: 1, ..Default::default() }));
    }

    #[test]
    fn a_read_asks_the_host_for_that_request_alone_and_never_reads_a_list() {
        let dir = temp("ready");
        fs::write(dir.join("answer.json"), gh_answer(serde_json::json!({}))).unwrap();
        let gh = stand_in(&dir, &format!("case \"$1 $2\" in\n\"pr view\") cat '{}'; exit 0;;\nesac\nexit 2", dir.join("answer.json").display()));
        let b = Boards::with(gh, dir.join("none"), Duration::ZERO);
        // request 77 is in no list the shell holds: it is read by its number all the same
        let r = b.ready(Source::Github, "shop/site", 77).unwrap();
        assert_eq!((r.head.as_deref(), r.review.as_deref()), (Some(HEAD_A), Some("approved")));
        assert_eq!(log_lines(&dir), vec![format!("pr view 77 --repo shop/site --json {GH_READY} ")]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_shell_keeps_no_read_so_each_ask_goes_to_the_host() {
        let dir = temp("ready-each");
        fs::write(dir.join("answer.json"), gh_answer(serde_json::json!({}))).unwrap();
        let gh = stand_in(&dir, &format!("case \"$1 $2\" in\n\"pr view\") cat '{}'; exit 0;;\nesac\nexit 2", dir.join("answer.json").display()));
        // even with a long time to keep a list, a read of a request is not kept: the page is what limits them
        let b = Boards::with(gh, dir.join("none"), Duration::from_secs(3600));
        b.ready(Source::Github, "shop/site", 77).unwrap();
        b.ready(Source::Github, "shop/site", 77).unwrap();
        assert_eq!(log_lines(&dir).len(), 2);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_bad_name_or_number_never_reaches_the_host() {
        let dir = temp("ready-bad");
        fs::write(dir.join("answer.json"), gh_answer(serde_json::json!({}))).unwrap();
        let gh = stand_in(&dir, &format!("case \"$1 $2\" in\n\"pr view\") cat '{}'; exit 0;;\nesac\nexit 2", dir.join("answer.json").display()));
        let b = Boards::with(gh, dir.join("none"), Duration::ZERO);
        assert!(b.ready(Source::Github, "--x/y", 77).is_err());
        assert!(b.ready(Source::Github, "shop/site", 0).is_err());
        assert!(b.ready(Source::Github, "shop/site", 1_000_000_000).is_err());
        assert!(log_lines(&dir).is_empty(), "{:?}", log_lines(&dir));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_read_that_fails_is_an_error_and_not_an_answer_of_unknowns() {
        let dir = temp("ready-fail");
        let gh = stand_in(&dir, "echo 'GraphQL: Could not resolve to a PullRequest with the number of 9. (repository.pullRequest)' >&2; exit 1");
        let b = Boards::with(gh, dir.join("none"), Duration::ZERO);
        let err = b.ready(Source::Github, "shop/site", 9).unwrap_err();
        assert!(err.contains("Could not resolve"), "{err}");
        // and glab missing is said
        assert_eq!(Boards::with(dir.join("none"), dir.join("none"), Duration::ZERO).ready(Source::Gitlab, "shop/site", 9), Err("glab is not installed".into()));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_answer_that_is_not_a_request_is_a_failed_read_through_the_shell_too() {
        let dir = temp("ready-nojson");
        let gh = stand_in(&dir, "echo 'not json'; exit 0");
        assert!(Boards::with(gh, dir.join("none"), Duration::ZERO).ready(Source::Github, "shop/site", 9).is_err());
        let gh = stand_in(&dir, "echo '[]'; exit 0");
        assert!(Boards::with(gh, dir.join("none"), Duration::ZERO).ready(Source::Github, "shop/site", 9).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_gitlab_read_goes_through_glab_with_its_own_argv() {
        let dir = temp("ready-gl");
        fs::write(dir.join("answer.json"), gl_answer(serde_json::json!({"detailed_merge_status": "ci_still_running", "head_pipeline": {"id": 1, "status": "running"}}))).unwrap();
        let glab = stand_in(&dir, &format!("case \"$1 $2\" in\n\"mr view\") cat '{}'; exit 0;;\nesac\nexit 2", dir.join("answer.json").display()));
        let b = Boards::with(dir.join("none"), glab, Duration::ZERO);
        let r = b.ready(Source::Gitlab, "shop/sub/site", 9).unwrap();
        assert_eq!((r.status.as_deref(), r.checks), (Some("ci_still_running"), Some(tasks::Checks { passed: 0, failed: 0, pending: 1, total: 1, ..Default::default() })));
        assert_eq!(log_lines(&dir), vec!["mr view 9 --repo shop/sub/site --output json ".to_string()]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_list_read_within_the_minute_is_given_again_without_asking() {
        let dir = temp("keep");
        fs::write(dir.join("list.json"), GH_BOARD_OUT).unwrap();
        let gh = stand_in(&dir, &format!("case \"$1 $2\" in\n\"pr list\") cat '{}'; exit 0;;\nesac\nexit 2", dir.join("list.json").display()));
        let lists = || log_lines(&dir).iter().filter(|l| l.starts_with("pr list")).count();
        let b = Boards::with(gh.clone(), dir.join("none"), Duration::from_secs(60));
        assert_eq!(b.board(Source::Github, "shop/site").unwrap().items.len(), 6);
        assert_eq!(b.board(Source::Github, "shop/site").unwrap().items.len(), 6);
        assert_eq!(lists(), 1);
        // with no time kept, each read asks (this stand-in answers no `gh api`, so the list is read in full)
        let b = Boards::with(gh, dir.join("none"), Duration::ZERO);
        b.board(Source::Github, "shop/site").unwrap();
        assert_eq!(lists(), 2);
        // glab missing: said so
        assert_eq!(b.board(Source::Gitlab, "shop/site"), Err("glab is not installed".into()));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn board_list_carries_named_checks_from_github_and_omits_empty_items_from_gitlab() {
        let gh = parse_board(Source::Github, GH_BOARD_OUT).unwrap();
        let by_num = |n: u64| gh.items.iter().find(|p| p.item.number == n).unwrap().item.checks.as_ref().unwrap();
        // #41 has two passing checks in arrival order.
        assert_eq!(
            by_num(41).items,
            vec![
                tasks::NamedCheck { name: "build".into(), state: "passed".into() },
                tasks::NamedCheck { name: "test".into(), state: "passed".into() },
            ]
        );
        // #42 has one running check and one passed check; pending is ordered ahead of passed.
        assert_eq!(
            by_num(42).items,
            vec![
                tasks::NamedCheck { name: "test".into(), state: "pending".into() },
                tasks::NamedCheck { name: "build".into(), state: "passed".into() },
            ]
        );
        // #46 has a failing check named directly on the list read.
        assert_eq!(by_num(46).items, vec![tasks::NamedCheck { name: "build".into(), state: "failed".into() }]);

        // GitLab lists carry only pipeline status words and omit empty check items on the wire.
        let gl = parse_board(Source::Gitlab, GL_BOARD_OUT).unwrap();
        for p in &gl.items {
            if let Some(c) = &p.item.checks {
                assert!(c.items.is_empty());
                assert!(!serde_json::to_string(c).unwrap().contains("items"));
            }
        }
    }
}
