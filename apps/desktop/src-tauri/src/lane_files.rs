//! Files beside a lane (items 149, 165 and 255). The lane's own runner supplies git's environment and config guards.
//! Only relative, listed paths are accepted. Links are resolved before the containment and git-metadata checks. The list also
//! carries git's own marks for the files it holds (`marks`, item 255), read with `git status` through the same runner and
//! checks, so the tree beside the lane can show which files are added, modified, untracked or in conflict.
use crate::{folder_open, lane::Git, lane_diff, tasks::mask_secrets};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
    time::{Duration, Instant},
};

#[path = "lane_file_write.rs"]
pub mod write;

const MAX_PATHS: usize = 20_000;
const MAX_TEXT: usize = 256 * 1024;
const MAX_SOURCE: usize = 2 * 1024 * 1024;
const MAX_MATCHES: usize = 500;
const MAX_SEARCH: usize = 1024 * 1024;
const BUDGET: Duration = Duration::from_secs(15);
const ENV: &[(&str, &str)] = &[("GIT_LITERAL_PATHSPECS", "1"), ("GIT_PAGER", "cat")];

#[derive(Debug, Serialize)]
pub struct Files {
    pub paths: Vec<String>,
    pub cut: bool,
    /// git's marks for some of `paths` (item 255), or None when git could not say. A path with no mark here is unchanged.
    pub marks: Option<Vec<Marked>>,
}
/// One file's mark from git's own status, the folder against HEAD: `added` (new in the index), `modified`, `untracked` or
/// `conflict` (a path a merge left unmerged). Only paths the list itself holds are ever marked.
#[derive(Debug, Serialize, PartialEq)]
pub struct Marked {
    pub path: String,
    pub mark: &'static str,
}
#[derive(Debug, Serialize)]
pub struct Hit {
    pub path: String,
    pub row: u32,
    pub text: String,
}
#[derive(Debug, Serialize)]
pub struct Search {
    pub hits: Vec<Hit>,
    pub cut: bool,
}
#[derive(Debug, Serialize)]
pub struct FileView {
    pub path: String,
    pub kind: String,
    pub content: String,
    pub cut: bool,
    pub hash: Option<String>,
    pub tracked: bool,
}

fn plain(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && !path.contains(['\0', '\\'])
        && !path.starts_with('~')
        && !(path.as_bytes().get(1) == Some(&b':') && path.as_bytes()[0].is_ascii_alphabetic())
        && path
            .split('/')
            .all(|s| !s.is_empty() && s != "." && s != ".." && !s.eq_ignore_ascii_case(".git"))
        && Path::new(path)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

/// The stricter page boundary precedes item 148's real-path check, which also checks that the target is a file.
fn relative_name(dir: &Path, real: &Path) -> Result<String, String> {
    Ok(real
        .strip_prefix(dir)
        .map_err(|_| "path_refused")?
        .to_string_lossy()
        .replace(std::path::MAIN_SEPARATOR, "/"))
}

fn checked(dir: &Path, path: &str) -> Result<PathBuf, String> {
    if !plain(path) || mask_secrets(path) != path {
        return Err("path_refused".into());
    }
    let real = folder_open::file_in_folder(dir, path, None).map_err(|_| "path_refused")?;
    if !plain(&relative_name(dir, &real)?) {
        return Err("path_refused".into());
    }
    Ok(real)
}

fn opened(home: &Path, worktree: &str) -> Result<(Git, PathBuf), String> {
    let (git, wt, _) = lane_diff::opened(home, worktree)?;
    let dir = Path::new(worktree)
        .canonicalize()
        .map_err(|_| "not_a_lane")?;
    // A session started in a project subfolder still reads only that subfolder of its own worktree.
    if !dir.starts_with(wt.canonicalize().map_err(|_| "not_a_lane")?) {
        return Err("not_a_lane".into());
    }
    Ok((git, dir))
}

fn left(began: Instant) -> Result<Duration, String> {
    BUDGET
        .checked_sub(began.elapsed())
        .filter(|d| !d.is_zero())
        .ok_or("time_limit".into())
}

fn listed(git: &Git, dir: &Path, began: Instant) -> Result<Files, String> {
    let got = git
        .run_with(
            dir,
            &[
                "ls-files",
                "--cached",
                "--others",
                "--exclude-standard",
                "-z",
            ],
            left(began)?,
            ENV,
        )
        .map_err(|_| "unread")?;
    let mut cut = got.out.len() >= crate::tasks::MAX_OUT as usize
        || (!got.out.is_empty() && !got.out.ends_with('\0'));
    if got.code != Some(0) && !cut {
        return Err("unread".into());
    }
    let mut paths = Vec::new();
    let mut seen = HashSet::new();
    let complete = got.out.rsplit_once('\0').map_or("", |(s, _)| s);
    let allowed: HashSet<&str> = complete.split('\0').take(MAX_PATHS).collect();
    for (n, path) in complete.split('\0').filter(|p| !p.is_empty()).enumerate() {
        if n >= MAX_PATHS || left(began).is_err() {
            cut = true;
            break;
        }
        let Ok(real) = checked(dir, path) else {
            continue;
        };
        let target = relative_name(dir, &real)?;
        // A tracked link must not turn an ignored target into a readable file.
        if allowed.contains(target.as_str()) && seen.insert(path.to_string()) {
            paths.push(path.to_string());
        }
    }
    paths.sort_unstable();
    Ok(Files {
        paths,
        cut,
        marks: None,
    })
}

/// The mark of one `git status --porcelain=v1` entry, whose two columns are `x` (the index) and `y` (the folder), or None for a
/// file that is clean, ignored or gone. The unmerged pairs are the seven git lists (`DD AU UD UA DU AA UU`), so a conflict is
/// never drawn as a plain change. A file new in the index stays `added` when it was edited since (`AM`), and an intent-to-add
/// (` A`, from `git add -N`) is added too.
fn mark_of(x: u8, y: u8) -> Option<&'static str> {
    match (x, y) {
        (b'?', b'?') => Some("untracked"),
        (b'U', _) | (_, b'U') | (b'A', b'A') | (b'D', b'D') => Some("conflict"),
        (b'A', _) | (_, b'A') => Some("added"),
        (b'M' | b'T' | b'R' | b'C', _) | (_, b'M' | b'T') => Some("modified"),
        _ => None,
    }
}

/// How strong a mark is when git reports one path twice (a file deleted from the index and made again is `D ` and `??`): the
/// lower is kept.
fn strength(mark: &str) -> u8 {
    match mark {
        "conflict" => 0,
        "modified" => 1,
        "added" => 2,
        _ => 3,
    }
}

/// The marks in `git status --porcelain=v1 -z` output `out`, for the listed paths only. `prefix` is the folder the lane works
/// in, relative to the repository's root (`apps/web/` for a lane started in a subfolder, empty at the root): porcelain names
/// every path from the root whatever the folder it runs in, so the prefix comes off and a path outside it is dropped. Sorted by
/// path. An entry this does not understand is skipped, never guessed at.
fn parse_marks(out: &str, prefix: &str, listed: &HashSet<&str>) -> Vec<Marked> {
    let mut found: HashMap<&str, &'static str> = HashMap::new();
    for entry in out.split('\0').filter(|e| !e.is_empty()) {
        let bytes = entry.as_bytes();
        // `XY ` and then a name
        if bytes.len() < 4 || bytes[2] != b' ' {
            continue;
        }
        let Some(rest) = entry.get(3..).and_then(|p| p.strip_prefix(prefix)) else {
            continue;
        };
        let (Some(mark), Some(&path)) = (mark_of(bytes[0], bytes[1]), listed.get(rest)) else {
            continue;
        };
        let best = found.entry(path).or_insert(mark);
        if strength(mark) < strength(best) {
            *best = mark;
        }
    }
    let mut marks: Vec<Marked> = found
        .into_iter()
        .map(|(path, mark)| Marked {
            path: path.into(),
            mark,
        })
        .collect();
    marks.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    marks
}

/// git's own marks for the listed paths: the folder against HEAD as `git status` says it, through the lane's runner (no hook,
/// no file monitor, no optional lock, never into a submodule) and the same budget as the list. `--no-renames` leaves a rename
/// as a deletion and an added file, so every entry is one path and the new name is `added`; `--untracked-files=all` names each
/// new file and not only the folder that holds it. None when git could not say whole and in time, so a half-read answer never
/// marks some files and leaves the rest looking unchanged. Work the lane's agent already committed is not marked: the Diff's
/// All changes shows that.
fn marks(git: &Git, dir: &Path, listed: &[String], began: Instant) -> Option<Vec<Marked>> {
    // The prefix is a git call like the status, so it too gets only what is left of the list's budget: with the runner's own limit a
    // slow one could carry the whole answer past the time the page was promised.
    let root = git
        .run_for(dir, &["rev-parse", "--show-prefix"], left(began).ok()?)
        .ok()
        .filter(|r| r.code == Some(0))?;
    let prefix = root.out.strip_suffix('\n').unwrap_or(&root.out);
    let got = git
        .run_with(
            dir,
            &[
                "status",
                "--porcelain=v1",
                "-z",
                "--no-renames",
                "--untracked-files=all",
                "--ignore-submodules=all",
            ],
            left(began).ok()?,
            ENV,
        )
        .ok()?;
    if got.code != Some(0)
        || got.out.len() >= crate::tasks::MAX_OUT as usize
        || (!got.out.is_empty() && !got.out.ends_with('\0'))
    {
        return None;
    }
    let wanted: HashSet<&str> = listed.iter().map(String::as_str).collect();
    Some(parse_marks(&got.out, prefix, &wanted))
}

pub fn list(home: &Path, worktree: &str) -> Result<Files, String> {
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let mut files = listed(&git, &dir, began)?;
    files.marks = marks(&git, &dir, &files.paths, began);
    Ok(files)
}

/// `-e` consumes the query even when it begins with `-`; `--` ends revisions/options before the checked literal paths.
fn grep_args<'a>(query: &'a str, paths: &'a [String]) -> Vec<&'a str> {
    let mut args = vec![
        "grep",
        "--no-ext-grep",
        "--no-textconv",
        "--no-recurse-submodules",
        "--no-color",
        "--no-heading",
        "--no-break",
        "--no-column",
        "--no-full-name",
        "--untracked",
        "--exclude-standard",
        "-I",
        "-F",
        "-z",
        "-n",
        "-H",
        "--threads=1",
        "-e",
        query,
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    args
}

fn parse_hits(
    raw: &str,
    dir: &Path,
    hits: &mut Vec<Hit>,
    bytes: &mut usize,
    began: Instant,
) -> bool {
    let mut rest = raw;
    let mut hidden = HashMap::new();
    while !rest.is_empty() {
        if left(began).is_err() {
            return true;
        }
        let Some((path, tail)) = rest.split_once('\0') else {
            return true;
        };
        let Some((row, tail)) = tail.split_once('\0') else {
            return true;
        };
        let Some((text, tail)) = tail.split_once('\n') else {
            return true;
        };
        rest = tail;
        let Ok(row) = row.parse::<u32>() else {
            return true;
        };
        let Ok(real) = checked(dir, path) else {
            continue;
        };
        // A grep line alone loses the context of a PEM block or a provider token split across lines. Check the complete
        // bounded source once per file and withhold snippets if any masking is needed or the context cannot be read whole.
        let hide = *hidden.entry(path.to_string()).or_insert_with(|| {
            let mut source = Vec::new();
            let Ok(file) = open_checked(dir, &real) else {
                return true;
            };
            if file
                .take((MAX_SOURCE + 1) as u64)
                .read_to_end(&mut source)
                .is_err()
                || source.len() > MAX_SOURCE
            {
                return true;
            }
            let Ok(source) = std::str::from_utf8(&source) else {
                return true;
            };
            mask_secrets(source) != source
        });
        let text = if hide {
            "••••".to_string()
        } else {
            mask_secrets(text)
        };
        if hits.len() >= MAX_MATCHES || *bytes + text.len() > MAX_SEARCH {
            return true;
        }
        *bytes += text.len();
        hits.push(Hit {
            path: path.into(),
            row,
            text,
        });
    }
    false
}

pub fn search(home: &Path, worktree: &str, query: &str) -> Result<Search, String> {
    if query.is_empty() || query.len() > 4096 || query.contains(['\0', '\n', '\r']) {
        return Err("query_refused".into());
    }
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let files = listed(&git, &dir, began)?;
    let mut out = Search {
        hits: Vec::new(),
        cut: files.cut,
    };
    let mut bytes = 0;
    // Small batches stay below the OS argument limit even when every path is long.
    for paths in files.paths.chunks(16) {
        let Ok(time) = left(began) else {
            out.cut = true;
            break;
        };
        let got = match git.run_with(&dir, &grep_args(query, paths), time, ENV) {
            Ok(got) => got,
            Err(_) => {
                out.cut = true;
                break;
            }
        };
        if !matches!(got.code, Some(0) | Some(1)) && got.out.len() < crate::tasks::MAX_OUT as usize
        {
            return Err("unread".into());
        }
        if parse_hits(&got.out, &dir, &mut out.hits, &mut bytes, began)
            || got.out.len() >= crate::tasks::MAX_OUT as usize
        {
            out.cut = true;
            break;
        }
    }
    Ok(out)
}

fn listed_path(git: &Git, dir: &Path, path: &str, began: Instant) -> Result<PathBuf, String> {
    let real = checked(dir, path)?;
    let target = relative_name(dir, &real)?;
    let got = git
        .run_with(
            dir,
            &[
                "ls-files",
                "--cached",
                "--others",
                "--exclude-standard",
                "-z",
                "--",
                path,
                &target,
            ],
            left(began)?,
            ENV,
        )
        .map_err(|_| "unread")?;
    let allowed: HashSet<_> = got.out.split_terminator('\0').collect();
    if got.code != Some(0) || !allowed.contains(path) || !allowed.contains(target.as_str()) {
        return Err("path_refused".into());
    }
    Ok(real)
}

/// Walk the canonical path from an open root without following links again, including in an ancestor swapped during the read.
#[cfg(unix)]
fn open_checked(dir: &Path, real: &Path) -> Result<fs::File, String> {
    use std::{
        ffi::CString,
        os::{
            fd::{AsRawFd, FromRawFd},
            unix::ffi::OsStrExt,
        },
    };
    real.strip_prefix(dir).map_err(|_| "path_refused")?;
    // Start at the filesystem root so replacing the lane root or any ancestor with a link cannot redirect this read.
    let mut file = fs::File::open("/").map_err(|_| "unread")?;
    let parts: Vec<_> = real
        .components()
        .filter(|c| matches!(c, Component::Normal(_)))
        .collect();
    for (i, part) in parts.iter().enumerate() {
        let name = CString::new(part.as_os_str().as_bytes()).map_err(|_| "path_refused")?;
        let flags = libc::O_RDONLY
            | libc::O_NOFOLLOW
            | libc::O_NONBLOCK
            | libc::O_CLOEXEC
            | if i + 1 < parts.len() {
                libc::O_DIRECTORY
            } else {
                0
            };
        let fd = unsafe { libc::openat(file.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err("path_refused".into());
        }
        file = unsafe { fs::File::from_raw_fd(fd) };
    }
    if !file.metadata().map_err(|_| "unread")?.is_file() {
        return Err("path_refused".into());
    }
    Ok(file)
}

#[cfg(not(unix))]
fn open_checked(dir: &Path, real: &Path) -> Result<fs::File, String> {
    let file = fs::File::open(real).map_err(|_| "unread")?;
    checked(dir, &relative_name(dir, real)?)?;
    if !file.metadata().map_err(|_| "unread")?.is_file() {
        return Err("path_refused".into());
    }
    Ok(file)
}

fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

fn view_of(path: &str, bytes: &[u8]) -> FileView {
    let mut out = FileView {
        path: path.into(),
        kind: "binary".into(),
        content: String::new(),
        cut: bytes.len() > MAX_SOURCE,
        hash: None,
        tracked: false,
    };
    if let Some(mime) = image_type(bytes) {
        let lossy = String::from_utf8_lossy(bytes);
        let masked = mask_secrets(&lossy);
        // Metadata can carry keys too. An image needing masking is withheld rather than sent as an opaque base64 bypass.
        if !out.cut && masked == lossy {
            out.kind = "image".into();
            out.content = format!("data:{mime};base64,{}", data_encoding::BASE64.encode(bytes));
        }
        return out;
    }
    if bytes.contains(&0) {
        return out;
    }
    let text = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        Err(err) if out.cut && err.error_len().is_none() => {
            std::str::from_utf8(&bytes[..err.valid_up_to()]).unwrap_or("")
        }
        Err(_) => return out,
    };
    let masked = mask_secrets(text);
    out.kind = if path.to_ascii_lowercase().ends_with(".md")
        || path.to_ascii_lowercase().ends_with(".markdown")
    {
        "markdown"
    } else {
        "text"
    }
    .into();
    out.cut |= masked.len() > MAX_TEXT;
    let mut end = masked.len().min(MAX_TEXT);
    while !masked.is_char_boundary(end) {
        end -= 1;
    }
    out.content = masked[..end].into();
    // A masked or partial preview must never become the source of a destructive save.
    if !out.cut && masked == text {
        out.hash = Some(write::hash(bytes));
    }
    out
}

pub fn read(home: &Path, worktree: &str, path: &str) -> Result<FileView, String> {
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let real = listed_path(&git, &dir, path, began)?;
    let mut bytes = Vec::new();
    open_checked(&dir, &real)?
        .take((MAX_SOURCE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "unread")?;
    let mut view = view_of(path, &bytes);
    view.tracked = write::tracked(&git, &dir, path, began)?;
    Ok(view)
}

/// Item 148 remains the only editor launcher; this adds the lane and relative/listed-path checks before calling it.
pub fn open_editor(
    home: &Path,
    worktree: &str,
    path: &str,
    editor: &str,
    row: Option<u32>,
) -> Result<(), String> {
    let began = Instant::now();
    let (git, dir) = opened(home, worktree)?;
    let real = listed_path(&git, &dir, path, began)?;
    let target = relative_name(&dir, &real)?;
    folder_open::open_in_editor(
        &dir.to_string_lossy(),
        editor,
        Some(&folder_open::At {
            path: target.into(),
            row,
            col: None,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lane::{
        self,
        tests::{names, repo, tmp},
    };

    fn lane(name: &str) -> (PathBuf, PathBuf) {
        let (home, project) = repo(name).expect("git is installed");
        let made = lane::make(&home, &project, &names(&["kit/files"])).unwrap();
        (home, PathBuf::from(made.worktree))
    }

    #[test]
    fn path_boundary_refuses_parent_absolute_git_and_links_out() {
        let root = tmp("files-path");
        let dir = root.join("lane");
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("a.txt"), "safe").unwrap();
        fs::write(dir.join(".git/config"), "private").unwrap();
        fs::write(root.join("outside"), "outside").unwrap();
        assert!(checked(&dir, "a.txt").is_ok());
        for bad in [
            "../outside",
            "x/../a.txt",
            ".git/config",
            ".GIT/config",
            "/absolute",
            "C:\\outside",
            "./a.txt",
            "a.txt/",
            "~/a.txt",
        ] {
            assert_eq!(checked(&dir, bad).unwrap_err(), "path_refused", "{bad}");
        }
        assert!(checked(&dir, dir.join("a.txt").to_str().unwrap()).is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(root.join("outside"), dir.join("out")).unwrap();
            symlink(dir.join(".git/config"), dir.join("metadata")).unwrap();
            symlink(dir.join("a.txt"), dir.join("in")).unwrap();
            assert!(checked(&dir, "out").is_err());
            assert!(checked(&dir, "metadata").is_err());
            assert_eq!(checked(&dir, "in").unwrap(), dir.join("a.txt"));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn lists_and_reads_only_a_lanes_tracked_and_new_files_never_ignored() {
        let (home, wt) = lane("files-list");
        fs::write(wt.join("fresh.md"), "# Hello\n").unwrap();
        fs::create_dir_all(wt.join("node_modules")).unwrap();
        fs::write(wt.join("node_modules/hidden"), "secret").unwrap();
        let files = list(&home, wt.to_str().unwrap()).unwrap();
        assert!(files.paths.contains(&"a.txt".into()) && files.paths.contains(&"fresh.md".into()));
        assert!(files.paths.contains(&"apps/web/b.txt".into()));
        assert!(
            !files.cut
                && !files
                    .paths
                    .iter()
                    .any(|p| p.contains("hidden") || p == ".git")
        );
        assert_eq!(
            read(&home, wt.to_str().unwrap(), "fresh.md").unwrap().kind,
            "markdown"
        );
        for bad in ["node_modules/hidden", "../outside", ".git", "/absolute"] {
            assert!(read(&home, wt.to_str().unwrap(), bad).is_err());
            assert!(open_editor(&home, wt.to_str().unwrap(), bad, "vscode", None).is_err());
        }
        assert_eq!(
            list(&home, home.to_str().unwrap()).unwrap_err(),
            "not_a_lane"
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn list_and_grep_use_the_lanes_runner_with_exact_arguments_and_environment() {
        let home = tmp("files-runner");
        fs::write(home.join("a.txt"), "x").unwrap();
        let spy = home.join("git-spy");
        let argv = home.join("argv");
        let env = home.join("env");
        crate::test_programs::write_program(&spy, format!("#!/bin/sh\nprintf '%s\\0' \"$@\" > '{}'\nprintf '%s\\n' \"$GIT_TERMINAL_PROMPT\" \"$GIT_OPTIONAL_LOCKS\" \"$GIT_LITERAL_PATHSPECS\" \"$GIT_PAGER\" \"$GIT_LFS_SKIP_SMUDGE\" > '{}'\nprintf 'a.txt\\0'\n", argv.display(), env.display()), 0o755);
        let mut git = Git::automatic(&home).unwrap();
        git.exe = spy;
        assert_eq!(
            listed(&git, &home, Instant::now()).unwrap().paths,
            vec!["a.txt"]
        );
        let args = fs::read_to_string(&argv).unwrap();
        assert!(args.ends_with("ls-files\0--cached\0--others\0--exclude-standard\0-z\0"));
        for arg in [
            "core.fsmonitor=false",
            "protocol.ext.allow=never",
            "submodule.recurse=false",
            "maintenance.auto=false",
            "gc.auto=0",
        ] {
            assert!(args.contains(arg));
        }
        assert!(args.contains("core.hooksPath="));
        assert_eq!(fs::read_to_string(&env).unwrap(), "0\n0\n1\ncat\n1\n");
        let paths = vec!["a.txt".into()];
        git.run_with(&home, &grep_args("--help", &paths), BUDGET, ENV)
            .unwrap();
        let args = fs::read_to_string(argv).unwrap();
        assert!(args.ends_with("-e\0--help\0--\0a.txt\0"));
        for arg in [
            "-F",
            "-z",
            "-n",
            "--no-textconv",
            "--no-ext-grep",
            "--no-recurse-submodules",
        ] {
            assert!(args.split('\0').any(|a| a == arg));
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn list_stops_at_twenty_thousand_paths_and_says_cut() {
        let home = tmp("files-cap");
        fs::write(home.join("a"), "x").unwrap();
        // Repeated output exercises the input bound independently of duplicate removal and without 20,001 disk files.
        fs::write(home.join("names"), "a\0".repeat(MAX_PATHS + 1)).unwrap();
        let spy = home.join("git-spy");
        crate::test_programs::write_program(&spy, format!("#!/bin/sh\ncat '{}'\n", home.join("names").display()), 0o755);
        let mut git = Git::automatic(&home).unwrap();
        git.exe = spy;
        let files = listed(&git, &home, Instant::now()).unwrap();
        assert!(files.cut && files.paths.len() <= MAX_PATHS);
        fs::write(home.join("names"), "a\0".repeat(MAX_PATHS)).unwrap();
        assert!(!listed(&git, &home, Instant::now()).unwrap().cut);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn grep_accepts_a_dash_query_literally_and_masks_results_with_nul_filenames() {
        let (home, wt) = lane("files-search");
        let key = format!("ghp_{}", "x".repeat(36));
        fs::write(wt.join("-odd\nname.txt"), format!("--help {key}\nother\n")).unwrap();
        fs::create_dir_all(wt.join("node_modules")).unwrap();
        fs::write(wt.join("node_modules/no.txt"), "--help\n").unwrap();
        let result = search(&home, wt.to_str().unwrap(), "--help").unwrap();
        assert_eq!(result.hits.len(), 1, "{result:?}");
        assert_eq!(result.hits[0].path, "-odd\nname.txt");
        assert_eq!(result.hits[0].row, 1);
        assert!(result.hits[0].text.contains("••••") && !result.hits[0].text.contains(&key));
        assert!(!result.cut);
        assert!(search(&home, wt.to_str().unwrap(), "[not-regex]")
            .unwrap()
            .hits
            .is_empty());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn search_bounds_and_partial_records_are_said() {
        let dir = tmp("files-search-cap");
        fs::write(dir.join("a"), "x").unwrap();
        let mut hits = Vec::new();
        let mut bytes = 0;
        assert!(parse_hits(
            &"a\x001\x00x\n".repeat(MAX_MATCHES + 1),
            &dir,
            &mut hits,
            &mut bytes,
            Instant::now()
        ));
        assert_eq!(hits.len(), MAX_MATCHES);
        assert!(parse_hits(
            "a\x001\x00unfinished",
            &dir,
            &mut hits,
            &mut bytes,
            Instant::now()
        ));
        assert!(left(Instant::now() - BUDGET).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn views_mask_before_cutting_render_markdown_and_images_and_withhold_binary() {
        let key = format!("ghp_{}", "z".repeat(36));
        let text = format!("{} {key} {}", "x".repeat(MAX_TEXT - 20), "y".repeat(128));
        let view = view_of("a.txt", text.as_bytes());
        assert!(
            view.cut
                && view.content.len() <= MAX_TEXT
                && !view.content.contains("ghp_")
                && view.content.contains("••••")
        );
        assert_eq!(view_of("README.md", b"# Hello").kind, "markdown");
        assert_eq!(view_of("a.bin", &[0, 1, 255]).kind, "binary");
        let image = view_of("pic.png", b"\x89PNG\r\n\x1a\nfixture");
        assert_eq!(image.kind, "image");
        assert!(image.content.starts_with("data:image/png;base64,"));
        let unsafe_image = view_of("pic.png", format!("GIF89a {key}").as_bytes());
        assert!(unsafe_image.kind == "binary" && unsafe_image.content.is_empty());
        assert!(view_of("huge.txt", &vec![b'x'; MAX_SOURCE + 1]).cut);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_swapped_after_the_path_check_is_not_opened() {
        let dir = tmp("files-swapped");
        fs::write(dir.join("a"), "x").unwrap();
        let real = checked(&dir, "a").unwrap();
        fs::remove_file(&real).unwrap();
        std::os::unix::fs::symlink("/etc/hosts", &real).unwrap();
        assert!(open_checked(&dir, &real).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_lane_root_swapped_for_an_outside_link_is_not_opened() {
        let root = tmp("files-root-swap");
        let dir = root.join("lane");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a"), "inside").unwrap();
        let real = checked(&dir, "a").unwrap();
        fs::rename(&dir, root.join("old")).unwrap();
        let outside = root.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("a"), "outside").unwrap();
        std::os::unix::fs::symlink(&outside, &dir).unwrap();
        assert!(open_checked(&dir, &real).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_listed_link_cannot_expose_an_ignored_target() {
        let (home, wt) = lane("files-ignored-link");
        fs::create_dir_all(wt.join("node_modules")).unwrap();
        fs::write(wt.join("node_modules/hidden"), "private").unwrap();
        std::os::unix::fs::symlink("node_modules/hidden", wt.join("visible.txt")).unwrap();
        assert!(!list(&home, wt.to_str().unwrap())
            .unwrap()
            .paths
            .contains(&"visible.txt".into()));
        assert!(read(&home, wt.to_str().unwrap(), "visible.txt").is_err());
        assert!(open_editor(&home, wt.to_str().unwrap(), "visible.txt", "vscode", None).is_err());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn search_never_sends_a_private_key_body_without_its_masking_context() {
        let (home, wt) = lane("files-pem");
        let body = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=";
        let pem = format!("-----BEGIN PRIVATE KEY-----\n{body}\n-----END PRIVATE KEY-----\n");
        assert_ne!(mask_secrets(&pem), pem);
        fs::write(wt.join("pem.txt"), &pem).unwrap();
        let result = search(&home, wt.to_str().unwrap(), body).unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].text, "••••");
        let split = format!("ghp_{}\n{}\n", "a".repeat(18), "b".repeat(18));
        assert_ne!(mask_secrets(&split), split);
        fs::write(wt.join("split.txt"), &split).unwrap();
        let result = search(&home, wt.to_str().unwrap(), &"b".repeat(18)).unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].text, "••••");
        fs::remove_dir_all(home).unwrap();
    }

    /// What the page gets of a lane's file is the command's answer as JSON, as Tauri carries it, and since item 205 the page
    /// shows that as it arrives, with no masking of its own. So the core must mask every key the package would, here in
    /// the forms the core missed before it read the package's patterns as JavaScript does: a password on a classic Mac
    /// file's line (lone carriage returns), a value broken by U+0085, and `--password` after U+2028. The values are made up.
    #[test]
    fn a_file_read_or_found_through_the_core_reaches_the_page_masked() {
        let (home, wt) = lane("files-masked");
        let lane = wt.to_str().unwrap();
        let run = "q".repeat(12);
        fs::write(wt.join("mac.yml"), format!("name: shop\rpassword: hunter{run}\rport: 1\r")).unwrap();
        fs::write(wt.join("env.txt"), format!("export DB_PASSWORD=abc\u{85}{run}\nx\u{2028}--password hunter{run}\n")).unwrap();
        for (path, masks) in [("mac.yml", 1), ("env.txt", 2)] {
            let sent = serde_json::to_string(&read(&home, lane, path).unwrap()).unwrap();
            assert!(!sent.contains(&run), "{path}: part of a key reached the page");
            assert_eq!(sent.matches("••••").count(), masks, "{path}");
            let view: serde_json::Value = serde_json::from_str(&sent).unwrap();
            assert!(view["hash"].is_null(), "{path}: a masked view must never become the source of a save");
        }
        // find in files withholds every line of a file that needs masking, so a line alone never shows a key
        let found = serde_json::to_string(&search(&home, lane, "shop").unwrap()).unwrap();
        assert!(!found.contains(&run) && found.contains("••••"), "find in files sent part of a key");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_large_valid_utf8_file_cut_inside_a_character_is_still_text() {
        let text = "文".repeat(MAX_SOURCE / 3 + 3);
        let out = view_of("utf8.txt", &text.as_bytes()[..MAX_SOURCE + 1]);
        assert_eq!(out.kind, "text");
        assert!(out.cut && !out.content.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_full_runner_buffer_with_a_nonzero_exit_still_says_the_list_was_cut() {
        let home = tmp("files-pipe-cap");
        fs::write(home.join("a"), "x").unwrap();
        fs::write(
            home.join("names"),
            "a\0".repeat(crate::tasks::MAX_OUT as usize / 2),
        )
        .unwrap();
        let spy = home.join("git-spy");
        crate::test_programs::write_program(
            &spy,
            format!(
                "#!/bin/sh\ncat '{}'\nexit 7\n",
                home.join("names").display()
            ),
            0o755,
        );
        let mut git = Git::automatic(&home).unwrap();
        git.exe = spy;
        let got = listed(&git, &home, Instant::now()).unwrap();
        assert!(got.cut && got.paths == vec!["a"]);
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn mark_of_reads_each_pair_git_prints_for_a_file_that_still_exists() {
        let cases: [(u8, u8, Option<&str>); 21] = [
            (b'?', b'?', Some("untracked")),
            (b' ', b'M', Some("modified")),
            (b'M', b' ', Some("modified")),
            (b'M', b'M', Some("modified")),
            (b'T', b' ', Some("modified")),
            (b' ', b'T', Some("modified")),
            (b'A', b' ', Some("added")),
            (b'A', b'M', Some("added")),
            (b' ', b'A', Some("added")),
            (b'U', b'U', Some("conflict")),
            (b'A', b'A', Some("conflict")),
            (b'D', b'D', Some("conflict")),
            (b'A', b'U', Some("conflict")),
            (b'U', b'D', Some("conflict")),
            (b'U', b'A', Some("conflict")),
            (b'D', b'U', Some("conflict")),
            (b'D', b' ', None),
            (b' ', b'D', None),
            (b'!', b'!', None),
            (b' ', b' ', None),
            (0xff, b' ', None),
        ];
        for (x, y, want) in cases {
            assert_eq!(mark_of(x, y), want, "{x:?}{y:?}");
        }
    }

    #[test]
    fn parse_marks_keeps_listed_paths_under_the_prefix_and_the_strongest_mark() {
        let listed: HashSet<&str> = [
            "a.txt",
            "b c.txt",
            "-odd\nname",
            "new.md",
            "dir/in.txt",
            "n/new.txt",
        ]
        .into();
        let out = " M a.txt\0A  b c.txt\0?? -odd\nname\0?? ignored.log\0 M elsewhere/x.txt\0\
                   D  new.md\0?? new.md\0UU dir/in.txt\0 M\0??x\0M  ../a.txt\0";
        assert_eq!(
            parse_marks(out, "", &listed),
            vec![
                Marked { path: "-odd\nname".into(), mark: "untracked" },
                Marked { path: "a.txt".into(), mark: "modified" },
                Marked { path: "b c.txt".into(), mark: "added" },
                Marked { path: "dir/in.txt".into(), mark: "conflict" },
                // deleted from the index and made again: the second entry is the one that names a file
                Marked { path: "new.md".into(), mark: "untracked" },
            ]
        );
        // a lane started in a subfolder: porcelain names paths from the repository's root, so the prefix comes off, and a root-level
        // file that happens to share a listed name is not the listed one
        let out = " M apps/web/n/new.txt\0 M a.txt\0?? apps/web/dir/in.txt\0 M apps/webby/a.txt\0";
        assert_eq!(
            parse_marks(out, "apps/web/", &listed),
            vec![
                Marked { path: "dir/in.txt".into(), mark: "untracked" },
                Marked { path: "n/new.txt".into(), mark: "modified" },
            ]
        );
        assert!(parse_marks("", "", &listed).is_empty());
    }

    #[test]
    fn the_list_marks_what_git_status_says_and_nothing_else() {
        let (home, wt) = lane("files-marks");
        let sh = crate::lane::tests::sh;
        // committed work is not marked: the marks are the folder against HEAD
        fs::write(wt.join("apps/web/b.txt"), "committed\n").unwrap();
        fs::write(wt.join("gone.txt"), "x\n").unwrap();
        sh(&wt, &["add", "."]);
        sh(&wt, &["commit", "-q", "-m", "work"]);
        fs::remove_file(wt.join("gone.txt")).unwrap();
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        fs::write(wt.join("staged.txt"), "new\n").unwrap();
        sh(&wt, &["add", "staged.txt"]);
        fs::write(wt.join("fresh.md"), "# New\n").unwrap();
        fs::create_dir_all(wt.join("node_modules")).unwrap();
        fs::write(wt.join("node_modules/hidden"), "x").unwrap();
        let files = list(&home, wt.to_str().unwrap()).unwrap();
        assert_eq!(
            files.marks,
            Some(vec![
                Marked { path: "a.txt".into(), mark: "modified" },
                Marked { path: "fresh.md".into(), mark: "untracked" },
                Marked { path: "staged.txt".into(), mark: "added" },
            ])
        );
        // a deleted file and an ignored one are not in the list, so they are not marked either
        assert!(!files.paths.iter().any(|p| p == "gone.txt" || p.contains("hidden")));
        // the wire shape the page reads (src/code/fileRead.ts `readFiles`)
        let sent = serde_json::to_value(&files).unwrap();
        assert_eq!(sent["marks"][0], serde_json::json!({ "path": "a.txt", "mark": "modified" }));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_merge_conflict_is_marked_as_a_conflict_and_not_a_plain_change() {
        let (home, wt) = lane("files-conflict");
        let sh = crate::lane::tests::sh;
        sh(&wt, &["branch", "other"]);
        fs::write(wt.join("a.txt"), "mine\n").unwrap();
        sh(&wt, &["commit", "-q", "-am", "mine"]);
        sh(&wt, &["checkout", "-q", "other"]);
        fs::write(wt.join("a.txt"), "theirs\n").unwrap();
        sh(&wt, &["commit", "-q", "-am", "theirs"]);
        sh(&wt, &["checkout", "-q", "-"]);
        // the merge itself fails on purpose, so it is not run through `sh`, which asserts success
        let merged = std::process::Command::new("git")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com", "merge", "other"])
            .current_dir(&wt)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .output()
            .expect("git runs");
        assert!(!merged.status.success());
        let files = list(&home, wt.to_str().unwrap()).unwrap();
        assert_eq!(files.marks, Some(vec![Marked { path: "a.txt".into(), mark: "conflict" }]));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn marks_of_a_lane_started_in_a_subfolder_are_named_from_that_folder() {
        let Some((home, d)) = repo("files-marks-prefix") else {
            return;
        };
        let made = lane::make(&home, &d.join("apps/web"), &names(&["kit/y"])).unwrap();
        let wt = PathBuf::from(&made.worktree);
        fs::write(wt.join("a.txt"), "outside the folder\n").unwrap();
        fs::write(wt.join("apps/web/b.txt"), "inside\n").unwrap();
        fs::write(wt.join("apps/web/n.txt"), "new\n").unwrap();
        let got = list(&home, &made.dir).unwrap();
        assert_eq!(got.paths, vec!["b.txt", "n.txt"]);
        assert_eq!(
            got.marks,
            Some(vec![
                Marked { path: "b.txt".into(), mark: "modified" },
                Marked { path: "n.txt".into(), mark: "untracked" },
            ])
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn marks_use_the_lanes_runner_with_exact_arguments_and_say_nothing_when_git_cannot() {
        let home = tmp("files-marks-runner");
        let spy = home.join("git-spy");
        let log = home.join("argv");
        let env = home.join("env");
        let held = vec!["a.txt".to_string()];
        let program = |status: &str| {
            format!(
                "#!/bin/sh\nprintf '%s\\0' \"$@\" >> '{}'\nprintf '\\n' >> '{}'\ncase \"$*\" in\n  *rev-parse*) printf '\\n' ;;\n  *status*) printf '%s\\n' \"$GIT_TERMINAL_PROMPT\" \"$GIT_OPTIONAL_LOCKS\" \"$GIT_LITERAL_PATHSPECS\" \"$GIT_PAGER\" > '{}'\n    {status} ;;\nesac\n",
                log.display(),
                log.display(),
                env.display()
            )
        };
        let mut git = Git::automatic(&home).unwrap();
        git.exe = spy.clone();
        crate::test_programs::write_program(&spy, program("printf ' M a.txt\\0'"), 0o755);
        assert_eq!(
            marks(&git, &home, &held, Instant::now()),
            Some(vec![Marked { path: "a.txt".into(), mark: "modified" }])
        );
        let said = fs::read_to_string(&log).unwrap();
        let status = said.lines().find(|l| l.contains("status")).unwrap();
        assert!(
            status.ends_with("status\0--porcelain=v1\0-z\0--no-renames\0--untracked-files=all\0--ignore-submodules=all\0"),
            "{status:?}"
        );
        for arg in ["core.fsmonitor=false", "protocol.ext.allow=never", "submodule.recurse=false", "maintenance.auto=false", "gc.auto=0", "core.hooksPath="] {
            assert!(status.contains(arg), "{arg}");
        }
        // no prompt, no optional lock (a status must not take the index's lock from the agent's own git), literal paths, no pager
        assert_eq!(fs::read_to_string(&env).unwrap(), "0\n0\n1\ncat\n");
        // each way git can fail to say leaves the marks unread, never half of them
        for status in ["printf ' M a.txt'", "printf ' M a.txt\\0'; exit 128", "exit 3"] {
            crate::test_programs::write_program(&spy, program(status), 0o755);
            assert_eq!(marks(&git, &home, &held, Instant::now()), None, "{status}");
        }
        // the answer was cut at the runner's cap
        fs::write(home.join("big"), "a\0".repeat(crate::tasks::MAX_OUT as usize / 2)).unwrap();
        crate::test_programs::write_program(&spy, program(&format!("cat '{}'", home.join("big").display())), 0o755);
        assert_eq!(marks(&git, &home, &held, Instant::now()), None);
        // no time left: git is not asked at all, not even for the prefix, since each of its calls is held to what the budget has left
        let asked = fs::read_to_string(&log).unwrap();
        assert_eq!(marks(&git, &home, &held, Instant::now() - BUDGET), None);
        assert_eq!(fs::read_to_string(&log).unwrap(), asked);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn grep_overrides_output_settings_and_keeps_colons_in_a_relative_filename() {
        let (home, wt) = lane("files-grep-settings");
        for setting in ["grep.column", "grep.heading", "grep.break", "grep.fullName"] {
            crate::lane::tests::sh(&wt, &["config", setting, "true"]);
        }
        fs::write(wt.join("apps/web/b.txt"), "needle\n").unwrap();
        let result = search(&home, wt.to_str().unwrap(), "needle").unwrap();
        assert!(!result.cut);
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].path, "apps/web/b.txt");
        assert_eq!(result.hits[0].row, 1);
        assert_eq!(result.hits[0].text, "needle");
        #[cfg(unix)]
        {
            fs::write(wt.join("notes:today.txt"), "colon needle\n").unwrap();
            let result = search(&home, wt.to_str().unwrap(), "colon needle").unwrap();
            assert_eq!(result.hits[0].path, "notes:today.txt");
        }
        assert!(!plain("C:/outside") && !plain("C:outside"));
        fs::remove_dir_all(home).unwrap();
    }
}
