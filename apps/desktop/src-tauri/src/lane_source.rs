//! Explicit starting points for a lane, through lane.rs's bounded, noninteractive git runner.
use std::path::Path;
use serde::{Deserialize, Serialize};
use crate::{lane::{Git, FETCH_LIMIT, net_env, safe_rev}, tasks};

#[derive(Debug, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Source {
    Branch { branch: String, #[serde(default)] remote: String },
    Pull { source: String, repo: String, number: u32 },
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Branch {
    pub branch: String,
    /// Empty for a local branch; otherwise the configured remote's name.
    pub remote: String,
}

pub(crate) struct Chosen {
    pub branch: String,
    pub at: String,
    /// Set only when the same-named local branch needs to be created and track this ref.
    pub tracking: Option<String>,
}

/// Git's branch check also expands @{-1}, which must never choose another branch behind the picker.
pub(crate) fn branch_name(branch: &str) -> bool {
    !branch.is_empty() && !branch.starts_with('-') && branch != "HEAD" && !branch.ends_with('.')
        && !branch.contains("..") && !branch.contains("@{")
        && !branch.bytes().any(|b| b <= b' ' || b == 127 || b"~^:?*[\\".contains(&b))
        && branch.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !p.ends_with(".lock"))
}

fn branch_ok(git: &Git, cwd: &Path, branch: &str) -> bool {
    branch_name(branch) && git.line(cwd, &["check-ref-format", "--branch", branch]).as_deref() == Some(branch)
}

fn commit(git: &Git, cwd: &Path, reference: &str) -> Result<String, String> {
    git.line(cwd, &["rev-parse", "--verify", "--quiet", &format!("{reference}^{{commit}}")])
        .filter(|s| s.len() >= 40 && s.bytes().all(|b| b.is_ascii_hexdigit())).ok_or("no_branch".into())
}

pub(crate) fn checked_out(git: &Git, cwd: &Path, branch: &str) -> Result<bool, String> {
    let ran = git.run(cwd, &["worktree", "list", "--porcelain"])?;
    if ran.code != Some(0) || ran.out.len() as u64 >= tasks::MAX_OUT { return Err("unread".into()); }
    Ok(ran.out.lines().any(|l| l == format!("branch refs/heads/{branch}")))
}

/// The list uses refs already on disk. Symbolic remote HEADs are never branch choices. A row is checked by [`branch_name`] alone,
/// with no git process for each one: a project can hold hundreds of remote branches and the person waits for this list. The
/// branch that is chosen is checked by git's own `check-ref-format --branch` before anything uses it ([`resolve`]).
pub fn branches(home: &Path, cwd: &Path) -> Result<Vec<Branch>, String> {
    let git = Git::automatic(home)?;
    let remotes = remote_names(&git, cwd)?;
    let ran = git.run(cwd, &["for-each-ref", "--format=%(refname)%00%(symref)", "--", "refs/heads/", "refs/remotes/"])?;
    if ran.code != Some(0) || ran.out.len() as u64 >= tasks::MAX_OUT { return Err("unread".into()); }
    let mut out = Vec::new();
    for line in ran.out.lines() {
        let Some((reference, sym)) = line.split_once('\0') else { continue };
        if !sym.is_empty() { continue; }
        let (branch, remote) = if let Some(b) = reference.strip_prefix("refs/heads/") {
            (b, "")
        } else if let Some(rest) = reference.strip_prefix("refs/remotes/") {
            let Some(remote) = remotes.iter().find(|r| rest.starts_with(&format!("{r}/"))) else { continue };
            (&rest[remote.len()+1..], remote.as_str())
        } else { continue };
        if branch_name(branch) { out.push(Branch { branch: branch.into(), remote: remote.into() }); }
    }
    Ok(out)
}

fn remote_names(git: &Git, cwd: &Path) -> Result<Vec<String>, String> {
    let ran = git.run(cwd, &["remote"])?;
    if ran.code != Some(0) { return Err("no_remote".into()); }
    let mut names: Vec<String> = ran.out.lines().filter(|r| safe_rev(r)).map(str::to_string).collect();
    // Longest first also handles a remote whose name contains a slash.
    names.sort_by_key(|r| std::cmp::Reverse(r.len()));
    Ok(names)
}

/// The remote must name the request's repository, as Tasks does, rather than whichever branch happens to track origin.
fn pull_remote(git: &Git, cwd: &Path, source: &str, repo: &str) -> Result<String, String> {
    let selected_url = tasks::folder_remote_url(cwd).ok_or("no_remote")?;
    let listed = tasks::parse_remote(&selected_url).ok_or("no_remote")?;
    if listed.source != source || !listed.repo.eq_ignore_ascii_case(repo) { return Err("wrong_remote".into()); }
    for remote in remote_names(git, cwd)? {
        if let Some(url) = git.line(cwd, &["config", "--get", &format!("remote.{remote}.url")]) {
            // Tasks chooses origin, else the first configured URL. A matching slug on another host is another request.
            if url == selected_url { return Ok(remote); }
        }
    }
    Err("no_remote".into())
}

/// A JSON integer only, positive, with at most nine digits. No text ever enters a refspec.
fn pull_refs(source: &str, number: u32) -> Result<(String, String), String> {
    if !(1..=999_999_999).contains(&number) { return Err("bad_request".into()); }
    let (refs, word) = match source {
        "github" => ("pull", "pr"),
        "gitlab" => ("merge-requests", "mr"),
        _ => return Err("bad_request".into()),
    };
    Ok((format!("refs/{refs}/{number}/head"), format!("manut/{word}-{number}")))
}

fn fetch_pull(git: &Git, cwd: &Path, remote: &str, source: &str, number: u32) -> Result<String, String> {
    let (head, branch) = pull_refs(source, number)?;
    if !safe_rev(remote) { return Err("bad_name".into()); }
    // No force: an existing branch's commits and any folder using it remain git's to protect.
    let spec = format!("{head}:refs/heads/{branch}");
    let env = net_env(git, cwd);
    let env: Vec<(&str, &str)> = env.iter().map(|(k,v)| (*k,v.as_str())).collect();
    let ran = git.run_with(cwd, &["fetch", "--refmap=", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "--", remote, &spec], FETCH_LIMIT, &env)?;
    if ran.code != Some(0) { return Err(tasks::error_line(&ran.err)); }
    Ok(branch)
}

pub(crate) fn resolve(git: &Git, cwd: &Path, source: &Source) -> Result<Chosen, String> {
    let (branch, remote) = match source {
        Source::Branch { branch, remote } => (branch.clone(), remote.as_str()),
        Source::Pull { source, repo, number } => {
            pull_refs(source, *number)?;
            let remote = pull_remote(git, cwd, source, repo)?;
            (fetch_pull(git, cwd, &remote, source, *number)?, "")
        }
    };
    if !branch_ok(git, cwd, &branch) { return Err("bad_name".into()); }
    let local = format!("refs/heads/{branch}");
    if remote.is_empty() { return Ok(Chosen { at: commit(git, cwd, &local)?, branch, tracking: None }); }
    if !remote_names(git, cwd)?.iter().any(|r| r == remote) { return Err("no_remote".into()); }
    let tracking = format!("refs/remotes/{remote}/{branch}");
    let at = commit(git, cwd, &tracking)?;
    if let Ok(local_at) = commit(git, cwd, &local) {
        if checked_out(git, cwd, &branch)? { return Ok(Chosen { branch, at, tracking: None }); }
        // Never reset or repoint a same-named local branch, including one with unpushed work.
        let upstream = git.line(cwd, &["for-each-ref", "--format=%(upstream)", "--", &local]);
        if local_at != at || upstream.as_deref() != Some(&tracking) { return Err("branch_exists".into()); }
        return Ok(Chosen { branch, at, tracking: None });
    }
    Ok(Chosen { branch, at, tracking: Some(tracking) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lane::{self, Start, tests::{repo, sh, names, commit_in, with_origin}};
    use std::{fs, path::PathBuf};

    fn branch(name: &str) -> Start {
        Start { unattended: true, source: Some(Source::Branch { branch: name.into(), remote: String::new() }), ..Start::default() }
    }

    #[test]
    fn item147_checks_out_the_branch_and_commits_land_on_it() {
        let (home, d) = repo("147-own").unwrap();
        sh(&d, &["branch", "feature/Existing"]);
        let made = lane::make_with(&home, &d, &names(&["kit/existing"]), &branch("feature/Existing")).unwrap();
        assert_eq!(made.branch, "feature/Existing");
        assert_eq!(lane::records(&home).len(), 1);
        assert_eq!(lane::list(&home, &d).unwrap()[0].branch, "feature/Existing");
        commit_in(Path::new(&made.worktree), "lane.txt", "lane\n");
        assert_eq!(lane::list(&home, &d).unwrap()[0].ahead, Some(1));
        assert_eq!(sh(&d, &["rev-parse", "feature/Existing"]), sh(Path::new(&made.worktree), &["rev-parse", "HEAD"]));
        assert_eq!(crate::git_branch::branch(&d), "main");
        assert!(!d.join("lane.txt").exists());
        assert!(lane::remove(&home, &made.worktree, &lane::RemoveAsk::default()).unwrap().removed);
        assert!(!sh(&d, &["rev-parse", "feature/Existing"]).is_empty());
        let again = lane::make_with(&home, &d, &names(&["kit/again"]), &branch("feature/Existing")).unwrap();
        assert_eq!(again.branch, "feature/Existing");
        assert_eq!(fs::read_to_string(Path::new(&again.worktree).join("lane.txt")).unwrap(), "lane\n");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_a_branch_in_another_worktree_gets_a_new_lane_branch() {
        let (home, d) = repo("147-busy").unwrap();
        for name in ["main", "feature"] {
            if name == "feature" { sh(&d, &["worktree", "add", "-b", "feature", home.join("other").to_str().unwrap()]); }
            let made = lane::make_with(&home, &d, &names(&[&format!("kit/{name}")]), &branch(name)).unwrap();
            assert_eq!(made.branch, format!("kit/{name}"));
            assert_eq!(made.local, "branch_taken");
            assert_eq!(made.base, name);
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_lists_local_and_remote_branches_and_tracks_a_remote_branch() {
        let (home, d) = repo("147-list").unwrap();
        with_origin(&home, &d);
        sh(&d, &["push", "-q", "origin", "main:feature"]);
        sh(&d, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
        let rows = branches(&home, &d).unwrap();
        assert!(rows.contains(&Branch { branch: "main".into(), remote: "".into() }));
        assert!(rows.contains(&Branch { branch: "feature".into(), remote: "origin".into() }));
        assert!(!rows.iter().any(|r| r.branch == "HEAD"));
        // git can hold a branch named like an option (made with plumbing); it is never a choice, here or on any other row
        sh(&d, &["update-ref", "refs/heads/-option", "HEAD"]);
        sh(&d, &["update-ref", "refs/remotes/origin/--help", "HEAD"]);
        let rows = branches(&home, &d).unwrap();
        assert!(!rows.iter().any(|r| r.branch.starts_with('-')), "{rows:?}");
        assert!(rows.contains(&Branch { branch: "main".into(), remote: "".into() }));
        let start = Start { source: Some(Source::Branch { branch: "feature".into(), remote: "origin".into() }), unattended: true, ..Start::default() };
        let made = lane::make_with(&home, &d, &names(&["kit/remote"]), &start).unwrap();
        assert_eq!(made.branch, "feature");
        assert_eq!(sh(Path::new(&made.worktree), &["rev-parse", "--abbrev-ref", "@{upstream}"]), "origin/feature");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_existing_branch_names_still_support_review_and_cleanup() {
        for name in ["main", "feature/Existing", "feature/日本語", "+feature"] {
            let push = crate::review::push_argv("origin", name).unwrap();
            assert_eq!(push.last().unwrap(), &format!("refs/heads/{name}:refs/heads/{name}"));
            for source in [tasks::Source::Github, tasks::Source::Gitlab] {
                assert!(crate::review::create_argv(source, "o/r", name, "main", "Review", "").is_ok());
                assert!(crate::lane_clean::merged_argv(source, "o/r", name).is_ok());
            }
        }
    }

    #[test]
    fn item147_a_unicode_branch_keeps_its_remote_counts() {
        let (home, d) = repo("147-unicode").unwrap();
        with_origin(&home, &d);
        sh(&d, &["push", "-q", "origin", "main:feature/日本語"]);
        let start = Start { source: Some(Source::Branch { branch: "feature/日本語".into(), remote: "origin".into() }), unattended: true, ..Start::default() };
        let made = lane::make_with(&home, &d, &names(&["kit/unicode"]), &start).unwrap();
        let counts = crate::lane_remote::read(&home, &made.dir).unwrap();
        assert_eq!(counts.upstream.as_deref(), Some("origin/feature/日本語"));
        assert_eq!((counts.ahead, counts.behind), (0, 0));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_a_chosen_branch_takes_the_projects_sparse_folders_too() {
        let (home, d) = repo("147-sparse").unwrap();
        fs::create_dir_all(d.join("packages/shared")).unwrap();
        commit_in(&d, "packages/shared/lib.txt", "shared\n");
        // with a person there and with nobody there: the folder is added empty and the cone is set before the first checkout
        for (unattended, name) in [(false, "feature-a"), (true, "feature-b")] {
            sh(&d, &["branch", name]);
            let start = Start { sparse: names(&["apps/web"]), unattended, source: Some(Source::Branch { branch: name.into(), remote: String::new() }), ..Start::default() };
            let made = lane::make_with(&home, &d, &names(&["kit/sparse"]), &start).unwrap();
            assert_eq!(made.branch, name);
            assert!(made.sparse_error.is_empty(), "{made:?}");
            let wt = Path::new(&made.worktree);
            assert!(wt.join("apps/web/b.txt").exists() && wt.join("a.txt").exists());
            assert!(!wt.join("packages/shared/lib.txt").exists());
            assert_eq!(sh(wt, &["sparse-checkout", "list"]), "apps/web");
            assert_eq!(sh(wt, &["symbolic-ref", "HEAD"]), format!("refs/heads/{name}"));
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_a_tag_with_the_same_name_never_detaches_the_selected_branch() {
        let (home, d) = repo("147-tag").unwrap();
        sh(&d, &["branch", "feature"]);
        sh(&d, &["tag", "feature"]);
        let made = lane::make_with(&home, &d, &names(&["kit/feature"]), &branch("feature")).unwrap();
        assert_eq!(sh(Path::new(&made.worktree), &["symbolic-ref", "HEAD"]), "refs/heads/feature");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_remote_conflicts_preserve_local_work_and_busy_branches_copy_the_selected_tip() {
        let (home, d) = repo("147-remote-conflict").unwrap();
        with_origin(&home, &d);
        sh(&d, &["push", "-q", "origin", "main:feature"]);
        let remote_at = sh(&d, &["rev-parse", "refs/remotes/origin/feature"]);
        sh(&d, &["checkout", "-q", "-b", "feature"]);
        commit_in(&d, "local.txt", "unpublished\n");
        let local_at = sh(&d, &["rev-parse", "HEAD"]);
        sh(&d, &["checkout", "-q", "main"]);
        let start = Start { source: Some(Source::Branch { branch: "feature".into(), remote: "origin".into() }), unattended: true, ..Start::default() };
        assert_eq!(lane::make_with(&home, &d, &names(&["kit/conflict"]), &start).unwrap_err(), "branch_exists");
        sh(&d, &["worktree", "add", home.join("other").to_str().unwrap(), "feature"]);
        let made = lane::make_with(&home, &d, &names(&["kit/remote-copy"]), &start).unwrap();
        assert_eq!(made.branch, "kit/remote-copy");
        assert_eq!(made.local, "branch_taken");
        assert_eq!(sh(Path::new(&made.worktree), &["rev-parse", "HEAD"]), remote_at);
        assert_eq!(sh(&d, &["rev-parse", "refs/heads/feature"]), local_at);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn item147_review_drafts_and_asks_accept_an_existing_branch_with_a_unicode_base() {
        let (home, d) = repo("147-review").unwrap();
        crate::review::tests::github_origin(&home, &d);
        sh(&d, &["checkout", "-q", "-b", "base/日本語"]);
        sh(&d, &["push", "-q", "origin", "base/日本語"]);
        sh(&d, &["branch", "feature/Existing"]);
        // The stand-in GitHub address is an `insteadOf` rewrite, which a lane made with nobody there refuses (item 114), so this
        // lane is the person's own, as a lane started from the + menu is.
        let own = Start { source: Some(Source::Branch { branch: "feature/Existing".into(), remote: String::new() }), ..Start::default() };
        let made = lane::make_with(&home, &d, &names(&["kit/review"]), &own).unwrap();
        commit_in(Path::new(&made.worktree), "review.txt", "review this\n");
        let ledger = crate::review::tests::ledger(&home);
        assert_eq!(ledger.draft(&home, &made.worktree).unwrap().count, 1);
        let ask = ledger.ask_open(&home, &made.worktree, "Review", "").unwrap();
        assert_eq!(ask.branch, "feature/Existing");
        assert_eq!(ask.base, "base/日本語");
        assert!(crate::review::tests::writes(&home, "gh").is_empty());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_leading_dash_and_git_invalid_branch_names_are_refused() {
        let (home, d) = repo("147-names").unwrap();
        let git = Git::automatic(&home).unwrap();
        for bad in ["-option", "--help", "@{-1}", "a..b", "a.lock", "a b", "", "HEAD"] {
            assert!(!branch_ok(&git, &d, bad), "{bad}");
            assert_eq!(lane::make_with(&home, &d, &names(&["kit/refused"]), &branch(bad)).unwrap_err(), "bad_name");
        }
        assert!(branch_ok(&git, &d, "feature/日本語"));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_request_number_is_a_positive_json_integer_of_at_most_nine_digits() {
        for number in [serde_json::json!("12a"), serde_json::json!("12"), serde_json::json!(-1), serde_json::json!(12.5)] {
            assert!(serde_json::from_value::<Source>(serde_json::json!({"kind":"pull", "source":"github", "repo":"o/r", "number":number})).is_err());
        }
        for bad in [0, 1_000_000_000, u32::MAX] { assert!(pull_refs("github", bad).is_err(), "{bad}"); }
        assert_eq!(pull_refs("github", 12).unwrap(), ("refs/pull/12/head".into(), "manut/pr-12".into()));
        assert_eq!(pull_refs("gitlab", 999_999_999).unwrap(), ("refs/merge-requests/999999999/head".into(), "manut/mr-999999999".into()));
        assert!(pull_refs("other", 12).is_err());
    }

    #[test]
    fn item147_fetches_a_request_only_from_a_local_stand_in_and_checks_out_its_branch() {
        let (home, d) = repo("147-real-fetch").unwrap();
        let bare = with_origin(&home, &d);
        let at = sh(&d, &["rev-parse", "HEAD"]);
        for (source, head, branch) in [("github", "refs/pull/12/head", "manut/pr-12"), ("gitlab", "refs/merge-requests/12/head", "manut/mr-12")] {
            sh(&bare, &["update-ref", head, &at]);
            let git = Git::automatic(&home).unwrap();
            assert_eq!(fetch_pull(&git, &d, "origin", source, 12).unwrap(), branch);
            let made = lane::make_with(&home, &d, &names(&["kit/request"]), &self::branch(branch)).unwrap();
            assert_eq!(made.branch, branch);
            assert_eq!(sh(Path::new(&made.worktree), &["rev-parse", "HEAD"]), at);
            // A second fetch cannot change a branch while a folder has it checked out.
            assert!(fetch_pull(&git, &d, "origin", source, 12).is_err());
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_the_request_remote_is_the_repository_tasks_names() {
        let (home, d) = repo("147-remote-name").unwrap();
        sh(&d, &["remote", "add", "review", "https://gitlab.example/team/site.git"]);
        let git = Git::automatic(&home).unwrap();
        assert_eq!(pull_remote(&git, &d, "gitlab", "team/site").unwrap(), "review");
        assert_eq!(pull_remote(&git, &d, "github", "team/site").unwrap_err(), "wrong_remote");
        assert_eq!(pull_remote(&git, &d, "gitlab", "other/site").unwrap_err(), "wrong_remote");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_the_request_remote_keeps_tasks_host_when_slugs_match() {
        let (home, d) = repo("147-remote-host").unwrap();
        sh(&d, &["remote", "add", "origin", "https://gitlab.com/team/site.git"]);
        sh(&d, &["remote", "add", "long-backup", "https://gitlab.internal/team/site.git"]);
        let git = Git::automatic(&home).unwrap();
        assert_eq!(pull_remote(&git, &d, "gitlab", "team/site").unwrap(), "origin");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_a_revision_shaped_branch_never_hides_commits_before_removal() {
        let (home, d) = repo("147-at-branch").unwrap();
        sh(&d, &["branch", "@"]);
        let made = lane::make_with(&home, &d, &names(&["kit/at-branch"]), &branch("@")).unwrap();
        commit_in(Path::new(&made.worktree), "own.txt", "keep this commit\n");
        let removed = lane::remove(&home, &made.worktree, &lane::RemoveAsk { branch: true, ahead: Some(0), ..lane::RemoveAsk::default() }).unwrap();
        assert!(!removed.removed);
        assert_eq!(removed.ahead, Some(1));
        assert_eq!(sh(&d, &["rev-parse", "refs/heads/@"]), sh(Path::new(&made.worktree), &["rev-parse", "HEAD"]));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn item147_leading_dash_is_refused_before_the_runner_even_if_it_would_accept_it() {
        let (home, d) = repo("147-dash").unwrap();
        let mut git = Git::automatic(&home).unwrap();
        git.exe = stand_in(&home, "touch \"$PWD/called\"\nfor last; do :; done\nprintf '%s\\n' \"$last\"");
        assert!(!branch_ok(&git, &d, "-option"));
        assert!(!d.join("called").exists());
        assert!(branch_ok(&git, &d, "feature"));
        assert!(d.join("called").exists());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn item147_unattended_config_refusal_and_second_read_preserve_an_existing_branch() {
        let (home, d) = repo("147-config").unwrap();
        sh(&d, &["branch", "feature"]);
        let before = sh(&d, &["rev-parse", "feature"]);
        sh(&d, &["config", "filter.spy.smudge", "a-program-that-must-not-run"]);
        assert_eq!(lane::make_with(&home, &d, &names(&["kit/refused"]), &branch("feature")).unwrap_err(), "config:filter.spy.smudge");
        sh(&d, &["config", "--unset", "filter.spy.smudge"]);
        lane::between::set(Some(Box::new(|moment, wt| {
            if moment == "added" { sh(wt, &["config", "filter.spy.smudge", "a-program-that-must-not-run"]); }
        })));
        let result = lane::make_with(&home, &d, &names(&["kit/refused"]), &branch("feature"));
        lane::between::set(None);
        assert_eq!(result.unwrap_err(), "config:filter.spy.smudge");
        assert_eq!(sh(&d, &["rev-parse", "feature"]), before);
        assert!(lane::records(&home).is_empty());
        fs::remove_dir_all(home).unwrap();
    }

    #[cfg(unix)]
    fn stand_in(home: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let exe = home.join("git-stand-in");
        fs::write(&exe, format!("#!/bin/sh\ncd \"$2\" || exit 1\n{body}\n")).unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o700)).unwrap();
        exe
    }

    #[test]
    #[cfg(unix)]
    fn item147_request_fetch_uses_the_refspec_no_prompt_and_the_fetch_limit() {
        let (home, d) = repo("147-fetch").unwrap();
        let mut git = Git::automatic(&home).unwrap();
        git.exe = stand_in(&home, "case \"$*\" in *'config --get'*) exit 1;; esac\nprintf '%s\\n' \"$@\" > \"$PWD/argv\"\nprintf '%s\\n' \"$GIT_TERMINAL_PROMPT\" \"$GIT_ASKPASS\" \"$SSH_ASKPASS\" \"$GCM_INTERACTIVE\" > \"$PWD/no-prompt\"");
        for (source, head, local) in [("github", "refs/pull/12/head", "manut/pr-12"), ("gitlab", "refs/merge-requests/12/head", "manut/mr-12")] {
            assert_eq!(fetch_pull(&git, &d, "upstream", source, 12).unwrap(), local);
            let argv = fs::read_to_string(d.join("argv")).unwrap();
            assert!(argv.ends_with(&format!("fetch\n--refmap=\n--no-tags\n--no-recurse-submodules\n--no-write-fetch-head\n--no-auto-maintenance\n--\nupstream\n{head}:refs/heads/{local}\n")), "{argv}");
            assert_eq!(fs::read_to_string(d.join("no-prompt")).unwrap(), "0\ntrue\ntrue\nnever\n");
        }
        fs::remove_file(d.join("argv")).unwrap();
        for bad in [0, 1_000_000_000, u32::MAX] {
            assert!(fetch_pull(&git, &d, "upstream", "github", bad).is_err());
            assert!(!d.join("argv").exists());
        }
        git.exe = stand_in(&home, "case \"$*\" in *'config --get'*) exit 1;; esac\nsleep 30");
        let now = std::time::Instant::now();
        assert!(fetch_pull(&git, &d, "upstream", "github", 12).is_err());
        assert!(now.elapsed() >= FETCH_LIMIT && now.elapsed() < FETCH_LIMIT + std::time::Duration::from_secs(5));
        fs::remove_dir_all(home).unwrap();
    }
}
