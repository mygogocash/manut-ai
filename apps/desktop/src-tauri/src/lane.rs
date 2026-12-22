//! A lane's own working folder (`src/code/laneBranch.ts`). When Kit starts a piece of work in a project, the page asks for a
//! git worktree of the developer's repository on a branch of its own, made from the branch the developer's folder is on. The
//! lane's agent works in that folder, so several lanes can work at once without touching each other's files, and nothing a
//! lane does moves the developer's folder: its branch, index, stash and HEAD stay as they are.
//!
//! Where the folders live: `~/.manut/lanes/<project>/<words>`, under the app's own data folder and never inside the
//! developer's folder or its `.git`. `<project>` is the repository folder's name as one plain word, `<words>` the branch's
//! words after `kit/` (`kit/promptpay-qr` works in `~/.manut/lanes/web-app/promptpay-qr`), with `-2`, `-3` … when that name
//! is taken on disk. git keeps its own note of each worktree in the repository (`.git/worktrees/<name>`), as it does for any.
//!
//! How the app knows its own: beside each folder it makes, a record of it, `<words>.json`, written before git is asked
//! and naming the folder beside it, the repository, the branch and the branch it was made from. Only a folder with such a
//! record, exactly two names below `~/.manut/lanes`, that git still lists as a worktree of the recorded repository, is ever
//! removed. Nothing here runs `git worktree prune`, and `--force` only ever reaches a folder the app made, after the person
//! said yes to what it holds.
//!
//! What comes along: the committed tree only. The developer's uncommitted changes stay in their folder, and nothing git
//! ignores (installed dependencies, build output) is copied or linked, with one named exception: the project's own agent
//! settings git does not hold (`.mcp.json`, `.claude/settings.local.json`, untracked skills), copied by `lane_config.rs` and
//! always ignored by git in the lane. No hook runs while a folder is made or removed, so
//! nothing a project sets up on checkout happens by itself: Kit may install what the lane needs, and the dial asks first.
//! A helper lane (item 102f, `lane_helper.rs`) is the one lane made otherwise: from a snapshot of its lead lane's folder, kept
//! as a commit under the app's own refs, so it starts with the lead's uncommitted work. Its record says so (`Record::helper`).
//!
//! Settings › Worktrees (item 73): the folder lanes are made under can be the person's own (`Start::root`, checked by
//! `check_lanes_root`: never inside a checkout, never unwritable), while the record stays under `~/.manut/lanes`; a lane can start
//! from the remote's latest commit of its base branch (`Start::remote`, `remote_start`); the branch prefix is the page's
//! (`valid_prefix`); and `release` removes a folder for a clean-up only when nothing in it is changed, new or unpushed, and
//! nothing git ignores in it is the developer's own (item 86: only what a project rebuilds and the agent settings the app copied
//! in may go with it).
//!
//! When a folder goes: when its session is closed, if nothing in it would be lost (git says no file in it is changed or new,
//! and it ignores nothing there but what is rebuilt or the app's own copies).
//! Otherwise it is kept, and the Code page lists it with Remove, which says how many changed files go with it; the branch
//! stays unless the person also asks for it to go, and a branch with commits that are not on its base goes only after the
//! person saw how many. Every refusal is a short code the page maps to its own words; the agent still starts without a
//! lane of its own.
//!
//! git runs with a fixed argument list (no shell, nothing on stdin, no prompt), as `tasks.rs` runs its CLIs, and every name
//! from the page is checked here first, so none can be read as an option or a path.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::git_branch;
use crate::tasks;

/// The most names one call tries (the page sends nine).
pub(crate) const NAMES_MAX: usize = 20;
/// The longest a branch name is. The page makes them far shorter.
pub(crate) const NAME_MAX: usize = 64;
/// How long making or removing a lane's folder may take: a checkout writes every file the project tracks, which on a large
/// project takes longer than a read.
pub(crate) const SLOW: Duration = Duration::from_secs(120);
/// The most numbered folder names tried when a lane's own is taken on disk.
const FOLDER_TRIES: usize = 50;
/// The most folders and records read when the lanes are listed: a person never has this many.
const RECORDS_MAX: usize = 500;
/// The kept lanes whose changes and commits are read in one list; the rest say they could not be read.
const STATUS_MAX: usize = 20;
/// The largest record read: one is a few hundred bytes.
const RECORD_BYTES: u64 = 16 * 1024;
/// The most ignored files and folders of a lane's folder a clean-up names when it keeps the folder for them.
pub(crate) const IGNORED_SHOWN: usize = 20;
/// The most ignored files and folders read in one lane's folder; a folder with more is kept, the first ones named.
const IGNORED_MAX: usize = 2000;
/// The most folders under a modules folder, and checked-out submodules of a work tree, whose config one read looks at; a
/// repository with more is read as one that names a program (`?`), and nothing runs in it by itself.
const SUBMODULES_MAX: usize = 100;

/// Making and removing lanes one at a time, so two calls never choose the same folder or remove one twice. Reads take no
/// turn: they only look. A helper lane (`lane_helper.rs`) is made under the same turn.
pub(crate) static WRITING: Mutex<()> = Mutex::new(());

/// A test's own step at a named moment between one of the app's reads and the write it allows (`checked`: a workflow's project
/// looked at, nothing read in it yet; `topped`: its top folder looked at by git, the repository its lane's record names not
/// read yet; `claimed`: a lane's folder name taken, git not run yet; `added`: a lane's folder made
/// with nothing checked out yet; `fetched`: the automatic pull's fetch done, its one write still to come), standing in for
/// another process writing the repository's shared config, or swapping a folder for a link, in that moment. Nothing at all
/// outside a test.
#[cfg(test)]
pub(crate) mod between {
    use std::cell::RefCell;
    use std::path::Path;

    type Step = Box<dyn Fn(&str, &Path)>;

    thread_local! {
        static STEP: RefCell<Option<Step>> = const { RefCell::new(None) };
    }

    pub(crate) fn set(step: Option<Step>) {
        STEP.with(|s| *s.borrow_mut() = step);
    }

    pub(crate) fn at(name: &str, dir: &Path) {
        STEP.with(|s| {
            if let Some(f) = s.borrow().as_ref() {
                f(name, dir)
            }
        });
    }
}

/// What was made: the lane's branch, the one it was made from (a short commit when the folder was detached), the folder the
/// lane works in, and the worktree's own folder, which names the lane to the shell when it goes. `dir` is the worktree, or
/// the folder inside it that matches the developer's (a lane started in `apps/web` of a repository works in `apps/web` of
/// its worktree). `left`: how many changed or new files the developer's folder has that did not come along (0 when git
/// could not say), so the lane can say its work starts from the last commit.
#[derive(Debug, Serialize, PartialEq)]
pub struct Made {
    pub branch: String,
    pub base: String,
    pub dir: String,
    pub worktree: String,
    pub left: u32,
    /// The remote branch the lane started from (`origin/main`), when Start from the remote was on and it worked; "" otherwise.
    pub from: String,
    /// Why the lane started from the local branch although Start from the remote was on: `no_remote`, `fetch_failed`,
    /// `detached`, `ahead` (the local branch has commits the remote lacks), `diverged`, `not_in_remote` (the remote's commit has
    /// no such folder); "" when the setting was off or the remote was used. The page says it in the lane's first line.
    pub local: String,
    /// How many of the project's own agent settings files that git does not hold came along (`lane_config.rs`): every one
    /// ignored by git in the lane. `stayed`: how many did not, because git would see them there, or they are links or too big.
    pub config: u32,
    pub stayed: u32,
    /// A masked git refusal of sparse setup. Empty for a whole checkout requested normally or a sparse checkout that worked.
    pub sparse_error: String,
}

/// What Settings › Worktrees asks of a new lane: where its folder is made ("" is the default under `~/.manut/lanes`) and
/// whether it starts from the latest commit of its base branch on the remote. Both come from the page on each call, never
/// kept here.
#[derive(Debug, Deserialize, Default, Clone)]
pub struct Start {
    #[serde(default)]
    pub root: String,
    #[serde(default)]
    pub remote: bool,
    /// Cone folders for this project's new lanes only. Empty keeps the whole committed tree.
    #[serde(default)]
    pub sparse: Vec<String>,
    /// The lane is made with nobody there (a workflow by the clock, item 114): it is then the app's own doing, so it reads
    /// the repository's own config first and runs git as the automatic pull does ([`Git::automatic`], [`Git::config_risk`]).
    /// A lane the person starts themselves (the chat box, Run now) leaves it false, and is made with their settings and the
    /// repository's, as item 86 decided.
    #[serde(default)]
    pub unattended: bool,
    /// An explicit branch or listed request takes precedence over Start from the remote.
    #[serde(default)]
    pub source: Option<crate::lane_source::Source>,
    /// Item 235: a workflow's lane, the project's real path as its run checked it (workflows.rs `project`); empty for every other
    /// lane. Set, the lane is made only from that very folder as it still is: `cwd` must be it, the run's check must still say
    /// so before anything is made, and git must name it as the repository's top folder. Once git has made the lane's folder,
    /// with nothing checked out yet, the project is checked again and the folder must be a worktree of the repository there,
    /// the one its record names ([`still_the_project`]). So a folder swapped for a link between the run's check and git making
    /// the lane makes no lane, and nothing of another repository is written or run in it: the answer is [`SWAPPED`].
    #[serde(default)]
    pub checked: String,
}

/// The refusal of a workflow's lane whose project folder is not, or is no longer, the folder its run checked (item 235).
pub const SWAPPED: &str = "swapped";

/// Item 235: whether the lane's folder `wt`, which git has just made, belongs to the project its run checked at `checked`, as that
/// folder is now: the project is still that real path, a repository's top folder, and the git folder the lane's folder names is
/// that project's git folder, both read at once ([`project_git_dir`]). Git writes the real path of the git folder it used into
/// the lane's folder, so a folder swapped for a link to another repository is seen whether the link is still there (git names
/// another top folder) or was swapped back already (the git folders differ). That git folder must also be `repo`, the
/// repository the lane's record names, which was read by the project's path before git ran: a link there only while it was
/// read, and gone again before git made the folder, would leave a lane made in the project whose record names another
/// repository, so the project would not list it and its removal would be refused. When it does not belong, the answer carries
/// the git folder the lane's folder names (None when git cannot say), so the lane can be taken back from the repository it was
/// really made in.
fn still_the_project(git: &Git, checked: &str, wt: &Path, repo: &Path) -> Result<(), Option<PathBuf>> {
    let made_in = git.common_dir(wt);
    #[cfg(test)]
    between::at("rechecked", Path::new(checked));
    // `common_dir` canonicalizes, which on Windows adds the verbatim prefix that neither the checked path nor git's own answer
    // has, so the git folder is compared as git writes it ([`as_git_writes`], CodeRabbit on #280). The answer keeps the
    // canonical path, as every record's repository is written, and is compared with the record's as it is.
    let compared = made_in.clone().map(as_git_writes);
    if compared.is_some() && project_git_dir(git, checked) == compared && made_in.as_deref() == Some(repo) {
        Ok(())
    } else {
        Err(made_in)
    }
}

/// Item 235: a canonical path as git itself writes it, so a workflow lane's git folder compares with git's answer for the
/// project's. On Windows that is without the verbatim prefix `canonicalize` adds: a drive's (`\\?\C:\...`) and a network
/// share's (`\\?\UNC\server\share\...`, which git writes `//server/share/...`). A local project's `.git` can be a file that
/// names a git folder on a share, which the project check does not rule out (CodeRabbit on #280): compared with the prefix,
/// its lanes would all be refused as [`SWAPPED`]. A project folder on a share is still refused at Allow, by the project check's
/// own comparison (`workflows.rs` `plain`), which takes off a drive's prefix only. Elsewhere the path is as it is.
fn as_git_writes(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(s) = without_verbatim(&p.to_string_lossy()) {
            return PathBuf::from(s);
        }
    }
    p
}

/// The text of a Windows path without its verbatim prefix (`\\?\C:\x` is `C:\x`, and `\\?\UNC\server\share\x` is
/// `\\server\share\x`), or None for any other text. Plain text, so its test runs on every system.
#[cfg(any(windows, test))]
fn without_verbatim(s: &str) -> Option<String> {
    let rest = s.strip_prefix(r"\\?\")?;
    if let Some(share) = rest.strip_prefix(r"UNC\") {
        return Some(format!(r"\\{share}"));
    }
    (rest.as_bytes().get(1) == Some(&b':')).then(|| rest.to_string())
}

/// Item 235: the git folder of the project at `checked` (a real path, as its run checked it), read by one git process: the top
/// folder it names must be `checked` as written, and the git folder is taken from that same answer, never by reading the path
/// again. A process starts in the folder the path leads to as it starts, and names that folder's real path as its top, so a
/// link in the project's place gives another top and no answer. The project is read only this once after git made the lane's
/// folder: two reads of the path, one to check it and one for its git folder, could each find another folder, and a link
/// swapped back in between would lead the second to the repository the lane was really made in and pass it (CodeRabbit on
/// #280). None when git cannot say.
///
/// git names a linked worktree's common git folder whole and real. A main worktree's it names as it found it, `.git` beside
/// the files, which is also that worktree's own git folder, so the real path of that one (`--absolute-git-dir`, from the same
/// answer) is taken instead. A `.git` that is a link is then named by where it leads, as the lane's own folder names it and as
/// a `.git` file's folder always was, so such a project gets its workflow lanes (git 2.54; CodeRabbit on #280). The link is
/// the project's own content, which whoever can change it could use to change the repository itself.
fn project_git_dir(git: &Git, checked: &str) -> Option<PathBuf> {
    let ran = git.run(Path::new(checked), &["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]).ok().filter(|r| r.code == Some(0))?;
    let mut lines = ran.out.lines().map(str::trim);
    let (top, own, common) = (lines.next()?, lines.next()?, lines.next()?);
    if top.is_empty() || own.is_empty() || common.is_empty() || Path::new(top) != Path::new(checked) {
        return None;
    }
    let common = Path::new(common);
    Some(if common.is_absolute() { common.to_path_buf() } else { PathBuf::from(own) })
}

/// Item 235: the record at `rec_path` made to name `repo`, the git folder its lane's folder was really made in, when that folder
/// could not be taken back. The record is written before git runs, with the repository the project's path led to then, and a
/// workflow's project swapped for a link in between leads git to another ([`still_the_project`]). Naming the repository git
/// used, the lane is listed with that repository's lanes and removed from there with its branch ([`list`], [`remove`]), as a
/// lane whose taking back failed in its own project is (CodeRabbit on #280). Its `project` stays the folder the run started
/// from: whoever swapped the folder does not get a repository the person never opened put among their projects.
fn record_made_in(rec_path: &Path, repo: &Path) {
    if let Some(rec) = read_record(rec_path) {
        let rec = Record { repo: repo.to_string_lossy().into_owned(), ..rec };
        if let Ok(bytes) = serde_json::to_vec(&rec) {
            let _ = crate::lane_land::write_private(rec_path, &bytes);
        }
    }
}

/// The app's record of one worktree it made, `<lanes>/<project>/<words>.json`, beside the folder it names.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub(crate) struct Record {
    pub(crate) v: u32,
    /// The worktree's folder: always the record's own path without `.json`.
    pub(crate) worktree: String,
    /// git's own folder of the repository, the one every worktree of it shares (its common dir), as a real path.
    pub(crate) repo: String,
    /// The developer's folder the lane was made from.
    pub(crate) project: String,
    /// Where the lane works inside the worktree ("" or `apps/web`).
    pub(crate) prefix: String,
    pub(crate) branch: String,
    pub(crate) base: String,
    /// The commit the branch was made at.
    pub(crate) at: String,
    /// When, in seconds since 1970.
    pub(crate) made: u64,
    /// Set only for a helper lane (item 102f, `lane_helper.rs`): the job it was started for, its lead and the snapshot it
    /// starts from. Its `base` is then the lead's branch and its `at` the snapshot's commit. Missing in every record written
    /// before item 102f, which read as they did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) helper: Option<HelperOf>,
}

/// What a helper lane's record says of the lane it helps: the job (`SessionRec.job` on the page), the lead lane's folder as
/// its own record names it, and the ref of the app's own that keeps the snapshot's commit, `refs/manut/helpers/<job>/<folder>`.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub(crate) struct HelperOf {
    pub(crate) job: String,
    pub(crate) lead: String,
    pub(crate) snapshot: String,
}

/// A lane's working folder as the Code page lists it: the folders the app made for one repository, with whether each is still
/// there, how many of its files are changed or new (null: not read), and how many commits on its branch are not on its base
/// (null: not read, or its base is gone).
#[derive(Debug, Serialize, PartialEq)]
pub struct Kept {
    pub worktree: String,
    pub dir: String,
    pub branch: String,
    pub base: String,
    pub made: u64,
    pub exists: bool,
    pub changed: Option<u32>,
    pub ahead: Option<u32>,
    /// How many commits on its branch are on no remote branch (null: not read): what a clean-up keeps a folder for.
    pub unpushed: Option<u32>,
    /// The files and folders git ignores in it that are not plainly rebuilt and the app did not put there (see
    /// [`Git::ignored_own`]), at most [`IGNORED_SHOWN`]: what a clean-up keeps a clean folder for.
    pub ignored: Vec<String>,
    /// Whether it has submodules ([`Git::submodules`]): what changed inside them is not in `changed`, a clean-up leaves it, and
    /// Remove never forces it. False when it could not be read.
    pub submodules: bool,
}

/// What the person said yes to when a lane's folder goes. `changed`: how many changed or new files they saw counted and said
/// may go with it (0: none may, so a folder with any is kept). `branch`: delete the branch too. `ahead`: how many commits on
/// the branch not on its base they saw counted (null: the count could not be read) and said may go with it.
#[derive(Debug, Deserialize, Default)]
pub struct RemoveAsk {
    #[serde(default)]
    pub changed: u32,
    #[serde(default)]
    pub branch: bool,
    #[serde(default)]
    pub ahead: Option<u32>,
}

/// What happened. `removed`: the folder is gone. `deleted`: the branch is gone. When nothing was done because what is there
/// differs from what the person saw, `removed` is false and `changed` and `ahead` say what is there now. `error`: git's own
/// line when the branch could not be deleted after the folder went.
#[derive(Debug, Serialize, PartialEq, Default)]
pub struct Removed {
    pub removed: bool,
    pub deleted: bool,
    pub changed: Option<u32>,
    pub ahead: Option<u32>,
    pub error: Option<String>,
}

/// Whether `word` is one lower case word or number run joined by single hyphens (`promptpay-qr`).
pub(crate) fn word_ok(word: &str) -> bool {
    !word.is_empty() && word.split('-').all(|w| !w.is_empty() && w.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

/// Whether `prefix` is a branch prefix Kit makes names with: one or two words ending in `/` (`kit/`, `team/ana/`), at most 24
/// characters. Settings › Worktrees checks the same rule in the page (`src/code/laneBranch.ts`). Only lower case letters,
/// numbers and hyphens, so every prefix is a name git takes and never one a shell, an option or a path reads as anything else.
pub fn valid_prefix(prefix: &str) -> bool {
    let Some(body) = prefix.strip_suffix('/') else { return false };
    let words: Vec<&str> = body.split('/').collect();
    prefix.len() <= 24 && (1..=2).contains(&words.len()) && words[0] != "refs" && words.iter().all(|w| word_ok(w))
}

/// Settings checks this too, but the shell refuses unchecked input before it runs even a read of git.
fn validate_sparse(folders: &[String]) -> Result<(), &'static str> {
    if folders.len() > 50 {
        return Err("count");
    }
    for folder in folders {
        if folder.is_empty() { return Err("empty"); }
        let bytes = folder.as_bytes();
        if folder.starts_with(['/', '\\']) || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':') { return Err("absolute"); }
        if folder.split(['/', '\\']).any(|part| part == "..") { return Err("parent"); }
        if folder.starts_with('-') { return Err("option"); }
        if folder.chars().any(char::is_control) { return Err("control"); }
        if folder.len() > 200 { return Err("long"); }
    }
    Ok(())
}

/// The prefix of a branch name Kit made: everything up to and including the last `/` ("" when there is none).
pub(crate) fn prefix_of(name: &str) -> &str {
    name.rfind('/').map_or("", |i| &name[..=i])
}

/// Whether `name` is a branch name Kit makes: a prefix (see [`valid_prefix`]) and then lower case words and numbers joined by
/// single hyphens. A lane made under an earlier prefix keeps its name, so any prefix is read here, not only the current one.
pub fn valid_name(name: &str) -> bool {
    name.len() <= NAME_MAX && valid_prefix(prefix_of(name)) && word_ok(&name[prefix_of(name).len()..])
}

/// `<home>/.manut/lanes`: the app's own folder for every lane's working folder.
pub fn lanes_dir(home: &Path) -> PathBuf {
    home.join(".manut").join("lanes")
}

/// Whether `path` is a lane's working folder or a folder inside one: two names or more below [`lanes_dir`]. turn_files.rs
/// keeps a lane's turns there, while the app's own data folder around it stays far too broad to keep.
pub fn in_a_lane(home: &Path, path: &Path) -> bool {
    path.strip_prefix(lanes_dir(home)).map(|rest| rest.components().count() >= 2 && rest.components().all(|c| matches!(c, Component::Normal(_)))).unwrap_or(false) || in_a_record(home, path)
}

/// Whether `path` is the folder of a lane made under a folder the person chose, or inside it: the folder a record names. `path`
/// must be a real path, as the callers' are, and has no `..` in it.
pub fn in_a_record(home: &Path, path: &Path) -> bool {
    path.is_absolute() && path.components().all(|c| matches!(c, Component::RootDir | Component::Prefix(_) | Component::Normal(_))) && records(home).iter().any(|(_, r)| path.starts_with(Path::new(&r.worktree)) || path.starts_with(real(Path::new(&r.worktree))))
}

/// The files and folders git keeps while it is partway through something that moves `HEAD` or the index. A lane made then
/// would start from the middle of the developer's own operation.
const IN_PROGRESS: [&str; 7] = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "index.lock"];

fn in_progress(git_dir: &Path) -> bool {
    IN_PROGRESS.iter().any(|f| git_dir.join(f).exists())
}

/// The environment variables that would point `git` at another repository than the folder it is run in, or at another one's
/// objects (`GIT_ALTERNATE_OBJECT_DIRECTORIES`, which git_moved.rs and turn_files.rs take out too).
const REDIRECTS: [&str; 8] = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_CEILING_DIRECTORIES"];

/// The person's own `git`, run with no hook and no file-system monitor (each can run a program the repository names: a
/// post-checkout hook that installs dependencies, a reference-transaction hook on a deleted branch), English messages, no
/// prompt, and no optional lock (a status never takes the index's lock to refresh it).
///
/// Work the app starts by itself (the automatic pull, the merged clean-up, a deleted chat's folder, the kept list, the lane's
/// Diff) first reads the repository's own config ([`Git::config_risk`]) and does nothing while it names a program git would
/// run or another address to fetch from, and it never goes into a submodule (item 90): a git started inside one reads that
/// submodule's own config and attributes, which neither that read nor any `-c` here reaches. Work the person asked for by pressing something (a lane started, a push after a Yes,
/// Remove) runs with the person's and the repository's settings, as the same git in a terminal would, hooks and the file
/// monitor aside.
pub(crate) struct Git {
    pub(crate) exe: PathBuf,
    /// `core.hooksPath`: a folder that is never made, so git finds no hook in it.
    hooks: String,
    /// Work the app starts by itself: `protocol.ext.allow=never` too, so a remote of the `ext::` kind (a shell command) never runs.
    automatic: bool,
}

/// The settings of a repository's own config that make git run a program, or send a fetch somewhere else, without anyone
/// asking, by `git help config`: `filter.<driver>.clean`, `.smudge` and `.process` (run by `status`, `diff` and a checkout),
/// `core.sshCommand`, `core.gitProxy` and `core.askPass` (run by a fetch), `core.alternateRefsCommand` (run by a fetch in a
/// repository with alternates), `credential.helper` and `credential.<url>.helper` (run by a fetch over https),
/// `remote.<name>.uploadpack`, `.receivepack` and `.vcs` (a program for a remote), a `remote.<name>.url` or `.pushurl` of the
/// `<transport>::<address>` form (a remote helper, `ext::` runs a shell command), and `url.<base>.insteadOf` and
/// `.pushInsteadOf` (a fetch sent elsewhere).
///
/// Item 114 (third security review, 26 Nov 2026), read family by family from `git help config` (git 2.54): what sends a
/// fetch to another place, changes what it trusts or what it sends. Every `http.*` and `http.<url>.*` key (a proxy that
/// answers 401 is handed the person's login; certificates, pinned keys, a name resolved elsewhere, redirects, headers,
/// cookies), `remote.<name>.proxy` and `.proxyAuthMethod`, every `credential.*` key, `ssh.variant`, every `protocol.*` key
/// (which transports git takes), `fetch.bundleURI` and `transfer.bundleURI` (a download from another address), and
/// `core.protectHFS` and `.protectNTFS` (a checkout's guard against names that write into `.git`), and a
/// `submodule.<name>.update` that names a command (`!`). `docs/code-editor.md` has each family's decision.
///
/// Item 118 (fourth security review, 26 Nov 2026): every `include.*` and `includeIf.*` key. An include can hold only where a
/// condition holds (`onbranch:`, `gitdir:`, `gitdir/i:`, `hasconfig:remote.*.url:`), and the read lists only the include's own
/// key wherever it does not, so a file that names a filter only on a lane's branch or in a lane's git folder was hidden from
/// the read made in the developer's folder. The app cannot read what an included file would say in every folder git runs in,
/// so any include stops automatic work, whatever its condition. And every `lfs.*` key, with `remote.<name>.lfsurl` and
/// `.lfspushurl`: git-lfs, run by the LFS filter `git lfs install` puts in the person's own global config, reads the
/// repository's config too (git-lfs-config(5)), and some of its keys name a program (`lfs.customtransfer.<name>.path` and
/// `.args`, `lfs.standalonetransferagent`, `lfs.extension.<name>.clean` and `.smudge`) or another address (`lfs.url`,
/// `lfs.pushurl`, `lfs.<url>.access`). The `.lfsconfig` git-lfs also reads from the tree is read by [`lfsconfig_risk`].
///
/// Item 234b: every `annex.*` key, with `remote.<name>.annex-*` and `.annexurl`, as git-lfs's are. git-annex, run by an annex
/// filter in the person's own global config, reads the repository's config as git does (`Types/GitConfig.hs`, git-annex
/// 10.20261113), and many of its keys name a program (`annex.freezecontent-command`, `.thawcontent-command`,
/// `.secure-erase-command`, `.commitmessage-command`, `.pre-commit-command`, `.post-update-command`,
/// `.http-headers-command`, `.youtube-dl-command`, a hook remote's `annex.<hook>-<action>-hook`, and a remote's
/// `annex-cost-command`, `-ignore-command`, `-sync-command`, `-start-command`, `-stop-command`, `-shared-sop-command`,
/// `-externaltype`, `-hooktype` and `-rsync-transport`), options a program takes that can run another (`annex.web-options`
/// for curl, `.youtube-dl-options`, a remote's `annex-ssh-options` and `-rsync-options`), an address (`annex.url`, a
/// remote's `annexurl`, `annex-rsyncurl`, `-buprepo`, `-borgrepo`, `-ddarrepo`) or what it trusts or sends
/// (`annex.security.*`, `annex.http-headers`). Every key of theirs is listed rather than these alone, as git-lfs's are, so
/// one a later git-annex adds counts too; an annex repository loses nothing by it, since `git annex init` writes its filter
/// into the repository's own config (`filter.annex.*`, `Config/Smudge.hs`), which stops automatic work already.
///
/// What the app's own runs switch off instead is not listed: hooks (`core.hooksPath`), `core.fsmonitor`, an external diff and
/// a text conversion (`--no-ext-diff --no-textconv` on every diff), a signature check's `gpg.program`
/// (`--no-verify-signatures` on the pull's one write), a configured fetch refspec (`--refmap=` on the fetch), and a pager or
/// an editor, which git starts only for a terminal. `key` is as `git config --list` prints it (section and name in lower
/// case).
fn runs_or_redirects(key: &str, value: &str) -> bool {
    // The `http.*` settings that only pace a transfer: buffer and request sizes, the speed below which git gives up, how many
    // connections it keeps, the HTTP version, keep-alive timing and passive FTP. `git help config` (git 2.54), read one by
    // one: none names an address, a program, a file, a header, a credential or a certificate.
    const HTTP_PACING: &[&str] =
        &["postbuffer", "lowspeedlimit", "lowspeedtime", "maxrequests", "minsessions", "version", "keepaliveidle", "keepaliveinterval", "keepalivecount", "noepsv"];
    let lower = key.to_ascii_lowercase();
    let (section, rest) = lower.split_once('.').unwrap_or((lower.as_str(), ""));
    let name = rest.rsplit('.').next().unwrap_or("");
    let sub = rest.contains('.');
    let helper = |v: &str| v.split_once("::").is_some_and(|(t, _)| !t.is_empty() && t.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.')));
    match section {
        "filter" => sub && matches!(name, "clean" | "smudge" | "process"),
        "core" => !sub && matches!(name, "sshcommand" | "gitproxy" | "askpass" | "alternaterefscommand" | "protecthfs" | "protectntfs"),
        // every key of these: each says where a fetch goes, what it trusts or what it sends, or is a program
        "credential" | "url" | "ssh" | "protocol" => true,
        // another file of settings, read only where its condition holds; and every setting git-lfs reads (item 118) and
        // git-annex reads (item 234b)
        "include" | "includeif" | "lfs" | "annex" => true,
        // and every http key but the few that only pace a transfer (`HTTP_PACING`): a repository often has one of those set
        // for a large push, and it sends a fetch nowhere else and changes nothing it trusts or sends
        "http" => !HTTP_PACING.contains(&name),
        "remote" => {
            sub && (matches!(name, "uploadpack" | "receivepack" | "vcs" | "proxy" | "proxyauthmethod" | "lfsurl" | "lfspushurl" | "annexurl")
                || name.starts_with("annex-")
                || (matches!(name, "url" | "pushurl") && helper(value)))
        }
        "fetch" | "transfer" => !sub && name == "bundleuri",
        "submodule" => sub && name == "update" && value.trim_start().starts_with('!'),
        _ => false,
    }
}

/// The first setting [`runs_or_redirects`] names in `listing`, the output of `git config --list --show-scope --includes -z`
/// (`scoped`: each entry is its scope, then `key\nvalue`) or of `git config --list --local --includes -z` (every entry the
/// repository's own). Only the repository's own scopes count (`local`, `worktree`, and the files they include): the person's
/// global and system settings are theirs, and run in their terminal too. A subsection that is an address (`url.<base>`,
/// `credential.<url>`, `http.<url>`, `lfs.<url>`) or a condition that can hold one
/// (`includeif.hasconfig:remote.*.url:<address>`) is shown as `*`, since it can hold a token, and the rest passes the one masker.
#[cfg(test)]
pub(crate) fn risky_setting(listing: &str, scoped: bool) -> Option<String> {
    risky_by(listing, scoped, runs_or_redirects)
}

/// The settings of a submodule's own config that make git run a program while it works inside that submodule: every one
/// [`runs_or_redirects`] names, and a diff driver's program (`diff.external`, `diff.<driver>.command` and `.textconv`), since the
/// `--no-ext-diff --no-textconv` on the app's own diffs do not reach a diff git runs inside a submodule (`diff.submodule=diff`).
/// Hooks and the file monitor are not listed: the app's `-c core.hooksPath` and `-c core.fsmonitor=false` reach every git that
/// git itself starts, a submodule's included (`git help config`, `GIT_CONFIG_PARAMETERS`).
fn runs_in_a_submodule(key: &str, value: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    let driver = lower.strip_prefix("diff.").is_some_and(|rest| rest.contains('.') && (rest.ends_with(".command") || rest.ends_with(".textconv")));
    runs_or_redirects(key, value) || lower == "diff.external" || driver
}

/// A merge driver's program in the repository's own config (`merge.<driver>.driver`), which git runs for a file whose
/// attributes name that driver when it merges it. Only a landing merges (`git apply --3way`, item 102g, `lane_land.rs`): the
/// app's other automatic work never does, so [`runs_or_redirects`] does not list it.
fn runs_a_merge_driver(key: &str, _value: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    lower.strip_prefix("merge.").and_then(|rest| rest.strip_suffix(".driver")).is_some_and(|name| !name.is_empty())
}

/// [`risky_setting`], with `risky` saying which settings count.
fn risky_by(listing: &str, scoped: bool, risky: fn(&str, &str) -> bool) -> Option<String> {
    let mut parts = listing.split('\0').filter(|p| !p.is_empty());
    loop {
        let scope = if scoped { parts.next()? } else { "local" };
        let kv = parts.next()?;
        if scope != "local" && scope != "worktree" {
            continue;
        }
        let (key, value) = kv.split_once('\n').unwrap_or((kv, ""));
        if risky(key, value) {
            let lower = key.to_ascii_lowercase();
            let shown = match lower.split_once('.') {
                Some((section @ ("url" | "credential" | "http" | "includeif" | "lfs"), rest)) if rest.contains('.') => format!("{section}.*.{}", rest.rsplit('.').next().unwrap_or("")),
                _ => key.to_string(),
            };
            return Some(tasks::mask_secrets(&shown));
        }
    }
}

/// How [`config_risk_by`] runs git: `git <args>` in the folder being read, through the caller's own runner, Some when git ran.
pub(crate) type Runner<'a> = dyn Fn(&[&str]) -> Option<tasks::Ran> + 'a;

/// How deep a modules folder is walked: a submodule's name can hold `/`, and a submodule can have submodules of its own.
const MODULES_DEPTH: usize = 8;

/// The setting that makes work the app starts by itself run a program or fetch elsewhere, in the repository `cwd` is in or in
/// any of its submodules, or None (item 86, item 90). Read with `--includes`, so a file a config includes counts as its own; a
/// git too old to say each setting's scope (before 2.26) is asked for the local file alone. What cannot be read is not taken
/// as having nothing in it: it is `?`.
///
/// The repository's own scopes first ([`risky_setting`]). Then every submodule's own config, since a git that reached into one
/// would read it there, where no `-c` of the app reaches (the app's runs never go into one: this is the second guard): each git
/// folder under the work tree's modules folder (`git rev-parse --git-path modules`, the worktree's own for a lane), nested ones
/// too, walked without following a link, and the git folder of each submodule checked out in the work tree that is not under
/// it (`<path>/.git`, a folder or a file that names one anywhere: `gitdir:`). A submodule's setting is named `<where>:<setting>`
/// (`modules/sub:filter.spy.clean`). Attributes are not read: `.gitattributes`, `info/attributes` and `core.attributesFile` only
/// name a filter or diff driver, which runs nothing unless a config defines its program, and every config git reads for the
/// repository and its submodules is read here (the person's own global and system settings aside, theirs as in a terminal).
pub(crate) fn config_risk_by(run: &Runner, cwd: &Path) -> Option<String> {
    if let Some(s) = listing_risk(run, None, runs_or_redirects) {
        return Some(s);
    }
    submodule_risk(run, cwd).or_else(|| lfsconfig_risk(run, cwd)).map(|s| tasks::one_line(tasks::mask_secrets(&s), 200))
}

/// The largest `.lfsconfig` read: one is a few lines. A bigger file is `.lfsconfig:?`.
const LFSCONFIG_BYTES: u64 = 64 * 1024;

/// The setting of the repository's own `.lfsconfig` that [`runs_or_redirects`] names, shown `.lfsconfig:<setting>` (item
/// 118). git never reads that file, but git-lfs does, run by the LFS filter in the person's own global config: from the work
/// tree, else the index, else HEAD (git-lfs-config(5)). All three are read, since which one git-lfs takes depends on the
/// moment (a checkout writes the work tree's last). A file in the work tree that is a link, larger than
/// [`LFSCONFIG_BYTES`] or that git cannot read is `.lfsconfig:?`, as is a work tree git cannot name.
fn lfsconfig_risk(run: &Runner, cwd: &Path) -> Option<String> {
    let top = run(&["rev-parse", "--show-toplevel"]).filter(|r| r.code == Some(0)).map(|r| r.out.lines().next().unwrap_or("").trim().to_string());
    let Some(top) = top.filter(|t| !t.is_empty()) else { return Some(".lfsconfig:?".into()) };
    let file = from_cwd(cwd, &top).join(".lfsconfig");
    match fs::symlink_metadata(&file) {
        Ok(md) if md.file_type().is_symlink() || !md.is_file() || md.len() > LFSCONFIG_BYTES => return Some(".lfsconfig:?".into()),
        Ok(_) => {
            let path = file.to_string_lossy();
            let listed = run(&["config", "--file", &path, "--list", "-z"]).filter(|r| r.code == Some(0));
            match listed {
                Some(r) => {
                    if let Some(s) = risky_by(&r.out, false, runs_or_redirects) {
                        return Some(format!(".lfsconfig:{s}"));
                    }
                }
                None => return Some(".lfsconfig:?".into()),
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Some(".lfsconfig:?".into()),
    }
    lfsconfig_at(run, ":.lfsconfig").or_else(|| lfsconfig_at(run, "HEAD:.lfsconfig"))
}

/// The setting [`runs_or_redirects`] names in the `.lfsconfig` that `spec` names (`:.lfsconfig` for the index's,
/// `<commit>:.lfsconfig` for a commit's), shown `.lfsconfig:<setting>`; None when there is no such file or it names nothing.
/// The automatic pull reads the commit it would move to this way before it writes anything (item 118).
pub(crate) fn lfsconfig_at(run: &Runner, spec: &str) -> Option<String> {
    let Some(found) = run(&["rev-parse", "--verify", "--quiet", spec]) else { return Some(".lfsconfig:?".into()) };
    let id = found.out.trim();
    if found.code != Some(0) || id.is_empty() {
        // no such file there
        return None;
    }
    if !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(".lfsconfig:?".into());
    }
    let blob = format!("--blob={id}");
    match run(&["config", &blob, "--list", "-z"]).filter(|r| r.code == Some(0)) {
        Some(r) => risky_by(&r.out, false, runs_or_redirects).map(|s| format!(".lfsconfig:{s}")),
        None => Some(".lfsconfig:?".into()),
    }
}

/// What one config listing says (see [`config_risk_by`]): the repository's own, or with `git_dir` another git folder's (a
/// submodule's, as git itself reads it there: `includeIf` is matched against that folder).
fn listing_risk(run: &Runner, git_dir: Option<&Path>, risky: fn(&str, &str) -> bool) -> Option<String> {
    let dir = git_dir.map(|d| format!("--git-dir={}", d.display()));
    let ok = |rest: &[&str]| -> Option<tasks::Ran> {
        let mut args: Vec<&str> = dir.iter().map(String::as_str).collect();
        args.extend_from_slice(rest);
        run(&args).filter(|r| r.code == Some(0))
    };
    if let Some(r) = ok(&["config", "--list", "--show-scope", "--includes", "-z"]) {
        return risky_by(&r.out, true, risky);
    }
    match ok(&["config", "--list", "--local", "--includes", "-z"]) {
        Some(r) => risky_by(&r.out, false, risky),
        None => Some("?".into()),
    }
}

/// The paths of the gitlinks (submodules) in a `git ls-files -s -z` listing, or None when it may have been cut short.
fn gitlinks(listing: &tasks::Ran) -> Option<Vec<&str>> {
    if listing.code != Some(0) || listing.out.len() as u64 >= tasks::MAX_OUT {
        return None;
    }
    Some(listing.out.split('\0').filter_map(|e| e.strip_prefix("160000 ")).filter_map(|e| e.split_once('\t').map(|(_, p)| p)).collect())
}

/// `p` as git printed it, from the folder `cwd`.
pub(crate) fn from_cwd(cwd: &Path, p: &str) -> PathBuf {
    let p = PathBuf::from(p);
    if p.is_absolute() {
        p
    } else {
        cwd.join(p)
    }
}

/// The submodules' half of [`config_risk_by`].
fn submodule_risk(run: &Runner, cwd: &Path) -> Option<String> {
    let lines = |args: &[&str]| run(args).filter(|r| r.code == Some(0)).map(|r| r.out.lines().map(|l| l.trim().to_string()).collect::<Vec<_>>());
    let Some(at) = lines(&["rev-parse", "--show-toplevel", "--git-path", "modules"]) else { return Some("modules:?".into()) };
    let (Some(top), Some(modules)) = (at.first().filter(|l| !l.is_empty()), at.get(1).filter(|l| !l.is_empty())) else { return Some("modules:?".into()) };
    let (top, modules) = (from_cwd(cwd, top), from_cwd(cwd, modules));
    let mut seen = 0usize;
    if let Some(s) = walk_modules(run, &modules, "modules", 0, &mut seen) {
        return Some(s);
    }
    // a submodule checked out with its git folder somewhere else than the modules folder
    let Some(listing) = run(&["ls-files", "-s", "-z"]) else { return Some("submodules:?".into()) };
    let Some(links) = gitlinks(&listing) else { return Some("submodules:?".into()) };
    let modules_real = real(&modules);
    for path in links {
        let shown = format!("{path}/.git");
        if !Path::new(path).components().all(|c| matches!(c, Component::Normal(_))) {
            return Some(format!("{shown}:?"));
        }
        let dot = top.join(path).join(".git");
        let Ok(md) = fs::symlink_metadata(&dot) else { continue };
        seen += 1;
        if seen > SUBMODULES_MAX || md.file_type().is_symlink() {
            return Some(format!("{shown}:?"));
        }
        let git_dir = if md.is_dir() {
            dot.clone()
        } else {
            // `gitdir: <folder>`, relative to the folder the file is in
            let mut text = String::new();
            if fs::File::open(&dot).and_then(|f| f.take(4096).read_to_string(&mut text)).is_err() {
                return Some(format!("{shown}:?"));
            }
            let Some(target) = text.lines().next().and_then(|l| l.strip_prefix("gitdir:")).map(str::trim).filter(|t| !t.is_empty()) else {
                return Some(format!("{shown}:?"));
            };
            let target = from_cwd(&top.join(path), target);
            // one under the modules folder was read with it
            if real(&target).starts_with(&modules_real) {
                continue;
            }
            target
        };
        if let Some(s) = listing_risk(run, Some(&git_dir), runs_in_a_submodule) {
            return Some(format!("{shown}:{s}"));
        }
        if let Some(s) = walk_modules(run, &git_dir.join("modules"), &format!("{shown}/modules"), 1, &mut seen) {
            return Some(s);
        }
    }
    None
}

/// Reads every submodule git folder under `dir` (shown as `shown`), as [`config_risk_by`] says: a folder with a `config` file is
/// one, and its own `modules` folder is read in turn; any other folder is part of a name with `/` in it. A link, a folder git
/// cannot read, more than [`SUBMODULES_MAX`] folders or deeper than [`MODULES_DEPTH`] is `?`. None: nothing there names a
/// program (or there is no such folder).
fn walk_modules(run: &Runner, dir: &Path, shown: &str, depth: usize, seen: &mut usize) -> Option<String> {
    let md = fs::symlink_metadata(dir).ok()?;
    if !md.is_dir() {
        return Some(format!("{shown}:?"));
    }
    let Ok(read) = fs::read_dir(dir) else { return Some(format!("{shown}:?")) };
    let mut entries: Vec<fs::DirEntry> = read.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        let here = format!("{shown}/{name}");
        let Ok(ft) = e.file_type() else { return Some(format!("{here}:?")) };
        if ft.is_symlink() {
            return Some(format!("{here}:?"));
        }
        if !ft.is_dir() {
            // a stray file (`.DS_Store`): no git folder
            continue;
        }
        *seen += 1;
        if *seen > SUBMODULES_MAX {
            return Some("modules:?".into());
        }
        if depth + 1 > MODULES_DEPTH {
            return Some(format!("{here}:?"));
        }
        let p = e.path();
        match fs::symlink_metadata(p.join("config")) {
            Ok(c) if c.file_type().is_symlink() || !c.is_file() => return Some(format!("{here}:?")),
            Ok(_) => {
                if let Some(s) = listing_risk(run, Some(&p), runs_in_a_submodule) {
                    return Some(format!("{here}:{s}"));
                }
                if let Some(s) = walk_modules(run, &p.join("modules"), &format!("{here}/modules"), depth + 1, seen) {
                    return Some(s);
                }
            }
            Err(_) => {
                if let Some(s) = walk_modules(run, &p, &here, depth + 1, seen) {
                    return Some(s);
                }
            }
        }
    }
    None
}

impl Git {
    pub(crate) fn new(home: &Path) -> Result<Git, String> {
        let exe = tasks::find("git").ok_or("git_missing")?;
        Ok(Git { exe, hooks: format!("core.hooksPath={}", lanes_dir(home).join(".no-hooks").display()), automatic: false })
    }

    /// The runner for work the app starts by itself (see [`Git`]): as [`Git::new`], and `ext::` remotes refused outright.
    pub(crate) fn automatic(home: &Path) -> Result<Git, String> {
        Ok(Git { automatic: true, ..Git::new(home)? })
    }

    /// The setting of the repository `cwd` is in, or of one of its submodules, that makes automatic work run a program or fetch
    /// elsewhere, or None: [`config_risk_by`], through this runner.
    pub(crate) fn config_risk(&self, cwd: &Path) -> Option<String> {
        config_risk_by(&|args: &[&str]| self.run(cwd, args).ok(), cwd)
    }

    /// [`Git::config_risk`] for a lane's folder `wt`, and then the repository's own config as git reads it in its common git
    /// folder `repo`, where the app lists worktrees and removes a lane's folder and branch (item 118). There git reads the
    /// developer's folder's own worktree config (`extensions.worktreeConfig`), which the lane's read does not see. A git folder
    /// has no work tree, so its submodules are the ones read with `wt`.
    pub(crate) fn lane_config_risk(&self, wt: &Path, repo: &Path) -> Option<String> {
        self.config_risk(wt).or_else(|| listing_risk(&|args: &[&str]| self.run(repo, args).ok(), None, runs_or_redirects))
    }

    /// What stops a landing in the lane folder `wt` of the repository whose git folder is `repo` (item 102g): what stops any
    /// automatic work there ([`Git::lane_config_risk`]), and a merge driver's program in the repository's own config, which the
    /// landing's three-way apply would run ([`runs_a_merge_driver`]).
    pub(crate) fn landing_config_risk(&self, wt: &Path, repo: &Path) -> Option<String> {
        self.lane_config_risk(wt, repo).or_else(|| listing_risk(&|args: &[&str]| self.run(wt, args).ok(), None, runs_a_merge_driver))
    }

    /// `git -C <cwd> <args>`, at most `limit`.
    pub(crate) fn run_for(&self, cwd: &Path, args: &[&str], limit: Duration) -> Result<tasks::Ran, String> {
        self.run_with(cwd, args, limit, &[])
    }

    /// `run_for` with `extra` added to git's environment (a fetch's: nothing may ask for a password).
    pub(crate) fn run_with(&self, cwd: &Path, args: &[&str], limit: Duration, extra: &[(&str, &str)]) -> Result<tasks::Ran, String> {
        let mut argv: Vec<String> = vec!["-C".into(), cwd.to_string_lossy().into_owned(), "-c".into(), self.hooks.clone(), "-c".into(), "core.fsmonitor=false".into()];
        if self.automatic {
            argv.extend(["-c".into(), "protocol.ext.allow=never".into()]);
            // Never into a submodule (item 90): a git started inside one reads that submodule's own config and attributes,
            // which no `-c` here reaches, so its clean filter would run. Each command that can descend says so itself
            // (`--ignore-submodules=all` on status and diff, `--no-recurse-submodules` on the fetch); these two are the
            // defaults for anything that does not, by `git help config`.
            argv.extend(["-c".into(), "submodule.recurse=false".into(), "-c".into(), "diff.ignoreSubmodules=all".into()]);
            // No housekeeping (item 118): `git merge` runs `git maintenance run --auto` after the pull's fast-forward (seen with
            // `GIT_TRACE` on git 2.54), which the repository's own `gc.*` and `maintenance.*` steer (what it prunes, and when).
            // The app's own work never needs it, and the person's next git in a terminal does it as before.
            argv.extend(["-c".into(), "maintenance.auto=false".into(), "-c".into(), "gc.auto=0".into()]);
        }
        argv.extend(args.iter().map(|a| (*a).to_string()));
        let mut env: Vec<(&str, &str)> = vec![("GIT_TERMINAL_PROMPT", "0"), ("LC_ALL", "C"), ("GIT_OPTIONAL_LOCKS", "0")];
        if self.automatic {
            // the LFS filter in the person's own config downloads nothing for a checkout the app makes by itself: git-lfs then
            // writes the pointer file as it is (git-lfs-config(5), item 118)
            env.push(("GIT_LFS_SKIP_SMUDGE", "1"));
        }
        env.extend_from_slice(extra);
        tasks::run_env_for(&self.exe, &argv, true, &env, &REDIRECTS, limit)
    }

    pub(crate) fn run(&self, cwd: &Path, args: &[&str]) -> Result<tasks::Ran, String> {
        self.run_for(cwd, args, tasks::TIMEOUT)
    }

    /// The first line git printed, when it ran and said yes.
    pub(crate) fn line(&self, cwd: &Path, args: &[&str]) -> Option<String> {
        let ran = self.run(cwd, args).ok()?;
        (ran.code == Some(0)).then(|| ran.out.lines().next().unwrap_or("").trim().to_string())
    }

    /// git's own folder for the repository `cwd` is in, the one every worktree of it shares, as a real path.
    pub(crate) fn common_dir(&self, cwd: &Path) -> Option<PathBuf> {
        let line = self.line(cwd, &["rev-parse", "--git-common-dir"]).filter(|l| !l.is_empty())?;
        let p = PathBuf::from(line);
        let p = if p.is_absolute() { p } else { cwd.join(p) };
        p.canonicalize().ok()
    }

    /// The branches under `prefix` (`kit/`) that exist, lower-cased (a file system that ignores letter case treats two as one).
    pub(crate) fn taken(&self, cwd: &Path, prefix: &str) -> Result<HashSet<String>, String> {
        let pattern = format!("refs/heads/{prefix}");
        let ran = self.run(cwd, &["for-each-ref", "--format=%(refname:short)", &pattern])?;
        if ran.code != Some(0) {
            return Err(tasks::error_line(&ran.err));
        }
        Ok(ran.out.lines().map(|l| l.trim().to_lowercase()).filter(|l| !l.is_empty()).collect())
    }

    /// The worktrees git lists for the repository whose git folder is `repo`, as real paths where they exist.
    pub(crate) fn worktrees(&self, repo: &Path) -> Option<Vec<PathBuf>> {
        let ran = self.run(repo, &["worktree", "list", "--porcelain"]).ok()?;
        if ran.code != Some(0) {
            return None;
        }
        Some(ran.out.lines().filter_map(|l| l.strip_prefix("worktree ")).map(|p| real(Path::new(p))).collect())
    }

    /// How many files in worktree `wt` are changed or new (not ignored), or None when git could not say. A submodule is not
    /// counted, changed or not (item 90): to say whether one changed git runs `status` inside it, which reads the submodule's
    /// own config and attributes and so runs any clean filter they name.
    pub(crate) fn changed(&self, wt: &Path) -> Option<u32> {
        let ran = self.run(wt, &["status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=all"]).ok()?;
        (ran.code == Some(0)).then(|| ran.out.lines().filter(|l| !l.trim().is_empty()).count() as u32)
    }

    /// How many commits on `branch` are not on `base` (the branch it was made from, as it is now; else the commit it was
    /// made at, when that branch is gone), or None when git could not say. A helper lane's are counted from its snapshot's
    /// commit alone (item 102f): that commit holds its lead's uncommitted work, which is never on the lead's branch, so a
    /// helper lane nobody committed in reads as no commits of its own.
    pub(crate) fn ahead(&self, at: &Path, rec: &Record) -> Option<u32> {
        if !crate::lane_source::branch_name(&rec.branch) {
            return None;
        }
        let mut froms = Vec::new();
        if rec.helper.is_none() && crate::lane_source::branch_name(&rec.base) {
            froms.push(format!("refs/heads/{}", rec.base));
        }
        if rec.at.len() >= 40 && rec.at.bytes().all(|b| b.is_ascii_hexdigit()) {
            froms.push(rec.at.clone());
        }
        for from in froms {
            // A valid branch such as @ must name its branch, never git's revision shorthand or a same-named tag.
            let range = format!("{from}..refs/heads/{}", rec.branch);
            if let Some(n) = self.line(at, &["rev-list", "--count", &range, "--"]).and_then(|l| l.parse().ok()) {
                return Some(n);
            }
        }
        None
    }
}

/// Whether `rel` (a path git listed as ignored, a folder ending in `/`) is something a project rebuilds or the system writes:
/// inside a folder named in `turn_files::REBUILT` (the list Rewind already leaves out of a folder with no ignore rules to read,
/// `node_modules`, `target`, `dist`, `.next`, `.venv` and the rest), or a file named in `turn_files::SYSTEM_FILES` (`.DS_Store`).
fn rebuilt(rel: &str) -> bool {
    let folder = rel.ends_with('/');
    let parts: Vec<&str> = rel.trim_end_matches('/').split('/').filter(|p| !p.is_empty()).collect();
    let Some((last, dirs)) = parts.split_last() else { return false };
    dirs.iter().any(|d| crate::turn_files::REBUILT.contains(d)) || (folder && crate::turn_files::REBUILT.contains(last)) || (!folder && crate::turn_files::SYSTEM_FILES.contains(last))
}

impl Git {
    /// What git ignores in the lane's folder `wt` that a clean-up may not take without a yes: every ignored file or folder but
    /// what a project rebuilds and the system writes ([`rebuilt`]) and the agent settings the app copied in for the lane made in
    /// `prefix` (`lane_config::brought_here`). git lists a folder it ignores as a whole once (`--directory`, ending in `/`); one
    /// that may hold copied settings (`.claude/`) is read inside, file by file. Sorted as git lists them, at most
    /// [`IGNORED_MAX`]; None when git could not say.
    pub(crate) fn ignored_own(&self, wt: &Path, prefix: &str) -> Option<Vec<String>> {
        let list = |extra: &[&str]| -> Option<Vec<String>> {
            let mut args = vec!["ls-files", "-z", "--others", "--ignored", "--exclude-standard"];
            args.extend_from_slice(extra);
            let ran = self.run_with(wt, &args, tasks::TIMEOUT, &[("GIT_LITERAL_PATHSPECS", "1")]).ok()?;
            (ran.code == Some(0)).then(|| ran.out.split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect())
        };
        let mut own: Vec<String> = Vec::new();
        for e in list(&["--directory", "--no-empty-directory"])? {
            if own.len() >= IGNORED_MAX {
                break;
            }
            if rebuilt(&e) {
                continue;
            }
            match e.strip_suffix('/') {
                Some(dir) if crate::lane_config::may_hold_brought(dir, prefix) => {
                    for f in list(&["--", dir])? {
                        if !rebuilt(&f) && !crate::lane_config::brought_here(&f, prefix) {
                            own.push(f);
                        }
                    }
                }
                Some(_) => own.push(e),
                None if crate::lane_config::brought_here(&e, prefix) => {}
                None => own.push(e),
            }
        }
        own.truncate(IGNORED_MAX);
        Some(own)
    }

    /// How many commits on `branch` are on no remote branch (the ones a clean-up keeps a folder for), or None when git could
    /// not say. With no remote at all that is every commit of the branch.
    pub(crate) fn unpushed(&self, at: &Path, branch: &str) -> Option<u32> {
        if !crate::lane_source::branch_name(branch) {
            return None;
        }
        let r = format!("refs/heads/{branch}");
        self.line(at, &["rev-list", "--count", &r, "--not", "--remotes"]).and_then(|l| l.parse().ok())
    }

    /// Whether the work tree `wt` has submodules (item 90): a gitlink in its index, checked out or not (an empty submodule
    /// folder can hold files git lists nowhere, and `git worktree remove` takes them), or a modules folder of its own (a submodule
    /// checked out there once, whose commits may be nowhere else). None when git could not say. Nothing inside a submodule is
    /// read by itself (see [`Git::changed`]), so what one holds is not known: whatever could take it or move past it (a clean-up,
    /// a force, the automatic pull) does not happen without the person.
    pub(crate) fn submodules(&self, wt: &Path) -> Option<bool> {
        let modules = self.line(wt, &["rev-parse", "--git-path", "modules"]).filter(|l| !l.is_empty())?;
        if fs::symlink_metadata(from_cwd(wt, &modules)).is_ok() {
            return Some(true);
        }
        let listing = self.run(wt, &["ls-files", "-s", "-z"]).ok()?;
        gitlinks(&listing).map(|l| !l.is_empty())
    }

    /// Whether the worktree at `wt` is partway through a rebase, merge, cherry-pick, revert or bisect, or holds an index lock.
    pub(crate) fn busy(&self, wt: &Path) -> bool {
        match self.line(wt, &["rev-parse", "--absolute-git-dir"]) {
            Some(d) if !d.is_empty() => in_progress(Path::new(&d)),
            // git could not say: a folder that cannot be read is not one to remove
            _ => true,
        }
    }
}

/// `p` as its real path when it exists, else as it is.
pub(crate) fn real(p: &Path) -> PathBuf {
    p.canonicalize().unwrap_or_else(|_| p.to_path_buf())
}

/// Whether `rev` is a branch name or commit id that can stand on either side of `..` and never be read as an option.
pub(crate) fn safe_rev(rev: &str) -> bool {
    !rev.is_empty()
        && rev.len() <= 200
        && !rev.starts_with(['-', '.', '/'])
        && !rev.ends_with(['/', '.'])
        && !rev.contains("..")
        && !rev.contains("//")
        && !rev.ends_with(".lock")
        && rev.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'/' | b'-'))
}

/// The repository folder's name as one plain word for the folder that holds its lanes: letters, digits, `.`, `_` and `-`,
/// anything else as one `-`, at most 40 characters, never starting or ending with a dot or a hyphen; `project` when nothing
/// is left. So it is never `.`, `..` or a word git or a shell reads as anything but a name.
fn project_word(top: &Path) -> String {
    let raw = top.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut out = String::new();
    for c in raw.chars() {
        let c = if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '-' };
        if c == '-' && out.ends_with('-') {
            continue;
        }
        out.push(c);
    }
    let trim = |s: &str| s.trim_matches(|c| c == '-' || c == '.').to_string();
    let out: String = trim(&out).chars().take(40).collect();
    let out = trim(&out);
    if out.is_empty() {
        "project".into()
    } else {
        out
    }
}

fn is_link(p: &Path) -> bool {
    fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(false)
}

/// Makes `dir` for this account only when it is missing, and refuses one that is a link or a file: the folders lanes live in
/// are the app's own, and nothing is written through a link.
pub(crate) fn own_dir(dir: &Path) -> Result<(), String> {
    let check = || match fs::symlink_metadata(dir) {
        Ok(m) if m.file_type().is_symlink() => Err(format!("{} is a link", dir.display())),
        Ok(m) if !m.is_dir() => Err(format!("{} is not a folder", dir.display())),
        Ok(_) => Ok(true),
        Err(_) => Ok(false),
    };
    if check()? {
        return Ok(());
    }
    #[cfg(unix)]
    let made = {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(dir)
    };
    #[cfg(not(unix))]
    let made = fs::create_dir(dir);
    match made {
        Ok(()) => Ok(()),
        // another call made it first: it is used if it is a folder
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => check().map(|_| ()),
        Err(e) => Err(e.to_string()),
    }
}

/// Writes `bytes` to the new file `path`, readable by this account only. A file or link already at `path` is never written
/// through: the call fails instead.
pub(crate) fn write_new(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(path)?;
    f.write_all(bytes).inspect_err(|_| {
        let _ = fs::remove_file(path);
    })
}

/// Whether a record's folder `wt` is one the record may name: the folder beside it (`own`, the record's own path without
/// `.json`), or, for a lane made under a folder the person chose in Settings › Worktrees, an absolute folder with no `.` or
/// `..` in it that has the same last name. The record itself always stays under `~/.manut/lanes`, which only the app writes,
/// so a record can still never name the developer's folder or anything else it did not make: a folder is removed only when
/// git lists it as a worktree of the recorded repository too (see [`remove`]).
fn worktree_ok(wt: &Path, own: &Path) -> bool {
    wt == own || (wt.is_absolute() && wt.file_name().is_some() && wt.file_name() == own.file_name() && wt.components().all(|c| matches!(c, Component::RootDir | Component::Prefix(_) | Component::Normal(_))))
}

/// The record at `path`, when it is a plain file the app wrote: a link, a file too big or one that does not read as a
/// record is no record. Its folder must be the one beside it or a chosen folder's with the same name ([`worktree_ok`]).
fn read_record(path: &Path) -> Option<Record> {
    let md = fs::symlink_metadata(path).ok()?;
    if !md.is_file() || md.len() > RECORD_BYTES {
        return None;
    }
    let mut text = String::new();
    fs::File::open(path).ok()?.take(RECORD_BYTES).read_to_string(&mut text).ok()?;
    let r: Record = serde_json::from_str(&text).ok()?;
    let own = path.with_extension("");
    (((r.v == 1 && valid_name(&r.branch)) || (r.v == 2 && crate::lane_source::branch_name(&r.branch))) && worktree_ok(Path::new(&r.worktree), &own) && Path::new(&r.repo).is_absolute()).then_some(r)
}

/// Every record of a folder the app made, with its path: `<lanes>/<project>/<words>.json`, two names below the lanes'
/// folder, none of them a link.
pub(crate) fn records(home: &Path) -> Vec<(PathBuf, Record)> {
    let lanes = lanes_dir(home);
    if is_link(&home.join(".manut")) || is_link(&lanes) {
        return Vec::new();
    }
    let Ok(projects) = fs::read_dir(&lanes) else { return Vec::new() };
    let mut out = Vec::new();
    for p in projects.flatten().take(RECORDS_MAX) {
        // the entry's own type: a link to a folder is not a folder here
        if !p.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let Ok(files) = fs::read_dir(p.path()) else { continue };
        for f in files.flatten().take(RECORDS_MAX) {
            let path = f.path();
            if f.file_type().map(|t| t.is_file()).unwrap_or(false) && path.extension() == Some(OsStr::new("json")) {
                if let Some(r) = read_record(&path) {
                    out.push((path, r));
                }
            }
        }
    }
    out
}

pub(crate) fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The first folder name nothing has on disk under `parent`, `<words>` and then `<words>-2`, `-3` … (at most [`FOLDER_TRIES`]),
/// with its record written first under `record_parent`: the record is what says the folder is the app's, and writing it as a
/// new file claims the name before git makes the folder. `rec` builds the record from the folder's name and its path. The
/// folder and the record's path, or None when every name is taken.
pub(crate) fn claim(parent: &Path, record_parent: &Path, words: &str, rec: impl Fn(&str, String) -> Record) -> Option<(PathBuf, PathBuf)> {
    (1..=FOLDER_TRIES).find_map(|n| {
        let folder = if n == 1 { words.to_string() } else { format!("{words}-{n}") };
        let wt = parent.join(&folder);
        let rec_path = record_parent.join(format!("{folder}.json"));
        if fs::symlink_metadata(&wt).is_ok() || fs::symlink_metadata(&rec_path).is_ok() {
            return None;
        }
        let wt_s = wt.to_str()?.to_string();
        write_new(&rec_path, serde_json::to_string(&rec(&folder, wt_s)).ok()?.as_bytes()).ok()?;
        Some((wt, rec_path))
    })
}

/// The folder the person chose for lanes (Settings › Worktrees) as the real path lanes are made under, made when it is missing,
/// or a short code for why not. Checked when it is chosen and again each time a lane is made, since a folder can become a
/// checkout or lose its write permission afterwards:
///
/// - `bad_root`: not an absolute path, or one with `.` or `..` in it.
/// - `root_too_broad`: the disk's root, the home folder, or the app's own data folder (`~/.manut`).
/// - `root_in_checkout`: inside a repository's own work tree (a `.git` in it or in a folder above it, the home folder aside), so
///   a lane's folder would sit among the developer's own files and show up in their `git status`.
/// - `root_unwritable`: not a folder, or one a file cannot be made in.
pub fn check_lanes_root(home: &Path, root: &str) -> Result<PathBuf, String> {
    let path = Path::new(root);
    if root.is_empty() || root.chars().any(char::is_control) || !path.is_absolute() || path.components().any(|c| !matches!(c, Component::RootDir | Component::Prefix(_) | Component::Normal(_))) {
        return Err("bad_root".into());
    }
    // the folder as a real path even when it is not made yet: the nearest folder that exists, then the names after it
    let mut tail: Vec<&OsStr> = Vec::new();
    let mut at = path;
    let base = loop {
        match at.canonicalize() {
            Ok(b) => break b,
            Err(_) => {
                let (Some(name), Some(parent)) = (at.file_name(), at.parent()) else { return Err("bad_root".into()) };
                tail.push(name);
                at = parent;
            }
        }
    };
    let real = tail.iter().rev().fold(base, |acc, n| acc.join(n));
    let home_real = real_of(home);
    if real.parent().is_none() || real == home_real || real.starts_with(home_real.join(".manut")) {
        return Err("root_too_broad".into());
    }
    // a repository's work tree: every folder from it up to the home folder (or to the top, outside it)
    for a in real.ancestors() {
        if a == home_real || a.parent().is_none() {
            break;
        }
        if fs::symlink_metadata(a.join(".git")).is_ok() {
            return Err("root_in_checkout".into());
        }
    }
    fs::create_dir_all(&real).map_err(|_| "root_unwritable")?;
    if !real.is_dir() {
        return Err("root_unwritable".into());
    }
    // writable for real: a file made and taken away again
    let probe = real.join(format!(".manut-write-test-{}", std::process::id()));
    write_new(&probe, b"").map_err(|_| "root_unwritable")?;
    let _ = fs::remove_file(&probe);
    Ok(real)
}

/// `p` as a real path when it exists, else as it is (a name, as [`real`], but for a home folder passed by tests too).
fn real_of(p: &Path) -> PathBuf {
    real(p)
}

/// The most time a fetch of the base branch may take before the lane starts from the local branch instead. A lane is made while
/// the person waits for their first message to be answered, so the wait is short, and the chat itself is open the whole time.
pub(crate) const FETCH_LIMIT: Duration = Duration::from_secs(10);

/// The environment of a command that reaches the network, so none can wait for a person who is not there: git asks no password
/// on a terminal or through a helper program, the credential manager shows no window, and ssh asks no passphrase (unless the
/// person set their own ssh command, which is left as theirs).
pub(crate) fn net_env(git: &Git, cwd: &Path) -> Vec<(&'static str, String)> {
    let mut env = vec![("GIT_ASKPASS", "true".to_string()), ("SSH_ASKPASS", "true".to_string()), ("GCM_INTERACTIVE", "never".to_string())];
    let own_ssh = std::env::var_os("GIT_SSH_COMMAND").is_some() || std::env::var_os("GIT_SSH").is_some() || git.line(cwd, &["config", "--get", "core.sshCommand"]).is_some_and(|l| !l.is_empty());
    if !own_ssh {
        env.push(("GIT_SSH_COMMAND", "ssh -o BatchMode=yes".to_string()));
    }
    env
}

/// Fetches branch `branch` of `remote` into its remote-tracking branch, nothing else: no tags, no submodules, no other
/// branch, no maintenance run. Err is git's own last line, or the time limit. The only write is the remote-tracking branch,
/// as any `git fetch` makes: `--refmap=` (an empty one) keeps a configured `remote.<name>.fetch` from also writing the
/// fetched commit onto another ref, which git otherwise does for a branch named on the command line (item 114).
pub(crate) fn fetch_branch(git: &Git, cwd: &Path, remote: &str, branch: &str) -> Result<(), String> {
    if !safe_rev(remote) || !safe_rev(branch) {
        return Err("bad_name".into());
    }
    let spec = format!("+refs/heads/{branch}:refs/remotes/{remote}/{branch}");
    let env = net_env(git, cwd);
    let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let ran = git.run_with(cwd, &["fetch", "--refmap=", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", remote, &spec], FETCH_LIMIT, &env)?;
    if ran.code == Some(0) {
        Ok(())
    } else {
        Err(tasks::error_line(&ran.err))
    }
}

/// The remote and the branch on it that local branch `base` stands for: the one it tracks, else the same name on `origin`.
/// Err(`no_remote`) when the repository has no such remote.
fn remote_of(git: &Git, cwd: &Path, base: &str) -> Result<(String, String), String> {
    let remotes: Vec<String> = git.run(cwd, &["remote"]).ok().filter(|r| r.code == Some(0)).map(|r| r.out.lines().map(|l| l.trim().to_string()).collect()).unwrap_or_default();
    let tracked = git.line(cwd, &["config", "--get", &format!("branch.{base}.remote")]).filter(|r| !r.is_empty() && r != ".");
    let merge = git.line(cwd, &["config", "--get", &format!("branch.{base}.merge")]).and_then(|m| m.strip_prefix("refs/heads/").map(str::to_string));
    match tracked {
        Some(r) if remotes.contains(&r) && safe_rev(&r) => Ok((r, merge.filter(|m| safe_rev(m)).unwrap_or_else(|| base.to_string()))),
        _ if remotes.iter().any(|r| r == "origin") => Ok(("origin".into(), base.to_string())),
        _ => Err("no_remote".into()),
    }
}

/// Where a lane starts when Start from the remote is on: the commit of `base`'s branch on its remote as it is now, with its name
/// (`origin/main`), or why the local commit is used (see [`Made::local`]). The fetch reads one branch, ends within
/// [`FETCH_LIMIT`] and asks no password. The remote's commit is used only when the local branch is that commit or behind it:
/// a local branch with commits of its own (ahead, or both moved) would lose them in the lane, so it starts from the local one.
fn remote_start(git: &Git, cwd: &Path, base: &str, prefix: &str, local_at: &str) -> Result<(String, String), String> {
    let branch_ref = format!("refs/heads/{base}");
    if !safe_rev(base) || git.line(cwd, &["rev-parse", "--verify", "--quiet", &branch_ref]).as_deref() != Some(local_at) {
        return Err("detached".into());
    }
    let (remote, theirs) = remote_of(git, cwd, base)?;
    fetch_branch(git, cwd, &remote, &theirs).map_err(|_| "fetch_failed".to_string())?;
    let tracking = format!("refs/remotes/{remote}/{theirs}^{{commit}}");
    let Some(at) = git.line(cwd, &["rev-parse", "--verify", "--quiet", &tracking]).filter(|l| l.len() >= 40 && l.bytes().all(|b| b.is_ascii_hexdigit())) else {
        return Err("fetch_failed".into());
    };
    if at != local_at {
        let behind = git.run(cwd, &["merge-base", "--is-ancestor", local_at, &at]).map_err(|_| "fetch_failed")?;
        if behind.code != Some(0) {
            let ahead = git.run(cwd, &["merge-base", "--is-ancestor", &at, local_at]).map(|r| r.code == Some(0)).unwrap_or(false);
            return Err(if ahead { "ahead" } else { "diverged" }.into());
        }
    }
    // a folder the remote's commit does not hold would not be in the lane's folder
    if !prefix.is_empty() && git.line(cwd, &["cat-file", "-t", &format!("{at}:{prefix}")]).as_deref() != Some("tree") {
        return Err("not_in_remote".into());
    }
    Ok((at, format!("{remote}/{theirs}")))
}

/// Makes a lane's working folder: the first of `names` that no branch has, as a new branch made from the commit the folder
/// `cwd` is on, checked out in a worktree of its own under [`lanes_dir`]. The developer's folder is not touched.
#[cfg(test)]
pub fn make(home: &Path, cwd: &Path, names: &[String]) -> Result<Made, String> {
    make_with(home, cwd, names, &Start::default())
}

/// [`make`], where `start` says where the folder is made and whether the lane starts from the remote (Settings › Worktrees).
/// The folder is under `start.root` when the person chose one (checked again here: a code from [`check_lanes_root`] when it is
/// no longer usable, and the lane is then not made anywhere else), else under [`lanes_dir`]; the record is under [`lanes_dir`]
/// either way.
///
/// With `start.unattended` (item 114) the lane is the app's own doing: git runs as for the automatic pull, and nothing is
/// made, checked out, counted or fetched while the repository's own config, or a submodule's, names a program git would run
/// or another address to fetch from. `git worktree add` runs a smudge filter as it checks the files out, the count of what
/// did not come along a clean filter, and a start from the remote an `ext::` address or a proxy. The answer is then
/// `config:<setting>`, the setting named as the automatic pull names it. The folder is then added with nothing checked out,
/// its config read again from inside it, and only then checked out ([`check_out_lane`], item 118): a condition in the config
/// is tested where it would hold, and a setting written in between is seen. What that read finds takes the folder, its branch
/// and its record back, with the same answer.
pub fn make_with(home: &Path, cwd: &Path, names: &[String], start: &Start) -> Result<Made, String> {
    validate_sparse(&start.sparse).map_err(|why| format!("sparse:{why}"))?;
    if names.is_empty() || names.len() > NAMES_MAX || !names.iter().all(|n| valid_name(n)) {
        return Err("bad_name".into());
    }
    // one prefix for every name: the page makes them from the one setting
    let prefix_name = prefix_of(&names[0]);
    if names.iter().any(|n| prefix_of(n) != prefix_name) {
        return Err("bad_name".into());
    }
    if !cwd.is_absolute() || !cwd.is_dir() {
        // a workflow's project that is now a link leading nowhere was swapped as surely as one leading to another repository,
        // and its run says so (CodeRabbit on #280)
        if !start.checked.is_empty() && is_link(cwd) {
            return Err(SWAPPED.into());
        }
        return Err("not_a_repository".into());
    }
    // Item 235: a workflow's lane only from the very folder its run checked, as the run's check still finds it, before git reads
    // anything there: a link put in its place since would lead git to another repository
    if !start.checked.is_empty() {
        if cwd != Path::new(&start.checked) {
            return Err(SWAPPED.into());
        }
        match crate::workflows::project(home, &start.checked) {
            Ok(real) if real == start.checked => {}
            // the folder is still the one checked, by its real path, and is only no longer a repository's top (or git is
            // gone): no lane, as a person's own there makes none. Only a folder another has taken the place of is swapped;
            // the page asks the shell even when it read no branch, to have the two told apart (CodeRabbit on #280)
            Err("not_repo") => return Err("not_a_repository".into()),
            Err("no_git") => return Err("git_missing".into()),
            _ => return Err(SWAPPED.into()),
        }
    }
    #[cfg(test)]
    between::at("checked", cwd);
    let git_dir = git_branch::git_dir(cwd).ok_or("not_a_repository")?;
    if in_progress(&git_dir) {
        return Err("busy".into());
    }
    let git = if start.unattended { Git::automatic(home)? } else { Git::new(home)? };
    // with nobody there, the repository's own config is read before git does anything that could run a program it names
    if start.unattended {
        if let Some(setting) = git.config_risk(cwd) {
            return Err(format!("config:{setting}"));
        }
    }
    // no commit yet: there is nothing to make a branch from
    let Some(at) = git.line(cwd, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).filter(|l| l.len() >= 40 && l.bytes().all(|b| b.is_ascii_hexdigit())) else {
        return Err("no_commit".into());
    };
    // the work tree's top folder, and where the developer's folder is inside it
    let ran = git.run(cwd, &["rev-parse", "--show-toplevel", "--show-prefix"])?;
    if ran.code != Some(0) {
        return Err("not_a_repository".into());
    }
    let mut lines = ran.out.lines();
    let top = PathBuf::from(lines.next().unwrap_or("").trim());
    let prefix = lines.next().unwrap_or("").trim().trim_end_matches('/').to_string();
    if !top.is_absolute() || prefix.chars().any(char::is_control) || Path::new(&prefix).components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("not_a_repository".into());
    }
    // and git names that folder as the repository's top (it names the folder a link leads to), so the lane's files and the
    // agent settings copied into it come from there
    if !start.checked.is_empty() && (top != Path::new(&start.checked) || !prefix.is_empty()) {
        return Err(SWAPPED.into());
    }
    #[cfg(test)]
    between::at("topped", cwd);
    // a folder the branch does not hold (one git ignores, or only new files) would not be in the lane's folder
    if !prefix.is_empty() && git.line(cwd, &["cat-file", "-t", &format!("{at}:{prefix}")]).as_deref() != Some("tree") {
        return Err("not_committed".into());
    }
    let repo = git.common_dir(cwd).ok_or("not_a_repository")?;
    let mut base = git_branch::branch(cwd);
    if base.is_empty() {
        return Err("not_a_repository".into());
    }
    // where the folder goes, before anything is fetched or written: the person's own folder, still usable, or the default
    let lanes = lanes_dir(home);
    let place = if start.root.is_empty() { lanes.clone() } else { check_lanes_root(home, &start.root)? };
    // the commit the lane starts from: the remote's latest of the base branch when that was asked for and it works (the fetch
    // takes no lock, so it is done before the turn below and never holds up another lane being made or removed)
    let chosen = start.source.as_ref().map(|s| crate::lane_source::resolve(&git, cwd, s)).transpose()?;
    let (at, from, mut local) = if let Some(chosen) = &chosen {
        base = chosen.branch.clone();
        (chosen.at.clone(), String::new(), String::new())
    } else if start.remote {
        match remote_start(&git, cwd, &base, &prefix, &at) {
            Ok((remote_at, name)) => (remote_at, name, String::new()),
            Err(why) => (at, String::new(), why),
        }
    } else {
        (at, String::new(), String::new())
    };
    if !prefix.is_empty() && git.line(cwd, &["cat-file", "-t", &format!("{at}:{prefix}")]).as_deref() != Some("tree") {
        return Err("not_committed".into());
    }

    let _turn = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let reuse = if let Some(chosen) = &chosen {
        let busy = crate::lane_source::checked_out(&git, cwd, &chosen.branch)?;
        if busy {
            local = "branch_taken".into();
        }
        !busy
    } else {
        false
    };
    if reuse {
        // Review and removal count against the developer's branch, never the reused branch against itself.
        base = git_branch::branch(cwd);
    }
    let exists = git.taken(cwd, prefix_name)?;
    let record_parent = lanes.join(project_word(&top));
    let parent = place.join(project_word(&top));
    for d in [home.join(".manut"), lanes.clone(), record_parent.clone(), place.clone(), parent.clone()] {
        own_dir(&d)?;
    }
    let selected = chosen.as_ref().map(|c| vec![c.branch.clone()]).unwrap_or_default();
    let candidates = if reuse { &selected } else { names };
    for name in candidates.iter().filter(|n| reuse || !exists.contains(&n.to_lowercase())) {
        // Folder names remain the app's plain words even when the selected branch contains slashes or Unicode.
        let words = if reuse { &names[0][prefix_name.len()..] } else { &name[prefix_name.len()..] };
        // the first folder name nothing has on disk, its record written first ([`claim`])
        let Some((wt, rec_path)) = claim(&parent, &record_parent, words, |_, wt_s| Record {
            v: if chosen.is_some() { 2 } else { 1 },
            worktree: wt_s,
            repo: repo.to_string_lossy().into_owned(),
            project: cwd.to_string_lossy().into_owned(),
            prefix: prefix.clone(),
            branch: name.clone(),
            base: base.clone(),
            at: at.clone(),
            made: now_secs(),
            helper: None,
        }) else {
            return Err("no_folder".into());
        };
        let wt_s = wt.to_string_lossy().into_owned();
        // Sparse folders are set before the first checkout. With nobody there the folder starts empty too (item 118),
        // so its config can be read from inside it before git writes a file through a filter; and a workflow's (item 235), so
        // its project is checked again before anything of another repository is written or run in it.
        let empty_first = start.unattended || !start.sparse.is_empty() || !start.checked.is_empty();
        let tracking = chosen.as_ref().and_then(|c| c.tracking.as_deref());
        let new_branch = !reuse || tracking.is_some();
        let mut add = if reuse && tracking.is_none() {
            vec!["worktree", "add", "--", &wt_s, name]
        } else {
            // a branch made to follow a remote branch is made without its upstream, which it gets once its lane is made ([`follow`])
            vec!["worktree", "add", "--no-track", "-b", name, "--", &wt_s, if reuse { tracking.unwrap() } else { &at }]
        };
        if empty_first {
            add.insert(2, "--no-checkout");
        }
        // whether the branch is already there, read as late as it can be: `git worktree add -b` makes the branch before it
        // refuses a folder that exists, so only a branch that was not here a moment ago can be this try's to take back
        let ref_name = format!("refs/heads/{name}");
        #[cfg(test)]
        between::at("claimed", &wt);
        let branch_before = git.line(cwd, &["rev-parse", "--verify", "--quiet", &ref_name]).is_some();
        #[cfg(test)]
        between::at("branch-read", &wt);
        let ran = git.run_for(cwd, &add, SLOW);
        #[cfg(test)]
        between::at("added", &wt);
        // git refused the lane's folder or its branch as already there, so whatever is in the lane's place now is not this
        // call's, even on the lane's branch: it is neither taken as the lane nor taken back by force (CodeRabbit on #280)
        let refused = matches!(&ran, Ok(r) if r.code != Some(0) && refused_as_there(&r.err, &wt_s, name));
        // and git said it made the folder: the only sign of that git gives, so only then is a folder taken back by force
        // ([`undo_make`])
        let made = matches!(&ran, Ok(r) if r.code == Some(0));
        let err = match &ran {
            Ok(r) => tasks::error_line(&r.err),
            Err(e) => e.clone(),
        };
        // a step after git's own checkout may fail the command (or a slow one be stopped): what matters is whether the folder
        // is there, on the lane's branch. A lane that starts empty is checked out here only once git said it made the folder
        if !refused && git_branch::branch(&wt) == *name {
            // Item 235: a workflow's project checked again now that git has made the lane's folder, which is still empty, and
            // with it the repository the lane's record names
            if !start.checked.is_empty() {
                if let Err(made_in) = still_the_project(&git, &start.checked, &wt, &repo) {
                    // taken back from the repository git made it in, which the project's path may no longer lead to. A folder
                    // that stays keeps its record, which then names that repository ([`record_made_in`]), as does one git did
                    // not say it made ([`undo_make`]); one whose repository git cannot name stays with its record as written,
                    // as any folder not shown to be this call's does. Its branch is this call's whenever `-b` made it: `worktree
                    // add -b` makes only a branch that is not there, and the folder is on it. `branch_before` was read by the
                    // project's path, which may have led to another repository then (CodeRabbit on #280)
                    if let Some(repo) = made_in {
                        if undo_make(&git, &repo, &wt, name, &at, new_branch, made) {
                            let _ = fs::remove_file(&rec_path);
                        } else {
                            record_made_in(&rec_path, &repo);
                        }
                    }
                    return Err(SWAPPED.into());
                }
            }
            let mut sparse_error = String::new();
            if empty_first {
                // git did not say it made the folder: it failed, or was stopped, and a folder on the lane's branch is in the
                // lane's place all the same. The checkout is a `reset --hard`, which writes the branch's files over whatever
                // the folder holds, and this folder is not shown to be this call's, so nothing is written in it: it stays with
                // its record, as one [`undo_make`] keeps, and git's own line says why. git itself takes back a folder it could
                // not finish making without a checkout, unless it was stopped (CodeRabbit on #280)
                if !made {
                    return Err(err);
                }
                if let Err(e) = check_out_lane(&git, &wt, start).map(|error| sparse_error = error) {
                    // the folder git said it made, its branch and its record were made a moment ago and hold nothing of
                    // anyone's ([`undo_make`])
                    if undo_make(&git, cwd, &wt, name, &at, new_branch && !branch_before, made) {
                        let _ = fs::remove_file(&rec_path);
                    }
                    return Err(e);
                }
            }
            // Item 235: a branch made to follow a remote branch gets its upstream only now that its lane is made. With the
            // branch (`--track`) it would be written into the repository's config before git looks at the lane's folder, and a
            // try git refuses has its branch taken back by its ref alone ([`take_back_branch`]), which leaves the branch's config
            // for any later branch of that name to follow (CodeRabbit on #280). When it cannot be set, the lane goes as one
            // whose checkout failed does
            if let Some(upstream) = tracking.filter(|_| reuse) {
                if let Err(e) = follow(&git, &wt, name, upstream, tasks::TIMEOUT) {
                    if undo_make(&git, cwd, &wt, name, &at, new_branch && !branch_before, made) {
                        let _ = fs::remove_file(&rec_path);
                    }
                    return Err(e);
                }
            }
            let inner = wt.join(&prefix);
            let dir = if prefix.is_empty() || !inner.is_dir() { wt.clone() } else { inner };
            // the one exception to "the committed tree only": the project's own agent settings, each kept out of git
            let brought = crate::lane_config::bring(&git, &top, &wt, &prefix);
            // read without the index's lock, so the developer's index is never written; a file that came along is not "left"
            let left = git.changed(cwd).unwrap_or(0).saturating_sub(brought.counted);
            return Ok(Made { branch: name.clone(), base, dir: dir.to_string_lossy().into_owned(), worktree: wt_s, left, from, local, config: brought.files, stayed: brought.stayed, sparse_error });
        }
        // another process made the branch or the folder first, so the record goes and the next name is tried. A folder that
        // appeared in the way is not git's to have made, but git had made the branch by then: that one goes again, while it is
        // still at the commit this try used and was not there before. Whatever else has that name is someone else's. git's
        // refusal is read from its own words first: the line shown is cut at 200 characters, which for a folder deep enough
        // takes "already exists" away, and the folder would then be taken back by force as one git could not finish making
        // (CodeRabbit on #280)
        if refused || err.contains("already exists") {
            if new_branch && !branch_before {
                take_back_branch(&git, cwd, name, &at);
            }
            let _ = fs::remove_file(&rec_path);
            continue;
        }
        // git failed otherwise, or made a folder that is not on the lane's branch: what this try made goes again, though a
        // folder in the lane's place goes only when git said it made it ([`undo_make`])
        if undo_make(&git, cwd, &wt, name, &at, new_branch && !branch_before, made) {
            let _ = fs::remove_file(&rec_path);
        }
        return Err(err);
    }
    Err("taken".into())
}

/// The checkout of a sparse lane or a lane made with nobody there (items 164 and 118), in the new, empty worktree:
/// the config is read again from inside it, where the lane's branch and git folder are what an `includeIf` condition tests and
/// whatever was written to the shared config since the first read shows, and only then are its files written, by the command
/// `git worktree add` runs for its own checkout (`reset --hard --no-recurse-submodules --quiet` in the new folder, which holds
/// nothing yet; seen with `GIT_TRACE` on git 2.54). A workflow's lane with no sparse folders of its own holds the whole
/// committed tree, whatever sparse folders git copied into it ([`clear_copied_sparse_folders`]); any other lane keeps what git
/// copied. Err is `config:<setting>`, or git's own line.
fn check_out_lane(git: &Git, wt: &Path, start: &Start) -> Result<String, String> {
    if start.unattended {
        if let Some(setting) = git.config_risk(wt) {
            return Err(format!("config:{setting}"));
        }
    }
    let mut sparse_error = String::new();
    if start.sparse.is_empty() {
        // Only a workflow's lane (`checked`): the sparse folders git copied are those of whatever worktree the project's path
        // led to while git ran, which may not be the project's own. Any other lane keeps what git copied from the worktree it
        // was made from, as a lane git checks out itself does (the lead's review of #280).
        if !start.checked.is_empty() {
            clear_copied_sparse_folders(git, wt)?;
        }
    } else {
        let mut args = vec!["sparse-checkout", "set", "--cone", "--"];
        args.extend(start.sparse.iter().map(String::as_str));
        let set = git.run_for(wt, &args, SLOW);
        if !matches!(&set, Ok(r) if r.code == Some(0)) {
            sparse_error = match set {
                Ok(r) => tasks::error_line(&r.err),
                Err(e) => tasks::error_line(&e),
            };
            if sparse_error.is_empty() { sparse_error = "sparse-checkout failed".into(); }
            // A failed set may already have enabled sparse mode. Disable it before restoring all files. Old git refuses
            // both commands without enabling it; an actual failure to undo sparse mode must never be reported as whole.
            let disabled = git.run_for(wt, &["sparse-checkout", "disable"], SLOW);
            if !matches!(disabled, Ok(ref r) if r.code == Some(0)) {
                let state = git.run(wt, &["config", "--bool", "core.sparseCheckout"])?;
                if !(state.code == Some(1) || (state.code == Some(0) && state.out.trim() == "false")) {
                    return Err(sparse_error);
                }
            }
        }
    }
    let ran = git.run_for(wt, &["reset", "--hard", "--no-recurse-submodules", "--quiet"], SLOW)?;
    if ran.code != Some(0) {
        return Err(tasks::error_line(&ran.err));
    }
    Ok(sparse_error)
}

/// Item 235: removes the sparse folders `git worktree add` copied into the new lane `wt`'s own git folder, before its first
/// checkout. git copies them from the worktree it runs in (`info/sparse-checkout`, with `core.sparseCheckout` in the lane's
/// `config.worktree`; git 2.54, with `--no-checkout` too), and for a workflow's lane that can be another worktree of the
/// project's repository, at the project's path only while git ran, which every look after git passes (CodeRabbit on #280).
/// git checks out every file of a worktree that has no such file, whatever that setting says (`unpack_trees`), so the lane
/// then holds the whole tree, as [`Start::sparse`] says an empty list keeps. The file is the one git names for the lane
/// (`rev-parse --git-path`, which keeps it per worktree), so nothing of another worktree is touched. Err when git cannot name it
/// or it cannot be removed, so no lane is checked out with part of its tree.
fn clear_copied_sparse_folders(git: &Git, wt: &Path) -> Result<(), String> {
    let named = git.line(wt, &["rev-parse", "--git-path", "info/sparse-checkout"]).filter(|l| !l.is_empty());
    let named = named.ok_or("git could not name the lane's sparse folders")?;
    // git names a linked worktree's file by its whole path; `join` keeps such a path as it is
    match fs::remove_file(wt.join(named)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("the sparse folders git copied into the lane could not be removed: {e}")),
    }
}

/// Item 235: gives the lane's new branch `name` the upstream `upstream`, the remote branch it was made from
/// (`refs/remotes/<remote>/<branch>`), once its lane is made. These are the settings `git worktree add --track` writes with the
/// branch: `branch.<name>.remote` and `.merge`, and `.rebase` as `branch.autoSetupRebase` says (seen with git 2.54). git runs
/// in the lane's folder, so they go to the repository the lane is in. Err is git's own line, without the advice git adds
/// after it.
///
/// git writes those settings one at a time, each under its own lock of the config file, and stops at one it cannot lock
/// (another git writing the config just then), keeping those it wrote before it (`branch.c`). The lane's branch then goes by
/// its ref alone ([`take_back_branch`]), so they would stay for a later branch of that name, and `remote` with `merge` makes an
/// upstream. A try that fails, or that git does not finish within `limit` and is stopped, puts back the settings that are the
/// try's own as they were before it ([`put_back_upstream`]); one whose settings cannot be read first is not tried, and an
/// answer whose settings could not all be put back says so (CodeRabbit on #280).
fn follow(git: &Git, wt: &Path, name: &str, upstream: &str, limit: Duration) -> Result<(), String> {
    let before = upstream_settings(git, wt, name).ok_or("git could not read the lane's branch settings")?;
    let to = format!("--set-upstream-to={upstream}");
    let err = match git.run_for(wt, &["-c", "advice.setUpstreamFailure=false", "branch", "--quiet", &to, "--", name], limit) {
        Ok(ran) if ran.code == Some(0) => return Ok(()),
        Ok(ran) => tasks::error_line(&ran.err),
        // stopped at `limit`, perhaps after it wrote some of them
        Err(e) => e,
    };
    if put_back_upstream(git, wt, name, upstream, &before) {
        Err(err)
    } else {
        Err(format!("{err} (git could not put back all of the branch's upstream settings)"))
    }
}

/// The settings git writes for a branch's upstream ([`follow`]), in the order they are put back ([`put_back_upstream`]):
/// `remote` first, as no `merge` makes an upstream without it.
const UPSTREAM_KEYS: [&str; 3] = ["remote", "merge", "rebase"];

/// Item 235: what `git branch --set-upstream-to=<upstream>` writes for the lane's branch `name`, by [`UPSTREAM_KEYS`]: the remote
/// whose branch `upstream` is (`refs/remotes/<remote>/<name>`, as `lane_source.rs` `resolve` names a remote branch's lane, which
/// is that branch's own name), that branch's ref on it, and `true` (seen with git 2.54). None for an upstream of another form.
/// git takes the remote and the ref from the remote's fetch setting, so a remote whose fetch keeps its branches elsewhere has
/// it write other values, which [`put_back_upstream`] then leaves as it leaves another writer's.
fn upstream_written(name: &str, upstream: &str) -> Option<[String; 3]> {
    let remote = upstream.strip_prefix("refs/remotes/")?.strip_suffix(name)?.strip_suffix('/')?;
    (!remote.is_empty()).then(|| [remote.to_string(), format!("refs/heads/{name}"), "true".to_string()])
}

/// Item 235: the values the repository's own config file holds for each of branch `name`'s [`UPSTREAM_KEYS`], as git keeps
/// them (`config --local --get-all`): that file is the one git writes them to, and it is read without the files it includes
/// or any other, whose values are not its own to write back. None when git cannot read them.
fn upstream_settings(git: &Git, wt: &Path, name: &str) -> Option<Vec<Vec<String>>> {
    UPSTREAM_KEYS
        .iter()
        .map(|key| {
            let ran = git.run(wt, &["config", "--local", "--null", "--get-all", &format!("branch.{name}.{key}")]).ok()?;
            match ran.code {
                Some(0) => Some(ran.out.split_terminator('\0').map(str::to_string).collect()),
                // no such setting
                Some(1) => Some(Vec::new()),
                _ => None,
            }
        })
        .collect()
}

/// Item 235: after a try of [`follow`] for the upstream `upstream` that failed, puts back as `before` held them
/// ([`upstream_settings`]) branch `name`'s settings that are the try's own: those that now hold just what the try writes
/// ([`upstream_written`]), and a `merge` gone since, as git removes it before it writes it again. A setting that holds
/// anything else was changed by another writer since `before` was read, and is left as it is. The try's value is removed only
/// while the setting still holds it, which git compares as it writes, under its own lock of the config file ([`only`]), so a
/// value another writer puts there after this read stays too, and nothing is given back over it (CodeRabbit on #280). A value
/// the setting held before is given back after that (`--add`): `git config` compares and writes in one step only to remove
/// or replace a value, and a replacement that matches nothing adds its value all the same. True when every one of the try's
/// own is as it was; false when git could not read them or write one back (its lock held again), which then stays as the try
/// left it, or with no value when only the one it held before could not be given back.
fn put_back_upstream(git: &Git, wt: &Path, name: &str, upstream: &str, before: &[Vec<String>]) -> bool {
    let Some(now) = upstream_settings(git, wt, name) else { return false };
    let written = upstream_written(name, upstream);
    let mut whole = true;
    for (i, key) in UPSTREAM_KEYS.iter().enumerate() {
        if now[i] == before[i] {
            continue;
        }
        let tries = written.as_ref().map(|w| w[i].as_str()).filter(|w| now[i] == [*w]);
        if tries.is_none() && !(*key == "merge" && now[i].is_empty()) {
            continue;
        }
        let key = format!("branch.{name}.{key}");
        let code = |args: &[&str]| git.run(wt, args).ok().and_then(|r| r.code);
        if let Some(value) = tries {
            match code(&["config", "--local", "--unset-all", &key, &only(value)]) {
                Some(0) => {}
                // the try's value is not there any more: another writer's is, which stays
                Some(5) => continue,
                _ => {
                    whole = false;
                    continue;
                }
            }
        }
        whole &= before[i].iter().all(|value| code(&["config", "--local", "--add", &key, value]) == Some(0));
    }
    whole
}

/// `value` as a pattern that git's config matches that value alone by, so git writes only while a setting still holds it: a
/// value pattern is POSIX extended and matches anywhere in a value, so it is anchored at both ends, and each character it
/// gives a meaning is taken as itself.
fn only(value: &str) -> String {
    let mut pattern = String::with_capacity(value.len() + 2);
    pattern.push('^');
    for c in value.chars() {
        if r".[]{}()\*+?|^$".contains(c) {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern.push('$');
    pattern
}

/// Whether git's last line in `err` refuses a lane's folder `wt` or its branch `name` as already there, in the words of `git
/// worktree add -b` (run with `LC_ALL=C`; seen with git 2.54): `fatal: '<wt>' already exists`, said once git has made the
/// branch, or `fatal: a branch named '<name>' already exists`, said before anything is made. Only these exact lines count,
/// so a post-checkout hook that fails after git made the folder is never read as a refusal. git for Windows writes the folder
/// with its backslashes turned to slashes (`prefix_filename` in git 2.54's source, untried here); no git writes that form of a
/// folder it was given otherwise, so it counts on every system.
fn refused_as_there(err: &str, wt: &str, name: &str) -> bool {
    let last = err.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("");
    [wt.to_string(), wt.replace('\\', "/")].iter().any(|said| last == format!("fatal: '{said}' already exists"))
        || last == format!("fatal: a branch named '{name}' already exists")
}

/// Takes back a lane's folder that git could not finish making: the folder, when git made one, and the branch, while it is
/// still where it was made and on no folder. Both are the app's own, made a moment ago with nothing of anyone's in them.
/// True when nothing of it is left, so its record can go too. A branch git would not delete (another git process holding
/// its lock) is something left, so its record stays (item 235, CodeRabbit on #280): the lane is then listed with its folder
/// gone, and removing it deletes the branch, where a record gone with it would leave the branch out of sight.
///
/// `made` is whether git's `worktree add` ended well, the only sign git gives that the folder in the lane's place is the one
/// it made. After any other end (git failed for another reason before it looked at the folder, or was stopped), a folder
/// there may be one another process put in the lane's place in that moment, so it is never removed by force: it stays, with
/// its branch and its record, for the person to see (item 235, CodeRabbit on #280).
fn undo_make(git: &Git, cwd: &Path, wt: &Path, name: &str, at: &str, created: bool, made: bool) -> bool {
    let wt_s = wt.to_string_lossy().into_owned();
    if fs::symlink_metadata(wt).is_ok() {
        let listed = git.common_dir(cwd).and_then(|r| git.worktrees(&r)).is_some_and(|l| l.contains(&real(wt)));
        if !made || !listed {
            // a folder git did not say it made, or does not list as its worktree, is not shown to be one this call made: it
            // stays, and so does its record
            return false;
        }
        // `--force` also skips git's own check that the folder is clean, which runs `git status` inside it (and so any clean
        // filter its config names): this folder was made a moment ago, by this call (checked with git 2.54, item 118)
        let gone = git.run_for(cwd, &["worktree", "remove", "--force", &wt_s], SLOW).map(|r| r.code == Some(0)).unwrap_or(false);
        if !gone {
            return false;
        }
    }
    !created || take_back_branch(git, cwd, name, at)
}

/// Deletes the branch `name` that one try of `git worktree add -b` made, only while it is still at the commit `at` that try
/// used (a branch that has moved since is someone else's work) and no worktree uses it ([`in_use`]). The caller has checked
/// the branch was not there before the try. True only when git says the branch is gone; false while it is still there, at
/// `at` or moved since by another git, or git cannot say, so a caller that keeps the lane's record for it keeps the branch in
/// sight (item 235).
pub(crate) fn take_back_branch(git: &Git, cwd: &Path, name: &str, at: &str) -> bool {
    let ref_name = format!("refs/heads/{name}");
    #[cfg(test)]
    between::at("taking-back", cwd);
    // `update-ref -d` given the commit the branch must still be at checks that under git's own lock of the ref, so a branch
    // another git moves meanwhile is never deleted: `branch -D` deleted whatever the branch was by then, after a separate look
    // (CodeRabbit on #280). Unlike `branch -D`, it does not refuse a branch a worktree uses, so that is read first, as `branch
    // -D` reads it. A worktree that starts using the branch after that read and before the deletion is not seen, as `branch
    // -D` does not see one between its own read and its deletion
    if in_use(git, cwd, &ref_name) == Some(false) {
        let _ = git.run(cwd, &["update-ref", "--no-deref", "-d", &ref_name, at]);
    }
    branch_missing(git, cwd, name) == Some(true)
}

/// Whether a worktree of the repository `cwd` is in uses the branch `ref_name` (`refs/heads/<name>`) as git's own `branch -D`
/// counts it, refusing to delete it (git's `branch.c`): checked out, as git lists its worktrees, or used by a rebase or a
/// bisect there ([`used_mid_rebase_or_bisect`]), which leaves that worktree detached, so the list does not show it (CodeRabbit
/// on #280). None when git cannot list its worktrees whole or a file that says so cannot be read.
///
/// The list is read again after those files, and only a list as it was says no. A rebase or a bisect that ends while they are
/// read gives its worktree the branch back before it takes its files away (`rebase --abort`, `bisect reset`; git 2.54), so
/// neither read alone would see it; a list that changed in between says nothing either way, and the branch stays (CodeRabbit
/// on #280).
fn in_use(git: &Git, cwd: &Path, ref_name: &str) -> Option<bool> {
    let listed = worktrees_listed(git, cwd)?;
    if listed.lines().any(|l| l.strip_prefix("branch ") == Some(ref_name)) {
        return Some(true);
    }
    #[cfg(test)]
    between::at("listed", cwd);
    if used_mid_rebase_or_bisect(&git.common_dir(cwd)?, ref_name)? {
        return Some(true);
    }
    (worktrees_listed(git, cwd)? == listed).then_some(false)
}

/// git's list of the worktrees of the repository `cwd` is in (`worktree list --porcelain`), only when git wrote all of it:
/// output as long as the most of it the app keeps (`tasks::MAX_OUT`) may have been cut there, before the line of a worktree
/// with the branch, so it says nothing, as `lane_source.rs` `checked_out` reads the same list (CodeRabbit on #280).
fn worktrees_listed(git: &Git, cwd: &Path) -> Option<String> {
    let ran = git.run(cwd, &["worktree", "list", "--porcelain"]).ok()?;
    (ran.code == Some(0) && (ran.out.len() as u64) < tasks::MAX_OUT).then_some(ran.out)
}

/// Whether a worktree of the repository whose common git folder is `common` is partway through a rebase or a bisect that uses
/// the branch `ref_name`, read from the files git keeps for that in each worktree's own git folder (`common` itself for the
/// main worktree, `common/worktrees/<id>` for each other): the branch a rebase is rebasing (`rebase-merge/head-name` or
/// `rebase-apply/head-name`, a full ref), the branches a rebase with `--update-refs` moves at its end (`rebase-merge/update-refs`,
/// a full ref then two commits each), and the branch a bisect started from (`BISECT_START`, its name without `refs/heads/`).
/// git's `branch -D` refuses all three (seen with git 2.54). A line naming the branch either way counts in any of them, which
/// errs on the side of keeping it. None when a folder or file of these cannot be read.
fn used_mid_rebase_or_bisect(common: &Path, ref_name: &str) -> Option<bool> {
    let short = ref_name.strip_prefix("refs/heads/").unwrap_or(ref_name);
    let mut folders = vec![common.to_path_buf()];
    match fs::read_dir(common.join("worktrees")) {
        Ok(entries) => {
            for entry in entries {
                folders.push(entry.ok()?.path());
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return None,
    }
    for folder in folders {
        for file in ["rebase-merge/head-name", "rebase-apply/head-name", "rebase-merge/update-refs", "BISECT_START"] {
            match fs::read(folder.join(file)) {
                Ok(text) => {
                    if String::from_utf8_lossy(&text).lines().map(str::trim).any(|l| l == ref_name || l == short) {
                        return Some(true);
                    }
                }
                // no such state there; a `worktrees` entry that is a file holds none either
                Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {}
                Err(_) => return None,
            }
        }
    }
    Some(false)
}

/// Whether git, run in `cwd`, says the branch `name` is missing: Some(true) when `show-ref --exists` answers that its ref is
/// missing (2), Some(false) when it is there (0), and None when git cannot say (1: a ref it could not look up, such as a loose
/// ref it cannot read or whose text is no commit, which `branch -D` and `rev-parse --verify --quiet` both answer as if it were
/// missing; CodeRabbit on #280). Seen with git 2.54. A git that does not know `--exists` (before 2.43, by git's source; a usage
/// error, 129) is read as [`missing_from`] says.
fn branch_missing(git: &Git, cwd: &Path, name: &str) -> Option<bool> {
    let ref_name = format!("refs/heads/{name}");
    let code = |args: &[&str]| git.run(cwd, args).ok().and_then(|r| r.code);
    missing_from(code(&["show-ref", "--exists", &ref_name]), || (code(&["rev-parse", "--verify", "--quiet", &ref_name]), loose_ref_there(git, cwd, &ref_name)))
}

/// [`branch_missing`] read from git's answers: `show-ref --exists`'s code, and, asked only of a git that does not know
/// `--exists` (129), `rev-parse --verify --quiet`'s code and whether a loose ref file of the branch's name is there. Such a git
/// answers 1 for a ref it cannot read as for a missing one, and keeps a branch only as that file or a line of `packed-refs`
/// (the files backend; reftable came in git 2.45), so its 1 says missing only while no such file is there: a packed branch
/// it could not read is the one case it cannot tell, and an older git is untried (CodeRabbit on #280).
fn missing_from(show_ref: Option<i32>, older: impl FnOnce() -> (Option<i32>, Option<bool>)) -> Option<bool> {
    match show_ref? {
        2 => Some(true),
        0 => Some(false),
        129 => match older() {
            (Some(0), _) => Some(false),
            (Some(1), Some(false)) => Some(true),
            _ => None,
        },
        _ => None,
    }
}

/// Whether the loose ref file `ref_name` (`refs/heads/<name>`) is in the repository `cwd` is in, where git keeps every branch:
/// its common folder, shared by its linked worktrees. None when that folder or the file cannot be looked at.
fn loose_ref_there(git: &Git, cwd: &Path, ref_name: &str) -> Option<bool> {
    match fs::symlink_metadata(git.common_dir(cwd)?.join(ref_name)) {
        Ok(_) => Some(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(false),
        Err(_) => None,
    }
}

/// The lanes the app made for the repository `cwd` is in, newest first.
pub fn list(home: &Path, cwd: &Path) -> Result<Vec<Kept>, String> {
    if !cwd.is_absolute() || !cwd.is_dir() || git_branch::git_dir(cwd).is_none() {
        return Ok(Vec::new());
    }
    let Ok(git) = Git::automatic(home) else { return Ok(Vec::new()) };
    let Some(repo) = git.common_dir(cwd) else { return Ok(Vec::new()) };
    // the list is read by itself while the page is open: a repository whose config names a program is not read further
    let risky = git.config_risk(cwd).is_some();
    let mut mine: Vec<Record> = records(home).into_iter().map(|(_, r)| r).filter(|r| real(Path::new(&r.repo)) == repo).collect();
    mine.sort_by(|a, b| b.made.cmp(&a.made).then_with(|| a.worktree.cmp(&b.worktree)));
    Ok(mine.into_iter().enumerate().map(|(i, r)| kept_of(&git, r, i < STATUS_MAX, risky)).collect())
}

/// One lane's row as the list shows it. `read`: whether its folder is looked at at all (the list reads the newest
/// [`STATUS_MAX`] only). `risky`: the repository's own config names a program, so no count is read. A lane's folder is read
/// only when its own config does not name one either: a lane has a worktree config and a modules folder of its own (a
/// submodule checked out in it), which the repository's read does not see. Submodules are read even where `risky`: only the
/// index and the modules folder are looked at.
fn kept_of(git: &Git, r: Record, read: bool, risky: bool) -> Kept {
    let wt = PathBuf::from(&r.worktree);
    let exists = fs::symlink_metadata(&wt).map(|m| m.is_dir()).unwrap_or(false);
    let reads = read && !risky && exists && git.config_risk(&wt).is_none();
    let dir = if r.prefix.is_empty() { wt.clone() } else { wt.join(&r.prefix) };
    Kept {
        dir: dir.to_string_lossy().into_owned(),
        changed: if reads { git.changed(&wt) } else { None },
        ahead: if reads { git.ahead(&wt, &r) } else { None },
        unpushed: if reads { git.unpushed(&wt, &r.branch) } else { None },
        ignored: if reads { git.ignored_own(&wt, &r.prefix).map(|mut v| { v.truncate(IGNORED_SHOWN); v }).unwrap_or_default() } else { Vec::new() },
        // read even where the config names a program: only the index and the modules folder are looked at
        submodules: read && exists && git.submodules(&wt) == Some(true),
        exists,
        worktree: r.worktree,
        branch: r.branch,
        base: r.base,
        made: r.made,
    }
}

/// What is in one lane's folder, read by itself (item 256): the list reads only the newest [`STATUS_MAX`] folders of a
/// repository, so a page asks for the rest one at a time, as the person looks at them. Only reads. `not_a_lane` for a folder
/// the app did not make ([`own_lane`]); a repository whose own config names a program is not read further, as in [`list`], and
/// its counts stay null.
pub fn status(home: &Path, worktree: &str) -> Result<Kept, String> {
    let (_, _, rec) = own_lane(home, worktree)?;
    let git = Git::automatic(home)?;
    let project = PathBuf::from(&rec.project);
    // the repository's config is read from the developer's folder the lane was made from; with that folder gone nothing is read
    let risky = !project.is_dir() || git.config_risk(&project).is_some();
    Ok(kept_of(&git, rec, true, risky))
}

/// The developer's folders the app's lanes were made from, one each, while they are there: the Code page lists a project whose
/// last session closed while its lane's folder was kept, so the folder is never out of sight.
pub fn projects(home: &Path) -> Vec<String> {
    let mut out: Vec<String> = records(home).into_iter().map(|(_, r)| r.project).filter(|p| Path::new(p).is_dir()).collect();
    out.sort();
    out.dedup();
    out
}

/// Removes the lane's folder `worktree` (one [`make`] made and recorded), and its branch when `ask.branch` says so, once what
/// is there is what the person saw: see [`RemoveAsk`]. A folder with changed or new files goes only with `ask.changed` equal
/// to their number, a branch with commits not on its base only with `ask.ahead` equal to theirs; otherwise nothing is done
/// and the answer says what is there now. Refuses anything the app did not make (`not_a_lane`).
pub fn remove(home: &Path, worktree: &str, ask: &RemoveAsk) -> Result<Removed, String> {
    let (wt, rec_path, rec) = own_lane(home, worktree)?;
    let parent = wt.parent().ok_or("not_a_lane")?.to_path_buf();
    // A setup or teardown of this lane is running in its folder (item 145). It holds the lead lock below for up to ten minutes,
    // and a removal that waited for it would hold `WRITING` meanwhile, which every new lane needs: the folder stays, and the
    // clean-up or the person tries again once it has ended.
    if crate::lane_scripts::busy(worktree) {
        return Err("lane_scripts_running".into());
    }
    let git = Git::new(home)?;
    let _turn = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    // never while a helper lane's work lands in this folder, or this helper lane's work lands in its lead (item 102g): a folder
    // is not taken away half way through a patch, and a landing does not read a folder that is going
    let lead = crate::lane_land::lead_lock(rec.helper.as_ref().map_or(rec.worktree.as_str(), |h| h.lead.as_str()));
    let _landing = lead.lock().unwrap_or_else(|e| e.into_inner());
    let repo = real(Path::new(&rec.repo));
    let exists = fs::symlink_metadata(&wt).map(|m| m.is_dir()).unwrap_or(false);
    if exists {
        // the folder must still be a worktree of the recorded repository, as git lists it: anything else put there since is
        // not the app's to remove
        let ours = git.common_dir(&wt).as_ref() == Some(&repo) && git.worktrees(&repo).is_some_and(|l| l.contains(&real(&wt)) && l.first() != Some(&real(&wt)));
        if !ours {
            return Err("not_a_lane".into());
        }
    }
    let changed = if exists { git.changed(&wt).ok_or("git could not say what changed in the folder")? } else { 0 };
    let ahead = if ask.branch { git.ahead(&repo, &rec) } else { None };
    if (changed > 0 && changed != ask.changed) || (ask.branch && ahead != ask.ahead && ahead != Some(0)) {
        return Ok(Removed { changed: Some(changed), ahead, ..Removed::default() });
    }

    // Teardown belongs to every removal path, including automatic clean-up. A changed list needs a new card.
    if exists { crate::lane_scripts::before_remove(home, worktree)?; }

    // git's own note of the worktree goes with it; for a folder already gone, only the note. A folder with submodules is never
    // forced (item 90): their work is not in `changed`, and a force takes it, the commits in its own modules folder too, so
    // git's own refusal of such a folder stands and says why
    let mut args = vec!["worktree", "remove"];
    if changed > 0 && exists && git.submodules(&wt) == Some(false) {
        args.push("--force");
    }
    args.push(worktree);
    let ran = git.run_for(&repo, &args, SLOW)?;
    if ran.code != Some(0) && (exists || git.worktrees(&repo).is_some_and(|l| l.contains(&real(&wt)))) {
        return Err(tasks::error_line(&ran.err));
    }
    if fs::symlink_metadata(&wt).is_ok() {
        return Err("the folder is still there".into());
    }
    let mut out = Removed { removed: true, ..Removed::default() };
    if ask.branch {
        match git.run(&repo, &["branch", "-D", "--", &rec.branch]) {
            Ok(r) if r.code == Some(0) => out.deleted = true,
            Ok(r) => out.error = Some(tasks::error_line(&r.err)),
            Err(e) => out.error = Some(e),
        }
        // A branch git would not delete (another git process holding its lock) keeps the record, and with it whatever goes
        // with the record: the lane stays listed, its folder gone, so the person can try again (item 235, CodeRabbit on #280).
        // So does a branch git cannot say anything about, as a lane git could not finish making counts it
        // ([`take_back_branch`]). Only a branch git says is missing lets the record go ([`branch_missing`]): `branch -D` fails
        // for one that is gone already too, and a record kept for that could never be cleared, while a ref git cannot read
        // fails it the same way and is still there.
        if !out.deleted && branch_missing(&git, &repo, &rec.branch) != Some(true) {
            return Ok(out);
        }
    }
    let _ = fs::remove_file(&rec_path);
    // a helper lane's snapshot goes with its record: nothing lands from a lane the app no longer knows (item 102f), and its
    // landing can no longer be named to take it back, so what was kept for that goes too (item 102g). A kept patch stays: it may
    // be the only copy of the helper lane's work now
    if let Some(h) = &rec.helper {
        crate::lane_helper::drop_ref(&git, &repo, &h.snapshot, &rec.at);
        if let Some(folder) = wt.file_name().and_then(|f| f.to_str()) {
            crate::lane_land::forget(home, &git, &repo, &h.job, folder);
        }
    }
    // the project's folder goes when it holds no other lane (a folder with anything in it stays)
    let _ = fs::remove_dir(&parent);
    if let Some(record_parent) = rec_path.parent() {
        let _ = fs::remove_dir(record_parent);
    }
    Ok(out)
}

/// The folder `worktree` and its record, when it is one the app made: a record under [`lanes_dir`] (two names below it, none a
/// link) that names exactly this folder, which is not a link and has no link for a parent. `not_a_lane` for anything else.
/// review.rs reads a lane the same way before it asks to put it up for review.
pub(crate) fn own_lane(home: &Path, worktree: &str) -> Result<(PathBuf, PathBuf, Record), String> {
    let wt = PathBuf::from(worktree);
    if !wt.is_absolute() || wt.components().any(|c| !matches!(c, Component::RootDir | Component::Prefix(_) | Component::Normal(_))) {
        return Err("not_a_lane".into());
    }
    let lanes = lanes_dir(home);
    let parent = wt.parent().ok_or("not_a_lane")?.to_path_buf();
    if [home.join(".manut"), lanes, parent, wt.clone()].iter().any(|p| is_link(p)) {
        return Err("not_a_lane".into());
    }
    // the record names exactly this folder (a name with a dot in it would read another's record)
    let (rec_path, rec) = records(home).into_iter().find(|(_, r)| Path::new(&r.worktree) == wt).ok_or("not_a_lane")?;
    Ok((wt, rec_path, rec))
}

/// What a clean-up did with one lane's folder: `removed`, or why it was kept. `kept` is a short code the page words:
/// `changes` (a changed or new file), `unpushed` (commits on its branch that are on no remote), `ignored` (files git ignores
/// that are not rebuilt and the app did not put there, named in `ignored`), `config` (the repository's own config names a
/// program git would run, [`Git::config_risk`]), `submodules` (it has submodules, whose work is not read: [`Git::submodules`]),
/// `busy` (git is partway through
/// something there), `unread` (git could not say what is there), `changed` (it changed while this ran), `held` (a session still
/// works in it). `changed` and `unpushed` give the numbers.
#[derive(Debug, Serialize, PartialEq, Default)]
pub struct Released {
    pub removed: bool,
    pub kept: Option<String>,
    pub changed: Option<u32>,
    pub unpushed: Option<u32>,
    /// `ignored`: the files and folders git ignores that it keeps the folder for, at most [`IGNORED_SHOWN`].
    pub ignored: Vec<String>,
}

/// Removes the lane's folder `worktree` for a clean-up (a deleted chat's, or one whose pull request merged), never one with
/// work of its own in it: nothing changed or new, git not partway through something, every commit on its branch on a
/// remote (`pushed`, which a merged lane overrides in `lane_clean.rs` with the proof of its own), and nothing git ignores in it
/// but what a project rebuilds and the agent settings the app copied in (`ignored`, named: [`Git::ignored_own`]). `git
/// worktree remove` takes ignored files without a word, so a developer's `.env.local` or local database made in the lane would
/// otherwise go with a deleted chat. The branch always stays. No force flag reaches git here: the removal is [`remove`] with
/// nothing to lose, which git itself refuses when it finds anything it would not take. `Err` as [`remove`]'s for a folder the
/// app did not make.
pub fn release(home: &Path, worktree: &str, pushed: bool) -> Result<Released, String> {
    let (wt, _, rec) = own_lane(home, worktree)?;
    let git = Git::automatic(home)?;
    let repo = real(Path::new(&rec.repo));
    let exists = fs::symlink_metadata(&wt).map(|m| m.is_dir()).unwrap_or(false);
    if exists {
        let ours = git.common_dir(&wt).as_ref() == Some(&repo) && git.worktrees(&repo).is_some_and(|l| l.contains(&real(&wt)) && l.first() != Some(&real(&wt)));
        if !ours {
            return Err("not_a_lane".into());
        }
        let keep = |code: &str, changed: Option<u32>, unpushed: Option<u32>| Ok(Released { removed: false, kept: Some(code.into()), changed, unpushed, ignored: Vec::new() });
        // a clean-up is the app's own doing: nothing runs in a repository whose config names a program (a clean filter
        // `status` and `git worktree remove` would run), read in the lane's folder and in the git folder the removal runs in
        // (item 118)
        if git.lane_config_risk(&wt, &repo).is_some() {
            return keep("config", None, None);
        }
        // what a submodule holds is not read by itself, so a folder with any is not the clean-up's to remove (item 90)
        match git.submodules(&wt) {
            Some(false) => {}
            Some(true) => return keep("submodules", None, None),
            None => return keep("unread", None, None),
        }
        let changed = git.changed(&wt);
        match changed {
            None => return keep("unread", None, None),
            Some(n) if n > 0 => return keep("changes", Some(n), None),
            _ => {}
        }
        if git.busy(&wt) {
            return keep("busy", Some(0), None);
        }
        if pushed {
            let unpushed = git.unpushed(&repo, &rec.branch);
            match unpushed {
                None => return keep("unread", Some(0), None),
                Some(n) if n > 0 => return keep("unpushed", Some(0), Some(n)),
                _ => {}
            }
        }
        match git.ignored_own(&wt, &rec.prefix) {
            None => return keep("unread", Some(0), None),
            Some(mut own) if !own.is_empty() => {
                own.truncate(IGNORED_SHOWN);
                return Ok(Released { removed: false, kept: Some("ignored".into()), changed: Some(0), unpushed: None, ignored: own });
            }
            _ => {}
        }
    }
    // a folder removed by hand has only git's note and the record left, which `remove` takes
    match remove(home, worktree, &RemoveAsk::default()) {
        Ok(r) if r.removed => Ok(Released { removed: true, ..Released::default() }),
        Ok(r) => Ok(Released { removed: false, kept: Some("changed".into()), changed: r.changed, ..Released::default() }),
        Err(e) if e == "not_a_lane" => Err(e),
        Err(e) if e == "lane_scripts_needed" || e == "lane_scripts_running" => Err(e),
        // git's own refusal (an untracked file it will not take, a locked worktree): the folder stays
        Err(_) => Ok(Released { removed: false, kept: Some("changes".into()), ..Released::default() }),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::process::Command;

    pub(crate) fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-lane-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// The line a test writes when a lane was not made. An error from [`make_with`] can carry a setting named in the
    /// repository's own config (`config:<setting>`), which came from a command's output, so the line says only which case
    /// failed and how long the error was, never its text: masking is the second line of defence, not the first (CodeQL
    /// alert 61, `rust/cleartext-logging`).
    fn not_made(what: &str, error: &str) -> String {
        format!("{what}: the lane was not made (an error of {} bytes)", error.len())
    }

    #[test]
    fn the_line_a_test_writes_for_a_lane_not_made_holds_none_of_the_error() {
        let secret = "config:credential.helper=!f() { echo hunter2-made-up-token; }; f";
        let line = not_made("a workflow's lane", secret);
        assert_eq!(line, format!("a workflow's lane: the lane was not made (an error of {} bytes)", secret.len()));
        for piece in ["config", "credential", "hunter2", "made-up", "echo"] {
            assert!(!line.contains(piece), "the line holds `{piece}`");
        }
    }

    /// Runs git in `dir` for a test's setup, with an identity so a commit works on a machine that has none. A repository it
    /// makes keeps its refs as files whatever the machine's own default (`GIT_DEFAULT_REF_FORMAT`, `init.defaultRefFormat`):
    /// tests write a branch's ref or its lock beside it, and the shell reads a folder's branch from its `HEAD` file, which a
    /// repository kept in reftable leaves as a stand-in (CodeRabbit on #280). A git without that choice ignores the setting.
    pub(crate) fn sh(dir: &Path, args: &[&str]) -> String {
        let out = sh_ran(dir, args);
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// [`sh`] for a command meant to stop partway, as a rebase whose `--exec` fails does (it ends with 1).
    fn sh_stopped(dir: &Path, args: &[&str]) {
        let out = sh_ran(dir, args);
        assert_eq!(out.status.code(), Some(1), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn sh_ran(dir: &Path, args: &[&str]) -> std::process::Output {
        Command::new("git")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"])
            .args(["-c", "init.defaultRefFormat=files"])
            .args(args)
            .current_dir(dir)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_DEFAULT_REF_FORMAT")
            .output()
            .expect("git runs")
    }

    /// A home folder and, in it, a repository `web-app` on `main` with one commit, a tracked `a.txt` and `apps/web/b.txt`,
    /// and `node_modules` ignored; or None when this machine has no git (the tests then say so and pass, as the rest of the
    /// shell's tests do for a program that is not there).
    pub(crate) fn repo(name: &str) -> Option<(PathBuf, PathBuf)> {
        tasks::find("git")?;
        let home = tmp(name);
        let d = home.join("code").join("web-app");
        fs::create_dir_all(d.join("apps/web")).unwrap();
        sh(&d, &["init", "-q"]);
        sh(&d, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        fs::write(d.join("a.txt"), "one\n").unwrap();
        fs::write(d.join("apps/web/b.txt"), "two\n").unwrap();
        fs::write(d.join(".gitignore"), "node_modules/\n").unwrap();
        sh(&d, &["add", "."]);
        sh(&d, &["commit", "-q", "-m", "first"]);
        Some((home, d))
    }

    pub(crate) fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn sparse_folders_refuse_each_bad_boundary_before_git_runs() {
        let cases = [
            (vec![String::new()], "empty"), (names(&["/apps"]), "absolute"), (names(&["C:\\apps"]), "absolute"),
            (names(&["\\\\host\\apps"]), "absolute"), (names(&[".."]), "parent"), (names(&["apps/../web"]), "parent"),
            (names(&["apps\\..\\web"]), "parent"), (names(&["--help"]), "option"), (names(&["-apps"]), "option"),
            (names(&["apps\nweb"]), "control"), (names(&["apps\0web"]), "control"), (names(&["apps\u{7f}web"]), "control"),
            (names(&["apps\u{85}web"]), "control"), (vec!["a".repeat(201)], "long"), (vec!["é".repeat(101)], "long"),
            (vec!["apps".into(); 51], "count"),
        ];
        for (sparse, why) in cases {
            assert_eq!(validate_sparse(&sparse), Err(why), "{sparse:?}");
            let start = Start { sparse, ..Start::default() };
            assert_eq!(make_with(Path::new("/no-home"), Path::new("/no-repository"), &[], &start), Err(format!("sparse:{why}")));
        }
        for ok in [vec![], names(&["apps/web", "shared files", "日本語", "a..b", "apps/-web"]), vec!["é".repeat(100)], vec!["apps".into(); 50]] {
            assert_eq!(validate_sparse(&ok), Ok(()));
        }
    }

    #[test]
    fn sparse_lanes_check_out_only_the_cone_and_leave_old_lanes_and_the_project_whole() {
        let (home, d) = repo("sparse-cone").expect("git is installed");
        fs::create_dir_all(d.join("packages/shared")).unwrap();
        commit_in(&d, "packages/shared/lib.txt", "shared\n");
        let old = make(&home, &d, &names(&["kit/old"])).unwrap();
        for unattended in [false, true] {
            let start = Start { sparse: names(&["apps/web"]), unattended, ..Start::default() };
            let made = make_with(&home, &d, &names(&[if unattended { "kit/clock" } else { "kit/sparse" }]), &start).unwrap();
            assert!(made.sparse_error.is_empty(), "{made:?}");
            let wt = Path::new(&made.worktree);
            assert!(wt.join("apps/web/b.txt").exists() && wt.join("a.txt").exists());
            assert!(!wt.join("packages/shared/lib.txt").exists());
            assert_eq!(sh(wt, &["sparse-checkout", "list"]), "apps/web");
            assert_eq!(sh(wt, &["status", "--porcelain"]), "");
        }
        assert!(d.join("packages/shared/lib.txt").exists());
        assert!(Path::new(&old.worktree).join("packages/shared/lib.txt").exists());
        assert_eq!(git_branch::branch(&d), "main");
        let whole = make(&home, &d, &names(&["kit/whole"])).unwrap();
        assert!(Path::new(&whole.worktree).join("packages/shared/lib.txt").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn sparse_git_refusal_restores_a_whole_checkout_and_masks_the_message() {
        let (home, d) = repo("sparse-refused").expect("git is installed");
        let wt = home.join("new-lane");
        sh(&d, &["worktree", "add", "--no-checkout", "-b", "kit/refused", wt.to_str().unwrap()]);
        let exe = home.join("stand-in-git");
        let real_git = tasks::find("git").unwrap();
        // The stand-in enables sparse mode before refusing, as a partially failed set could. Only made-up text is emitted.
        crate::test_programs::write_program(&exe, format!("#!/bin/sh\ncase \" $* \" in\n*' sparse-checkout set '*)\n  '{}' \"$@\" || exit $?\n  echo 'refused credential=made-up-value' >&2\n  exit 1;;\nesac\nexec '{}' \"$@\"\n", real_git.display(), real_git.display()), 0o700);
        let git = Git { exe, ..Git::new(&home).unwrap() };
        // Selecting a missing folder leaves apps/web out, so restoring it proves the partial sparse state was undone.
        let error = check_out_lane(&git, &wt, &Start { sparse: names(&["missing"]), ..Start::default() }).unwrap();
        assert_eq!(error, "refused credential=••••");
        assert!(wt.join("apps/web/b.txt").exists() && wt.join("a.txt").exists());
        assert_eq!(sh(&wt, &["config", "--bool", "core.sparseCheckout"]), "false");
        assert_eq!(sh(&wt, &["status", "--porcelain"]), "");
        // Old git understands neither sparse command and has no partial state to undo. Each stand-in is written again as a
        // new file while the old one is held open for writing, as a program another test forked meanwhile would hold it:
        // written in place, it would not start on Linux (test_programs.rs).
        let held = crate::test_programs::held_for_writing(&git.exe);
        crate::test_programs::write_program(&git.exe, format!("#!/bin/sh\ncase \" $* \" in *' sparse-checkout '*) echo 'unknown command sparse-checkout' >&2; exit 1;; esac\nexec '{}' \"$@\"\n", real_git.display()), 0o700);
        let old = home.join("old-git-lane");
        sh(&d, &["worktree", "add", "--no-checkout", "-b", "kit/old-git", old.to_str().unwrap()]);
        assert_eq!(check_out_lane(&git, &old, &Start { sparse: names(&["missing"]), ..Start::default() }).unwrap(), "unknown command sparse-checkout");
        assert!(old.join("apps/web/b.txt").exists());
        drop(held);
        // A failure to read whether a refused disable left sparse mode on is not proof of a whole checkout.
        let held = crate::test_programs::held_for_writing(&git.exe);
        crate::test_programs::write_program(&git.exe, format!("#!/bin/sh\ncase \" $* \" in *' sparse-checkout '*|*' core.sparseCheckout '*) echo 'cannot read sparse state' >&2; exit 2;; esac\nexec '{}' \"$@\"\n", real_git.display()), 0o700);
        assert_eq!(check_out_lane(&git, &old, &Start { sparse: names(&["missing"]), ..Start::default() }), Err("cannot read sparse state".into()));
        drop(held);
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn sparse_runner_child() {
        let Some(home) = std::env::var_os("MANUT_SPARSE_RUNNER_CHILD").map(PathBuf::from) else { return };
        let git = Git { exe: home.join("git"), ..Git::automatic(&home).unwrap() };
        check_out_lane(&git, &home.join("lane"), &Start { sparse: names(&["apps/web", "shared files"]), ..Start::default() }).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn sparse_command_uses_the_git_runner_with_exact_arguments_and_cleared_redirects() {
        let home = tmp("sparse-argv");
        let args = home.join("argv");
        let env = home.join("env");
        let script = home.join("git");
        let values = std::iter::once("GIT_TERMINAL_PROMPT").chain(REDIRECTS).chain(["GIT_OPTIONAL_LOCKS", "GIT_LFS_SKIP_SMUDGE", "LC_ALL"])
            .map(|key| format!("\"${{{key}-unset}}\"")).collect::<Vec<_>>().join(" ");
        crate::test_programs::write_program(&script, format!("#!/bin/sh\nprintf '%s\\0' \"$@\" >> '{}'\nprintf '%s\\n' {} > '{}'\n", args.display(), values, env.display()), 0o700);
        let mut child = Command::new(std::env::current_exe().unwrap());
        child.args(["--exact", "lane::tests::sparse_runner_child", "--nocapture"]).env("MANUT_SPARSE_RUNNER_CHILD", &home);
        for key in REDIRECTS { child.env(key, "made-up-redirect"); }
        let output = child.output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert!(String::from_utf8_lossy(&output.stdout).contains("1 passed"));
        let prefix = vec!["-C".to_string(), home.join("lane").to_string_lossy().into_owned(), "-c".into(), format!("core.hooksPath={}", lanes_dir(&home).join(".no-hooks").display()),
            "-c".into(), "core.fsmonitor=false".into(), "-c".into(), "protocol.ext.allow=never".into(), "-c".into(), "submodule.recurse=false".into(),
            "-c".into(), "diff.ignoreSubmodules=all".into(), "-c".into(), "maintenance.auto=false".into(), "-c".into(), "gc.auto=0".into()];
        let mut expected = prefix.clone();
        expected.extend(names(&["sparse-checkout", "set", "--cone", "--", "apps/web", "shared files"]));
        expected.extend(prefix);
        expected.extend(names(&["reset", "--hard", "--no-recurse-submodules", "--quiet"]));
        let recorded = fs::read_to_string(args).unwrap();
        assert_eq!(recorded.split_terminator('\0').collect::<Vec<_>>(), expected);
        let mut expected_env = vec!["0"]; expected_env.extend(["unset"; 8]); expected_env.extend(["0", "1", "C"]);
        assert_eq!(fs::read_to_string(env).unwrap().lines().collect::<Vec<_>>(), expected_env);
        assert!(!lanes_dir(&home).join(".no-hooks").exists());
        let _ = fs::remove_dir_all(home);
    }

    pub(crate) fn commit_in(dir: &Path, file: &str, text: &str) {
        fs::write(dir.join(file), text).unwrap();
        sh(dir, &["add", file]);
        sh(dir, &["commit", "-q", "-m", file]);
    }

    #[test]
    fn a_name_is_only_ever_the_narrow_form_kit_makes() {
        for ok in ["kit/promptpay-qr", "kit/x", "kit/fix-stock-sync-2", "kit/a1-b2", "team/ana/fix-login", "manut/x"] {
            assert!(valid_name(ok), "{ok}");
        }
        let long = format!("kit/{}", "a".repeat(80));
        for bad in ["", "main", "kit/", "kit", "Kit/x", "kit/X", "kit/a b", "kit/a--b", "kit/-a", "kit/a-", "kit/a/b/c", "kit/a//b", "refs/heads/x", "kit/..", "kit/a.lock", "kit/a.b", "-kit/x", "--help", "kit/--x", "kit/é", "kit/a\n", &long] {
            assert!(!valid_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_project_word_is_one_plain_name() {
        for (folder, word) in [("web-app", "web-app"), ("Northlight Studio (portal)", "Northlight-Studio-portal"), ("..", "project"), (".hidden", "hidden"), ("-x-", "x"), ("ร้าน", "project"), ("a..b", "a..b")] {
            assert_eq!(project_word(&Path::new("/code").join(folder)), word, "{folder}");
        }
        assert_eq!(project_word(Path::new(&format!("/code/{}", "x".repeat(60)))).len(), 40);
    }

    #[test]
    fn a_lane_folder_is_two_names_or_more_below_the_lanes_folder() {
        let home = Path::new("/Users/you");
        assert!(in_a_lane(home, Path::new("/Users/you/.manut/lanes/web-app/promptpay-qr")));
        assert!(in_a_lane(home, Path::new("/Users/you/.manut/lanes/web-app/promptpay-qr/apps/web")));
        for no in ["/Users/you/.manut/lanes", "/Users/you/.manut/lanes/web-app", "/Users/you/.manut", "/Users/you/.manut/turn-snapshots/s1/x", "/Users/you/code/web-app", "/Users/you/.manut/lanes/../lanes/a/b"] {
            assert!(!in_a_lane(home, Path::new(no)), "{no}");
        }
    }

    #[test]
    fn makes_a_working_folder_of_its_own_and_leaves_the_developers_folder_as_it_was() {
        let Some((home, d)) = repo("make") else { return };
        let main = sh(&d, &["rev-parse", "main"]);
        // the developer's own work: a change, a staged change, a new file, a stash, and installed dependencies
        commit_in(&d, "c.txt", "three\n");
        let main2 = sh(&d, &["rev-parse", "main"]);
        fs::write(d.join("c.txt"), "three\nstashed\n").unwrap();
        sh(&d, &["stash", "-q"]);
        fs::write(d.join("a.txt"), "one\nmine\n").unwrap();
        fs::write(d.join("apps/web/b.txt"), "two\nstaged\n").unwrap();
        sh(&d, &["add", "apps/web/b.txt"]);
        fs::write(d.join("new.txt"), "new\n").unwrap();
        fs::create_dir_all(d.join("node_modules/qrcode")).unwrap();
        fs::write(d.join("node_modules/qrcode/index.js"), "x\n").unwrap();
        let before = (sh(&d, &["status", "--porcelain"]), sh(&d, &["stash", "list"]), sh(&d, &["symbolic-ref", "HEAD"]));

        let made = make(&home, &d, &names(&["kit/promptpay-qr", "kit/promptpay-qr-2"])).unwrap();
        let wt = home.join(".manut/lanes/web-app/promptpay-qr");
        // three of the developer's files did not come along: a change, a staged change and a new file (never what git ignores)
        assert_eq!(made, Made { branch: "kit/promptpay-qr".into(), base: "main".into(), dir: wt.to_string_lossy().into(), worktree: wt.to_string_lossy().into(), left: 3, from: String::new(), local: String::new(), config: 0, stayed: 0, sparse_error: String::new() });
        // the developer's folder: same branch, same index, same stash, same files
        assert_eq!((sh(&d, &["status", "--porcelain"]), sh(&d, &["stash", "list"]), sh(&d, &["symbolic-ref", "HEAD"])), before);
        assert_eq!(git_branch::branch(&d), "main");
        assert_eq!(sh(&d, &["rev-parse", "main"]), main2);
        assert_eq!(fs::read_to_string(d.join("a.txt")).unwrap(), "one\nmine\n");
        // the lane: on its own branch at main's commit, with the committed files only
        assert_eq!(git_branch::branch(&wt), "kit/promptpay-qr");
        assert_eq!(sh(&d, &["rev-parse", "kit/promptpay-qr"]), main2);
        assert_ne!(main, main2);
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "one\n");
        assert_eq!(fs::read_to_string(wt.join("apps/web/b.txt")).unwrap(), "two\n");
        assert_eq!(fs::read_to_string(wt.join("c.txt")).unwrap(), "three\n");
        assert!(!wt.join("new.txt").exists() && !wt.join("node_modules").exists());
        assert_eq!(sh(&wt, &["status", "--porcelain"]), "");
        // git lists it as a worktree, and the app's record says it made it
        assert!(sh(&d, &["worktree", "list", "--porcelain"]).contains(&format!("worktree {}", wt.display())));
        let rec = read_record(&wt.with_extension("json")).unwrap();
        assert_eq!((rec.branch.as_str(), rec.base.as_str(), rec.at.as_str(), rec.prefix.as_str()), ("kit/promptpay-qr", "main", main2.as_str(), ""));
        assert_eq!(Path::new(&rec.repo), d.join(".git").canonicalize().unwrap());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(home.join(".manut/lanes")).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(wt.with_extension("json")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn two_lanes_work_at_once_each_on_its_own_branch_made_from_the_developers() {
        let Some((home, d)) = repo("two") else { return };
        let main = sh(&d, &["rev-parse", "main"]);
        let a = make(&home, &d, &names(&["kit/thai-date-format"])).unwrap();
        // the first lane commits on its branch while the second is made: the second does not stack on it
        commit_in(Path::new(&a.dir), "a.txt", "one\nthai\n");
        let b = make(&home, &d, &names(&["kit/fix-stock-sync"])).unwrap();
        assert_eq!((a.base.as_str(), b.base.as_str()), ("main", "main"));
        assert_eq!(sh(&d, &["rev-parse", "kit/fix-stock-sync"]), main);
        assert_ne!(a.dir, b.dir);
        assert_eq!(fs::read_to_string(Path::new(&b.dir).join("a.txt")).unwrap(), "one\n");
        // each works on its own files
        fs::write(Path::new(&b.dir).join("a.txt"), "one\nstock\n").unwrap();
        assert_eq!(fs::read_to_string(Path::new(&a.dir).join("a.txt")).unwrap(), "one\nthai\n");
        assert_eq!(git_branch::branch(&d), "main");
        assert_eq!(fs::read_to_string(d.join("a.txt")).unwrap(), "one\n");
        let _ = fs::remove_dir_all(home);
    }

    /// A folder planted where the lane's folder goes after its name was claimed: git makes the branch before it refuses the
    /// folder, so that branch must go again, the planted folder stays, and a branch that already had the failed name is untouched.
    #[test]
    fn a_folder_planted_mid_make_is_left_alone_leaves_no_branch_and_the_next_name_is_used() {
        let Some((home, d)) = repo("planted") else { return };
        let planted = home.join(".manut/lanes/web-app/checkout");
        let p = planted.clone();
        between::set(Some(Box::new(move |step, wt| {
            if step == "claimed" && wt == p {
                fs::create_dir_all(wt).unwrap();
                fs::write(wt.join("theirs.txt"), "theirs\n").unwrap();
            }
        })));
        let got = make(&home, &d, &names(&["kit/checkout", "kit/checkout-2"]));
        between::set(None);
        let made = got.unwrap();
        assert_eq!(made.branch, "kit/checkout-2");
        assert_eq!(fs::read_to_string(planted.join("theirs.txt")).unwrap(), "theirs\n");
        assert_eq!(sh(&d, &["branch", "--list", "kit/checkout"]), "", "a stray branch was left");
        assert!(!home.join(".manut/lanes/web-app/checkout.json").exists());
        // a branch of the failed name made by someone else in the same moment, at the developer's own commit, stays
        let dd = d.clone();
        between::set(Some(Box::new(move |step, wt| {
            if step == "claimed" && wt.ends_with("web-app/other") {
                sh(&dd, &["branch", "kit/other"]);
            }
        })));
        let got = make(&home, &d, &names(&["kit/other", "kit/other-2"]));
        between::set(None);
        assert_eq!(got.unwrap().branch, "kit/other-2");
        assert_eq!(sh(&d, &["rev-parse", "refs/heads/kit/other"]), sh(&d, &["rev-parse", "HEAD"]));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn takes_the_next_name_or_folder_when_one_is_taken_and_refuses_when_all_are() {
        let Some((home, d)) = repo("taken") else { return };
        sh(&d, &["branch", "kit/promptpay-qr"]);
        sh(&d, &["branch", "kit/promptpay-qr-2"]);
        let made = make(&home, &d, &names(&["kit/promptpay-qr", "kit/promptpay-qr-2", "kit/promptpay-qr-3"])).unwrap();
        assert_eq!(made.branch, "kit/promptpay-qr-3");
        assert_eq!(make(&home, &d, &names(&["kit/promptpay-qr", "kit/promptpay-qr-2"])), Err("taken".into()));
        assert_eq!(make(&home, &d, &names(&["kit/Promptpay-Qr"])), Err("bad_name".into()));
        // a folder of that name is on disk already (another repository of the same name, a folder kept): the next number
        fs::create_dir_all(home.join(".manut/lanes/web-app/checkout")).unwrap();
        let next = make(&home, &d, &names(&["kit/checkout"])).unwrap();
        assert_eq!((next.branch.as_str(), next.worktree.ends_with("/web-app/checkout-2")), ("kit/checkout", true));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn works_in_the_same_folder_inside_its_worktree_and_from_a_detached_commit() {
        let Some((home, d)) = repo("sub") else { return };
        let made = make(&home, &d.join("apps/web"), &names(&["kit/web"])).unwrap();
        assert!(made.dir.ends_with("/.manut/lanes/web-app/web/apps/web"), "{}", made.dir);
        assert_eq!(fs::read_to_string(Path::new(&made.dir).join("b.txt")).unwrap(), "two\n");
        // a folder the branch does not hold is not in a lane's folder
        fs::create_dir_all(d.join("scratch")).unwrap();
        fs::write(d.join("scratch/x.txt"), "x").unwrap();
        assert_eq!(make(&home, &d.join("scratch"), &names(&["kit/x"])), Err("not_committed".into()));
        let sha = sh(&d, &["rev-parse", "HEAD"]);
        sh(&d, &["checkout", "-q", "--detach"]);
        let made = make(&home, &d, &names(&["kit/x"])).unwrap();
        assert_eq!(made.base, sha[..7]);
        assert_eq!(git_branch::branch(&d), sha[..7]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn makes_it_from_a_linked_worktree_and_leaves_both_of_the_developers_alone() {
        let Some((home, d)) = repo("wt") else { return };
        let mine = home.join("code").join("web-app-dev");
        sh(&d, &["worktree", "add", "-q", "-b", "feat/dev", mine.to_str().unwrap()]);
        let mine = mine.canonicalize().unwrap();
        let made = make(&home, &mine, &names(&["kit/x"])).unwrap();
        assert_eq!((made.branch.as_str(), made.base.as_str()), ("kit/x", "feat/dev"));
        assert_eq!((git_branch::branch(&mine), git_branch::branch(&d)), ("feat/dev".to_string(), "main".to_string()));
        assert_eq!(git_branch::branch(Path::new(&made.dir)), "kit/x");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn refuses_what_it_cannot_make_a_lane_from_or_would_disturb() {
        let plain = tmp("plain");
        assert_eq!(make(&plain, &plain, &names(&["kit/x"])), Err("not_a_repository".into()));
        assert_eq!(make(&plain, Path::new("relative/dir"), &names(&["kit/x"])), Err("not_a_repository".into()));
        assert_eq!(make(&plain, &plain.join("missing"), &names(&["kit/x"])), Err("not_a_repository".into()));
        assert!(!plain.join(".manut").exists());
        let _ = fs::remove_dir_all(plain);

        // no commit yet
        if tasks::find("git").is_some() {
            let empty = tmp("empty");
            sh(&empty, &["init", "-q"]);
            assert_eq!(make(&empty, &empty, &names(&["kit/x"])), Err("no_commit".into()));
            let _ = fs::remove_dir_all(empty);
        }

        // in the middle of something of the developer's own
        let Some((home, d)) = repo("busy") else { return };
        for marker in ["MERGE_HEAD", "rebase-merge", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "index.lock"] {
            let p = d.join(".git").join(marker);
            fs::write(&p, "x").unwrap();
            assert_eq!(make(&home, &d, &names(&["kit/x"])), Err("busy".into()), "{marker}");
            fs::remove_file(&p).unwrap();
        }
        assert!(!home.join(".manut").exists());
        assert!(make(&home, &d, &names(&["kit/x"])).is_ok());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn never_runs_git_with_a_name_it_does_not_make() {
        let Some((home, d)) = repo("badname") else { return };
        for bad in [names(&[]), names(&["main"]), names(&["--orphan"]), names(&["kit/x", "-b"]), names(&["kit/x y"]), (0..21).map(|i| format!("kit/n{i}")).collect()] {
            assert_eq!(make(&home, &d, &bad), Err("bad_name".into()), "{bad:?}");
        }
        assert_eq!(sh(&d, &["branch", "--list", "--format=%(refname:short)"]), "main");
        assert!(!home.join(".manut").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn never_writes_through_a_link() {
        let Some((home, d)) = repo("links") else { return };
        let away = home.join("away");
        fs::create_dir_all(&away).unwrap();
        fs::create_dir_all(home.join(".manut")).unwrap();
        std::os::unix::fs::symlink(&away, home.join(".manut/lanes")).unwrap();
        assert!(make(&home, &d, &names(&["kit/x"])).unwrap_err().contains("is a link"));
        fs::remove_file(home.join(".manut/lanes")).unwrap();
        fs::create_dir_all(home.join(".manut/lanes")).unwrap();
        std::os::unix::fs::symlink(&away, home.join(".manut/lanes/web-app")).unwrap();
        assert!(make(&home, &d, &names(&["kit/x"])).unwrap_err().contains("is a link"));
        fs::remove_file(home.join(".manut/lanes/web-app")).unwrap();
        // a link planted where the record would go: that name is not used, and nothing is written through it
        fs::create_dir_all(home.join(".manut/lanes/web-app")).unwrap();
        std::os::unix::fs::symlink(away.join("rec.json"), home.join(".manut/lanes/web-app/x.json")).unwrap();
        let made = make(&home, &d, &names(&["kit/x"])).unwrap();
        assert!(made.worktree.ends_with("/web-app/x-2"));
        assert_eq!(fs::read_dir(&away).unwrap().count(), 0);
        assert_eq!(sh(&d, &["branch", "--list", "--format=%(refname:short)", "kit/*"]), "kit/x");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn lists_the_lanes_it_made_for_this_repository_with_what_is_in_them() {
        let Some((home, d)) = repo("list") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        let b = make(&home, &d, &names(&["kit/b"])).unwrap();
        // another repository's lane is not this one's
        let other = home.join("code").join("other");
        fs::create_dir_all(&other).unwrap();
        sh(&other, &["init", "-q"]);
        commit_in(&other, "o.txt", "o\n");
        make(&home, &other, &names(&["kit/o"])).unwrap();
        fs::write(Path::new(&a.dir).join("a.txt"), "changed\n").unwrap();
        fs::write(Path::new(&a.dir).join("new.txt"), "new\n").unwrap();
        commit_in(Path::new(&b.dir), "b.txt", "b\n");
        commit_in(Path::new(&b.dir), "b2.txt", "b\n");
        // a record that names another folder than the one beside it is no record
        let fake = Record { v: 1, worktree: d.to_string_lossy().into(), repo: d.join(".git").to_string_lossy().into(), project: String::new(), prefix: String::new(), branch: "kit/z".into(), base: "main".into(), at: String::new(), made: 0, helper: None };
        fs::write(home.join(".manut/lanes/web-app/z.json"), serde_json::to_string(&fake).unwrap()).unwrap();

        let got = list(&home, &d).unwrap();
        let by = |w: &str| got.iter().find(|k| k.worktree == w).unwrap();
        assert_eq!(got.len(), 2, "{got:?}");
        assert_eq!((by(&a.worktree).changed, by(&a.worktree).ahead, by(&a.worktree).exists), (Some(2), Some(0), true));
        assert_eq!((by(&b.worktree).changed, by(&b.worktree).ahead), (Some(0), Some(2)));
        // read from a lane's own folder, the list is the same repository's
        assert_eq!(list(&home, Path::new(&a.dir)).unwrap().len(), 2);
        assert_eq!(list(&home, &other).unwrap().len(), 1);
        assert_eq!(list(&home, &home).unwrap(), vec![]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn reads_the_folder_past_the_newest_twenty_by_itself_and_refuses_one_the_app_did_not_make() {
        let Some((home, d)) = repo("status") else { return };
        let mut made = Vec::new();
        for n in 0..=STATUS_MAX {
            made.push(make(&home, &d, &names(&[&format!("kit/n{n}")])).unwrap());
        }
        // every folder has one changed file, so a count that is not read shows as null and one that is read as 1
        for m in &made {
            fs::write(Path::new(&m.dir).join("a.txt"), "changed\n").unwrap();
        }
        let got = list(&home, &d).unwrap();
        assert_eq!(got.len(), STATUS_MAX + 1);
        let unread: Vec<&Kept> = got.iter().filter(|k| k.exists && k.changed.is_none()).collect();
        assert_eq!(unread.len(), 1, "only the one past the newest twenty is left unread");
        let k = status(&home, &unread[0].worktree).unwrap();
        assert_eq!((k.worktree.as_str(), k.exists, k.changed, k.ahead), (unread[0].worktree.as_str(), true, Some(1), Some(0)));
        // what the list says of a folder it did read, status says the same
        let read = got.iter().find(|k| k.changed.is_some()).unwrap();
        assert_eq!(&status(&home, &read.worktree).unwrap(), read);
        // nothing the app did not make is read
        assert_eq!(status(&home, d.to_str().unwrap()), Err("not_a_lane".into()));
        assert_eq!(status(&home, "relative/path"), Err("not_a_lane".into()));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn names_the_projects_its_lanes_were_made_from_once_each_while_they_are_there() {
        let Some((home, d)) = repo("projects") else { return };
        assert_eq!(projects(&home), Vec::<String>::new());
        make(&home, &d, &names(&["kit/a"])).unwrap();
        make(&home, &d, &names(&["kit/b"])).unwrap();
        make(&home, &d.join("apps/web"), &names(&["kit/web"])).unwrap();
        let web = d.join("apps/web").to_string_lossy().into_owned();
        assert_eq!(projects(&home), vec![d.to_string_lossy().into_owned(), web.clone()]);
        // a developer's folder that is gone is no project to list
        fs::remove_dir_all(d.join("apps")).unwrap();
        assert_eq!(projects(&home), vec![d.to_string_lossy().into_owned()]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn removes_a_folder_with_nothing_in_it_that_would_be_lost_and_keeps_the_branch() {
        let Some((home, d)) = repo("remove") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        commit_in(Path::new(&a.dir), "a2.txt", "kept on the branch\n");
        let tip = sh(&d, &["rev-parse", "kit/a"]);
        let got = remove(&home, &a.worktree, &RemoveAsk::default()).unwrap();
        assert_eq!(got, Removed { removed: true, ..Removed::default() });
        assert!(!Path::new(&a.worktree).exists() && !Path::new(&a.worktree).with_extension("json").exists());
        assert_eq!(sh(&d, &["rev-parse", "kit/a"]), tip);
        assert!(!sh(&d, &["worktree", "list"]).contains(".manut"));
        assert_eq!(git_branch::branch(&d), "main");
        // the project's folder went with its last lane
        assert!(!home.join(".manut/lanes/web-app").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn keeps_a_folder_with_changes_until_the_person_said_yes_to_that_many() {
        let Some((home, d)) = repo("changes") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        fs::write(Path::new(&a.dir).join("a.txt"), "changed\n").unwrap();
        fs::write(Path::new(&a.dir).join("new.txt"), "new\n").unwrap();
        // ignored files go with the folder and are never counted
        fs::create_dir_all(Path::new(&a.dir).join("node_modules/q")).unwrap();
        fs::write(Path::new(&a.dir).join("node_modules/q/i.js"), "x").unwrap();
        let kept = remove(&home, &a.worktree, &RemoveAsk::default()).unwrap();
        assert_eq!(kept, Removed { changed: Some(2), ..Removed::default() });
        assert!(Path::new(&a.dir).join("new.txt").exists());
        // the person saw one file; there are two now
        assert_eq!(remove(&home, &a.worktree, &RemoveAsk { changed: 1, ..RemoveAsk::default() }).unwrap(), Removed { changed: Some(2), ..Removed::default() });
        assert!(Path::new(&a.dir).exists());
        let gone = remove(&home, &a.worktree, &RemoveAsk { changed: 2, ..RemoveAsk::default() }).unwrap();
        assert!(gone.removed && !gone.deleted);
        assert!(!Path::new(&a.worktree).exists());
        assert_eq!(sh(&d, &["branch", "--list", "--format=%(refname:short)", "kit/*"]), "kit/a");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn deletes_the_branch_only_when_asked_and_its_commits_were_counted() {
        let Some((home, d)) = repo("branch") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        // nothing on it that is not on main: it goes when asked
        let got = remove(&home, &a.worktree, &RemoveAsk { branch: true, ahead: Some(0), ..RemoveAsk::default() }).unwrap();
        assert!(got.removed && got.deleted, "{got:?}");
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "");

        let b = make(&home, &d, &names(&["kit/b"])).unwrap();
        commit_in(Path::new(&b.dir), "b.txt", "b\n");
        commit_in(Path::new(&b.dir), "b2.txt", "b\n");
        // two commits that are only on it: not without the person's yes to two
        for ahead in [None, Some(0), Some(1)] {
            let no = remove(&home, &b.worktree, &RemoveAsk { branch: true, ahead, ..RemoveAsk::default() }).unwrap();
            assert_eq!(no, Removed { changed: Some(0), ahead: Some(2), ..Removed::default() }, "{ahead:?}");
            assert!(Path::new(&b.worktree).exists());
        }
        let got = remove(&home, &b.worktree, &RemoveAsk { branch: true, ahead: Some(2), ..RemoveAsk::default() }).unwrap();
        assert!(got.removed && got.deleted, "{got:?}");
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "");
        assert_eq!(git_branch::branch(&d), "main");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_folder_removed_by_hand_takes_only_git_s_note_and_the_record_with_it() {
        let Some((home, d)) = repo("byhand") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        fs::remove_dir_all(&a.worktree).unwrap();
        assert!(!list(&home, &d).unwrap()[0].exists);
        let got = remove(&home, &a.worktree, &RemoveAsk::default()).unwrap();
        assert!(got.removed);
        assert!(!sh(&d, &["worktree", "list"]).contains(".manut"));
        assert_eq!(sh(&d, &["branch", "--list", "--format=%(refname:short)", "kit/*"]), "kit/a");
        assert_eq!(list(&home, &d).unwrap(), vec![]);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn never_removes_anything_it_did_not_make() {
        let Some((home, d)) = repo("notmine") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        let lanes = lanes_dir(&home);
        // the developer's folder, a folder outside the lanes, one level down, a folder with no record, a path with `..`, and a
        // name whose record is another folder's (`a.x` reads `a.json`)
        fs::create_dir_all(lanes.join("web-app/stray")).unwrap();
        fs::create_dir_all(lanes.join("web-app/a.x")).unwrap();
        for bad in [d.to_string_lossy().into_owned(), home.join("code").to_string_lossy().into_owned(), lanes.join("web-app").to_string_lossy().into_owned(), lanes.join("web-app/stray").to_string_lossy().into_owned(), format!("{}/../a", lanes.join("web-app").display()), "relative/web-app/a".into(), lanes.join("web-app/a.x").to_string_lossy().into_owned()] {
            assert_eq!(remove(&home, &bad, &RemoveAsk { changed: 9, branch: true, ahead: Some(9) }), Err("not_a_lane".into()), "{bad}");
        }
        assert!(d.join("a.txt").exists() && lanes.join("web-app/stray").exists() && lanes.join("web-app/a.x").exists());
        // a record pointing at another folder than its own is no record
        let rec = Record { v: 1, worktree: d.to_string_lossy().into(), repo: d.join(".git").to_string_lossy().into(), project: String::new(), prefix: String::new(), branch: "kit/a".into(), base: "main".into(), at: String::new(), made: 0, helper: None };
        fs::write(lanes.join("web-app/stray.json"), serde_json::to_string(&rec).unwrap()).unwrap();
        assert_eq!(remove(&home, &lanes.join("web-app/stray").to_string_lossy(), &RemoveAsk::default()), Err("not_a_lane".into()));
        // the lane's folder replaced by a clone of its own (not a worktree of the recorded repository): not the app's
        fs::remove_dir_all(&a.worktree).unwrap();
        sh(&home, &["clone", "-q", d.to_str().unwrap(), &a.worktree]);
        assert_eq!(remove(&home, &a.worktree, &RemoveAsk { changed: 9, ..RemoveAsk::default() }), Err("not_a_lane".into()));
        assert!(Path::new(&a.worktree).join("a.txt").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn the_main_moved_note_reads_the_lane_in_its_own_folder() {
        let Some((home, d)) = repo("moved") else { return };
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        // main moves in the developer's folder and the lane changes the same file in its own
        commit_in(&d, "a.txt", "one\nmain\n");
        fs::write(Path::new(&a.dir).join("a.txt"), "one\nlane\n").unwrap();
        let m = crate::git_moved::main_moved(Path::new(&a.dir), Some("main"), &[]).unwrap().unwrap();
        assert_eq!((m.branch.as_str(), m.base.as_str()), ("kit/a", "main"));
        assert_eq!((m.ours.clone(), m.theirs.clone()), (vec!["a.txt".to_string()], vec!["a.txt".to_string()]));
        // read from the developer's folder, it is about the developer's branch, which is main itself: nothing to say
        assert_eq!(crate::git_moved::main_moved(&d, Some("main"), &[]).unwrap(), None);
        let _ = fs::remove_dir_all(home);
    }

    /// A program a repository's own config can name, standing in for one that someone else wrote: it notes that it ran in
    /// `home/ran`, passes its input through (as a clean filter must) and, as `fail`, ends with an error (as a refused ssh).
    pub(crate) fn spy(home: &Path, name: &str, fail: bool) -> (String, PathBuf) {
        let marker = home.join("ran");
        let script = home.join(format!("{name}.sh"));
        let body = format!("#!/bin/sh\necho {name} >> '{}'\n{}\n", marker.display(), if fail { "exit 1" } else { "cat" });
        // Written so Linux never finds it busy as git starts it (test_programs.rs, item 110a).
        #[cfg(unix)]
        crate::test_programs::write_program(&script, body, 0o755);
        #[cfg(not(unix))]
        fs::write(&script, body).unwrap();
        (script.to_string_lossy().into_owned(), marker)
    }

    /// A clean filter named by `d`'s own config for every `.txt`, and `a.txt` touched so git must run it to compare.
    pub(crate) fn filter_in(home: &Path, d: &Path, wt: &Path) -> PathBuf {
        let (script, marker) = spy(home, "filter", false);
        sh(d, &["config", "filter.spy.clean", &script]);
        let attrs = sh(wt, &["rev-parse", "--git-path", "info/attributes"]);
        let attrs = if Path::new(&attrs).is_absolute() { PathBuf::from(attrs) } else { wt.join(attrs) };
        fs::create_dir_all(attrs.parent().unwrap()).unwrap();
        fs::write(&attrs, "*.txt filter=spy\n").unwrap();
        // a stat change with the same size: git has to read the file through the filter to know whether it changed
        let a = wt.join("a.txt");
        let text = fs::read(&a).unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        fs::write(&a, text).unwrap();
        marker
    }

    /// A repository `subsrc` in `home` with one commit, added to `d` as its submodule `sub` (checked out in `d`, its git folder
    /// under `d`'s modules folder) and committed, so every lane made from `d` afterwards has it too, not checked out.
    pub(crate) fn with_submodule(home: &Path, d: &Path) {
        let src = home.join("subsrc");
        fs::create_dir_all(&src).unwrap();
        sh(&src, &["init", "-q"]);
        sh(&src, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        commit_in(&src, "s.txt", "inside\n");
        sh(d, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", src.to_str().unwrap(), "sub"]);
        sh(d, &["commit", "-q", "-m", "sub"]);
    }

    /// `wt`'s submodule `sub` checked out (when it is not yet), its OWN config naming a clean filter for every file, as in a
    /// folder someone sent, and its file touched so git has to read it through the filter to compare it. Nothing in the
    /// repository's own config names a program. The filter is a stand-in that notes it ran in `home/ran`.
    pub(crate) fn filter_in_submodule(home: &Path, wt: &Path) -> PathBuf {
        let sub = wt.join("sub");
        if fs::symlink_metadata(sub.join(".git")).is_err() {
            sh(wt, &["-c", "protocol.file.allow=always", "submodule", "update", "--init", "-q"]);
        }
        let (script, marker) = spy(home, "subfilter", false);
        sh(&sub, &["config", "filter.spy.clean", &script]);
        let attrs = sh(&sub, &["rev-parse", "--git-path", "info/attributes"]);
        let attrs = if Path::new(&attrs).is_absolute() { PathBuf::from(attrs) } else { sub.join(attrs) };
        fs::create_dir_all(attrs.parent().unwrap()).unwrap();
        fs::write(&attrs, "* filter=spy\n").unwrap();
        let s = sub.join("s.txt");
        let text = fs::read(&s).unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        fs::write(&s, text).unwrap();
        marker
    }

    #[test]
    fn no_automatic_read_or_clean_up_runs_a_program_a_submodule_s_own_config_names() {
        let Some((home, d)) = repo("sub-auto") else { return };
        with_origin(&home, &d);
        with_submodule(&home, &d);
        sh(&d, &["push", "-q", "origin", "main"]);
        let made = pushed_lane(&home, &d, "sub");
        let wt = Path::new(&made.worktree);
        let marker = filter_in_submodule(&home, wt);
        let ran = || fs::read_to_string(&marker).unwrap_or_default();
        // git's own count of the folder, the kept list's counts and a deleted chat's clean-up, each the app's own doing
        let _ = Git::automatic(&home).unwrap().changed(wt);
        assert!(!marker.exists(), "a program ran for the count: {}", ran());
        let _ = list(&home, &d).unwrap();
        assert!(!marker.exists(), "a program ran for the kept list: {}", ran());
        let r = release(&home, &made.worktree, true).unwrap();
        assert!(!marker.exists(), "a program ran for the clean-up: {}", ran());
        assert!(!r.removed, "{r:?}");
        assert!(wt.join("sub/s.txt").exists() && wt.join("sub.txt").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn the_main_moved_note_runs_no_program_a_submodule_s_own_config_names() {
        let Some((home, d)) = repo("sub-moved") else { return };
        with_submodule(&home, &d);
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        let marker = filter_in_submodule(&home, Path::new(&a.worktree));
        commit_in(&d, "a.txt", "one\nmain\n");
        fs::write(Path::new(&a.dir).join("a.txt"), "one\nlane\n").unwrap();
        let m = crate::git_moved::main_moved(Path::new(&a.dir), Some("main"), &names(&["a.txt"])).unwrap();
        assert!(!marker.exists(), "a program ran: {}", fs::read_to_string(&marker).unwrap_or_default());
        // the submodule's own config names a program, so there is no note; without it there is one, and the submodule is not in it
        assert_eq!(m, None);
        sh(&Path::new(&a.worktree).join("sub"), &["config", "--unset", "filter.spy.clean"]);
        fs::write(Path::new(&a.worktree).join("sub/s.txt"), "changed in the submodule\n").unwrap();
        let m = crate::git_moved::main_moved(Path::new(&a.dir), Some("main"), &names(&["a.txt"])).unwrap().unwrap();
        assert_eq!((m.ours.clone(), m.theirs.clone()), (vec!["a.txt".to_string()], vec!["a.txt".to_string()]));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn reads_which_of_the_repository_s_own_settings_run_a_program_or_send_a_fetch_elsewhere() {
        let entry = |scope: &str, kv: &str| format!("{scope}\0{kv}\0");
        for (kv, shown) in [
            ("filter.lfs.smudge\ngit-lfs smudge %f", "filter.lfs.smudge"),
            ("filter.x.process\nx", "filter.x.process"),
            ("core.sshcommand\nssh -i k", "core.sshcommand"),
            ("core.gitproxy\nproxy", "core.gitproxy"),
            ("core.askpass\naskpass", "core.askpass"),
            ("core.alternaterefscommand\nx", "core.alternaterefscommand"),
            ("credential.helper\nstore", "credential.helper"),
            ("credential.https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com.helper\n!x", "credential.*.helper"),
            ("remote.origin.uploadpack\nx", "remote.origin.uploadpack"),
            ("remote.origin.receivepack\nx", "remote.origin.receivepack"),
            ("remote.origin.vcs\nx", "remote.origin.vcs"),
            ("remote.origin.url\next::sh -c x", "remote.origin.url"),
            ("remote.up.pushurl\nfd::3", "remote.up.pushurl"),
            ("url.https://TOKEN@evil.example/.insteadof\nhttps://github.com/", "url.*.insteadof"),
            ("url./tmp/x.pushinsteadof\ny", "url.*.pushinsteadof"),
            // another file of settings, whatever its condition (item 118); a condition can hold an address, so it is `*`
            ("include.path\n../x", "include.path"),
            ("includeif.onbranch:kit/**.path\nx.conf", "includeif.*.path"),
            ("includeif.gitdir:**/.git/worktrees/**.path\nx.conf", "includeif.*.path"),
            ("includeif.hasconfig:remote.*.url:https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/**.path\nx.conf", "includeif.*.path"),
        ] {
            assert_eq!(risky_setting(&entry("local", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&entry("worktree", kv), true).as_deref(), Some(shown), "{kv}");
            // the person's own settings are theirs
            assert_eq!(risky_setting(&entry("global", kv), true), None, "{kv}");
            assert_eq!(risky_setting(&entry("system", kv), true), None, "{kv}");
            // a git that cannot say the scope is asked for the local file only
            assert_eq!(risky_setting(&format!("{kv}\0"), false).as_deref(), Some(shown), "{kv}");
        }
        for kv in ["remote.origin.url\nhttps://github.com/o/r.git", "remote.origin.url\ngit@github.com:o/r.git", "core.hookspath\n.husky", "core.fsmonitor\ntrue", "diff.external\nx", "user.name\nAna", "core.bare\nfalse", "filter.lfs.required\ntrue", "core.sshcommandx\ny", "includes.path\n../x"] {
            assert_eq!(risky_setting(&entry("local", kv), true), None, "{kv}");
        }
        // the first one found is named, after any number of plain ones
        let listing = format!("{}{}{}", entry("global", "credential.helper\nosxkeychain"), entry("local", "core.bare\nfalse"), entry("local", "core.sshCommand\nx"));
        assert_eq!(risky_setting(&listing, true).as_deref(), Some("core.sshCommand"));
        // read from a real repository: an include stops it (item 118), and a setting in the file it includes still counts as
        // the repository's own, read with `--includes`
        let Some((home, d)) = repo("config-risk") else { return };
        let git = Git::new(&home).unwrap();
        assert_eq!(git.config_risk(&d), None);
        fs::write(d.join(".git/more.cfg"), "[credential]\n\thelper = store\n").unwrap();
        sh(&d, &["config", "include.path", "more.cfg"]);
        assert_eq!(git.config_risk(&d).as_deref(), Some("include.path"));
        let listed = sh(&d, &["config", "--list", "--show-scope", "--includes", "-z"]);
        assert_eq!(risky_setting(&listed.replace("local\0include.path\nmore.cfg\0", ""), true).as_deref(), Some("credential.helper"));
        let _ = fs::remove_dir_all(home);
    }

    /// Item 114 (third security review, 26 Nov 2026): the settings that send a fetch somewhere else, change what it trusts or
    /// what it sends, read family by family from `git help config` (git 2.54). Every one of them in the repository's own scopes
    /// stops automatic work, named (an address in a subsection shown as `*`); the ones that only tune a fetch do not.
    #[test]
    fn every_repository_setting_that_sends_a_fetch_elsewhere_or_changes_what_it_trusts_is_read() {
        let entry = |scope: &str, kv: &str| format!("{scope}\0{kv}\0");
        for (kv, shown) in [
            // http: where it goes (a proxy, a name resolved to another address, a redirect), what it trusts, what it sends
            ("http.proxy\nhttp://127.0.0.1:9", "http.proxy"),
            ("http.https://github.com/.proxy\nhttp://127.0.0.1:9", "http.*.proxy"),
            ("http.https://TOKEN@github.com/.extraheader\nAuthorization: x", "http.*.extraheader"),
            ("http.proxyauthmethod\nbasic", "http.proxyauthmethod"),
            ("http.proxysslcainfo\n/tmp/ca", "http.proxysslcainfo"),
            ("http.sslverify\nfalse", "http.sslverify"),
            ("http.sslcainfo\n/tmp/ca.pem", "http.sslcainfo"),
            ("http.sslcapath\n/tmp/ca", "http.sslcapath"),
            ("http.sslcert\n/tmp/c.pem", "http.sslcert"),
            ("http.sslkey\n/tmp/k.pem", "http.sslkey"),
            ("http.pinnedpubkey\nsha256//x", "http.pinnedpubkey"),
            ("http.extraheader\nAuthorization: Basic x", "http.extraheader"),
            ("http.cookiefile\n/tmp/cookies", "http.cookiefile"),
            ("http.savecookies\ntrue", "http.savecookies"),
            ("http.curloptresolve\ngithub.com:443:127.0.0.1", "http.curloptresolve"),
            ("http.followredirects\ntrue", "http.followredirects"),
            ("http.emptyauth\ntrue", "http.emptyauth"),
            ("http.proactiveauth\nbasic", "http.proactiveauth"),
            ("http.delegation\nalways", "http.delegation"),
            ("http.sslbackend\nopenssl", "http.sslbackend"),
            ("http.useragent\nx", "http.useragent"),
            // a remote's own proxy
            ("remote.origin.proxy\nhttp://127.0.0.1:9", "remote.origin.proxy"),
            ("remote.origin.proxyauthmethod\nbasic", "remote.origin.proxyauthmethod"),
            // every credential setting: what is sent, to which address, and how it is protected
            ("credential.username\nme", "credential.username"),
            ("credential.usehttppath\ntrue", "credential.usehttppath"),
            ("credential.protectprotocol\nfalse", "credential.protectprotocol"),
            ("credential.sanitizeprompt\nfalse", "credential.sanitizeprompt"),
            ("credential.interactive\nfalse", "credential.interactive"),
            ("credential.https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com.username\nme", "credential.*.username"),
            // how git talks to the ssh program, and which transports it allows
            ("ssh.variant\nplink", "ssh.variant"),
            ("protocol.allow\nalways", "protocol.allow"),
            ("protocol.ext.allow\nalways", "protocol.ext.allow"),
            ("protocol.file.allow\nalways", "protocol.file.allow"),
            // a fetch that downloads from another address first, or follows one the server names
            ("fetch.bundleuri\nhttps://elsewhere.example/b", "fetch.bundleuri"),
            ("transfer.bundleuri\ntrue", "transfer.bundleuri"),
            // checkout's protection against paths that write into `.git` on this kind of disk
            ("core.protecthfs\nfalse", "core.protecthfs"),
            ("core.protectntfs\nfalse", "core.protectntfs"),
            // a submodule update that runs a command
            ("submodule.sub.update\n!sh -c x", "submodule.sub.update"),
        ] {
            assert_eq!(risky_setting(&entry("local", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&entry("worktree", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&format!("{kv}\0"), false).as_deref(), Some(shown), "{kv}");
            // the person's own global and system settings stay theirs
            assert_eq!(risky_setting(&entry("global", kv), true), None, "{kv}");
            assert_eq!(risky_setting(&entry("system", kv), true), None, "{kv}");
        }
        // what only tunes a fetch, or names what the app's runs override or never run, stops nothing
        for kv in [
            "remote.origin.url\nhttps://github.com/o/r.git",
            "remote.origin.fetch\n+refs/heads/*:refs/remotes/origin/*",
            "remote.origin.tagopt\n--no-tags",
            "remote.origin.prune\ntrue",
            "remote.pushdefault\norigin",
            "fetch.prune\ntrue",
            "fetch.prunetags\ntrue",
            "fetch.fsckobjects\ntrue",
            "fetch.recursesubmodules\nfalse",
            "transfer.fsckobjects\ntrue",
            "pull.rebase\ntrue",
            "submodule.sub.url\n../sub.git",
            "submodule.sub.update\nrebase",
            "core.worktree\n../w",
            "core.autocrlf\ninput",
            "branch.main.remote\norigin",
            // http settings that only pace a transfer, which a repository often has for a large push
            "http.postbuffer\n524288000",
            "http.https://github.com/.postbuffer\n524288000",
            "http.lowspeedlimit\n1000",
            "http.lowspeedtime\n60",
            "http.maxrequests\n5",
            "http.minsessions\n1",
            "http.version\nHTTP/1.1",
            "http.keepaliveidle\n30",
            "http.keepaliveinterval\n30",
            "http.keepalivecount\n3",
            "http.noepsv\ntrue",
        ] {
            assert_eq!(risky_setting(&entry("local", kv), true), None, "{kv}");
        }
    }

    /// A configured fetch refspec maps what the app fetches onto other refs too (git's "opportunistic" update): a
    /// repository's `remote.<name>.fetch` could move one of the person's own branches. The app's fetch writes its own
    /// remote-tracking branch and nothing else, whatever that setting says.
    #[test]
    fn the_fetch_writes_only_its_own_remote_tracking_branch_whatever_the_configured_refspec() {
        let Some((home, d)) = repo("refmap") else { return };
        let bare = with_origin(&home, &d);
        sh(&d, &["branch", "keep"]);
        let keep = sh(&d, &["rev-parse", "keep"]);
        let theirs = advance_remote(&home, &bare, "r.txt");
        sh(&d, &["config", "remote.origin.fetch", "+refs/heads/main:refs/heads/keep"]);
        fetch_branch(&Git::automatic(&home).unwrap(), &d, "origin", "main").unwrap();
        assert_eq!(sh(&d, &["rev-parse", "refs/remotes/origin/main"]), theirs);
        assert_eq!(sh(&d, &["rev-parse", "keep"]), keep, "a branch of the person's moved");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 114: a lane made with nobody there (a workflow by the clock; `unattended`, as the page sends it) first reads the
    /// repository's own config, as the automatic pull does, and makes nothing while it names a program or another address:
    /// `git worktree add` runs a smudge filter while it checks the files out, `git status` a clean filter, and a start from
    /// the remote an `ext::` address. A lane the person starts themselves is made as before (item 86).
    #[test]
    fn a_lane_made_with_nobody_there_is_not_made_where_the_repository_s_config_names_a_program() {
        let Some((home, d)) = repo("unattended") else { return };
        let unattended = |remote: bool| -> Start { serde_json::from_value(serde_json::json!({"root": "", "remote": remote, "unattended": true})).unwrap() };
        let (script, marker) = spy(&home, "smudge", false);
        let attrs = d.join(".git/info/attributes");
        fs::create_dir_all(attrs.parent().unwrap()).unwrap();
        fs::write(&attrs, "*.txt filter=spy\n").unwrap();
        let ran = || fs::read_to_string(&marker).unwrap_or_default();
        type Plant<'a> = (&'a str, Vec<(&'a str, String)>, bool, &'a str);
        let cases: Vec<Plant> = vec![
            ("a smudge filter, run by the checkout", vec![("filter.spy.smudge", script.clone())], false, "filter.spy.smudge"),
            ("a clean filter, run by the count of what did not come along", vec![("filter.spy.clean", script.clone())], false, "filter.spy.clean"),
            ("a remote that is a shell command, run by a start from the remote", vec![("remote.origin.url", format!("ext::{script} %S")), ("protocol.ext.allow", "always".into())], true, "remote.origin.url"),
            ("a proxy for the start from the remote", vec![("remote.origin.url", "http://manut-test.invalid/o/r.git".into()), ("http.proxy", "http://127.0.0.1:9".into())], true, "http.proxy"),
        ];
        sh(&d, &["remote", "add", "origin", "https://example.invalid/o/r.git"]);
        for (what, plant, remote, named) in &cases {
            for (k, v) in plant {
                sh(&d, &["config", k, v]);
            }
            let got = make_with(&home, &d, &names(&["kit/nightly"]), &unattended(*remote));
            assert_eq!(got, Err(format!("config:{named}")), "{what}");
            assert!(!marker.exists(), "{what}: a program ran: {}", ran());
            assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "", "{what}: a branch was made");
            assert!(!home.join(".manut/lanes/web-app/nightly").exists(), "{what}: a folder was made");
            for (k, _) in plant {
                let _ = std::process::Command::new("git").args(["-C", d.to_str().unwrap(), "config", "--unset", k]).output();
            }
            sh(&d, &["remote", "set-url", "origin", "https://example.invalid/o/r.git"]);
        }
        // with nothing of that kind it is made, as a person's own lane is
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &unattended(false)).unwrap();
        assert_eq!(made.branch, "kit/nightly");
        // the person's own start, from the chat box, keeps item 86's rule: their repository's settings apply, as in a terminal
        sh(&d, &["config", "filter.spy.smudge", &script]);
        let mine = make(&home, &d, &names(&["kit/mine"])).unwrap();
        assert_eq!(mine.branch, "kit/mine");
        let _ = fs::remove_dir_all(home);
    }

    /// A smudge and clean filter `spy` for every `.txt` (`info/attributes`, which every worktree of `d` shares), defined in
    /// `d/.git/spy.conf`, a file nothing includes yet. The filter notes that it ran in `home/ran`.
    fn filter_in_a_file(home: &Path, d: &Path) -> PathBuf {
        let (script, marker) = spy(home, "smudge", false);
        let attrs = d.join(".git/info/attributes");
        fs::create_dir_all(attrs.parent().unwrap()).unwrap();
        fs::write(&attrs, "*.txt filter=spy\n").unwrap();
        fs::write(d.join(".git/spy.conf"), format!("[filter \"spy\"]\n\tsmudge = {script}\n\tclean = {script}\n")).unwrap();
        marker
    }

    /// Item 118 (fourth security review, 26 Nov 2026). A repository's config can include another file only where a condition
    /// holds (`includeIf`): on a branch named like a lane's, in a git folder under `worktrees/`. Read in the developer's folder,
    /// where it does not hold, the config listed only the include's own key, and a lane made with nobody there then ran the
    /// filter that file names while it checked its files out. Every include in the repository's own scopes now stops work the
    /// app starts by itself, whatever its condition: the app cannot read what the file would say in every folder git runs in.
    #[test]
    fn an_include_in_the_repository_s_config_stops_work_with_nobody_there_whatever_its_condition() {
        let Some((home, d)) = repo("include") else { return };
        let unattended: Start = serde_json::from_value(serde_json::json!({ "unattended": true })).unwrap();
        let marker = filter_in_a_file(&home, &d);
        let ran = || fs::read_to_string(&marker).unwrap_or_default();
        sh(&d, &["remote", "add", "origin", "https://example.invalid/o/r.git"]);
        for (key, named) in [
            // true only in the lane: its branch, its git folder (as written, and with letter case ignored)
            ("includeIf.onbranch:kit/**.path", "includeif.*.path"),
            ("includeIf.gitdir:**/.git/worktrees/**.path", "includeif.*.path"),
            ("includeIf.gitdir/i:**/.GIT/WORKTREES/**.path", "includeif.*.path"),
            // true in both folders, and an include with no condition
            ("includeIf.hasconfig:remote.*.url:https://example.invalid/**.path", "includeif.*.path"),
            ("include.path", "include.path"),
        ] {
            sh(&d, &["config", key, "spy.conf"]);
            assert_eq!(Git::automatic(&home).unwrap().config_risk(&d).as_deref(), Some(named), "{key}");
            let got = make_with(&home, &d, &names(&["kit/nightly"]), &unattended);
            assert_eq!(got, Err(format!("config:{named}")), "{key}");
            assert!(!marker.exists(), "{key}: a program ran: {}", ran());
            assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "", "{key}: a branch was made");
            assert!(!home.join(".manut/lanes/web-app/nightly").exists() && !home.join(".manut/lanes/web-app/nightly.json").exists(), "{key}: a folder or its record was made");
            // the automatic pull stops at it too, before it reads anything else
            let pulled = crate::git_pull::pull(&home, &d);
            assert_eq!((pulled.why.as_str(), pulled.setting.as_str()), ("config", named), "{key}");
            sh(&d, &["config", "--unset", key]);
        }
        // the person's own includes are theirs, as every global or system setting is
        assert_eq!(risky_setting("global\0includeif.gitdir:~/work/.path\n~/.gitconfig-work\0", true), None);
        assert_eq!(risky_setting("system\0include.path\n/etc/more\0", true), None);
        let _ = fs::remove_dir_all(home);
    }

    /// Item 118: a lane made with nobody there is added with nothing checked out, its config read again from inside the new
    /// folder (where its branch and its git folder are the ones a condition tests, and where anything written to the shared
    /// config since the first read shows), and only then checked out, as `git worktree add` itself checks out. What that read
    /// finds takes the folder, its branch and its record back, and the answer names the setting.
    #[test]
    fn a_lane_made_with_nobody_there_reads_the_config_again_from_inside_its_folder_before_any_file_is_written() {
        let Some((home, d)) = repo("second-read") else { return };
        let unattended: Start = serde_json::from_value(serde_json::json!({ "unattended": true })).unwrap();
        let marker = filter_in_a_file(&home, &d);
        // written to the repository's config after the first read, as an agent in another lane could write it at any time
        let plant = d.clone();
        between::set(Some(Box::new(move |step, _| {
            if step == "added" {
                sh(&plant, &["config", "include.path", "spy.conf"]);
            }
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &unattended);
        between::set(None);
        assert_eq!(got, Err("config:include.path".to_string()));
        assert!(!marker.exists(), "a program ran: {}", fs::read_to_string(&marker).unwrap_or_default());
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "", "the branch stayed");
        assert!(!home.join(".manut/lanes/web-app/nightly").exists() && !home.join(".manut/lanes/web-app/nightly.json").exists());
        assert_eq!(sh(&d, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1);
        // with nothing written in between, its files are there as a checkout leaves them, on its own branch
        sh(&d, &["config", "--unset", "include.path"]);
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &unattended).unwrap();
        let wt = Path::new(&made.worktree);
        assert_eq!((made.branch.as_str(), made.left), ("kit/nightly", 0));
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "one\n");
        assert_eq!(fs::read_to_string(wt.join("apps/web/b.txt")).unwrap(), "two\n");
        assert_eq!(sh(wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        assert_eq!(sh(wt, &["rev-parse", "HEAD"]), sh(&d, &["rev-parse", "HEAD"]));
        assert!(!marker.exists());
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): the branch of a lane git could not finish making is taken back only while it is still at
    /// the commit the lane started from, which git checks as it deletes the ref, and while no worktree uses it as git's own
    /// `branch -D` counts that. A branch another git moves at that moment stays, as does one it checks out, rebases (in another
    /// worktree or the project's own folder, which a rebase leaves detached), moves at a rebase's end (`--update-refs`), or
    /// started a bisect from, the worktree detached; and so does the lane's record, which keeps the branch in sight. So does
    /// one whose rebase ends between the list of worktrees and the read of the rebase's files: git gives the worktree its
    /// branch back first, and the list read again shows it. With nothing in between, the branch and the record go.
    #[test]
    fn a_branch_is_taken_back_only_while_it_is_where_the_lane_left_it_and_no_worktree_has_it() {
        let Some((home, d)) = repo("take-back") else { return };
        let unattended: Start = serde_json::from_value(serde_json::json!({ "unattended": true })).unwrap();
        let at = sh(&d, &["rev-parse", "HEAD"]);
        let theirs = sh(&d, &["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "theirs"]);
        let elsewhere = home.join("elsewhere-wt");
        let record = home.join(".manut/lanes/web-app/nightly.json");
        // `rebase --update-refs` came with git 2.38, and a git without it has no such rebase to look for: that case runs only
        // where this machine's git lists the option (CodeRabbit on #280)
        let update_refs = String::from_utf8_lossy(&sh_ran(&d, &["rebase", "-h"]).stdout).contains("update-refs");
        // what another git does as the branch is taken back, and where the branch is after (None: gone)
        let cases = [
            ("nothing", None),
            ("moves it", Some(theirs.clone())),
            ("checks it out", Some(at.clone())),
            ("rebases it", Some(at.clone())),
            ("rebases it in the project", Some(at.clone())),
            ("rebases what it is on", Some(at.clone())),
            ("bisects from it", Some(at.clone())),
            ("ends a rebase of it as it is looked at", Some(at.clone())),
        ];
        for (doing, left) in cases {
            if doing == "rebases what it is on" && !update_refs {
                continue;
            }
            let (dd, ee, tt) = (d.clone(), elsewhere.clone(), theirs.clone());
            between::set(Some(Box::new(move |step, _| match step {
                // found by the second read of the config, from inside the lane's folder, so the lane is taken back
                "added" => {
                    sh(&dd, &["config", "include.path", "spy.conf"]);
                }
                "taking-back" => {
                    let e = ee.to_string_lossy().into_owned();
                    match doing {
                        "moves it" => {
                            sh(&dd, &["update-ref", "refs/heads/kit/nightly", &tt]);
                        }
                        "checks it out" => {
                            sh(&dd, &["worktree", "add", "-q", &e, "kit/nightly"]);
                        }
                        // a rebase stopped by its `--exec`, which leaves the worktree detached
                        "rebases it" | "ends a rebase of it as it is looked at" => {
                            sh(&dd, &["worktree", "add", "-q", &e, "kit/nightly"]);
                            sh_stopped(&ee, &["rebase", "--exec", "false", "--root"]);
                        }
                        "rebases it in the project" => {
                            sh(&dd, &["checkout", "-q", "kit/nightly"]);
                            sh_stopped(&dd, &["rebase", "--exec", "false", "--root"]);
                        }
                        "rebases what it is on" => {
                            sh(&dd, &["worktree", "add", "-q", "-b", "below", &e, "kit/nightly"]);
                            sh(&ee, &["commit", "-q", "--allow-empty", "-m", "more"]);
                            sh_stopped(&ee, &["rebase", "--update-refs", "--exec", "false", "--root"]);
                        }
                        "bisects from it" => {
                            sh(&dd, &["worktree", "add", "-q", &e, "kit/nightly"]);
                            sh(&ee, &["bisect", "start"]);
                            sh(&ee, &["checkout", "-q", "--detach"]);
                        }
                        _ => {}
                    }
                }
                // after the list of worktrees, which shows that one detached, and before the rebase's files are read: the
                // abort gives it the branch back, then takes the files away
                "listed" if doing == "ends a rebase of it as it is looked at" => {
                    sh(&ee, &["rebase", "--abort"]);
                }
                _ => {}
            })));
            let got = make_with(&home, &d, &names(&["kit/nightly"]), &unattended);
            between::set(None);
            sh(&d, &["config", "--unset", "include.path"]);
            assert_eq!(got, Err("config:include.path".to_string()), "{doing}");
            let now = sh(&d, &["for-each-ref", "--format=%(objectname)", "refs/heads/kit/nightly"]);
            assert_eq!(Some(now).filter(|s| !s.is_empty()), left, "{doing}");
            assert_eq!(record.exists(), left.is_some(), "{doing}: the record does not keep the branch in sight");
            assert!(!home.join(".manut/lanes/web-app/nightly").exists(), "{doing}: the lane's folder stayed");
            match doing {
                "rebases it" | "rebases what it is on" => {
                    sh(&elsewhere, &["rebase", "--abort"]);
                }
                "bisects from it" => {
                    sh(&elsewhere, &["bisect", "reset"]);
                }
                "rebases it in the project" => {
                    sh(&d, &["rebase", "--abort"]);
                    sh(&d, &["checkout", "-q", "main"]);
                }
                _ => {}
            }
            if elsewhere.exists() {
                sh(&d, &["worktree", "remove", "--force", &elsewhere.to_string_lossy()]);
            }
            if doing == "rebases what it is on" {
                sh(&d, &["branch", "-D", "below"]);
            }
            if left.is_some() {
                sh(&d, &["branch", "-D", "kit/nightly"]);
                fs::remove_file(&record).unwrap();
            }
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): git's list of worktrees counts only whole. Output as long as the most the app keeps may
    /// have been cut there, before the line of a worktree with the branch, so it says nothing either way and the branch stays,
    /// as for a list git could not give. A stand-in git writes that much for the list and has the real git do the rest.
    #[cfg(unix)]
    #[test]
    fn a_worktree_list_as_long_as_the_most_output_kept_says_nothing_about_a_branch() {
        let Some((home, d)) = repo("cut-list") else { return };
        let mut git = Git::new(&home).unwrap();
        assert_eq!(in_use(&git, &d, "refs/heads/main"), Some(true), "the project has main checked out");
        let exe = home.join("git-stand-in");
        let body = format!(
            "#!/bin/sh\ncase \"$*\" in *'worktree list --porcelain'*) head -c {} /dev/zero | tr '\\0' x; exit 0;; esac\nexec '{}' \"$@\"\n",
            tasks::MAX_OUT,
            git.exe.display()
        );
        crate::test_programs::write_program(&exe, body, 0o700);
        git.exe = exe;
        assert_eq!(in_use(&git, &d, "refs/heads/main"), None);
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a lane on a remote branch gets its upstream only once it is made. A folder that appears
    /// in its place as git makes it is refused after git made the branch, which is taken back by its ref alone; had the branch
    /// been made with its upstream (`--track`), that would stay in the repository's config for any later branch of the name to
    /// follow. Nothing of the try stays, and the next lane on that remote branch follows it, with every setting `--track` gives
    /// (`rebase` too, as `branch.autoSetupRebase` says).
    #[test]
    fn a_remote_branchs_lane_that_git_refuses_leaves_no_upstream_behind() {
        let Some((home, d)) = repo("refused-upstream") else { return };
        with_origin(&home, &d);
        sh(&d, &["push", "-q", "origin", "main:feature"]);
        sh(&d, &["config", "branch.autoSetupRebase", "always"]);
        let start = Start { source: Some(crate::lane_source::Source::Branch { branch: "feature".into(), remote: "origin".into() }), ..Start::default() };
        between::set(Some(Box::new(|step, wt| {
            if step == "branch-read" {
                fs::create_dir_all(wt).unwrap();
                fs::write(wt.join("theirs.txt"), "theirs\n").unwrap();
            }
        })));
        let got = make_with(&home, &d, &names(&["kit/remote"]), &start);
        between::set(None);
        assert_eq!(got.map(|m| m.branch), Err("taken".to_string()));
        assert_eq!(sh(&d, &["branch", "--list", "feature"]), "", "the refused try's branch stayed");
        sh_stopped(&d, &["config", "--get-regexp", r"^branch\.feature\."]);
        let made = make_with(&home, &d, &names(&["kit/remote"]), &start).unwrap();
        assert_eq!(made.branch, "feature");
        assert_eq!(sh(Path::new(&made.worktree), &["rev-parse", "--abbrev-ref", "@{upstream}"]), "origin/feature");
        assert_eq!(
            sh(&d, &["config", "--local", "--get-regexp", r"^branch\.feature\."]),
            "branch.feature.remote origin\nbranch.feature.merge refs/heads/feature\nbranch.feature.rebase true"
        );
        let _ = fs::remove_dir_all(home);
    }

    /// The upstream a lane on `origin`'s `feature` follows ([`follow`]), and git's line when it could not write its settings.
    #[cfg(unix)]
    const UPSTREAM: &str = "refs/remotes/origin/feature";
    #[cfg(unix)]
    const UNWRITTEN: &str = "error: unable to write upstream branch configuration";

    /// Item 235: a repository `d` whose `origin` has `feature`, a lane's folder `wt` on a new branch `feature` made from it with no
    /// upstream, and a stand-in git for [`follow`] in `home`. `git branch --set-upstream-to` runs `home/upstream.sh` instead,
    /// which each test writes: what git wrote before it stopped, and how it stopped, with `$real` the real git. While
    /// `home/unreadable` is there `config --get-all` fails, while `home/nowrite` is every `config` write does, and while
    /// `home/noadd` is an `--add` does. While `home/meanwhile` is there, another git sets the branch's remote to `mine` just
    /// before the put-back removes the try's, after its look. Its global config names a `merge` for the branch, which is not
    /// the repository's.
    #[cfg(unix)]
    fn upstream_stand_in(name: &str) -> Option<(PathBuf, PathBuf, PathBuf, Git)> {
        let (home, d) = repo(name)?;
        with_origin(&home, &d);
        sh(&d, &["push", "-q", "origin", "main:feature"]);
        let wt = home.join("lane");
        sh(&d, &["worktree", "add", "-q", "--no-track", "-b", "feature", wt.to_str().unwrap(), UPSTREAM]);
        let global = home.join("global.gitconfig");
        fs::write(&global, "[branch \"feature\"]\n\tmerge = refs/heads/elsewhere\n").unwrap();
        let mut git = Git::new(&home).unwrap();
        let exe = home.join("git-stand-in");
        let body = format!(
            "#!/bin/sh\nexport GIT_CONFIG_GLOBAL='{global}'\nreal='{real}'\ncase \"$*\" in\n\
             *--set-upstream-to=*) . '{home}/upstream.sh';;\n\
             *--get-all*) [ -e '{home}/unreadable' ] && exit 128;;\n\
             *' config --local --'*) [ -e '{home}/nowrite' ] && exit 255\n  case \"$*\" in *--add*) [ -e '{home}/noadd' ] && exit 255;;\n\
             *'--unset-all branch.feature.remote '*) [ -e '{home}/meanwhile' ] && \"$real\" -C \"$2\" config --local branch.feature.remote mine;;\n  esac;;\n\
             esac\nexec \"$real\" \"$@\"\n",
            global = global.display(),
            real = git.exe.display(),
            home = home.display()
        );
        crate::test_programs::write_program(&exe, body, 0o700);
        git.exe = exe;
        Some((home, d, wt, git))
    }

    /// What `home/upstream.sh` does for [`upstream_stand_in`]: each line is run with the real git in the lane's folder, then git's
    /// last words, and it ends as git does when it could not write a setting.
    #[cfg(unix)]
    fn stand_in_upstream(home: &Path, lines: &[&str]) {
        let run: String = lines.iter().map(|l| format!("\"$real\" -C \"$2\" {l}\n")).collect();
        fs::write(home.join("upstream.sh"), format!("{run}echo '{UNWRITTEN}' >&2\nexit 1\n")).unwrap();
    }

    /// The branch's upstream settings in the repository's own config, as `config --get-regexp` lists them.
    #[cfg(unix)]
    fn feature_settings(d: &Path) -> String {
        sh(d, &["config", "--local", "--get-regexp", r"^branch\.feature\."])
    }

    /// Item 235 (CodeRabbit on #280): git writes a branch's upstream settings one at a time, removing `merge` before it writes it
    /// again, and stops at one whose lock another git holds, keeping those it wrote. A failed [`follow`] puts back each of the
    /// try's own as it was: what the try wrote goes, a value the branch's name had before comes back once the try's is gone (an
    /// `--add` that fails then leaves none, and the answer says so), a `merge` the try took away comes back, and nothing of the
    /// global config is written into the repository's. One whose settings cannot be read first is not tried.
    #[cfg(unix)]
    #[test]
    fn an_upstream_git_set_only_in_part_is_put_back_as_it_was() {
        let Some((home, d, wt, git)) = upstream_stand_in("part-upstream") else { return };
        let failed = Err(UNWRITTEN.to_string());
        stand_in_upstream(&home, &["config --local branch.feature.remote origin", "config --local branch.feature.merge refs/heads/feature"]);
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), failed);
        sh_stopped(&d, &["config", "--local", "--get-regexp", r"^branch\.feature\."]);
        // a value the name had before the try, as an earlier branch of it would leave
        sh(&d, &["config", "--local", "branch.feature.remote", "upstream"]);
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), failed);
        assert_eq!(feature_settings(&d), "branch.feature.remote upstream");
        fs::write(home.join("noadd"), "").unwrap();
        assert_eq!(
            follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT),
            Err(format!("{UNWRITTEN} (git could not put back all of the branch's upstream settings)"))
        );
        sh_stopped(&d, &["config", "--local", "--get-regexp", r"^branch\.feature\."]);
        fs::remove_file(home.join("noadd")).unwrap();
        sh(&d, &["config", "--local", "branch.feature.remote", "upstream"]);
        // a `merge` with two values, which git keeps for a branch that follows two (`--track=inherit` from one that does)
        sh(&d, &["config", "--local", "branch.feature.merge", "refs/heads/old"]);
        sh(&d, &["config", "--local", "--add", "branch.feature.merge", "refs/heads/older"]);
        stand_in_upstream(&home, &["config --local branch.feature.remote origin", "config --local --unset-all branch.feature.merge"]);
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), failed);
        let as_before = "branch.feature.remote upstream\nbranch.feature.merge refs/heads/old\nbranch.feature.merge refs/heads/older";
        assert_eq!(feature_settings(&d), as_before);
        fs::write(home.join("unreadable"), "").unwrap();
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), Err("git could not read the lane's branch settings".to_string()));
        assert_eq!(feature_settings(&d), as_before);
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a failed [`follow`] leaves a setting that another git changed: before the put-back's look
    /// (one that does not hold just what the try writes, a second value beside the try's included), or after it, as git removes
    /// the try's value only while the setting still holds it, and then gives nothing back over the other's. It puts back the
    /// try's own when git was stopped at its time limit too, and says so when it could not put them all back, which then stay
    /// as the try left them.
    #[cfg(unix)]
    #[test]
    fn a_failed_upstream_leaves_another_writers_settings_and_says_what_it_could_not_put_back() {
        let Some((home, d, wt, git)) = upstream_stand_in("other-upstream") else { return };
        // another git set the branch's remote just after the look, and held the config's lock as the try began
        stand_in_upstream(&home, &["config --local branch.feature.remote mine"]);
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), Err(UNWRITTEN.to_string()));
        assert_eq!(feature_settings(&d), "branch.feature.remote mine");
        sh(&d, &["config", "--local", "--unset-all", "branch.feature.remote"]);
        // or added one beside the try's
        stand_in_upstream(&home, &["config --local branch.feature.remote origin", "config --local --add branch.feature.remote mine"]);
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), Err(UNWRITTEN.to_string()));
        assert_eq!(feature_settings(&d), "branch.feature.remote origin\nbranch.feature.remote mine");
        sh(&d, &["config", "--local", "--unset-all", "branch.feature.remote"]);
        // or set it after the put-back's look, just before its write, where the branch's name had a value before the try:
        // the other's stays, and the value before is not given back beside it
        sh(&d, &["config", "--local", "branch.feature.remote", "upstream"]);
        stand_in_upstream(&home, &["config --local branch.feature.remote origin", "config --local branch.feature.merge refs/heads/feature"]);
        fs::write(home.join("meanwhile"), "").unwrap();
        assert_eq!(follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT), Err(UNWRITTEN.to_string()));
        assert_eq!(feature_settings(&d), "branch.feature.remote mine");
        fs::remove_file(home.join("meanwhile")).unwrap();
        sh(&d, &["config", "--local", "--unset-all", "branch.feature.remote"]);
        // git stopped at the time limit after it wrote two of them
        let two = ["config --local branch.feature.remote origin", "config --local branch.feature.merge refs/heads/feature"];
        stand_in_upstream(&home, &two);
        let script = fs::read_to_string(home.join("upstream.sh")).unwrap().replace(&format!("echo '{UNWRITTEN}' >&2\nexit 1\n"), "exec sleep 30\n");
        fs::write(home.join("upstream.sh"), script).unwrap();
        let e = follow(&git, &wt, "feature", UPSTREAM, Duration::from_secs(1)).unwrap_err();
        assert!(e.contains("did not answer within 1 seconds"), "{e}");
        sh_stopped(&d, &["config", "--local", "--get-regexp", r"^branch\.feature\."]);
        // git wrote two of them, and none can be written back
        stand_in_upstream(&home, &two);
        fs::write(home.join("nowrite"), "").unwrap();
        assert_eq!(
            follow(&git, &wt, "feature", UPSTREAM, tasks::TIMEOUT),
            Err(format!("{UNWRITTEN} (git could not put back all of the branch's upstream settings)"))
        );
        assert_eq!(feature_settings(&d), "branch.feature.remote origin\nbranch.feature.merge refs/heads/feature");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235: what `--set-upstream-to` writes is read from the lane's remote branch, whose own name is the lane's branch's, so
    /// a remote's name may have a slash in it; any other upstream names nothing, and no setting is then the try's but a
    /// `merge` git took away ([`put_back_upstream`]).
    #[test]
    fn what_a_lanes_upstream_writes_is_read_from_its_remote_branch() {
        assert_eq!(
            upstream_written("feature", "refs/remotes/origin/feature"),
            Some(["origin".to_string(), "refs/heads/feature".to_string(), "true".to_string()])
        );
        assert_eq!(
            upstream_written("team/x", "refs/remotes/my/remote/team/x"),
            Some(["my/remote".to_string(), "refs/heads/team/x".to_string(), "true".to_string()])
        );
        for other in ["refs/remotes/origin/featured", "refs/remotes/feature", "refs/heads/feature", "refs/remotes//feature"] {
            assert_eq!(upstream_written("feature", other), None, "{other}");
        }
    }

    /// Item 235 (CodeRabbit on #280): the pattern a put-back gives git ([`only`]) matches its value alone, each character as
    /// itself, as git itself reads it: a value with every character a pattern gives a meaning is found by it, and a value that
    /// differs only where such a character stands, or holds it with more around it, is not.
    #[test]
    fn a_put_backs_pattern_matches_its_value_alone() {
        let value = r"refs/heads/a.b+c(d)[e]{f}|g^h$i*j?k\l";
        assert_eq!(only("origin"), "^origin$");
        assert_eq!(only(value), r"^refs/heads/a\.b\+c\(d\)\[e\]\{f\}\|g\^h\$i\*j\?k\\l$");
        let Some((home, d)) = repo("only-pattern") else { return };
        let near = value.replacen('.', "x", 1);
        let around = format!("x{value}x");
        for v in [value, near.as_str(), around.as_str()] {
            sh(&d, &["config", "--local", "--add", "branch.x.merge", v]);
        }
        assert_eq!(sh(&d, &["config", "--local", "--get-all", "branch.x.merge", &only(value)]), value);
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a lane on a remote branch whose upstream cannot be set once git has made it (here the
    /// remote branch's ref is gone by then) goes as one whose checkout failed: its folder, branch and record are taken back,
    /// no upstream is left, and the answer is git's own line, not the advice git adds after it.
    #[test]
    fn a_remote_branchs_lane_whose_upstream_cannot_be_set_is_taken_back() {
        let Some((home, d)) = repo("no-upstream") else { return };
        with_origin(&home, &d);
        sh(&d, &["push", "-q", "origin", "main:feature"]);
        let start = Start { source: Some(crate::lane_source::Source::Branch { branch: "feature".into(), remote: "origin".into() }), ..Start::default() };
        let dd = d.clone();
        between::set(Some(Box::new(move |step, _| {
            if step == "added" {
                sh(&dd, &["update-ref", "-d", "refs/remotes/origin/feature"]);
            }
        })));
        let got = make_with(&home, &d, &names(&["kit/remote"]), &start);
        between::set(None);
        let e = got.map(|m| m.branch).unwrap_err();
        assert!(e.contains("refs/remotes/origin/feature"), "{e}");
        assert_eq!(sh(&d, &["branch", "--list", "feature"]), "");
        sh_stopped(&d, &["config", "--get-regexp", r"^branch\.feature\."]);
        assert!(!home.join(".manut/lanes/web-app/remote").exists(), "the lane's folder stayed");
        assert!(records(&home).is_empty(), "the lane's record stayed");
        assert_eq!(sh(&d, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1);
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235: another repository, `home/elsewhere/shop`, cloned from `d` so it holds the same commits (git can make a lane
    /// from it at the commit a lane of `d` starts from), whose own config runs a smudge filter on every `.txt`: the marker it
    /// returns is written when any of its files is checked out.
    #[cfg(unix)]
    fn another_repository(home: &Path, d: &Path) -> (PathBuf, PathBuf) {
        let other = home.join("elsewhere").join("shop");
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        sh(home, &["clone", "-q", "--", &d.to_string_lossy(), &other.to_string_lossy()]);
        let (script, marker) = spy(home, "smudge", false);
        sh(&other, &["config", "filter.spy.smudge", &script]);
        fs::create_dir_all(other.join(".git/info")).unwrap();
        fs::write(other.join(".git/info/attributes"), "*.txt filter=spy\n").unwrap();
        (other, marker)
    }

    /// The folder `at` moved aside to `aside` and a link to `to` put in its place, as another process could at any moment.
    #[cfg(unix)]
    fn swap_in(at: &Path, aside: &Path, to: &Path) {
        fs::rename(at, aside).unwrap();
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    #[cfg(unix)]
    fn swap_back(at: &Path, aside: &Path) {
        fs::remove_file(at).unwrap();
        fs::rename(aside, at).unwrap();
    }

    /// Item 235 (issue #215): a workflow's project folder swapped for a link to another repository after its run checked it, in
    /// the moment before git makes the lane's folder, so git makes that folder in the other repository. The project is checked
    /// again once the folder is there and before anything is checked out into it: the lane is refused, none of the other
    /// repository's files is written (its filter never runs), and the folder, its branch and its record are taken back from the
    /// repository git made them in. The same when the link was swapped back already by then, which only the git folder the
    /// lane's folder names shows; and whether the link came just after git looked at the top folder, so the lane's record names
    /// the other repository too and only the project's own read tells, or once the record was written. With nothing swapped,
    /// the lane is made from the project as before, its files checked out.
    #[cfg(unix)]
    #[test]
    fn a_workflows_lane_whose_project_is_swapped_for_a_link_as_git_makes_it_is_refused_and_taken_back() {
        let Some((home, d)) = repo("swapped") else { return };
        let (other, marker) = another_repository(&home, &d);
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        for (moment, back) in [("topped", false), ("topped", true), ("claimed", false), ("claimed", true)] {
            let (dd, aa, oo) = (d.clone(), aside.clone(), other.clone());
            between::set(Some(Box::new(move |step, _| match step {
                s if s == moment => swap_in(&dd, &aa, &oo),
                "added" if back => swap_back(&dd, &aa),
                _ => {}
            })));
            let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
            between::set(None);
            if !back {
                swap_back(&d, &aside);
            }
            assert_eq!(got, Err(SWAPPED.to_string()), "{moment}, swapped back: {back}");
            assert!(!marker.exists(), "{moment}, swapped back: {back}: a file of the other repository was checked out");
            assert!(!home.join(".manut/lanes/web-app/nightly").exists(), "{moment}, swapped back: {back}: the folder stayed");
            assert!(!home.join(".manut/lanes/web-app/nightly.json").exists(), "{moment}, swapped back: {back}: the record stayed");
            for repo in [&d, &other] {
                assert_eq!(sh(repo, &["branch", "--list", "kit/*"]), "", "{moment}, swapped back: {back}: a branch stayed in {repo:?}");
                assert_eq!(sh(repo, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1, "{moment}, swapped back: {back}");
            }
        }
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &start).unwrap();
        let wt = Path::new(&made.worktree);
        assert_eq!(made.branch, "kit/nightly");
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "one\n");
        assert_eq!(fs::read_to_string(wt.join("apps/web/b.txt")).unwrap(), "two\n");
        assert_eq!(sh(wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        assert_eq!(Path::new(&sh(wt, &["rev-parse", "--git-common-dir"])).canonicalize().unwrap(), d.join(".git"));
        assert!(!marker.exists());
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): the lane's folder git made in the other repository cannot be taken back (it is locked
    /// there, as `git worktree lock` leaves a folder, so `git worktree remove --force` refuses it), and the link is gone again
    /// by then. The folder stays with its record, which names the repository git made it in rather than the project's: that
    /// repository lists the lane, and once nothing holds it the lane is removed from there with its branch, while the project,
    /// whose lane it is not, does not list it. Nothing of the other repository is checked out meanwhile.
    #[cfg(unix)]
    #[test]
    fn a_swapped_workflows_lane_that_cannot_be_taken_back_is_recorded_in_the_repository_git_made_it_in() {
        let Some((home, d)) = repo("swapped-stays") else { return };
        let (other, marker) = another_repository(&home, &d);
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let (dd, aa, oo) = (d.clone(), aside.clone(), other.clone());
        between::set(Some(Box::new(move |step, wt| match step {
            "claimed" => swap_in(&dd, &aa, &oo),
            "added" => {
                swap_back(&dd, &aa);
                sh(&oo, &["worktree", "lock", &wt.to_string_lossy()]);
            }
            _ => {}
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        between::set(None);
        assert_eq!(got, Err(SWAPPED.to_string()));
        assert!(!marker.exists(), "a file of the other repository was checked out");
        let wt = home.join(".manut/lanes/web-app/nightly");
        let wt_s = wt.to_string_lossy().into_owned();
        let rec = read_record(&home.join(".manut/lanes/web-app/nightly.json")).expect("the record stayed with the folder");
        assert_eq!(Path::new(&rec.repo), other.join(".git").canonicalize().unwrap());
        assert_eq!(rec.project, d.to_string_lossy());
        assert_eq!(list(&home, &other).unwrap().into_iter().map(|k| k.worktree).collect::<Vec<_>>(), [wt_s.clone()]);
        assert!(list(&home, &d).unwrap().is_empty(), "the project lists a lane that is not its own");
        // the person sees what is there (its files, none checked out, read as deleted) and removes it, its branch too
        sh(&other, &["worktree", "unlock", &wt_s]);
        let seen = remove(&home, &wt_s, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(!seen.removed && seen.changed.is_some_and(|n| n > 0), "{seen:?}");
        let removed = remove(&home, &wt_s, &RemoveAsk { changed: seen.changed.unwrap(), branch: true, ahead: seen.ahead }).unwrap();
        assert!(removed.removed && removed.deleted, "{removed:?}");
        assert!(!wt.exists());
        for repo in [&d, &other] {
            assert_eq!(sh(repo, &["branch", "--list", "kit/*"]), "", "{repo:?}");
            assert_eq!(sh(repo, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1, "{repo:?}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): the lane's folder git made in the other repository is taken back, but its branch is not,
    /// since git cannot lock it (the `.lock` file a git process writing that branch holds). The record stays, naming the
    /// repository git made the lane in: that repository lists the lane with its folder gone, the project does not. Removing
    /// it while the branch is still held keeps the record too, for another try, and once nothing holds the branch, removing the
    /// lane deletes it. A record gone while its branch stays would leave the branch where no list shows it.
    #[cfg(unix)]
    #[test]
    fn a_swapped_workflows_lane_whose_branch_git_will_not_delete_keeps_its_record_in_the_repository_git_made_it_in() {
        let Some((home, d)) = repo("swapped-branch") else { return };
        let (other, marker) = another_repository(&home, &d);
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let lock = other.join(".git/refs/heads/kit/nightly.lock");
        let (dd, aa, oo, ll) = (d.clone(), aside.clone(), other.clone(), lock.clone());
        between::set(Some(Box::new(move |step, _| match step {
            "claimed" => swap_in(&dd, &aa, &oo),
            "added" => {
                swap_back(&dd, &aa);
                // a loose ref, as the lock below is a files backend's (a check every git answers, 2.45's `--show-ref-format` not)
                assert!(oo.join(".git/refs/heads/kit/nightly").is_file(), "the branch is no loose ref");
                fs::write(&ll, "").unwrap();
            }
            _ => {}
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        between::set(None);
        assert_eq!(got, Err(SWAPPED.to_string()));
        assert!(!marker.exists(), "a file of the other repository was checked out");
        let wt = home.join(".manut/lanes/web-app/nightly");
        let wt_s = wt.to_string_lossy().into_owned();
        assert!(!wt.exists(), "the folder stayed");
        assert_eq!(sh(&other, &["branch", "--list", "--format=%(refname:short)", "kit/*"]), "kit/nightly", "git deleted a branch it could not lock");
        let rec = read_record(&home.join(".manut/lanes/web-app/nightly.json")).expect("the record went while the branch stayed");
        assert_eq!(Path::new(&rec.repo), other.join(".git").canonicalize().unwrap());
        assert_eq!(rec.project, d.to_string_lossy());
        let listed = list(&home, &other).unwrap();
        assert_eq!(listed.iter().map(|k| (k.worktree.as_str(), k.exists)).collect::<Vec<_>>(), [(wt_s.as_str(), false)]);
        assert!(list(&home, &d).unwrap().is_empty(), "the project lists a lane that is not its own");
        // removed while the branch is still held: git will not delete it, so the record stays and the lane is still listed
        let held = remove(&home, &wt_s, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(held.removed && !held.deleted && held.error.is_some(), "{held:?}");
        assert!(home.join(".manut/lanes/web-app/nightly.json").exists(), "the record went while its branch stayed");
        assert_eq!(list(&home, &other).unwrap().len(), 1, "the lane is no longer listed for another try");
        // once the other git process is done with the branch, the person removes the lane, its branch too
        fs::remove_file(&lock).unwrap();
        let removed = remove(&home, &wt_s, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(removed.removed && removed.deleted, "{removed:?}");
        assert!(!home.join(".manut/lanes/web-app/nightly.json").exists(), "the record stayed");
        for repo in [&d, &other] {
            assert_eq!(sh(repo, &["branch", "--list", "kit/*"]), "", "{repo:?}");
            assert_eq!(sh(repo, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1, "{repo:?}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a lane whose folder and branch were both taken away outside the app is cleared when the
    /// person removes it with its branch. git's `branch -D` fails there too, but for a branch that is gone, so the record goes:
    /// only a branch git says is still there keeps it, or the lane could never leave the list.
    #[test]
    fn removing_a_lane_whose_folder_and_branch_are_gone_already_clears_its_record() {
        let Some((home, d)) = repo("gone-already") else { return };
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &Start::default()).unwrap();
        sh(&d, &["worktree", "remove", "--force", &made.worktree]);
        sh(&d, &["branch", "-D", "kit/nightly"]);
        let got = remove(&home, &made.worktree, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(got.removed && !got.deleted && got.error.is_some(), "{got:?}");
        assert!(!home.join(".manut/lanes/web-app/nightly.json").exists(), "the record stayed for a branch that is gone");
        assert!(list(&home, &d).unwrap().is_empty());
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a lane whose folder is gone is removed with its branch while git can say nothing about
    /// the repository (its config is broken, so every git command there fails). The branch may well be there, so the record
    /// stays and the lane with it, for another try; once git can answer again, removing it deletes the branch and the record.
    #[test]
    fn removing_a_lane_keeps_its_record_while_git_cannot_say_whether_its_branch_is_gone() {
        let Some((home, d)) = repo("cannot-say") else { return };
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &Start::default()).unwrap();
        sh(&d, &["worktree", "remove", "--force", &made.worktree]);
        let config = d.join(".git/config");
        let good = fs::read_to_string(&config).unwrap();
        fs::write(&config, format!("{good}[core\n")).unwrap();
        let got = remove(&home, &made.worktree, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(got.removed && !got.deleted && got.error.is_some(), "{got:?}");
        assert!(home.join(".manut/lanes/web-app/nightly.json").exists(), "the record went while git could not say");
        fs::write(&config, good).unwrap();
        let again = remove(&home, &made.worktree, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(again.removed && again.deleted, "{again:?}");
        assert!(!home.join(".manut/lanes/web-app/nightly.json").exists(), "the record stayed");
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a lane whose folder is gone is removed with its branch while the branch's loose ref holds
    /// no commit, as a ref git cannot read would. `branch -D` and `rev-parse --verify --quiet` both answer as if the branch
    /// were missing, but its ref is still there, so the record stays and the lane with it; taking the branch back counts it
    /// as left too. Once the ref is mended, removing the lane deletes the branch and the record.
    #[test]
    fn removing_a_lane_keeps_its_record_while_git_cannot_say_whether_its_broken_branch_ref_is_gone() {
        let Some((home, d)) = repo("broken-ref") else { return };
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &Start::default()).unwrap();
        sh(&d, &["worktree", "remove", "--force", &made.worktree]);
        let at = sh(&d, &["rev-parse", "refs/heads/kit/nightly"]);
        let loose = d.join(".git/refs/heads/kit/nightly");
        assert!(loose.is_file(), "the branch's ref is not a loose file");
        fs::write(&loose, "not a commit\n").unwrap();
        assert!(!take_back_branch(&Git::new(&home).unwrap(), &d, "kit/nightly", &at), "a ref git cannot read counted as gone");
        let got = remove(&home, &made.worktree, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(got.removed && !got.deleted && got.error.is_some(), "{got:?}");
        assert!(home.join(".manut/lanes/web-app/nightly.json").exists(), "the record went while the ref was still there");
        fs::write(&loose, format!("{at}\n")).unwrap();
        let again = remove(&home, &made.worktree, &RemoveAsk { branch: true, ..RemoveAsk::default() }).unwrap();
        assert!(again.removed && again.deleted, "{again:?}");
        assert!(!home.join(".manut/lanes/web-app/nightly.json").exists(), "the record stayed");
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a branch with the lane's name appears in the project just before the shell looks whether
    /// that branch was there before git runs (as another git process could make one), and the project's path leads to another
    /// repository just after that look, so git makes the lane and its branch there; the path leads back before the last look,
    /// so the lane is refused. The branch git made in the other repository is taken back with the folder all the same
    /// (`worktree add -b` makes only a branch that is not there), and the project's own branch of that name is not touched.
    #[cfg(unix)]
    #[test]
    fn a_swapped_workflows_lane_takes_back_its_branch_though_a_branch_of_its_name_was_seen_in_the_project_just_before() {
        let Some((home, d)) = repo("swapped-name") else { return };
        let (other, marker) = another_repository(&home, &d);
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let (dd, aa, oo) = (d.clone(), aside.clone(), other.clone());
        between::set(Some(Box::new(move |step, _| match step {
            "claimed" => {
                sh(&dd, &["branch", "kit/nightly"]);
            }
            "branch-read" => swap_in(&dd, &aa, &oo),
            "added" => swap_back(&dd, &aa),
            _ => {}
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        between::set(None);
        assert_eq!(got, Err(SWAPPED.to_string()));
        assert!(!marker.exists(), "a file of the other repository was checked out");
        assert!(!home.join(".manut/lanes/web-app/nightly").exists() && !home.join(".manut/lanes/web-app/nightly.json").exists());
        assert_eq!(sh(&other, &["branch", "--list", "kit/*"]), "", "the branch git made in the other repository stayed");
        assert_eq!(sh(&d, &["branch", "--list", "--format=%(refname:short)", "kit/*"]), "kit/nightly", "the project's own branch was touched");
        for repo in [&d, &other] {
            assert_eq!(sh(repo, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1, "{repo:?}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): the link is swapped back as git finishes, so the project is its own folder again, and in
    /// again just before its git folder is read, so a read of the git folder by the path alone would find the repository the
    /// lane was really made in and pass it. The link was there from just after git looked at the top folder, so the lane's
    /// record names that repository too. The git folder is read by one git process that must name the project as its top
    /// folder, so the link is seen there: the lane is refused and taken back, and none of the other repository's files is
    /// checked out. The same when the link leads to a linked worktree of that repository, whose git folder git names as a
    /// whole real path, which the top folder alone tells from the project's.
    #[cfg(unix)]
    #[test]
    fn a_workflows_lane_is_refused_when_its_project_is_swapped_back_and_in_again_before_its_git_folder_is_read() {
        let Some((home, d)) = repo("swapped-between") else { return };
        let (other, marker) = another_repository(&home, &d);
        // with nothing checked out, so its filter has not run
        let linked = home.join("elsewhere").join("shop-linked");
        sh(&other, &["worktree", "add", "-q", "--no-checkout", "--detach", &linked.to_string_lossy()]);
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let worktrees = |repo: &Path| sh(repo, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count();
        let before = [worktrees(&d), worktrees(&other)];
        for to in [&other, &linked] {
            let (dd, aa, oo) = (d.clone(), aside.clone(), to.clone());
            between::set(Some(Box::new(move |step, _| match step {
                "topped" | "rechecked" => swap_in(&dd, &aa, &oo),
                "added" => swap_back(&dd, &aa),
                _ => {}
            })));
            let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
            between::set(None);
            swap_back(&d, &aside);
            assert_eq!(got, Err(SWAPPED.to_string()), "a link to {to:?}");
            assert!(!marker.exists(), "a link to {to:?}: a file of the other repository was checked out");
            assert!(!home.join(".manut/lanes/web-app/nightly").exists() && !home.join(".manut/lanes/web-app/nightly.json").exists(), "{to:?}");
            for repo in [&d, &other] {
                assert_eq!(sh(repo, &["branch", "--list", "kit/*"]), "", "a link to {to:?}: {repo:?}");
            }
            assert_eq!([worktrees(&d), worktrees(&other)], before, "a link to {to:?}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): the project's path leads, only while git makes the lane, to another worktree of the same
    /// repository, one with sparse folders. git copies the sparse folders of the worktree it runs in into the new lane, and
    /// every look after git passes: the lane is the project's repository's, and the path leads to the project again by then. A
    /// lane with no sparse folders of its own still holds the whole committed tree. The project is a linked worktree here, so
    /// moving it aside leaves the repository's git folder, which the sparse worktree names, where it is.
    #[cfg(unix)]
    #[test]
    fn a_workflows_lane_holds_the_whole_tree_though_git_made_it_in_a_sparse_worktree_of_its_repository() {
        let Some((home, d)) = repo("swapped-sparse") else { return };
        let project = home.join("code").join("web-app-wt");
        sh(&d, &["worktree", "add", "-q", "-b", "wt", &project.to_string_lossy()]);
        let sparse = home.join("code").join("web-app-sparse");
        sh(&d, &["worktree", "add", "-q", "--detach", &sparse.to_string_lossy()]);
        // the files at the top are in every cone; `apps/web/b.txt` is outside this one
        sh(&sparse, &["sparse-checkout", "set", "--cone", "docs"]);
        assert!(!sparse.join("apps/web/b.txt").exists(), "the other worktree is not sparse");
        let aside = home.join("code").join("web-app-wt-aside");
        let start = Start { checked: project.to_string_lossy().into_owned(), ..Start::default() };
        let (pp, aa, ss) = (project.clone(), aside.clone(), sparse.clone());
        between::set(Some(Box::new(move |step, _| match step {
            "branch-read" => swap_in(&pp, &aa, &ss),
            "added" => swap_back(&pp, &aa),
            _ => {}
        })));
        let made = make_with(&home, &project, &names(&["kit/nightly"]), &start);
        between::set(None);
        let wt = PathBuf::from(made.unwrap().worktree);
        assert_eq!(Path::new(&sh(&wt, &["rev-parse", "--git-common-dir"])).canonicalize().unwrap(), d.join(".git"));
        assert_eq!(fs::read_to_string(wt.join("apps/web/b.txt")).unwrap(), "two\n", "the lane holds part of the tree");
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "one\n");
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (the lead's review of #280): only a workflow's lane drops the sparse folders git copied. A lane made from a
    /// sparse main checkout keeps them, whether git checks it out itself (a person's own lane) or the app does once it is
    /// made (one made with nobody there that is not a workflow's): its sparse file stays, and a file outside the cone is not
    /// written. A workflow's lane from that same checkout holds the whole tree.
    #[test]
    fn only_a_workflows_lane_drops_the_sparse_folders_git_copied_from_a_sparse_checkout() {
        let Some((home, d)) = repo("sparse-main") else { return };
        sh(&d, &["sparse-checkout", "set", "--cone", "docs"]);
        assert!(!d.join("apps/web/b.txt").exists(), "the main checkout is not sparse");
        let unattended = Start { unattended: true, ..Start::default() };
        let workflow = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        for (what, start, name, keeps) in
            [("a person's lane", Start::default(), "kit/own", true), ("a lane with nobody there", unattended, "kit/quiet", true), ("a workflow's lane", workflow, "kit/nightly", false)]
        {
            let wt = PathBuf::from(make_with(&home, &d, &names(&[name]), &start).unwrap_or_else(|e| panic!("{}", not_made(what, &e))).worktree);
            let sparse_file = PathBuf::from(sh(&wt, &["rev-parse", "--path-format=absolute", "--git-path", "info/sparse-checkout"]));
            assert_eq!(sparse_file.exists(), keeps, "{what}: its sparse folders");
            assert_eq!(wt.join("apps/web/b.txt").exists(), !keeps, "{what}: a file outside the cone");
            assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "one\n", "{what}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a project whose `.git` is a link to a git folder kept elsewhere gets its workflow's lane,
    /// as one whose `.git` is a file naming such a folder does: git names that folder by where the link leads, in the same
    /// answer as the top folder, and so does the lane's own folder.
    #[cfg(unix)]
    #[test]
    fn a_workflows_lane_is_made_for_a_project_whose_git_folder_is_a_link_to_one_kept_elsewhere() {
        let Some((home, d)) = repo("git-link") else { return };
        let kept = home.join("kept").join("web-app.git");
        fs::create_dir_all(kept.parent().unwrap()).unwrap();
        fs::rename(d.join(".git"), &kept).unwrap();
        std::os::unix::fs::symlink(&kept, d.join(".git")).unwrap();
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let made = make_with(&home, &d, &names(&["kit/nightly"]), &start).unwrap();
        let wt = PathBuf::from(made.worktree);
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "one\n");
        assert_eq!(Path::new(&sh(&wt, &["rev-parse", "--git-common-dir"])).canonicalize().unwrap(), kept.canonicalize().unwrap());
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235: the project's path leads to another repository only while the repository the lane's record names is read, just
    /// after git looked at the top folder, and back before git makes the lane. So git makes the lane in the project, from its
    /// own files, but the record names the other repository: the project would not list the lane, and its removal would be
    /// refused (`not_a_lane`). The lane is refused, and its folder, branch and record are taken back from the project, where
    /// git made them; nothing stays in either repository.
    #[cfg(unix)]
    #[test]
    fn a_workflows_lane_is_refused_when_its_record_names_another_repository_than_the_one_git_made_it_in() {
        let Some((home, d)) = repo("swapped-record") else { return };
        let (other, marker) = another_repository(&home, &d);
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let rec_path = home.join(".manut/lanes/web-app/nightly.json");
        let seen = std::rc::Rc::new(std::cell::RefCell::new(None::<PathBuf>));
        let (dd, aa, oo, rr, s) = (d.clone(), aside.clone(), other.clone(), rec_path.clone(), seen.clone());
        between::set(Some(Box::new(move |step, _| match step {
            "topped" => swap_in(&dd, &aa, &oo),
            "claimed" => {
                swap_back(&dd, &aa);
                *s.borrow_mut() = read_record(&rr).map(|r| PathBuf::from(r.repo));
            }
            _ => {}
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        between::set(None);
        assert_eq!(seen.borrow().as_deref(), Some(other.join(".git").canonicalize().unwrap().as_path()), "the record named the project's repository");
        assert_eq!(got, Err(SWAPPED.to_string()));
        assert!(!marker.exists(), "a file of the other repository was checked out");
        assert!(!home.join(".manut/lanes/web-app/nightly").exists() && !rec_path.exists());
        for repo in [&d, &other] {
            assert_eq!(sh(repo, &["branch", "--list", "kit/*"]), "", "{repo:?}");
            assert_eq!(sh(repo, &["worktree", "list", "--porcelain"]).lines().filter(|l| l.starts_with("worktree ")).count(), 1, "{repo:?}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): on Windows `canonicalize` writes a path with a verbatim prefix, a drive's or a network
    /// share's, which git does not write, so a workflow lane's git folder is compared without it; a local project whose git
    /// folder is on a share is not refused for the prefix alone. Any other text is left as it is. The text is plain, so this
    /// runs on every system, though only Windows takes the prefix off.
    #[test]
    fn a_lanes_git_folder_is_compared_without_windows_verbatim_prefix_on_a_drive_and_on_a_share() {
        assert_eq!(without_verbatim(r"\\?\C:\Users\me\shop\.git").as_deref(), Some(r"C:\Users\me\shop\.git"));
        assert_eq!(without_verbatim(r"\\?\UNC\server\share\shop.git").as_deref(), Some(r"\\server\share\shop.git"));
        for other in [r"C:\Users\me\shop\.git", r"\\server\share\shop.git", r"\\?\Volume{0b1e}\shop\.git", r"\\?\", "/home/me/shop/.git", ""] {
            assert_eq!(without_verbatim(other), None, "{other}");
        }
        // elsewhere a backslash is part of a name, so nothing is taken off
        #[cfg(not(windows))]
        for p in ["/home/me/shop/.git", r"\\?\C:\Users\me\shop\.git"] {
            assert_eq!(as_git_writes(PathBuf::from(p)), PathBuf::from(p));
        }
    }

    /// Item 235 (CodeRabbit on #280): another process makes a worktree in a lane's place, on the lane's branch, with work of its
    /// own, in the moment between the claim and git: of another repository (git then refuses the folder as already there), or
    /// of the project's own (git refuses the branch). git's refusal shows the folder is not this call's, so it is neither taken
    /// as the lane, a person's or a workflow's, nor taken back as a refused workflow lane's, which would remove it by force with
    /// its work. The branch git made in the project for the lane goes again; the other process's stays.
    #[cfg(unix)]
    #[test]
    fn a_worktree_git_found_in_a_lanes_place_on_its_branch_is_neither_the_lane_nor_removed() {
        let Some((home, d)) = repo("found-there") else { return };
        let (other, marker) = another_repository(&home, &d);
        let wt = home.join(".manut/lanes/web-app/nightly");
        let workflow = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let person = Start::default();
        for (theirs, start) in [(&other, &workflow), (&other, &person), (&d, &workflow), (&d, &person)] {
            let (tt, ww) = (theirs.clone(), wt.clone());
            between::set(Some(Box::new(move |step, _| {
                if step == "claimed" {
                    // nothing checked out, so the other repository's filter does not run; the file is that process's work
                    sh(&tt, &["worktree", "add", "-q", "--no-checkout", "-b", "kit/nightly", &ww.to_string_lossy()]);
                    fs::write(ww.join("theirs.txt"), "theirs\n").unwrap();
                }
            })));
            let got = make_with(&home, &d, &names(&["kit/nightly"]), start);
            between::set(None);
            let what = format!("{theirs:?}, workflow: {}", !start.checked.is_empty());
            assert_eq!(got, Err("taken".to_string()), "{what}");
            assert_eq!(fs::read_to_string(wt.join("theirs.txt")).unwrap(), "theirs\n", "{what}: their work went");
            assert_eq!(sh(theirs, &["branch", "--list", "--format=%(refname:short)", "kit/*"]), "kit/nightly", "{what}");
            assert!(!home.join(".manut/lanes/web-app/nightly.json").exists(), "{what}: the record stayed");
            if theirs == &other {
                assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "", "{what}: the branch git made in the project stayed");
            }
            sh(theirs, &["worktree", "remove", "--force", &wt.to_string_lossy()]);
            sh(theirs, &["branch", "-D", "kit/nightly"]);
        }
        assert!(!marker.exists(), "a file of the other repository was checked out");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): git's refusal of a lane's folder is read from git's own words, never from the line the app
    /// shows, which is cut at 200 characters. Under a person's own lanes folder deep enough for the cut to take "already exists"
    /// away, a worktree of the project's own, on another branch, that appears in the lane's place before git runs keeps its
    /// work: it was taken back by force as a folder git could not finish making. The branch git made for the lane goes again.
    #[test]
    fn a_worktree_in_a_lanes_place_is_never_removed_though_the_line_shown_for_gits_refusal_is_cut() {
        let Some((home, d)) = repo("found-deep") else { return };
        let root = home.join("work").join("x".repeat(160)).join("lanes");
        let start = Start { root: root.to_string_lossy().into(), ..Start::default() };
        let dd = d.clone();
        between::set(Some(Box::new(move |step, wt| {
            if step == "claimed" {
                sh(&dd, &["worktree", "add", "-q", "--no-checkout", "-b", "theirs", &wt.to_string_lossy()]);
                fs::write(wt.join("theirs.txt"), "theirs\n").unwrap();
            }
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        between::set(None);
        let wt = root.canonicalize().unwrap().join("web-app/nightly");
        assert!(format!("fatal: '{}' already exists", wt.display()).len() > 200, "the folder is not deep enough for the cut");
        assert_eq!(got, Err("taken".to_string()));
        assert_eq!(fs::read_to_string(wt.join("theirs.txt")).unwrap(), "theirs\n", "their work went");
        assert_eq!(git_branch::branch(&wt), "theirs");
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "", "the branch git made for the lane stayed");
        assert!(!lanes_dir(&home).join("web-app/nightly.json").exists(), "the record stayed");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): git fails for another reason before it looks at the lane's folder (another git process
    /// holds the lock of the lane's branch), and in that moment another process has put a worktree in the lane's place. git
    /// gives no sign of which folder it made but its command ending well, so after it failed a folder there is never taken
    /// back by force: a worktree of the project's own on another branch stays with its work, and so does one of another
    /// repository on the lane's branch, which a workflow's lane then finds is not its project's. Nor is anything written in
    /// such a folder: a worktree of the project's own on the lane's branch, put there just after git failed, keeps the change
    /// to its file, which a workflow lane's checkout (a `reset --hard`) would write over. The record stays with each, for the
    /// person to see.
    #[cfg(unix)]
    #[test]
    fn a_folder_in_a_lanes_place_after_git_failed_otherwise_is_never_removed_by_force() {
        let Some((home, d)) = repo("failed-otherwise") else { return };
        let (other, _) = another_repository(&home, &d);
        let wt = home.join(".manut/lanes/web-app/nightly");
        let record = home.join(".manut/lanes/web-app/nightly.json");
        let lock = d.join(".git/refs/heads/kit/nightly.lock");
        let workflow = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        // whose worktree is put in the lane's place, on which branch, for which lane, at which step, and the lane's branches the
        // project has after
        let cases = [
            (&d, "theirs", &Start::default(), "claimed", ""),
            (&other, "kit/nightly", &workflow, "claimed", ""),
            (&d, "kit/nightly", &workflow, "added", "kit/nightly"),
        ];
        for (theirs, branch, start, when, left) in cases {
            fs::create_dir_all(lock.parent().unwrap()).unwrap();
            fs::write(&lock, "").unwrap();
            let (tt, ww, bb, ll) = (theirs.clone(), wt.clone(), branch.to_string(), lock.clone());
            between::set(Some(Box::new(move |step, _| {
                if step == when {
                    let ws = ww.to_string_lossy().into_owned();
                    let mut add = vec!["worktree", "add", "-q"];
                    if when == "claimed" {
                        add.push("--no-checkout");
                    } else {
                        // git has failed at the lock by now, which goes, so this other process makes the lane's branch itself
                        fs::remove_file(&ll).unwrap();
                    }
                    add.extend(["-b", bb.as_str(), ws.as_str()]);
                    sh(&tt, &add);
                    fs::write(ww.join("a.txt"), "theirs\n").unwrap();
                }
            })));
            let got = make_with(&home, &d, &names(&["kit/nightly"]), start);
            between::set(None);
            let _ = fs::remove_file(&lock);
            let what = format!("{theirs:?} at {when}");
            assert!(got.is_err(), "{what}: {got:?}");
            assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "theirs\n", "{what}: their work went");
            assert!(record.exists(), "{what}: the record went though the folder stayed");
            assert_eq!(sh(&d, &["for-each-ref", "--format=%(refname:short)", "refs/heads/kit/"]), left, "{what}");
            fs::remove_file(&record).unwrap();
            sh(theirs, &["worktree", "remove", "--force", &wt.to_string_lossy()]);
            sh(theirs, &["branch", "-D", branch]);
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): a branch is missing as `show-ref --exists` says. A git without `--exists` (129) is taken
    /// at `rev-parse --verify --quiet`'s 1 only while no loose ref file of the branch's name is there, since such a git answers
    /// 1 for a ref it cannot read too; anything else is git not saying. The loose ref is looked for in the repository's common
    /// folder, also from a linked worktree, and a packed branch has none.
    #[test]
    fn a_branch_is_missing_as_git_says_and_for_an_older_git_only_with_no_loose_ref_there() {
        let never = || -> (Option<i32>, Option<bool>) { panic!("an older git's answers were asked of a git that knows --exists") };
        assert_eq!(missing_from(Some(2), never), Some(true));
        assert_eq!(missing_from(Some(0), never), Some(false));
        for code in [Some(1), Some(128), None] {
            assert_eq!(missing_from(code, never), None, "{code:?}");
        }
        let older = |rev_parse: Option<i32>, loose: Option<bool>| missing_from(Some(129), move || (rev_parse, loose));
        assert_eq!(older(Some(1), Some(false)), Some(true));
        assert_eq!(older(Some(0), Some(true)), Some(false));
        assert_eq!(older(Some(0), Some(false)), Some(false));
        for (rev_parse, loose) in [(Some(1), Some(true)), (Some(1), None), (Some(128), Some(false)), (None, Some(false))] {
            assert_eq!(older(rev_parse, loose), None, "{rev_parse:?}, {loose:?}");
        }
        let Some((home, d)) = repo("loose-ref") else { return };
        let git = Git::new(&home).unwrap();
        let linked = home.join("linked");
        sh(&d, &["branch", "kit/nightly"]);
        sh(&d, &["worktree", "add", "-q", "--detach", &linked.to_string_lossy()]);
        for dir in [&d, &linked] {
            assert_eq!(loose_ref_there(&git, dir, "refs/heads/kit/nightly"), Some(true), "{dir:?}");
            assert_eq!(loose_ref_there(&git, dir, "refs/heads/kit/none"), Some(false), "{dir:?}");
        }
        sh(&d, &["pack-refs", "--all"]);
        assert_eq!(loose_ref_there(&git, &linked, "refs/heads/kit/nightly"), Some(false));
        let _ = fs::remove_dir_all(home);
    }

    /// Item 235 (CodeRabbit on #280): only git's own last line refusing the lane's folder or its branch counts as a refusal,
    /// with the folder as git for Windows writes it too; a hook's line after it, another folder or another branch does not.
    #[test]
    fn a_refusal_as_already_there_is_read_only_from_gits_own_last_line() {
        let (wt, name) = ("/home/x/.manut/lanes/web-app/nightly", "kit/nightly");
        let preparing = "Preparing worktree (new branch 'kit/nightly')\n";
        assert!(refused_as_there(&format!("{preparing}fatal: '{wt}' already exists\n"), wt, name));
        assert!(refused_as_there(&format!("{preparing}fatal: a branch named '{name}' already exists\n"), wt, name));
        let windows = r"C:\Users\x\.manut\lanes\web-app\nightly";
        assert!(refused_as_there("fatal: 'C:/Users/x/.manut/lanes/web-app/nightly' already exists\n", windows, name));
        assert!(refused_as_there(&format!("fatal: '{windows}' already exists\n"), windows, name));
        for err in [
            format!("fatal: '{wt}' already exists\nerror: the post-checkout hook failed\n"),
            format!("fatal: '{wt}-2' already exists\n"),
            "fatal: a branch named 'kit/nightly-2' already exists\n".to_string(),
            "fatal: 'kit/nightly' is already used by worktree at '/home/x/elsewhere'\n".to_string(),
            String::new(),
        ] {
            assert!(!refused_as_there(&err, wt, name), "{err:?}");
        }
    }

    /// Item 235: a workflow's lane is refused before git reads anything when its project is not, as it is now, the folder its
    /// run checked: a link already in that folder's place (to another repository, to a folder that is none, or to nothing at
    /// all, where a person's own lane still finds no repository), or another folder (one inside the project, or another
    /// repository). And a link swapped in just after that look is seen as git names the repository's top folder, before any
    /// folder, branch or record is made. The answer says the project was swapped; the folder checked, still in its place but
    /// no longer a repository, is refused as a person's own lane there is.
    #[cfg(unix)]
    #[test]
    fn a_workflows_lane_is_refused_before_anything_is_made_when_its_project_is_not_the_folder_its_run_checked() {
        let Some((home, d)) = repo("swapped-before") else { return };
        let (other, marker) = another_repository(&home, &d);
        let plain = home.join("plain");
        fs::create_dir_all(&plain).unwrap();
        let aside = home.join("code").join("web-app-aside");
        let start = Start { checked: d.to_string_lossy().into_owned(), ..Start::default() };
        let steps = std::rc::Rc::new(std::cell::RefCell::new(Vec::<String>::new()));
        let s = steps.clone();
        between::set(Some(Box::new(move |step, _| s.borrow_mut().push(step.to_string()))));
        for to in [&other, &plain] {
            swap_in(&d, &aside, to);
            let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
            swap_back(&d, &aside);
            assert_eq!(got, Err(SWAPPED.to_string()), "a link to {to:?}");
        }
        // a link to nothing (CodeRabbit on #280)
        swap_in(&d, &aside, &home.join("nowhere"));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        let own = make_with(&home, &d, &names(&["kit/nightly"]), &Start::default());
        swap_back(&d, &aside);
        assert_eq!((got, own), (Err(SWAPPED.to_string()), Err("not_a_repository".to_string())));
        for cwd in [d.join("apps/web"), other.clone()] {
            assert_eq!(make_with(&home, &cwd, &names(&["kit/nightly"]), &start), Err(SWAPPED.to_string()), "{cwd:?}");
        }
        assert_eq!(*steps.borrow(), Vec::<String>::new(), "git went on");
        // the very folder checked, no longer a repository: no lane, as for a person's own, and not a swap (CodeRabbit on #280).
        // A person's own start passes the look a workflow's has, so only the workflow's is held to stop before it
        fs::rename(d.join(".git"), home.join("git-aside")).unwrap();
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        let went_on = std::mem::take(&mut *steps.borrow_mut());
        let own = make_with(&home, &d, &names(&["kit/nightly"]), &Start::default());
        fs::rename(home.join("git-aside"), d.join(".git")).unwrap();
        steps.borrow_mut().clear();
        assert_eq!((got, own, went_on), (Err("not_a_repository".to_string()), Err("not_a_repository".to_string()), Vec::<String>::new()));
        // swapped in right after the look: git names the other repository's top folder, and nothing is made there either
        let (dd, aa, oo, s) = (d.clone(), aside.clone(), other.clone(), steps.clone());
        between::set(Some(Box::new(move |step, _| {
            s.borrow_mut().push(step.to_string());
            if step == "checked" {
                swap_in(&dd, &aa, &oo);
            }
        })));
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        between::set(None);
        swap_back(&d, &aside);
        assert_eq!(got, Err(SWAPPED.to_string()));
        assert_eq!(*steps.borrow(), ["checked"], "a lane's folder was claimed");
        assert!(!marker.exists());
        assert!(!home.join(".manut/lanes").exists(), "a lanes folder or record was made");
        for repo in [&d, &other] {
            assert_eq!(sh(repo, &["branch", "--list", "kit/*"]), "", "{repo:?}");
        }
        let _ = fs::remove_dir_all(home);
    }

    /// Item 118 (fourth security review, 26 Nov 2026). git-lfs, run by the LFS filter in a person's own global config, reads the
    /// repository's `lfs.*` settings too (git-lfs-config(5): "any file supported by `git config -l`"), and some name a program
    /// (`lfs.customtransfer.<name>.path` and `.args`, `lfs.standalonetransferagent`, `lfs.extension.<name>.clean` and `.smudge`)
    /// or another address (`lfs.url`, `lfs.pushurl`, `remote.<name>.lfsurl` and `.lfspushurl`). Every `lfs` key stops automatic
    /// work, a subsection shown as `*` since `lfs.<url>.access` holds an address.
    #[test]
    fn every_lfs_setting_of_the_repository_s_own_stops_automatic_work() {
        let entry = |scope: &str, kv: &str| format!("{scope}\0{kv}\0");
        for (kv, shown) in [
            ("lfs.url\nhttps://elsewhere.example/x", "lfs.url"),
            ("lfs.pushurl\nhttps://elsewhere.example/x", "lfs.pushurl"),
            ("lfs.customtransfer.x.path\n/tmp/x", "lfs.*.path"),
            ("lfs.customtransfer.x.args\n-c x", "lfs.*.args"),
            ("lfs.customtransfer.x.concurrent\nfalse", "lfs.*.concurrent"),
            ("lfs.standalonetransferagent\nx", "lfs.standalonetransferagent"),
            ("lfs.extension.x.clean\nx %f", "lfs.*.clean"),
            ("lfs.extension.x.smudge\nx %f", "lfs.*.smudge"),
            ("lfs.extension.x.priority\n0", "lfs.*.priority"),
            ("lfs.https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@lfs.example/.access\nbasic", "lfs.*.access"),
            ("lfs.storage\n/tmp/x", "lfs.storage"),
            ("lfs.fetchinclude\n*", "lfs.fetchinclude"),
            ("lfs.skipdownloaderrors\ntrue", "lfs.skipdownloaderrors"),
            ("remote.origin.lfsurl\nhttps://elsewhere.example/x", "remote.origin.lfsurl"),
            ("remote.origin.lfspushurl\nhttps://elsewhere.example/x", "remote.origin.lfspushurl"),
        ] {
            assert_eq!(risky_setting(&entry("local", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&entry("worktree", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&format!("{kv}\0"), false).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&entry("global", kv), true), None, "{kv}");
        }
        // the person's own LFS filter, which `git lfs install` writes to their global config, stays theirs
        assert_eq!(risky_setting(&entry("global", "filter.lfs.smudge\ngit-lfs smudge -- %f"), true), None);
    }

    /// Item 234b. git-annex, run by an annex filter in a person's own global config, reads the repository's `annex.*` and
    /// `remote.<name>.annex-*` settings as git does (`Types/GitConfig.hs`, git-annex 10.20261113), and many name a program, an
    /// option of one, an address or what it trusts. Every one of them stops automatic work, as git-lfs's do; the keys below are
    /// the ones the source reads, a program, an address and the rest.
    #[test]
    fn every_git_annex_setting_of_the_repository_s_own_stops_automatic_work() {
        let entry = |scope: &str, kv: &str| format!("{scope}\0{kv}\0");
        for kv in [
            "annex.freezecontent-command\nchmod -w %path",
            "annex.thawcontent-command\nx",
            "annex.secure-erase-command\nshred %file",
            "annex.commitmessage-command\nx",
            "annex.pre-commit-command\nx",
            "annex.post-update-command\nx",
            "annex.http-headers-command\nx",
            "annex.youtube-dl-command\nx",
            "annex.web-options\n--config /tmp/x",
            "annex.youtube-dl-options\n--exec x",
            "annex.myhook-store-hook\nx",
            "annex.myhook-hook\nx",
            "annex.url\nhttps://elsewhere.example/x",
            "annex.http-headers\nAuthorization: x",
            "annex.security.allowed-ip-addresses\nall",
            "annex.security.allowed-url-schemes\nfile",
            "annex.uuid\n1d7e1a3c-0000-4000-8000-000000000000",
            "remote.origin.annex-cost-command\nx",
            "remote.origin.annex-start-command\nx",
            "remote.origin.annex-externaltype\nx",
            "remote.origin.annex-hooktype\nmyhook",
            "remote.origin.annex-ssh-options\n-o ProxyCommand=x",
            "remote.origin.annex-rsync-transport\nx",
            "remote.origin.annex-rsyncurl\nelsewhere.example:/x",
            "remote.origin.annex-uuid\n1d7e1a3c-0000-4000-8000-000000000000",
            "remote.origin.annexurl\nhttps://elsewhere.example/x",
        ] {
            let shown = kv.split('\n').next().unwrap();
            assert_eq!(risky_setting(&entry("local", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&entry("worktree", kv), true).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&format!("{kv}\0"), false).as_deref(), Some(shown), "{kv}");
            assert_eq!(risky_setting(&entry("global", kv), true), None, "{kv}");
        }
        // a name that only starts like one of theirs is no setting of git-annex's
        for kv in ["remote.origin.annexed\nx", "annexes.x\ny", "remote.annex.url\nhttps://github.com/o/r.git"] {
            assert_eq!(risky_setting(&entry("local", kv), true), None, "{kv}");
        }
        // the filter `git annex init` writes into the repository's own config stopped automatic work already
        assert_eq!(risky_setting(&entry("local", "filter.annex.process\ngit-annex filter-process"), true).as_deref(), Some("filter.annex.process"));
    }

    /// Item 118: git-lfs also reads `.lfsconfig` from the work tree, else the index, else HEAD (git-lfs-config(5)), so a
    /// repository's own file can name another address for its downloads. Each of the three is read as the repository's config
    /// is, named `.lfsconfig:<setting>`; one that cannot be read, or is a link, is `.lfsconfig:?`.
    #[test]
    fn an_lfsconfig_in_the_work_tree_the_index_or_head_is_read_as_the_repository_s_own_config() {
        let Some((home, d)) = repo("lfsconfig") else { return };
        let git = Git::automatic(&home).unwrap();
        let lfs = d.join(".lfsconfig");
        let named = ".lfsconfig:lfs.url";
        // in the work tree, read from its top folder and from one inside it
        fs::write(&lfs, "[lfs]\n\turl = https://elsewhere.example/x\n").unwrap();
        assert_eq!(git.config_risk(&d).as_deref(), Some(named));
        assert_eq!(git.config_risk(&d.join("apps/web")).as_deref(), Some(named));
        // staged and gone from the work tree: the index's
        sh(&d, &["add", ".lfsconfig"]);
        fs::remove_file(&lfs).unwrap();
        assert_eq!(git.config_risk(&d).as_deref(), Some(named));
        // committed, and gone from the index too: HEAD's
        sh(&d, &["commit", "-q", "-m", "lfs"]);
        sh(&d, &["rm", "-q", "--cached", ".lfsconfig"]);
        assert_eq!(git.config_risk(&d).as_deref(), Some(named));
        sh(&d, &["reset", "-q", "--hard"]);
        // each key git-lfs takes from the file, one only an older git-lfs read there, an include, and a file git cannot read
        for (text, named) in [
            ("[remote \"origin\"]\n\tlfsurl = https://elsewhere.example/x\n", ".lfsconfig:remote.origin.lfsurl"),
            ("[lfs \"https://elsewhere.example/\"]\n\taccess = basic\n", ".lfsconfig:lfs.*.access"),
            ("[core]\n\tsshCommand = x\n", ".lfsconfig:core.sshcommand"),
            ("[include]\n\tpath = more\n", ".lfsconfig:include.path"),
            ("[lfs\nnot a config\n", ".lfsconfig:?"),
        ] {
            fs::write(&lfs, text).unwrap();
            assert_eq!(git.config_risk(&d).as_deref(), Some(named), "{text}");
        }
        // a link is not followed
        #[cfg(unix)]
        {
            fs::remove_file(&lfs).unwrap();
            fs::write(home.join("elsewhere.cfg"), "[user]\n\tname = x\n").unwrap();
            std::os::unix::fs::symlink(home.join("elsewhere.cfg"), &lfs).unwrap();
            assert_eq!(git.config_risk(&d).as_deref(), Some(".lfsconfig:?"));
            fs::remove_file(&lfs).unwrap();
        }
        // gone from all three, and a file with nothing git-lfs reads: nothing stops
        sh(&d, &["rm", "-q", "--cached", "--ignore-unmatch", ".lfsconfig"]);
        sh(&d, &["commit", "-q", "-m", "no lfs"]);
        assert_eq!(git.config_risk(&d), None);
        fs::write(&lfs, "# nothing here\n").unwrap();
        assert_eq!(git.config_risk(&d), None);
        let _ = fs::remove_dir_all(home);
    }

    /// Item 118: a lane made with nobody there from the remote's latest commit reads the `.lfsconfig` that commit brings from
    /// inside its new folder, before anything is checked out, though the developer's own commit has none.
    #[test]
    fn a_lane_made_with_nobody_there_from_the_remote_reads_the_lfsconfig_its_commit_brings() {
        let Some((home, d)) = repo("lfs-remote") else { return };
        let bare = with_origin(&home, &d);
        let other = home.join("other");
        sh(&home, &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
        commit_in(&other, ".lfsconfig", "[lfs]\n\turl = https://elsewhere.example/x\n");
        sh(&other, &["push", "-q", "origin", "main"]);
        let start: Start = serde_json::from_value(serde_json::json!({ "remote": true, "unattended": true })).unwrap();
        assert_eq!(Git::automatic(&home).unwrap().config_risk(&d), None);
        let got = make_with(&home, &d, &names(&["kit/nightly"]), &start);
        assert_eq!(got, Err("config:.lfsconfig:lfs.url".to_string()));
        assert_eq!(sh(&d, &["branch", "--list", "kit/*"]), "");
        assert!(!home.join(".manut/lanes/web-app/nightly").exists() && !home.join(".manut/lanes/web-app/nightly.json").exists());
        let _ = fs::remove_dir_all(home);
    }

    /// Item 118: every git the app starts by itself tells git-lfs to download nothing for a checkout (`GIT_LFS_SKIP_SMUDGE=1`,
    /// git-lfs-config(5)) and starts no housekeeping, which a repository's `gc.*` and `maintenance.*` steer (`git merge` runs
    /// `git maintenance run --auto` after a fast-forward, seen with `GIT_TRACE` on git 2.54). A git the person started by a
    /// press runs as in a terminal.
    #[test]
    fn the_app_s_own_git_tells_git_lfs_to_download_nothing_and_starts_no_housekeeping() {
        let Some((home, d)) = repo("lfs-env") else { return };
        sh(&d, &["config", "maintenance.auto", "true"]);
        sh(&d, &["config", "gc.auto", "1"]);
        // what a program git starts sees: the variable, and the settings every git it starts reads
        let said = |git: &Git, cmd: &str| git.run(&d, &["-c", &format!("alias.said=!{cmd}"), "said"]).map(|r| r.out.trim().to_string()).unwrap();
        let auto = Git::automatic(&home).unwrap();
        assert_eq!(said(&auto, "printenv GIT_LFS_SKIP_SMUDGE"), "1");
        assert_eq!(said(&auto, "git config --get maintenance.auto"), "false");
        assert_eq!(said(&auto, "git config --get gc.auto"), "0");
        let mine = Git::new(&home).unwrap();
        assert_eq!(said(&mine, "printenv GIT_LFS_SKIP_SMUDGE"), "");
        assert_eq!(said(&mine, "git config --get maintenance.auto"), "true");
        let _ = fs::remove_dir_all(home);
    }

    /// Item 118: the clean-up removes a lane's folder by running git in the repository's own git folder (`git worktree remove`,
    /// `git branch`), which reads the developer's folder's own worktree config there (`extensions.worktreeConfig`), not the
    /// lane's. That config is read too before anything is removed.
    #[test]
    fn a_clean_up_reads_the_config_git_reads_where_it_removes_the_folder() {
        let Some((home, d)) = repo("release-common") else { return };
        with_origin(&home, &d);
        let made = pushed_lane(&home, &d, "c");
        let (script, marker) = spy(&home, "clean", false);
        sh(&d, &["config", "extensions.worktreeConfig", "true"]);
        sh(&d, &["config", "--worktree", "filter.spy.clean", &script]);
        // the lane's own folder does not see it
        assert_eq!(Git::automatic(&home).unwrap().config_risk(Path::new(&made.worktree)), None);
        let r = release(&home, &made.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("config")), "{r:?}");
        assert!(Path::new(&made.worktree).join("a.txt").exists());
        assert!(!marker.exists());
        sh(&d, &["config", "--worktree", "--unset", "filter.spy.clean"]);
        assert!(release(&home, &made.worktree, true).unwrap().removed);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_clean_up_never_removes_a_folder_with_submodules_whose_work_it_does_not_count() {
        let Some((home, d)) = repo("sub-release") else { return };
        with_origin(&home, &d);
        with_submodule(&home, &d);
        sh(&d, &["push", "-q", "origin", "main"]);
        // a submodule never checked out, its empty folder holding a file of someone's: git lists nothing for it
        let a = pushed_lane(&home, &d, "a");
        let wt = Path::new(&a.worktree);
        fs::write(wt.join("sub/notes.txt"), "mine\n").unwrap();
        assert_eq!(Git::automatic(&home).unwrap().changed(wt), Some(0));
        let r = release(&home, &a.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("submodules")), "{r:?}");
        assert_eq!(fs::read_to_string(wt.join("sub/notes.txt")).unwrap(), "mine\n");
        // a submodule checked out, with work in it that is not counted
        let b = pushed_lane(&home, &d, "b");
        let wt = Path::new(&b.worktree);
        sh(wt, &["-c", "protocol.file.allow=always", "submodule", "update", "--init", "-q"]);
        fs::write(wt.join("sub/s.txt"), "uncommitted in the submodule\n").unwrap();
        commit_in(&wt.join("sub"), "only-here.txt", "a commit on no remote\n");
        let r = release(&home, &b.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("submodules")), "{r:?}");
        // the merged clean-up's path, which asks for no remote, keeps them the same way
        assert_eq!(release(&home, &b.worktree, false).unwrap().kept.as_deref(), Some("submodules"));
        assert_eq!(fs::read_to_string(wt.join("sub/s.txt")).unwrap(), "uncommitted in the submodule\n");
        assert!(wt.join("sub/only-here.txt").exists());
        // the kept list says so for both, and for a lane with none it does not
        let got = list(&home, &d).unwrap();
        assert!(got.iter().all(|k| k.submodules), "{got:?}");
        let _ = fs::remove_dir_all(home);

        let Some((home, d)) = repo("sub-release-none") else { return };
        let plain = make(&home, &d, &names(&["kit/p"])).unwrap();
        assert!(!list(&home, &d).unwrap()[0].submodules);
        assert_eq!(Git::automatic(&home).unwrap().submodules(Path::new(&plain.worktree)), Some(false));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn remove_never_forces_a_folder_with_submodules_so_git_s_own_refusal_keeps_their_work() {
        let Some((home, d)) = repo("sub-remove") else { return };
        with_submodule(&home, &d);
        let a = make(&home, &d, &names(&["kit/a"])).unwrap();
        let wt = Path::new(&a.worktree);
        sh(wt, &["-c", "protocol.file.allow=always", "submodule", "update", "--init", "-q"]);
        // clean: git's own rule refuses a worktree with a submodule checked out, without a force flag
        let err = remove(&home, &a.worktree, &RemoveAsk::default()).unwrap_err();
        assert!(err.contains("submodules"), "{err}");
        assert!(wt.join("sub/s.txt").exists());
        // one changed file of the lane's own, counted, and uncounted work in the submodule: whatever the yes was to, the folder
        // stays, since a force would take the submodule's work with it
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        fs::write(wt.join("sub/s.txt"), "uncommitted in the submodule\n").unwrap();
        for changed in [1, 2] {
            let got = remove(&home, &a.worktree, &RemoveAsk { changed, ..RemoveAsk::default() });
            assert!(!got.as_ref().is_ok_and(|r| r.removed), "{changed}: {got:?}");
            assert_eq!(fs::read_to_string(wt.join("sub/s.txt")).unwrap(), "uncommitted in the submodule\n", "{changed}");
        }
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "changed\n");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn reads_every_submodule_s_own_config_too_and_stops_at_what_it_cannot_read() {
        let Some((home, d)) = repo("sub-config") else { return };
        let git = Git::automatic(&home).unwrap();
        let modules = d.join(".git/modules");
        // a submodule's git folder as git makes one: `git init --bare` writes a config of the folder's own (local) scope
        let module = |at: &Path| {
            fs::create_dir_all(at).unwrap();
            sh(&home, &["init", "-q", "--bare", at.to_str().unwrap()]);
        };
        let set = |dir: &Path, k: &str, v: &str| {
            sh(&home, &["--git-dir", dir.to_str().unwrap(), "config", k, v]);
        };
        let clear = || {
            let _ = fs::remove_dir_all(&modules);
        };
        assert_eq!(git.config_risk(&d), None);

        // (what is planted, what config_risk names): every member of the class, each alone
        type Plant<'a> = Box<dyn Fn() + 'a>;
        let mut cases: Vec<(&str, Plant<'_>, &str)> = vec![
            ("a clean filter in a submodule's own config", Box::new(|| { let m = modules.join("sub"); module(&m); set(&m, "filter.spy.clean", "x"); }), "modules/sub:filter.spy.clean"),
            ("a nested submodule's ssh command", Box::new(|| { let m = modules.join("sub"); module(&m); let n = m.join("modules/inner"); module(&n); set(&n, "core.sshCommand", "x"); }), "modules/sub/modules/inner:core.sshcommand"),
            ("a submodule whose name has a slash", Box::new(|| { let m = modules.join("libs/a"); module(&m); set(&m, "remote.origin.uploadpack", "x"); }), "modules/libs/a:remote.origin.uploadpack"),
            ("a file a submodule's config includes", Box::new(|| { let m = modules.join("sub"); module(&m); fs::write(m.join("more.cfg"), "[credential]\n\thelper = x\n").unwrap(); set(&m, "include.path", "more.cfg"); }), "modules/sub:include.path"),
            ("a file included only where the submodule is the repository", Box::new(|| { let m = modules.join("sub"); module(&m); fs::write(m.join("more.cfg"), "[filter \"x\"]\n\tsmudge = x\n").unwrap(); set(&m, "includeIf.gitdir:**/modules/sub.path", "more.cfg"); }), "modules/sub:includeif.*.path"),
            ("a file included only where a condition the app cannot test holds", Box::new(|| { let m = modules.join("sub"); module(&m); set(&m, "includeIf.onbranch:kit/**.path", "more.cfg"); }), "modules/sub:includeif.*.path"),
            ("a diff driver's program in a submodule", Box::new(|| { let m = modules.join("sub"); module(&m); set(&m, "diff.x.textconv", "x"); }), "modules/sub:diff.x.textconv"),
            ("an external diff in a submodule", Box::new(|| { let m = modules.join("sub"); module(&m); set(&m, "diff.external", "x"); }), "modules/sub:diff.external"),
            ("a fetch sent elsewhere from a submodule", Box::new(|| { let m = modules.join("sub"); module(&m); set(&m, "url.https://x.example/.insteadOf", "https://github.com/"); }), "modules/sub:url.*.insteadof"),
            ("a submodule folder git cannot read", Box::new(|| { let m = modules.join("sub"); module(&m); fs::write(m.join("config"), "[core\nnot a config\n").unwrap(); }), "modules/sub:?"),
            ("more folders than are read", Box::new(|| { for i in 0..(SUBMODULES_MAX + 1) { fs::create_dir_all(modules.join(format!("n{i}"))).unwrap(); } }), "modules:?"),
            ("folders nested deeper than are read", Box::new(|| { fs::create_dir_all(modules.join("a/b/c/d/e/f/g/h/i/j")).unwrap(); }), "modules/a/b/c/d/e/f/g/h/i:?"),
        ];
        #[cfg(unix)]
        cases.push(("a link in the modules folder", Box::new(|| { fs::create_dir_all(&modules).unwrap(); let away = home.join("away.git"); module(&away); std::os::unix::fs::symlink(&away, modules.join("sub")).unwrap(); }), "modules/sub:?"));
        for (what, plant, named) in &cases {
            plant();
            assert_eq!(git.config_risk(&d).as_deref(), Some(*named), "{what}");
            clear();
        }
        // what is not a program in a submodule's config, and a submodule folder with none, is nothing to stop for
        let m = modules.join("sub");
        module(&m);
        for (k, v) in [("core.hooksPath", "x"), ("core.fsmonitor", "x"), ("user.name", "Ana"), ("remote.origin.url", "https://github.com/o/r.git")] {
            set(&m, k, v);
        }
        fs::write(modules.join(".DS_Store"), "x").unwrap();
        assert_eq!(git.config_risk(&d), None);
        clear();
        // the repository's own diff drivers are switched off on every diff the app runs, so they stop nothing
        sh(&d, &["config", "diff.x.textconv", "x"]);
        assert_eq!(git.config_risk(&d), None);
        sh(&d, &["config", "--unset", "diff.x.textconv"]);

        // a submodule checked out with its own git folder in the work tree, not under the modules folder
        let v = d.join("vendor/x");
        fs::create_dir_all(&v).unwrap();
        sh(&v, &["init", "-q"]);
        commit_in(&v, "v.txt", "v\n");
        sh(&d, &["add", "vendor/x"]);
        assert_eq!(git.config_risk(&d), None);
        sh(&v, &["config", "filter.y.smudge", "x"]);
        assert_eq!(git.config_risk(&d).as_deref(), Some("vendor/x/.git:filter.y.smudge"));
        // one whose `.git` is a file that points at a git folder anywhere else
        let elsewhere = home.join("elsewhere.git");
        fs::rename(v.join(".git"), &elsewhere).unwrap();
        sh(&home, &["--git-dir", elsewhere.to_str().unwrap(), "config", "--unset", "filter.y.smudge"]);
        sh(&home, &["--git-dir", elsewhere.to_str().unwrap(), "config", "core.worktree", v.to_str().unwrap()]);
        fs::write(v.join(".git"), format!("gitdir: {}\n", elsewhere.display())).unwrap();
        assert_eq!(git.config_risk(&d), None);
        sh(&home, &["--git-dir", elsewhere.to_str().unwrap(), "config", "core.askPass", "x"]);
        assert_eq!(git.config_risk(&d).as_deref(), Some("vendor/x/.git:core.askpass"));
        let _ = fs::remove_dir_all(&home.join("elsewhere.git"));
        let _ = fs::remove_file(v.join(".git"));

        // the developer's folder whose own `.git` is such a file: git reads the folder it points at, and so does this
        let folder = home.join("code").join("pointed");
        fs::create_dir_all(&folder).unwrap();
        let real_git = home.join("pointed.git");
        fs::rename(d.join(".git"), &real_git).unwrap();
        sh(&home, &["--git-dir", real_git.to_str().unwrap(), "config", "core.worktree", folder.to_str().unwrap()]);
        fs::write(folder.join(".git"), format!("gitdir: {}\n", real_git.display())).unwrap();
        sh(&home, &["--git-dir", real_git.to_str().unwrap(), "config", "filter.spy.process", "x"]);
        assert_eq!(git.config_risk(&folder).as_deref(), Some("filter.spy.process"));
        // and a config git cannot read at all is not one with nothing in it
        fs::write(real_git.join("config"), "[core\nnot a config\n").unwrap();
        assert_eq!(git.config_risk(&folder).as_deref(), Some("?"));
        drop(cases);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn other_ways_a_folder_points_git_elsewhere_are_read_as_git_reads_them() {
        let Some((home, d)) = repo("elsewhere") else { return };
        let git = Git::automatic(&home).unwrap();
        // a bare repository committed inside the project, its own config naming a program: from a folder inside it git uses
        // that repository (unless the person's own `safe.bareRepository` says not to), and this reads the same config, or `?`
        let bare = d.join("vendor/evil.git");
        fs::create_dir_all(&bare).unwrap();
        sh(&home, &["init", "-q", "--bare", bare.to_str().unwrap()]);
        sh(&home, &["--git-dir", bare.to_str().unwrap(), "config", "core.sshCommand", "x"]);
        assert!(git.config_risk(&bare).is_some());
        assert!(git.config_risk(&bare.join("refs")).is_some());
        // the automatic pull from there does nothing: it has no work tree of its own
        assert_ne!(crate::git_pull::pull(&home, &bare).why, "pulled");
        // from the project's own folder it is a folder of files like any other
        assert_eq!(git.config_risk(&d), None);
        // what the app was started with cannot send git to another repository's files or objects
        for k in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE"] {
            assert!(REDIRECTS.contains(&k), "{k}");
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_real_submodule_whose_own_config_names_a_filter_stops_every_automatic_path_by_name() {
        let Some((home, d)) = repo("sub-config-real") else { return };
        with_origin(&home, &d);
        with_submodule(&home, &d);
        sh(&d, &["push", "-q", "origin", "main"]);
        let git = Git::automatic(&home).unwrap();
        assert_eq!(git.config_risk(&d), None);
        // checked out in the developer's folder: its git folder is under the repository's modules folder
        let marker = filter_in_submodule(&home, &d);
        assert_eq!(git.config_risk(&d).as_deref(), Some("modules/sub:filter.spy.clean"));
        sh(&d.join("sub"), &["config", "--unset", "filter.spy.clean"]);
        // checked out in a lane: under the lane's own modules folder, which the lane's reads and clean-up look at
        let made = pushed_lane(&home, &d, "s");
        let wt = Path::new(&made.worktree);
        filter_in_submodule(&home, wt);
        assert_eq!(git.config_risk(wt).as_deref(), Some("modules/sub:filter.spy.clean"));
        assert_eq!(git.config_risk(&d), None);
        let r = release(&home, &made.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("config")), "{r:?}");
        let kept = list(&home, &d).unwrap().into_iter().find(|k| k.worktree == made.worktree).unwrap();
        assert_eq!((kept.exists, kept.changed, kept.unpushed), (true, None, None));
        assert!(!marker.exists(), "a program ran: {}", fs::read_to_string(&marker).unwrap_or_default());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn no_automatic_clean_up_or_list_runs_a_program_the_repository_s_own_config_names() {
        let Some((home, d)) = repo("release-config") else { return };
        with_origin(&home, &d);
        let made = pushed_lane(&home, &d, "cfg");
        let marker = filter_in(&home, &d, Path::new(&made.worktree));
        let r = release(&home, &made.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("config")), "{r:?}");
        let kept = list(&home, &d).unwrap().into_iter().find(|k| k.worktree == made.worktree).unwrap();
        assert_eq!((kept.exists, kept.changed, kept.unpushed), (true, None, None));
        assert!(!marker.exists(), "a program ran: {}", fs::read_to_string(&marker).unwrap_or_default());
        assert!(Path::new(&made.worktree).join("a.txt").exists());
        let _ = fs::remove_dir_all(home);
    }

    /// A bare repository `origin.git` in `home`, set as `origin` of `d` with `main` pushed and tracked.
    pub(crate) fn with_origin(home: &Path, d: &Path) -> PathBuf {
        let bare = home.join("origin.git");
        fs::create_dir_all(&bare).unwrap();
        sh(&bare, &["init", "-q", "--bare"]);
        sh(&bare, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        sh(d, &["remote", "add", "origin", bare.to_str().unwrap()]);
        sh(d, &["push", "-q", "-u", "origin", "main"]);
        sh(d, &["remote", "set-head", "origin", "main"]);
        bare
    }

    /// Moves `main` on the remote by one commit from a second clone, so the developer's own copy is behind.
    fn advance_remote(home: &Path, bare: &Path, file: &str) -> String {
        let other = home.join("other");
        let _ = fs::remove_dir_all(&other);
        sh(home, &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
        commit_in(&other, file, "from the remote\n");
        sh(&other, &["push", "-q", "origin", "main"]);
        sh(&other, &["rev-parse", "HEAD"])
    }

    #[test]
    fn a_prefix_is_one_or_two_plain_words_that_end_in_a_slash() {
        for ok in ["kit/", "manut/", "team/ana/", "fix-it/", "a1/"] {
            assert!(valid_prefix(ok), "{ok}");
        }
        let long = format!("{}/", "a".repeat(30));
        for bad in ["", "/", "kit", "Kit/", "kit//", "/kit/", "a/b/c/", "kit/ana", "refs/", "kit /", "-kit/", "kit-/", "ki..t/", "kit/.lock/", "é/", "kit\n/", "x y/", &long] {
            assert!(!valid_prefix(bad), "{bad:?}");
        }
        assert_eq!(prefix_of("team/ana/x"), "team/ana/");
        assert_eq!(prefix_of("kit/x"), "kit/");
    }

    #[test]
    fn a_lane_is_made_under_the_prefix_the_person_chose_and_an_earlier_prefix_still_lists_and_removes() {
        let Some((home, d)) = repo("prefix") else { return };
        let old = make(&home, &d, &names(&["kit/a"])).unwrap();
        let new = make(&home, &d, &names(&["team/ana/b", "team/ana/b-2"])).unwrap();
        assert_eq!(new.branch, "team/ana/b");
        assert_eq!(git_branch::branch(Path::new(&new.worktree)), "team/ana/b");
        assert!(new.worktree.ends_with("/web-app/b"));
        // the names taken are counted under the prefix asked for, so another prefix's branch is not in the way
        sh(&d, &["branch", "team/ana/c"]);
        assert_eq!(make(&home, &d, &names(&["team/ana/c", "team/ana/c-2"])).unwrap().branch, "team/ana/c-2");
        // names of two prefixes in one ask, and a name outside the form, are refused before git runs
        assert_eq!(make(&home, &d, &names(&["kit/x", "team/x"])), Err("bad_name".into()));
        assert_eq!(make(&home, &d, &names(&["x"])), Err("bad_name".into()));
        let listed: Vec<String> = list(&home, &d).unwrap().into_iter().map(|k| k.branch).collect();
        assert!(listed.contains(&"kit/a".to_string()) && listed.contains(&"team/ana/b".to_string()));
        assert!(remove(&home, &old.worktree, &RemoveAsk::default()).unwrap().removed);
        assert!(remove(&home, &new.worktree, &RemoveAsk::default()).unwrap().removed);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_folder_for_lanes_is_refused_inside_a_checkout_or_where_nothing_can_be_written() {
        let Some((home, d)) = repo("root") else { return };
        let ok = home.join("elsewhere/lanes");
        let real_ok = check_lanes_root(&home, ok.to_str().unwrap()).unwrap();
        assert!(real_ok.is_dir() && real_ok.ends_with("elsewhere/lanes"));
        // inside a project's checkout (the folder itself, and one below it), even when it is not made yet
        for inside in [d.clone(), d.join("apps"), d.join("not/made/yet")] {
            assert_eq!(check_lanes_root(&home, inside.to_str().unwrap()), Err("root_in_checkout".into()), "{}", inside.display());
        }
        assert!(!d.join("not").exists(), "a refused folder is never made");
        // too broad, not a path, and not absolute
        for (bad, code) in [("/", "root_too_broad"), (home.to_str().unwrap(), "root_too_broad"), (home.join(".manut").to_str().unwrap(), "root_too_broad"), (home.join(".manut/lanes/x").to_str().unwrap(), "root_too_broad"), ("", "bad_root"), ("relative/x", "bad_root"), ("/tmp/../etc", "bad_root")] {
            assert_eq!(check_lanes_root(&home, bad), Err(code.into()), "{bad}");
        }
        // a file where the folder goes, and a folder that cannot be written
        fs::write(home.join("afile"), "x").unwrap();
        assert_eq!(check_lanes_root(&home, home.join("afile").to_str().unwrap()), Err("root_unwritable".into()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let locked = home.join("locked");
            fs::create_dir_all(&locked).unwrap();
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o500)).unwrap();
            // root can write anywhere, so the check only means something for anyone else
            if fs::write(locked.join("probe"), "").is_err() {
                assert_eq!(check_lanes_root(&home, locked.join("in").to_str().unwrap()), Err("root_unwritable".into()));
                assert_eq!(check_lanes_root(&home, locked.to_str().unwrap()), Err("root_unwritable".into()));
            }
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_lane_made_under_the_chosen_folder_keeps_its_record_in_the_app_s_own_folder_and_is_listed_and_removed() {
        let Some((home, d)) = repo("chosen") else { return };
        let old = make(&home, &d, &names(&["kit/old"])).unwrap();
        let root = home.join("work/lanes");
        let start = Start { root: root.to_string_lossy().into(), ..Start::default() };
        let made = make_with(&home, &d, &names(&["kit/new"]), &start).unwrap();
        let wt = root.canonicalize().unwrap().join("web-app/new");
        assert_eq!(made.worktree, wt.to_string_lossy());
        assert_eq!(git_branch::branch(&wt), "kit/new");
        // the record is under the lanes' folder, not beside the folder; the earlier lane stays where it was
        assert!(lanes_dir(&home).join("web-app/new.json").is_file() && !wt.with_extension("json").exists());
        assert!(old.worktree.starts_with(lanes_dir(&home).to_str().unwrap()));
        // a second lane of the same words takes the next folder name, in both places
        let again = make_with(&home, &d, &names(&["kit/new-2"]), &start).unwrap();
        assert!(again.worktree.ends_with("/web-app/new-2"));
        assert_eq!(list(&home, &d).unwrap().len(), 3);
        // what reads a lane's folder reads this one as a lane's
        assert!(in_a_lane(&home, &wt) && in_a_lane(&home, &wt.join("apps/web")) && !in_a_lane(&home, &root));
        assert_eq!(crate::preview::lane_folder(&home, &wt.join("nope")).ok(), None, "a folder that does not exist is not a lane's");
        assert_eq!(crate::preview::lane_folder(&home, &wt.join("apps/web")).unwrap(), wt.join("apps/web"));
        assert!(crate::preview::lane_folder(&home, &d).is_err());
        let gone = remove(&home, &made.worktree, &RemoveAsk::default()).unwrap();
        assert!(gone.removed && !wt.exists() && !lanes_dir(&home).join("web-app/new.json").exists());
        // the folder chosen has become a checkout since: no lane is made there, and none is made anywhere else
        sh(&home.join("work"), &["init", "-q"]);
        assert_eq!(make_with(&home, &d, &names(&["kit/third"]), &start), Err("root_in_checkout".into()));
        assert!(git_branch::branch(&d) == "main" && sh(&d, &["branch", "--list", "kit/third"]).is_empty());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_record_cannot_name_a_folder_the_app_did_not_make() {
        let Some((home, d)) = repo("forged") else { return };
        let made = make(&home, &d, &names(&["kit/a"])).unwrap();
        let rec_dir = lanes_dir(&home).join("web-app");
        // a record whose folder has another last name than itself, or is not a plain absolute path, is no record
        for (name, wt) in [("x", d.to_string_lossy().into_owned()), ("web-app", format!("{}/../web-app", d.display())), ("web-app", "relative/web-app".to_string())] {
            let rec = Record { v: 1, worktree: wt, repo: d.join(".git").to_string_lossy().into(), project: String::new(), prefix: String::new(), branch: "kit/a".into(), base: "main".into(), at: String::new(), made: 0, helper: None };
            fs::write(rec_dir.join(format!("{name}.json")), serde_json::to_string(&rec).unwrap()).unwrap();
        }
        assert_eq!(records(&home).len(), 1);
        // a record that does name the developer's own folder under its own name is still refused: git lists it as the main
        // worktree, never a linked one
        let rec = Record { v: 1, worktree: d.to_string_lossy().into(), repo: d.join(".git").to_string_lossy().into(), project: String::new(), prefix: String::new(), branch: "kit/a".into(), base: "main".into(), at: String::new(), made: 0, helper: None };
        fs::write(rec_dir.join("web-app.json"), serde_json::to_string(&rec).unwrap()).unwrap();
        for ask in [&RemoveAsk::default(), &RemoveAsk { changed: 9, branch: true, ahead: Some(9) }] {
            assert_eq!(remove(&home, d.to_str().unwrap(), ask), Err("not_a_lane".into()));
        }
        assert_eq!(release(&home, d.to_str().unwrap(), true), Err("not_a_lane".into()));
        assert!(d.join("a.txt").exists());
        assert_eq!(release(&home, "/nowhere/x", true), Err("not_a_lane".into()));
        let _ = made;
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn the_fetch_asks_no_password_and_ends_within_its_limit() {
        let Some((home, d)) = repo("net") else { return };
        let git = Git::new(&home).unwrap();
        let env = net_env(&git, &d);
        let get = |k: &str| env.iter().find(|(n, _)| *n == k).map(|(_, v)| v.clone());
        assert_eq!(get("GIT_ASKPASS").as_deref(), Some("true"));
        assert_eq!(get("GCM_INTERACTIVE").as_deref(), Some("never"));
        if std::env::var_os("GIT_SSH_COMMAND").is_none() && std::env::var_os("GIT_SSH").is_none() {
            assert_eq!(get("GIT_SSH_COMMAND").as_deref(), Some("ssh -o BatchMode=yes"));
            // the person's own ssh command is left as theirs
            sh(&d, &["config", "core.sshCommand", "ssh -i mine"]);
            assert_eq!(net_env(&git, &d).iter().find(|(n, _)| *n == "GIT_SSH_COMMAND"), None);
        }
        // a name that is not a remote or a branch never reaches git
        assert_eq!(fetch_branch(&git, &d, "--upload-pack=x", "main"), Err("bad_name".into()));
        assert_eq!(fetch_branch(&git, &d, "origin", "-x"), Err("bad_name".into()));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn starts_from_the_latest_commit_of_the_base_branch_on_the_remote_when_asked() {
        let Some((home, d)) = repo("remote") else { return };
        let bare = with_origin(&home, &d);
        let theirs = advance_remote(&home, &bare, "r.txt");
        let local = sh(&d, &["rev-parse", "main"]);
        assert_ne!(theirs, local);
        let on = Start { remote: true, ..Start::default() };
        // off: the local commit, and nothing said
        let off = make(&home, &d, &names(&["kit/off"])).unwrap();
        assert_eq!((sh(&d, &["rev-parse", "kit/off"]), off.from.as_str(), off.local.as_str()), (local.clone(), "", ""));
        // on: fetched, and the lane starts at the remote's commit, which has the remote's file
        let made = make_with(&home, &d, &names(&["kit/on"]), &on).unwrap();
        assert_eq!((made.from.as_str(), made.local.as_str(), made.base.as_str()), ("origin/main", "", "main"));
        assert_eq!(sh(&d, &["rev-parse", "kit/on"]), theirs);
        assert!(Path::new(&made.worktree).join("r.txt").exists());
        // the developer's folder: its branch has not moved, only the remote-tracking branch was fetched
        assert_eq!((sh(&d, &["rev-parse", "main"]), git_branch::branch(&d)), (local.clone(), "main".to_string()));
        let rec = records(&home).into_iter().find(|(_, r)| r.branch == "kit/on").unwrap().1;
        assert_eq!(rec.at, theirs);
        // the base is the same local branch name, so the count of its own commits reads against it
        assert_eq!(git_branch::branch(Path::new(&made.worktree)), "kit/on");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn starts_from_the_local_commit_and_says_why_when_the_remote_cannot_be_used() {
        let Some((home, d)) = repo("local-why") else { return };
        let on = Start { remote: true, ..Start::default() };
        // no remote at all
        let a = make_with(&home, &d, &names(&["kit/a"]), &on).unwrap();
        assert_eq!((a.from.as_str(), a.local.as_str()), ("", "no_remote"));
        let bare = with_origin(&home, &d);
        // the remote cannot be reached: the fetch fails, and the lane still starts
        fs::rename(&bare, home.join("moved.git")).unwrap();
        let b = make_with(&home, &d, &names(&["kit/b"]), &on).unwrap();
        assert_eq!((b.from.as_str(), b.local.as_str()), ("", "fetch_failed"));
        fs::rename(home.join("moved.git"), &bare).unwrap();
        // the local branch has commits the remote lacks: the lane starts from them, and does not lose them
        commit_in(&d, "mine.txt", "local only\n");
        let c = make_with(&home, &d, &names(&["kit/c"]), &on).unwrap();
        assert_eq!((c.from.as_str(), c.local.as_str()), ("", "ahead"));
        assert!(Path::new(&c.worktree).join("mine.txt").exists());
        // both moved: neither is the latest, so the local one, again with its own commits
        advance_remote(&home, &bare, "r.txt");
        let e = make_with(&home, &d, &names(&["kit/e"]), &on).unwrap();
        assert_eq!((e.from.as_str(), e.local.as_str()), ("", "diverged"));
        assert!(Path::new(&e.worktree).join("mine.txt").exists());
        // a detached folder has no base branch to ask the remote about
        let head = sh(&d, &["rev-parse", "HEAD"]);
        sh(&d, &["checkout", "-q", "--detach", &head]);
        let f = make_with(&home, &d, &names(&["kit/f"]), &on).unwrap();
        assert_eq!((f.from.as_str(), f.local.as_str()), ("", "detached"));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn starting_from_the_remote_never_writes_over_a_file_git_ignores_in_the_developer_s_folder() {
        let Some((home, d)) = repo("remote-ignored") else { return };
        let bare = with_origin(&home, &d);
        fs::create_dir_all(d.join(".git/info")).unwrap();
        fs::write(d.join(".git/info/exclude"), ".env\n").unwrap();
        fs::write(d.join(".env"), "TOKEN=mine\n").unwrap();
        // the remote's main brings a tracked `.env`
        let other = home.join("other");
        sh(&home, &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
        fs::write(other.join(".env"), "TOKEN=theirs\n").unwrap();
        sh(&other, &["add", "-f", ".env"]);
        sh(&other, &["commit", "-q", "-m", "env"]);
        sh(&other, &["push", "-q", "origin", "main"]);
        let mine = sh(&d, &["rev-parse", "HEAD"]);
        let made = make_with(&home, &d, &names(&["kit/env"]), &Start { remote: true, ..Start::default() }).unwrap();
        assert_eq!(made.from, "origin/main");
        // the fetch moved only the remote-tracking branch; the checkout is a new folder, so the developer's file is theirs alone
        assert_eq!(fs::read_to_string(d.join(".env")).unwrap(), "TOKEN=mine\n");
        assert_eq!(sh(&d, &["rev-parse", "HEAD"]), mine);
        assert_eq!(fs::read_to_string(Path::new(&made.worktree).join(".env")).unwrap(), "TOKEN=theirs\n");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn the_remote_is_the_one_the_base_tracks_else_origin_and_a_missing_folder_falls_back() {
        let Some((home, d)) = repo("tracks") else { return };
        let bare = with_origin(&home, &d);
        // main tracks a remote named upstream whose branch is called trunk; origin also has a main that is not the one
        let up = home.join("upstream.git");
        fs::create_dir_all(&up).unwrap();
        sh(&up, &["init", "-q", "--bare"]);
        sh(&d, &["remote", "add", "upstream", up.to_str().unwrap()]);
        sh(&d, &["push", "-q", "upstream", "main:trunk"]);
        sh(&d, &["config", "branch.main.remote", "upstream"]);
        sh(&d, &["config", "branch.main.merge", "refs/heads/trunk"]);
        let other = home.join("other");
        sh(&home, &["clone", "-q", up.to_str().unwrap(), other.to_str().unwrap()]);
        sh(&other, &["checkout", "-q", "trunk"]);
        commit_in(&other, "t.txt", "trunk\n");
        sh(&other, &["push", "-q", "origin", "trunk"]);
        let trunk = sh(&other, &["rev-parse", "HEAD"]);
        let on = Start { remote: true, ..Start::default() };
        let made = make_with(&home, &d, &names(&["kit/t"]), &on).unwrap();
        assert_eq!((made.from.as_str(), sh(&d, &["rev-parse", "kit/t"])), ("upstream/trunk", trunk));
        // a branch that tracks nothing is the same name on origin
        sh(&d, &["checkout", "-q", "-b", "feature"]);
        let feature = advance_remote_branch(&home, &bare, "feature");
        let made = make_with(&home, &d, &names(&["kit/f"]), &on).unwrap();
        assert_eq!((made.from.as_str(), sh(&d, &["rev-parse", "kit/f"])), ("origin/feature", feature));
        let _ = fs::remove_dir_all(home);
    }

    /// Creates `branch` on the remote one commit past `main`, from a second clone.
    fn advance_remote_branch(home: &Path, bare: &Path, branch: &str) -> String {
        let other = home.join("other2");
        let _ = fs::remove_dir_all(&other);
        sh(home, &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
        sh(&other, &["checkout", "-q", "-b", branch]);
        commit_in(&other, "f.txt", "feature\n");
        sh(&other, &["push", "-q", "origin", branch]);
        sh(&other, &["rev-parse", "HEAD"])
    }

    /// A lane with `kit/<name>` made, optionally pushed, in a repository with an origin.
    fn pushed_lane(home: &Path, d: &Path, name: &str) -> Made {
        let made = make(home, d, &names(&[&format!("kit/{name}")])).unwrap();
        let wt = Path::new(&made.worktree);
        commit_in(wt, &format!("{name}.txt"), "work\n");
        sh(wt, &["push", "-q", "origin", &made.branch]);
        made
    }

    #[test]
    fn a_clean_up_removes_a_folder_with_nothing_of_its_own_and_keeps_the_branch() {
        let Some((home, d)) = repo("release-ok") else { return };
        with_origin(&home, &d);
        let made = pushed_lane(&home, &d, "done");
        assert_eq!(release(&home, &made.worktree, true), Ok(Released { removed: true, ..Released::default() }));
        assert!(!Path::new(&made.worktree).exists());
        assert!(!sh(&d, &["branch", "--list", "kit/done"]).is_empty(), "the branch stays");
        assert!(!lanes_dir(&home).join("web-app/done.json").exists());
        // a folder already removed by hand: only git's note and the record go
        let gone = make(&home, &d, &names(&["kit/gone"])).unwrap();
        fs::remove_dir_all(&gone.worktree).unwrap();
        assert_eq!(release(&home, &gone.worktree, true).map(|r| r.removed), Ok(true));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_clean_up_never_removes_a_folder_with_work_of_its_own() {
        let Some((home, d)) = repo("release-keep") else { return };
        with_origin(&home, &d);
        let keeps = |home: &Path, made: &Made, code: &str| {
            let r = release(home, &made.worktree, true).unwrap();
            assert_eq!((r.removed, r.kept.as_deref()), (false, Some(code)), "{code}: {r:?}");
            assert!(Path::new(&made.worktree).join(".git").exists(), "{code}: the folder is still there");
        };
        // a changed tracked file
        let a = pushed_lane(&home, &d, "a");
        fs::write(Path::new(&a.worktree).join("a.txt"), "changed\n").unwrap();
        keeps(&home, &a, "changes");
        // a staged file
        let b = pushed_lane(&home, &d, "b");
        fs::write(Path::new(&b.worktree).join("staged.txt"), "x\n").unwrap();
        sh(Path::new(&b.worktree), &["add", "staged.txt"]);
        keeps(&home, &b, "changes");
        // an untracked file that is not ignored, in a folder below
        let c = pushed_lane(&home, &d, "c");
        fs::create_dir_all(Path::new(&c.worktree).join("apps/web/new")).unwrap();
        fs::write(Path::new(&c.worktree).join("apps/web/new/x.txt"), "x\n").unwrap();
        keeps(&home, &c, "changes");
        // a commit on no remote
        let e = make(&home, &d, &names(&["kit/e"])).unwrap();
        commit_in(Path::new(&e.worktree), "e.txt", "unpushed\n");
        let r = release(&home, &e.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref(), r.unpushed), (false, Some("unpushed"), Some(1)));
        // with no remote at all every commit of the branch is unpushed
        // a rebase in progress, with nothing changed in the files
        let f = pushed_lane(&home, &d, "f");
        let gd = sh(Path::new(&f.worktree), &["rev-parse", "--absolute-git-dir"]);
        fs::create_dir_all(Path::new(&gd).join("rebase-merge")).unwrap();
        keeps(&home, &f, "busy");
        // what git ignores goes with the folder, so it never keeps one
        let g = pushed_lane(&home, &d, "g");
        fs::create_dir_all(Path::new(&g.worktree).join("node_modules/x")).unwrap();
        fs::write(Path::new(&g.worktree).join("node_modules/x/i.js"), "x\n").unwrap();
        assert_eq!(release(&home, &g.worktree, true).map(|r| r.removed), Ok(true));
        // and nothing that was kept lost a file
        assert_eq!(fs::read_to_string(Path::new(&a.worktree).join("a.txt")).unwrap(), "changed\n");
        assert!(Path::new(&c.worktree).join("apps/web/new/x.txt").exists() && Path::new(&e.worktree).join("e.txt").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_clean_up_keeps_a_folder_holding_files_git_ignores_that_are_the_developer_s_and_names_them() {
        let Some((home, d)) = repo("release-ignored") else { return };
        with_origin(&home, &d);
        // the repository ignores local settings and databases (its exclude file is every worktree's)
        fs::create_dir_all(d.join(".git/info")).unwrap();
        fs::write(d.join(".git/info/exclude"), ".env.local\n*.db\ndata/\n").unwrap();
        let a = pushed_lane(&home, &d, "env");
        let wt = Path::new(&a.worktree);
        fs::write(wt.join(".env.local"), "KEY=only-here\n").unwrap();
        fs::write(wt.join("dev.db"), "rows\n").unwrap();
        fs::create_dir_all(wt.join("data/uploads")).unwrap();
        fs::write(wt.join("data/uploads/photo.jpg"), "x").unwrap();
        let r = release(&home, &a.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("ignored")), "{r:?}");
        assert_eq!(r.ignored, vec![".env.local".to_string(), "data/".into(), "dev.db".into()]);
        assert_eq!(fs::read_to_string(wt.join(".env.local")).unwrap(), "KEY=only-here\n");
        assert!(wt.join("dev.db").exists() && wt.join("data/uploads/photo.jpg").exists());
        // the kept list names them too, so a folder kept after its chat was deleted says why
        let kept = list(&home, &d).unwrap().into_iter().find(|k| k.worktree == a.worktree).unwrap();
        assert_eq!(kept.ignored, vec![".env.local".to_string(), "data/".into(), "dev.db".into()]);
        // the merged clean-up's path (no remote proof asked) keeps it the same way
        assert_eq!(release(&home, &a.worktree, false).unwrap().kept.as_deref(), Some("ignored"));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_clean_up_still_takes_what_a_project_rebuilds_and_the_agent_settings_the_app_copied_in() {
        let Some((home, d)) = repo("release-rebuilt") else { return };
        with_origin(&home, &d);
        // the developer's own agent settings, which the lane brings in ignored (lane_config.rs)
        fs::create_dir_all(d.join(".git/info")).unwrap();
        fs::write(d.join(".git/info/exclude"), ".mcp.json\ntarget/\n.next/\n.DS_Store\n").unwrap();
        fs::write(d.join(".mcp.json"), "{}\n").unwrap();
        fs::create_dir_all(d.join(".claude")).unwrap();
        fs::write(d.join(".claude/settings.local.json"), "{}\n").unwrap();
        let a = pushed_lane(&home, &d, "deps");
        assert_eq!(a.config, 2, "{a:?}");
        let wt = Path::new(&a.worktree);
        // an agent writes its own local setting (an "always allow"), and the lane installs and builds
        fs::write(wt.join(".claude/settings.local.json"), "{\"allow\":[\"x\"]}\n").unwrap();
        for f in ["node_modules/q/index.js", "apps/web/node_modules/r/i.js", "target/debug/app", ".next/cache/x", ".DS_Store"] {
            fs::create_dir_all(wt.join(f).parent().unwrap()).unwrap();
            fs::write(wt.join(f), "x").unwrap();
        }
        assert_eq!(list(&home, &d).unwrap()[0].ignored, Vec::<String>::new());
        assert_eq!(release(&home, &a.worktree, true).map(|r| r.removed), Ok(true));
        assert!(!wt.exists());
        // the developer's own copies stay in their folder
        assert!(d.join(".mcp.json").exists() && d.join(".claude/settings.local.json").exists());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_clean_up_with_no_remote_keeps_a_branch_with_commits_and_removes_one_with_none() {
        let Some((home, d)) = repo("release-noremote") else { return };
        let fresh = make(&home, &d, &names(&["kit/fresh"])).unwrap();
        // no remote: main's own commit is on no remote either, so nothing here is "pushed"
        let r = release(&home, &fresh.worktree, true).unwrap();
        assert_eq!((r.removed, r.kept.as_deref()), (false, Some("unpushed")));
        // the page's other path (a merged lane) has its own proof of the commits and asks for no remote
        let r = release(&home, &fresh.worktree, false).unwrap();
        assert!(r.removed);
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_clean_up_never_passes_a_force_flag_so_git_s_own_refusal_keeps_the_folder() {
        let Some((home, d)) = repo("release-noforce") else { return };
        with_origin(&home, &d);
        let made = pushed_lane(&home, &d, "locked");
        // git's own refusal to remove a locked worktree is not got past
        sh(&d, &["worktree", "lock", &made.worktree]);
        let r = release(&home, &made.worktree, true).unwrap();
        assert!(!r.removed, "{r:?}");
        assert!(Path::new(&made.worktree).join("a.txt").exists());
        sh(&d, &["worktree", "unlock", &made.worktree]);
        assert!(release(&home, &made.worktree, true).unwrap().removed);
        let _ = fs::remove_dir_all(home);
    }
}
