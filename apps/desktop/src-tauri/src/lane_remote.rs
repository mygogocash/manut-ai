//! How far a lane's branch is from its remote (item 146): the commits it has that the remote branch does not (ahead) and the
//! commits the remote branch has that it does not (behind), for the line a lane's row shows (src/code/LaneSync.tsx). The lane's
//! remote branch is its upstream when git has one set (`@{upstream}`), else the branch of the same name on `origin`, which a
//! push leaves behind as a remote-tracking branch even when it did not set an upstream. A lane whose branch has no such copy
//! reports the commits no remote branch holds, which is what a person asks of a branch that was never pushed, and none behind.
//! A repository with no remote at all reports nothing: every commit of its branch is "not pushed" there, which says nothing.
//!
//! This only reads what git already holds. It fetches nothing, so "behind" is as of the last fetch or push, and the row says so.
//! It runs through the lane's own `Git` runner after the checks every automatic read of a lane's folder passes (`lane_diff::opened`:
//! a folder the app made, listed by git as a worktree of the recorded repository, in a repository whose config names no program
//! git would run), and each count is read at most `CAP` commits deep, so a branch a very long way from its remote does not
//! walk a whole history. It also reads HEAD (`rev-parse`) and checks whether the work tree and index are clean (`ls-files --stage -z`
//! and `status --porcelain=v1 -z`, bounded by `LIMIT` and `tasks::MAX_OUT`), re-reading HEAD afterwards so a mid-read commit fails
//! closed to `clean: None`. Nothing is written, and no file paths or contents leave: only counts, a branch name, a commit hash,
//! and a cleanliness flag.

use std::path::Path;
use std::time::Duration;

use serde::Serialize;

use crate::lane::Git;
use crate::lane_source::branch_name;
use crate::lane_diff::opened;
use crate::tasks;

/// Counting stops after this many commits on either side: a count over `CAP` is sent as `CAP` + 1 and the page shows `999+`.
const CAP: usize = 1000;
/// How long one of the reads may take.
const LIMIT: Duration = Duration::from_secs(10);

/// `ahead` and `behind` are against `upstream` (`origin/kit/x`). With no `upstream` (the branch has no copy on a remote) `ahead`
/// is the commits no remote branch holds and `behind` is 0; with no remote at all, both are 0.
/// `head` is the folder's current commit id (40 or 64 lowercase hex characters), or None when unborn or unreadable.
/// `clean` is Some(true) when the work tree and index have no uncommitted changes or untracked files, Some(false) when any exist,
/// and None on an error, truncated output at `MAX_OUT`, or when the index carries a submodule/gitlink (mode 160000).
#[derive(Serialize, Debug, PartialEq)]
pub struct Remote {
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub head: Option<String>,
    pub clean: Option<bool>,
}

/// A full commit hash git printed (40 SHA-1 or 64 SHA-256 lowercase hex digits), or None for anything else.
fn parse_head(out: &str) -> Option<String> {
    let s = out.trim();
    let len = s.len();
    ((len == 40 || len == 64) && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then(|| s.to_string())
}

/// Whether NUL-separated `git ls-files --stage -z` output holds any gitlink/submodule entry (mode 160000).
fn has_gitlink(out: &str) -> bool {
    out.split('\0').any(|entry| entry.starts_with("160000 "))
}

/// The folder's HEAD commit id, or None on an unborn branch, error or unexpected output. Never fails the outer read.
fn head_of(git: &Git, wt: &Path) -> Option<String> {
    let ran = git.run_with(wt, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], LIMIT, &[]).ok()?;
    if ran.code != Some(0) {
        return None;
    }
    parse_head(&ran.out)
}

/// Reconciles the HEAD read before and after `clean_of`: if HEAD changed (or became unreadable) while checking cleanliness,
/// `clean` is no longer known to belong to `after`, so it fails closed to `None` and the later HEAD stands.
fn settle(before: Option<String>, clean: Option<bool>, after: Option<String>) -> (Option<String>, Option<bool>) {
    let clean = if before == after { clean } else { None };
    (after, clean)
}

/// Whether the folder has no uncommitted or untracked changes. Returns None on any error, output at or over `max_out`,
/// or when the index holds a submodule/gitlink (mode 160000), because `--ignore-submodules=all` cannot inspect inside submodules.
/// Never fails the outer read.
fn clean_of(git: &Git, wt: &Path, max_out: u64) -> Option<bool> {
    let stage = git.run_with(wt, &["ls-files", "--stage", "-z"], LIMIT, &[]).ok()?;
    if stage.code != Some(0) || (stage.out.len() as u64) >= max_out || has_gitlink(&stage.out) {
        return None;
    }
    let status = git.run_with(wt, &["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=all"], LIMIT, &[]).ok()?;
    if status.code != Some(0) || (status.out.len() as u64) >= max_out {
        return None;
    }
    Some(status.out.is_empty())
}

/// One number git printed for `rev-list --count`, or None for anything else.
fn parse_count(out: &str) -> Option<u32> {
    let mut words = out.split_whitespace();
    let n = words.next()?.parse().ok()?;
    words.next().is_none().then_some(n)
}

/// `git rev-list --count --max-count=<cap> <revs>` in `wt`: how many commits those revisions name, at most `cap`.
fn count(git: &Git, wt: &Path, revs: &[&str], cap: usize) -> Option<u32> {
    let max = format!("--max-count={cap}");
    let mut argv = vec!["rev-list", "--count", max.as_str()];
    argv.extend_from_slice(revs);
    argv.push("--");
    let ran = git.run_with(wt, &argv, LIMIT, &[]).ok()?;
    if ran.code != Some(0) {
        return None;
    }
    parse_count(&ran.out)
}

/// The remote branch the lane's branch is compared with and the revision that names it: its upstream when it has one, else the
/// branch of the same name on `origin` when that exists. The shown name is checked as a revision before anything runs with it.
fn upstream_of(git: &Git, wt: &Path) -> Option<(String, String)> {
    if let Some(name) = git.line(wt, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]).filter(|n| branch_name(n)) {
        return Some((name, "@{upstream}".to_string()));
    }
    let branch = git.line(wt, &["symbolic-ref", "--short", "-q", "HEAD"]).filter(|b| branch_name(b))?;
    let full = format!("refs/remotes/origin/{branch}");
    git.line(wt, &["rev-parse", "--verify", "--quiet", &full]).filter(|id| !id.is_empty())?;
    Some((format!("origin/{branch}"), full))
}

/// The lane `dir`'s branch against its remote. `Err` is a short code, as `lane_diff::read`'s: `not_a_lane`, `git_missing`,
/// `config:<setting>`, or `unread` when git did not answer.
pub fn read(home: &Path, dir: &str) -> Result<Remote, String> {
    read_capped(home, dir, CAP)
}

fn read_capped(home: &Path, dir: &str, cap: usize) -> Result<Remote, String> {
    read_with_limits(home, dir, cap, tasks::MAX_OUT)
}

fn read_with_limits(home: &Path, dir: &str, cap: usize, max_out: u64) -> Result<Remote, String> {
    let (git, wt, _) = opened(home, dir)?;
    let unread = || "unread".to_string();
    let before = head_of(&git, &wt);
    let raw_clean = clean_of(&git, &wt, max_out);
    let after = head_of(&git, &wt);
    let (head, clean) = settle(before, raw_clean, after);
    if let Some((name, rev)) = upstream_of(&git, &wt) {
        let ahead = count(&git, &wt, &["HEAD", "--not", &rev], cap).ok_or_else(unread)?;
        let behind = count(&git, &wt, &[&rev, "--not", "HEAD"], cap).ok_or_else(unread)?;
        return Ok(Remote { upstream: Some(name), ahead, behind, head, clean });
    }
    // no copy of this branch on a remote: what no remote branch holds, unless there is no remote to hold anything
    let remotes = git.run_with(&wt, &["remote"], LIMIT, &[]).map_err(|_| unread())?;
    if remotes.code != Some(0) {
        return Err(unread());
    }
    if remotes.out.trim().is_empty() {
        return Ok(Remote { upstream: None, ahead: 0, behind: 0, head, clean });
    }
    let ahead = count(&git, &wt, &["HEAD", "--not", "--remotes"], cap).ok_or_else(unread)?;
    Ok(Remote { upstream: None, ahead, behind: 0, head, clean })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lane;
    use crate::lane::tests::{commit_in, names, repo, sh};
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn git_s_count_is_one_number_and_nothing_else_is_taken() {
        assert_eq!(parse_count("3\n"), Some(3));
        assert_eq!(parse_count(" 12 \n"), Some(12));
        assert_eq!(parse_count("0"), Some(0));
        for bad in ["", "\n", "x", "3 1", "3\t1\n", "-1", "3.5", "99999999999999999999"] {
            assert_eq!(parse_count(bad), None, "{bad:?}");
        }
    }

    /// A lane `kit/x` of the test repository with a bare `origin` the repository's main branch was pushed to, and its folder.
    fn lane_with_origin(name: &str) -> Option<(PathBuf, PathBuf, PathBuf, PathBuf)> {
        let (home, d) = repo(name)?;
        let bare = crate::lane::tests::with_origin(&home, &d);
        let made = lane::make(&home, &d, &names(&["kit/x"])).unwrap();
        Some((home, d, bare, PathBuf::from(made.worktree)))
    }

    fn at(home: &Path, wt: &Path) -> Result<Remote, String> {
        read(home, &wt.to_string_lossy())
    }

    fn rev_head(wt: &Path) -> String {
        sh(wt, &["rev-parse", "HEAD"]).trim().to_string()
    }

    #[test]
    fn parse_head_accepts_only_40_or_64_lowercase_hex() {
        let h40 = "0123456789abcdef0123456789abcdef01234567";
        let h64 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        assert_eq!(parse_head(&format!("{h40}\n")), Some(h40.into()));
        assert_eq!(parse_head(&format!("  {h64}\r\n")), Some(h64.into()));
        for bad in ["", "abc", &h40.to_uppercase(), &format!("{h40}a"), &h40[..39], &format!("{h64}0"), &format!("{h40}\n{h40}"), &"g".repeat(40)] {
            assert_eq!(parse_head(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn has_gitlink_matches_only_mode_160000_entries() {
        assert!(!has_gitlink(""));
        assert!(!has_gitlink("100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 0\t160000 fake.txt\0"));
        assert!(has_gitlink("100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 0\ta.txt\0160000 bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb 0\tsub\0"));
    }

    #[test]
    fn settle_clears_clean_when_head_changes_during_read() {
        let a = Some("a".repeat(40));
        let b = Some("b".repeat(40));
        assert_eq!(settle(a.clone(), Some(true), a.clone()), (a.clone(), Some(true)));
        assert_eq!(settle(a.clone(), Some(false), a.clone()), (a.clone(), Some(false)));
        assert_eq!(settle(a.clone(), None, a.clone()), (a.clone(), None));
        assert_eq!(settle(None, Some(true), None), (None, Some(true)));
        assert_eq!(settle(a.clone(), Some(true), b.clone()), (b.clone(), None));
        assert_eq!(settle(a.clone(), Some(false), b.clone()), (b.clone(), None));
        assert_eq!(settle(a.clone(), Some(true), None), (None, None));
        assert_eq!(settle(None, Some(true), a.clone()), (a, None));
    }

    #[test]
    fn a_lane_never_pushed_counts_the_commits_no_remote_holds() {
        let Some((home, _, _, wt)) = lane_with_origin("lr-never") else { return };
        // a fresh lane is where main is, and main is on the remote: nothing to say
        let h0 = rev_head(&wt);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: None, ahead: 0, behind: 0, head: Some(h0), clean: Some(true) });
        commit_in(&wt, "one.txt", "1\n");
        commit_in(&wt, "two.txt", "2\n");
        let h2 = rev_head(&wt);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: None, ahead: 2, behind: 0, head: Some(h2), clean: Some(true) });
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_branch_pushed_without_an_upstream_is_found_by_its_name_on_origin() {
        let Some((home, _, _, wt)) = lane_with_origin("lr-name") else { return };
        commit_in(&wt, "one.txt", "1\n");
        sh(&wt, &["push", "-q", "origin", "kit/x"]);
        // pushed, so level with its copy
        let h1 = rev_head(&wt);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: Some("origin/kit/x".into()), ahead: 0, behind: 0, head: Some(h1), clean: Some(true) });
        commit_in(&wt, "two.txt", "2\n");
        commit_in(&wt, "three.txt", "3\n");
        let h3 = rev_head(&wt);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: Some("origin/kit/x".into()), ahead: 2, behind: 0, head: Some(h3), clean: Some(true) });
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn ahead_and_behind_are_counted_against_the_upstream_once_there_is_one() {
        let Some((home, d, bare, wt)) = lane_with_origin("lr-both") else { return };
        commit_in(&wt, "one.txt", "1\n");
        sh(&wt, &["push", "-q", "-u", "origin", "kit/x"]);
        // someone else puts two commits on the branch, and this lane makes one of its own
        let other = home.join("other");
        sh(&home, &["clone", "-q", &bare.to_string_lossy(), &other.to_string_lossy()]);
        sh(&other, &["checkout", "-q", "kit/x"]);
        commit_in(&other, "theirs1.txt", "a\n");
        commit_in(&other, "theirs2.txt", "b\n");
        sh(&other, &["push", "-q", "origin", "kit/x"]);
        commit_in(&wt, "mine.txt", "m\n");
        let hm = rev_head(&wt);
        // nothing was fetched, so the lane knows nothing of theirs yet
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: Some("origin/kit/x".into()), ahead: 1, behind: 0, head: Some(hm.clone()), clean: Some(true) });
        // after a fetch (the person's own, never the app's) both numbers show
        sh(&d, &["fetch", "-q", "origin"]);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: Some("origin/kit/x".into()), ahead: 1, behind: 2, head: Some(hm), clean: Some(true) });
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_repository_with_no_remote_says_nothing() {
        let Some((home, d)) = repo("lr-none") else { return };
        let wt = PathBuf::from(lane::make(&home, &d, &names(&["kit/x"])).unwrap().worktree);
        commit_in(&wt, "one.txt", "1\n");
        let h = rev_head(&wt);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: None, ahead: 0, behind: 0, head: Some(h), clean: Some(true) });
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn clean_is_false_for_untracked_staged_modified_or_deleted_files_and_none_for_gitlinks() {
        let Some((home, d)) = repo("lr-clean") else { return };
        let wt = PathBuf::from(lane::make(&home, &d, &names(&["kit/x"])).unwrap().worktree);
        assert_eq!(at(&home, &wt).unwrap().clean, Some(true));
        // untracked file makes clean Some(false)
        fs::write(wt.join("untracked.txt"), "hello\n").unwrap();
        assert_eq!(at(&home, &wt).unwrap().clean, Some(false));
        // staged file also makes clean Some(false)
        sh(&wt, &["add", "untracked.txt"]);
        assert_eq!(at(&home, &wt).unwrap().clean, Some(false));
        // committing restores Some(true)
        sh(&wt, &["commit", "-q", "-m", "add untracked"]);
        assert_eq!(at(&home, &wt).unwrap().clean, Some(true));
        // unstaged modification to a tracked file makes clean Some(false)
        fs::write(wt.join("untracked.txt"), "edited\n").unwrap();
        assert_eq!(at(&home, &wt).unwrap().clean, Some(false));
        sh(&wt, &["checkout", "--", "untracked.txt"]);
        assert_eq!(at(&home, &wt).unwrap().clean, Some(true));
        // deleting a tracked file makes clean Some(false)
        fs::remove_file(wt.join("untracked.txt")).unwrap();
        assert_eq!(at(&home, &wt).unwrap().clean, Some(false));
        sh(&wt, &["checkout", "--", "untracked.txt"]);
        assert_eq!(at(&home, &wt).unwrap().clean, Some(true));
        // a gitlink (mode 160000) in the index makes clean None so submodule changes are never claimed clean
        let h = rev_head(&wt);
        sh(&wt, &["update-index", "--add", "--cacheinfo", &format!("160000,{h},submod")]);
        assert_eq!(at(&home, &wt).unwrap().clean, None);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn clean_returns_none_when_ls_files_or_status_reaches_max_out() {
        let Some((home, d)) = repo("lr-maxout") else { return };
        let wt = PathBuf::from(lane::make(&home, &d, &names(&["kit/x"])).unwrap().worktree);
        commit_in(&wt, "tracked.txt", "hello\n");
        let stage_len = sh(&wt, &["ls-files", "--stage", "-z"]).len() as u64;
        assert!(stage_len > 0);
        // Strictly below max_out succeeds; at or above max_out fails closed to None.
        assert_eq!(read_with_limits(&home, &wt.to_string_lossy(), CAP, stage_len + 1).unwrap().clean, Some(true));
        assert_eq!(read_with_limits(&home, &wt.to_string_lossy(), CAP, stage_len).unwrap().clean, None);
        // Make status output longer than ls-files output to hit the status max_out check independently.
        let mut i = 0;
        loop {
            fs::write(wt.join(format!("untracked_long_name_{i:03}.txt")), "x\n").unwrap();
            let status_len = sh(&wt, &["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=all"]).len() as u64;
            if status_len > stage_len {
                assert_eq!(read_with_limits(&home, &wt.to_string_lossy(), CAP, status_len + 1).unwrap().clean, Some(false));
                assert_eq!(read_with_limits(&home, &wt.to_string_lossy(), CAP, status_len).unwrap().clean, None);
                break;
            }
            i += 1;
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn unborn_branch_reports_head_none_without_failing() {
        let Some((home, d)) = repo("lr-unborn") else { return };
        let wt = PathBuf::from(lane::make(&home, &d, &names(&["kit/x"])).unwrap().worktree);
        sh(&wt, &["checkout", "--orphan", "kit/unborn"]);
        sh(&wt, &["rm", "-rf", "-q", "."]);
        assert_eq!(at(&home, &wt).unwrap(), Remote { upstream: None, ahead: 0, behind: 0, head: None, clean: Some(true) });
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_count_stops_at_the_cap() {
        let Some((home, _, _, wt)) = lane_with_origin("lr-cap") else { return };
        for i in 0..5 {
            commit_in(&wt, &format!("f{i}.txt"), "x\n");
        }
        let got = read_capped(&home, &wt.to_string_lossy(), 3).unwrap();
        assert_eq!(got.ahead, 3, "{got:?}");
        assert_eq!(read_capped(&home, &wt.to_string_lossy(), 1000).unwrap().ahead, 5);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_folder_the_app_did_not_make_is_refused() {
        let Some((home, d, _, wt)) = lane_with_origin("lr-refused") else { return };
        for p in [d.to_string_lossy().into_owned(), wt.join("apps").to_string_lossy().into_owned(), "web-app".into(), "/no/such/folder".into(), String::new()] {
            assert_eq!(read(&home, &p).unwrap_err(), "not_a_lane", "{p}");
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_lane_whose_repository_names_a_clean_filter_is_not_read_by_itself() {
        let Some((home, d, _, wt)) = lane_with_origin("lr-filter") else { return };
        let marker = crate::lane::tests::filter_in(&home, &d, &wt);
        assert_eq!(at(&home, &wt).unwrap_err(), "config:filter.spy.clean");
        assert!(!marker.exists(), "a program ran: {}", fs::read_to_string(&marker).unwrap_or_default());
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn no_program_the_repository_names_runs_to_count() {
        let Some((home, d, _, wt)) = lane_with_origin("lr-programs") else { return };
        // the commit is made first: git run by the test itself would run the hooks below, and only the app's own read is on trial
        commit_in(&wt, "one.txt", "1\n");
        let marker = home.join("ran");
        let script = home.join("spy.sh");
        crate::test_programs::write_program(&script, format!("#!/bin/sh\necho ran >> '{}'\n", marker.display()), 0o755);
        let s = script.to_string_lossy().into_owned();
        // a file monitor and hooks, in the repository's own config and hooks
        sh(&d, &["config", "core.fsmonitor", &s]);
        for hook in ["post-index-change", "reference-transaction", "post-checkout"] {
            let h = d.join(".git/hooks").join(hook);
            fs::create_dir_all(h.parent().unwrap()).unwrap();
            crate::test_programs::write_program(&h, format!("#!/bin/sh\necho ran >> '{}'\n", marker.display()), 0o755);
        }
        assert_eq!(at(&home, &wt).unwrap().ahead, 1);
        assert!(!marker.exists(), "a program ran: {}", fs::read_to_string(&marker).unwrap_or_default());
        let _ = fs::remove_dir_all(home);
    }
}
