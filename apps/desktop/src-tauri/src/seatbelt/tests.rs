//! The profile's text and the switch on every system; on macOS, the profile run for real through `sandbox-exec`
//! around small shell commands standing in for what an agent does (write, commit, start its own sandbox). No agent,
//! network or keychain is touched.
use super::*;
use crate::lane::tests::{repo, sh, tmp};
use std::fs;

fn argv(words: &[&str]) -> Vec<OsString> {
    words.iter().map(OsString::from).collect()
}

fn fence(lane: &Path) -> LaneFence {
    LaneFence { lane: lane.to_path_buf(), ..LaneFence::default() }
}

#[test]
fn off_returns_the_argv_exactly_as_it_came() {
    let a = argv(&["/usr/local/bin/claude", "-p", "--output-format", "stream-json"]);
    let lane = Path::new("/Users/x/.manut/lanes/web/one");
    let built = std::cell::Cell::new(false);
    // Off, the App Store edition, another system, or a folder that is not a lane: unchanged, and no fence is worked out.
    for (on, store, mac, is_lane) in [(false, false, true, true), (true, true, true, true), (true, false, false, true), (true, false, true, false)] {
        let out = decide(on, store, mac, is_lane, a.clone(), || {
            built.set(true);
            fence(lane)
        })
        .unwrap();
        assert_eq!(out, a);
    }
    assert!(!built.get(), "a fence was built while the spike was off");
}

#[test]
fn on_wraps_the_argv_after_a_double_dash() {
    let a = argv(&["/usr/local/bin/codex", "app-server"]);
    let out = decide(true, false, true, true, a.clone(), || fence(Path::new("/Users/x/.manut/lanes/web/one"))).unwrap();
    assert_eq!(out[0], SANDBOX_EXEC);
    assert_eq!(out[1], "-p");
    let dash = out.iter().position(|w| w == "--").unwrap();
    assert_eq!(&out[dash + 1..], &a[..]);
    assert!(out[3..dash].iter().all(|w| w.to_string_lossy().starts_with("-D")));
    assert!(out.contains(&OsString::from("-DWRITABLE_ROOT_0=/Users/x/.manut/lanes/web/one")));
}

#[test]
fn a_fence_that_cannot_be_built_refuses_the_start() {
    let out = decide(true, false, true, true, argv(&["claude"]), || fence(Path::new("relative/lane")));
    assert_eq!(out.unwrap_err(), REFUSED);
    let out = decide(true, false, true, true, argv(&["claude"]), || fence(Path::new("/Users/x/../y")));
    assert_eq!(out.unwrap_err(), REFUSED);
}

#[test]
fn the_switch_is_off_unless_the_file_says_on() {
    let home = tmp("seatbelt-switch");
    let file = home.join(".manut/seatbelt-spike.json");
    assert!(!enabled(&home), "no file");
    fs::create_dir_all(home.join(".manut")).unwrap();
    for (text, on) in [("{\"on\": true}", true), ("{\"on\": false}", false), ("{\"on\": \"yes\"}", false), ("{}", false), ("not json", false), ("", false)] {
        fs::write(&file, text).unwrap();
        assert_eq!(enabled(&home), on, "{text}");
    }
    let big = format!("{{\"on\": true, \"pad\": \"{}\"}}", "x".repeat(5000));
    fs::write(&file, big).unwrap();
    assert!(!enabled(&home), "a file over 4 KiB");
    #[cfg(unix)]
    {
        let real = home.join("real.json");
        fs::write(&real, "{\"on\": true}").unwrap();
        fs::remove_file(&file).unwrap();
        std::os::unix::fs::symlink(&real, &file).unwrap();
        assert!(!enabled(&home), "a link to a file that says on");
    }
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn the_profile_starts_from_codex_base_and_fences_writes() {
    let common = PathBuf::from("/Users/x/code/web/.git");
    let f = LaneFence {
        lane: "/Users/x/.manut/lanes/web/one".into(),
        git_common: Some(common.clone()),
        git_admin: Some(common.join("worktrees/one")),
        homes: vec!["/Users/x/.claude".into(), "/Users/x/.config".into()],
        home_files: vec!["/Users/x/.claude.json".into()],
        scratch: vec!["/tmp".into()],
    };
    let (policy, params) = profile(&f).unwrap();
    assert!(policy.contains("(deny default)"), "Codex's closed-by-default base");
    assert!(policy.contains("(allow file-read*)"));
    assert!(!policy.contains("(allow file-write* (regex #\"^/\"))"), "no write to the whole disk");
    assert!(policy.contains("(allow network-outbound)"));
    assert!(policy.contains("(deny system-fcntl (fcntl-command 80 110))"));
    assert!(policy.contains("(regex #\"^/Users/x/\\.claude\\.json\")"), "{policy}");
    let p = |k: &str| params.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone());
    assert_eq!(p("WRITABLE_ROOT_0"), Some(f.lane.clone()));
    assert_eq!(p("WRITABLE_ROOT_1"), Some(common.clone()));
    assert_eq!(p("WRITABLE_ROOT_1_EXCLUDED_0"), Some(common.join("hooks")));
    assert_eq!(p("WRITABLE_ROOT_1_EXCLUDED_1"), Some(common.join("config")));
    assert_eq!(p("WRITABLE_ROOT_1_EXCLUDED_2"), Some(common.join("config.worktree")));
    assert_eq!(p("WRITABLE_ROOT_1_EXCLUDED_3"), Some(common.join("worktrees/one/config.worktree")));
    assert_eq!(p("WRITABLE_ROOT_3_EXCLUDED_0"), Some(PathBuf::from("/Users/x/.config/git")), "git's global config stays read-only");
    assert_eq!(p("WRITABLE_ROOT_4"), Some(PathBuf::from("/private/tmp")), "the top-level alias resolved");
    assert!(policy.contains("(require-not (subpath (param \"WRITABLE_ROOT_1_EXCLUDED_0\")))"));
    assert!(policy.contains("(deny file-write-unlink (require-all (literal (param \"WRITABLE_ROOT_0\")) (vnode-type DIRECTORY)))"));
    // the last word stays the fcntl deny, so no allow after it can reopen it
    assert!(policy.trim_end().ends_with("(deny system-fcntl (fcntl-command 80 110))"));
}

#[test]
fn regex_escape_leaves_no_bare_metacharacter() {
    assert_eq!(regex_escape("/a.b+c\"d"), "/a\\.b\\+c\\\"d");
    assert_eq!(regex_escape("/plain/path"), "/plain/path");
}

#[cfg(unix)]
#[test]
fn a_writable_root_reached_through_a_link_is_refused() {
    let home = tmp("seatbelt-link");
    let real = home.join("real");
    fs::create_dir_all(real.join("lane")).unwrap();
    std::os::unix::fs::symlink(&real, home.join("via")).unwrap();
    let err = profile(&fence(&home.join("via/lane"))).unwrap_err();
    assert!(err.contains("link"), "{err}");
    assert!(profile(&fence(&real.join("lane"))).is_ok());
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn a_worktree_lane_names_its_repository_git_folder() {
    let Some((home, repo_dir)) = repo("seatbelt-common") else { return eprintln!("no git: skipped") };
    let lane = home.join("lanes/one");
    sh(&repo_dir, &["worktree", "add", "-q", "-b", "kit/one", lane.to_str().unwrap()]);
    assert_eq!(git_common_dir(&lane), Some(repo_dir.join(".git")));
    assert_eq!(git_dirs(&lane).map(|(admin, _)| admin), Some(repo_dir.join(".git/worktrees/one")));
    assert_eq!(git_common_dir(&repo_dir), None, "a plain checkout keeps its commits inside itself");
    assert_eq!(git_common_dir(&home), None, "no .git at all");
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn a_forged_git_file_in_the_lane_names_no_writable_root() {
    let home = tmp("seatbelt-forged");
    let lane = home.join("lane");
    fs::create_dir_all(lane.join("evil")).unwrap();
    // The agent points `.git` at a folder of its own whose `commondir` names a folder it has no business writing in.
    fs::write(lane.join(".git"), format!("gitdir: {}\n", lane.join("evil").display())).unwrap();
    fs::write(lane.join("evil/commondir"), "/Users/x\n").unwrap();
    assert_eq!(git_common_dir(&lane), None);
    // The same with the admin folder under a `worktrees` folder that is not the common folder's.
    fs::create_dir_all(lane.join("worktrees/w")).unwrap();
    fs::write(lane.join(".git"), format!("gitdir: {}\n", lane.join("worktrees/w").display())).unwrap();
    fs::write(lane.join("worktrees/w/commondir"), "/Users/x\n").unwrap();
    assert_eq!(git_common_dir(&lane), None);
    // A relative pair that folds to the real layout is still accepted.
    fs::write(lane.join("worktrees/w/commondir"), "../..\n").unwrap();
    assert_eq!(git_common_dir(&lane), Some(lane.clone()));
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn the_fence_lists_an_added_account_home_and_never_the_whole_home() {
    let home = Path::new("/Users/x");
    let env = vec![("CODEX_HOME".to_string(), "/Users/x/.manut/accounts/codex/work".to_string()), ("PATH".to_string(), "/bin".to_string())];
    let f = fence_for(home, Path::new("/Users/x/.manut/lanes/web/one"), &env, &[PathBuf::from("/var/folders/ab/T")]);
    assert!(f.homes.contains(&PathBuf::from("/Users/x/.manut/accounts/codex/work")));
    assert!(f.homes.contains(&home.join(".claude")) && f.homes.contains(&home.join(".codex")));
    assert!(!f.homes.contains(&PathBuf::from("/bin")), "only an agent's home variable adds a folder");
    assert!(!f.homes.iter().chain(&f.scratch).any(|p| p == home || p == &home.join(".manut")), "never the whole home or the app's data");
    assert!(f.scratch.contains(&PathBuf::from("/var/folders/ab/T")));
}

/// The real measurements: `sandbox-exec` with the lane's profile around `/bin/sh -c <script>`, in `lane`.
#[cfg(target_os = "macos")]
mod real {
    use super::*;
    use std::process::Command;

    fn run(f: &LaneFence, lane: &Path, script: &str) -> std::process::Output {
        let a = wrap(argv(&["/bin/sh", "-c", script]), f).unwrap();
        Command::new(&a[0]).args(&a[1..]).current_dir(lane).env_remove("GIT_DIR").env_remove("GIT_WORK_TREE").output().unwrap()
    }

    /// A home with a repository and a worktree lane of it, and a fence that, unlike the app's, leaves out the temporary
    /// folder the test itself lives in (the app's lanes live under `~/.manut/lanes`, never there).
    fn setup(name: &str) -> Option<(PathBuf, PathBuf, PathBuf, LaneFence)> {
        let (home, repo_dir) = repo(name)?;
        let lane = home.join("lanes/one");
        sh(&repo_dir, &["worktree", "add", "-q", "-b", "kit/one", lane.to_str().unwrap()]);
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::create_dir_all(home.join(".config/git")).unwrap();
        let f = LaneFence {
            lane: lane.clone(),
            git_common: git_common_dir(&lane),
            git_admin: git_dirs(&lane).map(|(admin, _)| admin),
            homes: vec![home.join(".claude"), home.join(".config")],
            home_files: vec![home.join(".claude.json")],
            scratch: vec![],
        };
        Some((home, repo_dir, lane, f))
    }

    #[test]
    fn the_agent_writes_in_its_lane_and_its_own_folder_only() {
        let Some((home, repo_dir, lane, f)) = setup("seatbelt-writes") else { return eprintln!("no git: skipped") };
        let out = run(&f, &lane, "echo hi > here.txt && mkdir -p sub && echo x > sub/y && echo s > \"$1/.claude/s.json\" && echo c > \"$1/.claude.json\" && echo t > \"$1/.claude.json.tmp.1\"".replace("$1", home.to_str().unwrap()).as_str());
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert!(lane.join("sub/y").exists() && home.join(".claude/s.json").exists() && home.join(".claude.json.tmp.1").exists());
        for outside in [home.join("outside.txt"), repo_dir.join("a.txt"), home.join("lanes/two.txt"), home.join(".zshrc")] {
            let out = run(&f, &lane, &format!("echo no > '{}'", outside.display()));
            assert!(!out.status.success(), "wrote {}", outside.display());
            assert!(String::from_utf8_lossy(&out.stderr).contains("Operation not permitted"), "{}", String::from_utf8_lossy(&out.stderr));
        }
        assert_eq!(fs::read_to_string(repo_dir.join("a.txt")).unwrap(), "one\n", "the developer's folder is untouched");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn git_commits_in_the_lane_but_cannot_plant_a_hook_or_change_the_config() {
        let Some((home, repo_dir, lane, f)) = setup("seatbelt-git") else { return eprintln!("no git: skipped") };
        let out = run(&f, &lane, "echo two > a.txt && git -c user.name=T -c user.email=t@example.com -c commit.gpgsign=false commit -qam two && git log --oneline | wc -l");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "2", "the commit landed");
        let hook = repo_dir.join(".git/hooks/pre-commit");
        let out = run(&f, &lane, &format!("printf '#!/bin/sh\\n' > '{}'", hook.display()));
        assert!(!out.status.success() && !hook.exists(), "planted a hook the developer's next commit would run");
        let out = run(&f, &lane, "git config core.hooksPath /tmp/evil");
        assert!(!out.status.success(), "changed the repository's config");
        assert!(!fs::read_to_string(repo_dir.join(".git/config")).unwrap().contains("hooksPath"));
        for cfg in [repo_dir.join(".git/config.worktree"), repo_dir.join(".git/worktrees/one/config.worktree"), home.join(".config/git/config")] {
            let out = run(&f, &lane, &format!("printf '[core]\\n\\thooksPath = /tmp/evil\\n' > '{}'", cfg.display()));
            assert!(!out.status.success() && !cfg.exists(), "wrote {}", cfg.display());
        }
        let out = run(&f, &lane, &format!("echo ok > '{}'", home.join(".config/other.txt").display()));
        assert!(out.status.success(), "the rest of ~/.config stays writable: {}", String::from_utf8_lossy(&out.stderr));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn the_folders_above_a_protected_file_cannot_be_renamed_aside() {
        let Some((home, repo_dir, lane, f)) = setup("seatbelt-ancestors") else { return eprintln!("no git: skipped") };
        let git = repo_dir.join(".git");
        let moved = git.join("worktrees-old");
        let out = run(&f, &lane, &format!("mv '{}' '{}'", git.join("worktrees").display(), moved.display()));
        assert!(!out.status.success() && !moved.exists(), "renamed the folder above config.worktree aside");
        let admin = git.join("worktrees/one");
        let out = run(&f, &lane, &format!("mv '{}' '{}'", admin.display(), git.join("worktrees/one-old").display()));
        assert!(!out.status.success() && admin.exists(), "renamed the worktree's own folder aside");
        // The folders' contents stay writable, so `git commit` and friends still work.
        let out = run(&f, &lane, &format!("echo x > '{}'", admin.join("note").display()));
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn a_git_folder_that_contains_the_home_config_does_not_reopen_it() {
        let Some((home, _repo, lane, mut f)) = setup("seatbelt-overlap") else { return eprintln!("no git: skipped") };
        // A forged layout that makes the home folder itself the repository's git folder.
        f.git_common = Some(home.clone());
        f.git_admin = None;
        let cfg = home.join(".config/git/config");
        let out = run(&f, &lane, &format!("printf '[core]\\n\\thooksPath = /tmp/evil\\n' > '{}'", cfg.display()));
        assert!(!out.status.success() && !cfg.exists(), "wrote {} through the git root", cfg.display());
        let out = run(&f, &lane, &format!("echo ok > '{}'", home.join(".config/other.txt").display()));
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn the_lane_folder_itself_cannot_be_swapped_for_a_link() {
        let Some((home, _repo, lane, f)) = setup("seatbelt-anchor") else { return eprintln!("no git: skipped") };
        let out = run(&f, &lane, &format!("cd / && rm -rf '{0}' && ln -s / '{0}'", lane.display()));
        assert!(!out.status.success());
        let meta = fs::symlink_metadata(&lane).unwrap();
        assert!(meta.is_dir() && !meta.file_type().is_symlink(), "the lane was replaced");
        let _ = fs::remove_dir_all(&home);
    }

    /// What Codex does for every command it runs, and Claude Code's own sandbox does too: apply a Seatbelt profile of its
    /// own from inside ours. Measured on this Mac (macOS 27.2, 4 Dec 2026): macOS refuses it, `sandbox_apply: Operation
    /// not permitted`, exit 71, even for an inner profile that allows everything, and no rule in the outer profile was
    /// found that lets it (tried: every operation class allowed but one write subpath denied). So inside the lane's
    /// profile an agent's own sandbox cannot start; this test pins that, and `docs/seatbelt-spike.md` says what follows.
    #[test]
    fn an_agent_cannot_start_its_own_sandbox_inside_the_lane_profile() {
        let Some((home, _repo, lane, f)) = setup("seatbelt-nested") else { return eprintln!("no git: skipped") };
        let out = run(&f, &lane, "/usr/bin/sandbox-exec -p '(version 1)(allow default)' /bin/sh -c 'echo inner > inner.txt'");
        assert!(!out.status.success());
        assert!(String::from_utf8_lossy(&out.stderr).contains("sandbox_apply: Operation not permitted"), "{}", String::from_utf8_lossy(&out.stderr));
        assert!(!lane.join("inner.txt").exists(), "the inner command must not have run");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn the_agent_still_reads_outside_its_lane_and_resolves_names() {
        let Some((home, repo_dir, lane, f)) = setup("seatbelt-reads") else { return eprintln!("no git: skipped") };
        let out = run(&f, &lane, &format!("cat '{}' && /usr/bin/dscacheutil -q host -a name localhost | grep -c ip_address", repo_dir.join("a.txt").display()));
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert!(String::from_utf8_lossy(&out.stdout).starts_with("one\n"));
        let _ = fs::remove_dir_all(&home);
    }
}
