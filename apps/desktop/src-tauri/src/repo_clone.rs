//! An existing project opened from GitHub (item 258, part 2): a repository the person names, cloned into a folder they choose
//! inside their home folder, with the app's own git and a fixed argument list. Nothing is built from the text typed: the address is
//! read into an owner and a repository name that GitHub itself allows, and git is given only the `https://github.com/<owner>/<repo>.git`
//! this code makes from them, so no shell string, no other host, no `ext::` or `file:` address and no option can come through.
//!
//! The folder's rules are New project's (`new_project::check`): inside the home folder on real paths, not a link, and not there or
//! empty, so a clone never lands over someone's files. A clone that fails removes the folder it made (never one that was there
//! already), so a failed try leaves nothing to find. The clone reads the repository and writes only that folder; it pushes nothing.
//! Hooks cannot run (`core.hooksPath` names a folder that is never made) and no template is copied. A private repository needs git's
//! own sign-in (`gh auth setup-git`, or a credential helper); git is told never to ask for a password, so one it cannot reach fails
//! with its own words and does not wait.
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use crate::lane::Git;
use crate::new_project::{self, Made};
use crate::tasks;

/// How long a clone may take before it is stopped: a large repository over a slow line, and no more.
const CLONE_LIMIT: Duration = Duration::from_secs(30 * 60);

/// `(owner, repo)` of a GitHub repository named as `https://github.com/owner/repo`, with `.git` or a slash after it allowed, or as
/// `owner/repo`. Err `not_github` for any other shape, host, port, user or query.
pub fn parse(text: &str) -> Result<(String, String), String> {
    let t = text.trim();
    let rest = t.strip_prefix("https://github.com/").or_else(|| t.strip_prefix("https://www.github.com/")).unwrap_or(t);
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let mut parts = rest.split('/');
    let (Some(owner), Some(repo), None) = (parts.next(), parts.next(), parts.next()) else { return Err("not_github".into()) };
    // an owner is letters, digits and single hyphens, never leading or trailing one, at most 39; a repository is letters, digits, `.`,
    // `_` and `-`, and not `.` or `..` (GitHub's own rules)
    let owner_ok = !owner.is_empty()
        && owner.len() <= 39
        && !owner.starts_with('-')
        && !owner.ends_with('-')
        && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let repo_ok = !repo.is_empty() && repo.len() <= 100 && repo != "." && repo != ".." && repo.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !owner_ok || !repo_ok {
        return Err("not_github".into());
    }
    Ok((owner.to_string(), repo.to_string()))
}

/// The one address git is given for `(owner, repo)`.
pub fn address(owner: &str, repo: &str) -> String {
    format!("https://github.com/{owner}/{repo}.git")
}

/// Clones GitHub repository `text` into `path` (see the top of this file).
pub fn clone(home: &Path, text: &str, path: &str) -> Result<Made, String> {
    let (owner, repo) = parse(text)?;
    clone_from(home, &address(&owner, &repo), path)
}

/// The destinations being cloned into right now in this app. A destination is in the set from before its folder is made until the clone
/// ends, whatever way it ends (`Drop`), so no other request can accept or remove it meanwhile.
static HELD: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

struct Held(PathBuf);

impl Held {
    /// None when another clone holds `p`.
    fn take(p: &Path) -> Option<Held> {
        let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
        if held.iter().any(|h| h == p) {
            return None;
        }
        held.push(p.to_path_buf());
        Some(Held(p.to_path_buf()))
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
        held.retain(|h| h != &self.0);
    }
}

/// The clone itself, from an address the caller already made safe. Separate so a test can clone from a bare repository on this disk
/// (the address check above is tested on its own).
pub(crate) fn clone_from(home: &Path, source: &str, path: &str) -> Result<Made, String> {
    let (p, existed) = new_project::check(home, path)?;
    let git = Git::new(home)?;
    // The destination is held from here to the end of the clone, so a second request for it cannot take a half-made folder for an empty
    // one, finish first, and then lose its clone to this call's failure cleanup (CodeRabbit on #526). It reads as a folder in use.
    let _held = Held::take(&p).ok_or_else(|| "not_empty".to_string())?;
    // Only a folder this call makes is this call's to remove. `create_dir` fails when the folder is there, so a folder another clone
    // made after the check above is never taken for ours and never removed by a failure here (CodeRabbit on #526).
    let mut owned = false;
    if !existed {
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("make_failed:{}", tasks::one_line(e.to_string(), 200)))?;
        }
        match std::fs::create_dir(&p) {
            Ok(()) => owned = true,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err("not_empty".into()),
            Err(e) => return Err(format!("make_failed:{}", tasks::one_line(e.to_string(), 200))),
        }
    }
    // `--` ends the options, so an address can never be read as one; `--template=` copies no hook; submodules are left alone
    let target = p.to_string_lossy().into_owned();
    let ran = git.run_for(home, &["clone", "--quiet", "--template=", "--no-recurse-submodules", "--", source, &target], CLONE_LIMIT);
    settle(ran, owned, &p)?;
    let real = p.canonicalize().map_err(|_| "outside_home".to_string())?;
    let name = real.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Made { folder: real.to_string_lossy().into_owned(), name, existed })
}

/// What a clone's end means: Ok for a clean exit. A failed exit and a run that could not finish (the time limit killed it) both take away
/// the folder this call made, so a timed-out clone leaves no half-filled folder to block the next try; a folder that was there is kept.
fn settle(ran: Result<tasks::Ran, String>, owned: bool, p: &Path) -> Result<(), String> {
    match ran {
        Ok(r) if r.code == Some(0) => Ok(()),
        other => {
            if owned {
                let _ = std::fs::remove_dir_all(p);
            }
            let why = match other {
                Ok(r) => r.err,
                Err(e) => e,
            };
            Err(format!("clone_failed:{}", tasks::error_line(&why)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn home(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("manut-clone-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// A bare repository with one commit on this disk, made by plain git in a folder of its own.
    fn bare(h: &Path) -> std::path::PathBuf {
        let work = h.join("seed");
        let bare = h.join("origin.git");
        let git = |dir: &Path, args: &[&str]| {
            let ok = Command::new("git").current_dir(dir).args(args).env("GIT_CONFIG_GLOBAL", "/dev/null").status().unwrap().success();
            assert!(ok, "git {args:?}");
        };
        fs::create_dir_all(&work).unwrap();
        git(&work, &["init", "--quiet", "-b", "main"]);
        fs::write(work.join("README.md"), "hello\n").unwrap();
        git(&work, &["add", "."]);
        git(&work, &["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "first"]);
        git(h, &["clone", "--quiet", "--bare", work.to_str().unwrap(), bare.to_str().unwrap()]);
        bare
    }

    #[test]
    fn only_a_github_repository_address_is_read() {
        for (text, want) in [
            ("https://github.com/mygogocash/manut-ai", ("mygogocash", "manut-ai")),
            ("https://github.com/mygogocash/manut-ai.git", ("mygogocash", "manut-ai")),
            ("  https://github.com/a/b/  ", ("a", "b")),
            ("owner/repo.name_x", ("owner", "repo.name_x")),
        ] {
            assert_eq!(parse(text), Ok((want.0.to_string(), want.1.to_string())), "{text}");
        }
        for bad in [
            "",
            "repo",
            "http://github.com/a/b",
            "https://gitlab.com/a/b",
            "https://github.com.evil.example/a/b",
            "https://user@github.com/a/b",
            "https://github.com/a/b/tree/main",
            "https://github.com/a/b?x=1",
            "git@github.com:a/b.git",
            "ext::sh -c touch /tmp/x",
            "file:///etc/passwd",
            "/tmp/repo",
            "-oProxyCommand=x/y",
            "a/..",
            "a/b c",
            "-a/b",
            "a-/b",
        ] {
            assert_eq!(parse(bad), Err("not_github".into()), "{bad}");
        }
        assert_eq!(address("a", "b"), "https://github.com/a/b.git");
    }

    #[test]
    fn a_repository_is_cloned_into_the_chosen_folder_with_no_hook() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("ok");
        let origin = bare(&h);
        let dest = h.join("code/manut-ai");
        let made = clone_from(&h, origin.to_str().unwrap(), dest.to_str().unwrap()).unwrap();
        assert_eq!(made, Made { folder: dest.to_string_lossy().into_owned(), name: "manut-ai".into(), existed: false });
        assert_eq!(fs::read_to_string(dest.join("README.md")).unwrap(), "hello\n");
        assert!(dest.join(".git/HEAD").is_file());
        // no template was copied: no sample hook
        assert!(!dest.join(".git/hooks").exists());
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn an_empty_folder_is_cloned_into_and_one_with_files_or_outside_home_is_refused() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("rules");
        let origin = bare(&h);
        fs::create_dir_all(h.join("empty")).unwrap();
        let made = clone_from(&h, origin.to_str().unwrap(), h.join("empty").to_str().unwrap()).unwrap();
        assert!(made.existed && h.join("empty/README.md").is_file());
        fs::create_dir_all(h.join("full")).unwrap();
        fs::write(h.join("full/mine.txt"), "mine").unwrap();
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), h.join("full").to_str().unwrap()), Err("not_empty".into()));
        assert_eq!(fs::read_to_string(h.join("full/mine.txt")).unwrap(), "mine");
        let other = home("rules-out");
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), other.join("x").to_str().unwrap()), Err("outside_home".into()));
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), "relative/x"), Err("bad_path".into()));
        let _ = fs::remove_dir_all(h);
        let _ = fs::remove_dir_all(other);
    }

    #[test]
    fn a_clone_that_could_not_finish_removes_only_a_folder_this_call_made() {
        let h = home("settle");
        let made = h.join("code/half");
        fs::create_dir_all(&made).unwrap();
        fs::write(made.join("partial"), "x").unwrap();
        // the time limit killed it: the run is an Err, and the half-filled folder this call made goes
        let err = settle(Err("timed out".into()), true, &made).unwrap_err();
        assert!(err.starts_with("clone_failed:"), "{err}");
        assert!(!made.exists());
        // a folder that was not this call's stays, failed exit or not
        let theirs = h.join("code/theirs");
        fs::create_dir_all(&theirs).unwrap();
        assert!(settle(Ok(tasks::Ran { code: Some(128), out: String::new(), err: "fatal".into() }), false, &theirs).is_err());
        assert!(theirs.is_dir());
        assert!(settle(Ok(tasks::Ran { code: Some(0), out: String::new(), err: String::new() }), true, &theirs).is_ok());
        assert!(theirs.is_dir());
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_destination_being_cloned_into_is_refused_to_a_second_request_and_free_again_after() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("held");
        let origin = bare(&h);
        let dest = h.join("code/busy");
        fs::create_dir_all(&dest).unwrap();
        let (p, _) = new_project::check(&h, dest.to_str().unwrap()).unwrap();
        let held = Held::take(&p).unwrap();
        // a request for the same folder while the first runs is refused and touches nothing
        assert_eq!(clone_from(&h, origin.to_str().unwrap(), dest.to_str().unwrap()), Err("not_empty".into()));
        assert!(dest.is_dir() && fs::read_dir(&dest).unwrap().next().is_none());
        assert!(Held::take(&p).is_none());
        drop(held);
        assert!(clone_from(&h, origin.to_str().unwrap(), dest.to_str().unwrap()).is_ok());
        assert!(dest.join("README.md").is_file());
        let _ = fs::remove_dir_all(h);
    }

    #[test]
    fn a_failed_clone_says_why_and_leaves_no_folder_it_made() {
        if tasks::find("git").is_none() {
            return;
        }
        let h = home("fail");
        let dest = h.join("code/gone");
        let err = clone_from(&h, h.join("no-such.git").to_str().unwrap(), dest.to_str().unwrap()).unwrap_err();
        assert!(err.starts_with("clone_failed:") && err.len() > "clone_failed:".len(), "{err}");
        assert!(!dest.exists());
        // an empty folder that was there before stays
        fs::create_dir_all(h.join("kept")).unwrap();
        assert!(clone_from(&h, h.join("no-such.git").to_str().unwrap(), h.join("kept").to_str().unwrap()).is_err());
        assert!(h.join("kept").is_dir());
        let _ = fs::remove_dir_all(h);
    }
}
