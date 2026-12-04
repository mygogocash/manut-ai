//! The one exception to "a lane brings the committed tree only" (`lane.rs`, docs/code-editor.md "Where a lane works"): the
//! project's own agent settings that git does not hold. A lane's folder is a fresh checkout, so without this a coding agent
//! in it would miss the MCP servers, skills, commands and local settings the person keeps in the project but never committed
//! (an untracked or ignored `.mcp.json`, `.claude/settings.local.json`, skills under `.claude/skills` or `.agents/skills`).
//!
//! What comes: only the files named in [`PROJECT_FILES`], each found in each CLI's own documentation, that git does not track
//! in the developer's folder, at the repository's top and in each folder down to the one the session started in. Nothing
//! else git ignores comes along (dependencies, build output, `.env`): those stay out for the reasons `lane.rs` gives.
//!
//! A skill the person keeps as a link (to a folder of skills they share between projects) or as a nested repository (a
//! skill cloned into the skills folder) comes resolved (item 257): its plain files are copied, never the link and never the
//! nested repository's git data, read with no git and no link followed inside it ([`skill_files`]). Any other link stays.
//!
//! Copied, never linked: the lane's agent writes its own local settings (an "always allow" lands in a settings file), and a
//! link would carry that write into the developer's folder, which a lane never changes. A copy is the lane's own and goes
//! with the lane's folder.
//!
//! Never committed, never kept elsewhere: a copy stays only when git ignores it in the lane. Either the lane's own rules
//! already ignore it (the committed `.gitignore` files, the repository's `info/exclude` or the person's global excludes,
//! where Claude Code puts `**/.claude/settings.local.json`), or the copy is in an agent folder (`.claude`, `.codex`,
//! `.agents`) the lane did not have, which the app then makes with a `.gitignore` of `*` that ignores itself too. A copy
//! that git would still list as new is taken back at once and counted as stayed, so `git add -A` can never pick one up,
//! a turn's snapshot (which leaves out what git ignores) never stores one, a clean-up still sees the folder as clean, and
//! `git worktree remove` takes the copies with the folder.

use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use crate::lane::Git;

/// The project files a coding agent reads its own settings from, by the name each CLI's documentation gives (Claude Code:
/// code.claude.com/docs/en/claude-directory, `settings`, `mcp`, `skills`; Codex: its `config-basic`, `agents-md` and
/// `build-skills` pages; Gemini CLI and OpenCode (item 257): the pages and commits named in
/// `docs/decisions/257-lane-folder-inputs.md`). A folder brings every file in it.
///
/// OpenCode's `.opencode/plugins` and `.opencode/tools` are left out: they are programs, which need the packages
/// `.opencode/package.json` installs, and a lane brings no installed package. Gemini's `.gemini/.env` is left out as every
/// `.env` is.
pub(crate) const PROJECT_FILES: [&str; 27] = [
    // Claude Code
    ".mcp.json",
    "CLAUDE.md",
    "CLAUDE.local.md",
    ".claude/CLAUDE.md",
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".claude/skills",
    ".claude/commands",
    ".claude/agents",
    ".claude/output-styles",
    ".claude/rules",
    ".claude/workflows",
    // Codex
    "AGENTS.md",
    "AGENTS.override.md",
    ".codex/config.toml",
    ".agents/skills",
    // Gemini CLI (`docs/cli/gemini-md.md`, `custom-commands.md`, `skills.md`, `settings.md`)
    "GEMINI.md",
    ".gemini/settings.json",
    ".gemini/commands",
    ".gemini/skills",
    // OpenCode (`config.mdx`, `skills.mdx`, `commands.mdx`, `agents.mdx`); it reads `.claude/skills` and `.agents/skills` too
    "opencode.json",
    "opencode.jsonc",
    ".opencode/opencode.json",
    ".opencode/opencode.jsonc",
    ".opencode/skills",
    ".opencode/commands",
    ".opencode/agents",
];

/// The agent folders the app may make in a lane, with a `.gitignore` of `*` in each, when the lane has no such folder.
const OWN_FOLDERS: [&str; 5] = [".claude", ".codex", ".agents", ".gemini", ".opencode"];

/// The folders of [`PROJECT_FILES`] whose entries are skills, one folder each. An entry there that is a link, or a nested
/// repository (git lists a folder with its own `.git` as one entry, `name/`), is resolved ([`skill_files`]): its content
/// comes, never the link or the repository's git data.
const SKILL_FOLDERS: [&str; 4] = [".claude/skills", ".agents/skills", ".gemini/skills", ".opencode/skills"];
/// How deep a resolved skill is read; a skill's scripts and references are a folder or two down.
const SKILL_DEPTH: usize = 6;
/// At most this many files come along; a person's settings are a handful.
const MAX_FILES: usize = 200;
/// The largest file that comes along; a settings file or a skill is far smaller.
const MAX_FILE: u64 = 1 << 20;
/// The most bytes that come along in all.
const MAX_BYTES: u64 = 8 << 20;

/// What came along. `files`: copied into the lane, every one ignored by git there. `stayed`: agent settings entries that did
/// not come, because git would see them in the lane as new, or they are links that are not skills, too big or too many (a
/// resolved skill counts as one). `counted`: how many of the entries that came the developer's folder lists as new
/// (untracked and not ignored; a resolved skill is one), so the lane's "did not come along" count leaves them out.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Brought {
    pub files: u32,
    pub stayed: u32,
    pub counted: u32,
}

/// The folders from the repository's top down to the one the session started in: "", `apps`, `apps/web`.
fn levels(prefix: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut at = String::new();
    for part in prefix.split('/').filter(|p| !p.is_empty()) {
        if !at.is_empty() {
            at.push('/');
        }
        at.push_str(part);
        out.push(at.clone());
    }
    out
}

/// The untracked files under the names in [`PROJECT_FILES`] at every level, as git lists them in `top` (relative to it).
/// `open`: only those git does not ignore there. Names are literal (`GIT_LITERAL_PATHSPECS`), never patterns.
fn untracked(git: &Git, top: &Path, prefix: &str, open: bool) -> Option<Vec<String>> {
    let specs: Vec<String> = levels(prefix).iter().flat_map(|l| PROJECT_FILES.iter().map(move |n| if l.is_empty() { (*n).to_string() } else { format!("{l}/{n}") })).collect();
    let mut args: Vec<&str> = vec!["ls-files", "-z", "--others"];
    if open {
        args.push("--exclude-standard");
    }
    args.push("--");
    args.extend(specs.iter().map(String::as_str));
    let ran = git.run_with(top, &args, crate::tasks::TIMEOUT, &[("GIT_LITERAL_PATHSPECS", "1")]).ok()?;
    (ran.code == Some(0)).then(|| ran.out.split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect())
}

/// Whether `rel` is a plain relative path with nothing in it a lane leaves out (`.git`, `node_modules`).
fn plain(rel: &str) -> bool {
    let p = Path::new(rel);
    !rel.is_empty()
        && !rel.contains('\\')
        && p.components().all(|c| matches!(c, Component::Normal(n) if n != ".git" && n != "node_modules"))
}

/// The agent folder `rel` is in, relative to the lane's top (`apps/web/.claude`), when it is in one of [`OWN_FOLDERS`] at
/// one of the levels.
fn own_folder(rel: &str, levels: &[String]) -> Option<String> {
    levels.iter().find_map(|l| {
        let inner = if l.is_empty() { rel } else { rel.strip_prefix(l.as_str())?.strip_prefix('/')? };
        let first = inner.split('/').next()?;
        (OWN_FOLDERS.contains(&first) && inner.contains('/')).then(|| if l.is_empty() { first.to_string() } else { format!("{l}/{first}") })
    })
}

/// Whether `rel` is one entry directly in a skills folder of [`SKILL_FOLDERS`] at one of the levels
/// (`apps/web/.claude/skills/qr`).
fn skill_entry(rel: &str, levels: &[String]) -> bool {
    levels.iter().any(|l| {
        let inner = if l.is_empty() { Some(rel) } else { rel.strip_prefix(l.as_str()).and_then(|r| r.strip_prefix('/')) };
        inner.is_some_and(|inner| SKILL_FOLDERS.iter().any(|f| inner.strip_prefix(f).and_then(|r| r.strip_prefix('/')).is_some_and(|name| !name.is_empty() && !name.contains('/'))))
    })
}

/// One file to copy: where it goes in the lane (relative to its top), where it is read from, and what it was when listed.
type Copy = (String, PathBuf, fs::Metadata);

/// The files of the skill at `rel` (a link, or a nested repository, in a skills folder), resolved: the folder the link
/// points at, or the nested repository's folder, read as plain files under `rel`. None (the skill stays behind) when the
/// target is not a folder with a `SKILL.md` of its own at its top, when it is the project itself or a folder above it (a
/// link to `..` would bring the whole project), or when a file in it is over [`MAX_FILE`] or it has more than
/// [`MAX_FILES`] files: a skill comes whole or not at all.
///
/// Read with no git (a nested repository's own config could name a program git would run, as `lane.rs` says of a
/// submodule) and no link followed inside: a link in the skill, a name starting with `.` (its `.git` and any `.env`
/// included), `node_modules` and anything deeper than [`SKILL_DEPTH`] are left out, and the rest comes.
fn skill_files(rel: &str, src: &Path, top: &Path) -> Option<Vec<Copy>> {
    let target = fs::canonicalize(src).ok()?;
    let real_top = fs::canonicalize(top).ok()?;
    if !target.is_dir() || real_top.starts_with(&target) {
        return None;
    }
    let skill = fs::symlink_metadata(target.join("SKILL.md")).ok()?;
    if !skill.is_file() {
        return None;
    }
    let mut out = Vec::new();
    walk(&target, rel, 0, &mut out)?;
    Some(out)
}

/// The plain files in `dir`, put under `rel`, sorted by name so what comes is the same each time. See [`skill_files`].
fn walk(dir: &Path, rel: &str, depth: usize, out: &mut Vec<Copy>) -> Option<()> {
    // an entry that cannot be listed or inspected rejects the skill: the rest would otherwise come as if it were whole
    let mut entries = fs::read_dir(dir).ok()?.collect::<Result<Vec<_>, _>>().ok()?;
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name();
        let Some(name) = name.to_str() else { continue };
        if name.starts_with('.') || name == "node_modules" || name.contains('\\') {
            continue;
        }
        let path = e.path();
        let meta = fs::symlink_metadata(&path).ok()?;
        let to = format!("{rel}/{name}");
        if meta.file_type().is_symlink() {
            continue;
        } else if meta.is_dir() {
            if depth + 1 < SKILL_DEPTH {
                walk(&path, &to, depth + 1, out)?;
            }
        } else if meta.is_file() {
            if meta.len() > MAX_FILE || out.len() >= MAX_FILES {
                return None;
            }
            out.push((to, path, meta));
        }
    }
    Some(())
}

/// What one entry git listed brings: the file itself, or a resolved skill's files ([`skill_files`]). None when it stays
/// behind (a link or folder that is not a skill, a file over [`MAX_FILE`], a path a lane leaves out).
fn files_of(entry: &str, top: &Path, levels: &[String]) -> Option<Vec<Copy>> {
    let rel = entry.trim_end_matches('/');
    if !plain(rel) {
        return None;
    }
    let src = top.join(rel);
    let meta = fs::symlink_metadata(&src).ok()?;
    if meta.is_file() && !entry.ends_with('/') {
        return (meta.len() <= MAX_FILE).then(|| vec![(rel.to_string(), src, meta)]);
    }
    if !skill_entry(rel, levels) {
        return None;
    }
    skill_files(rel, &src, top)
}

/// Whether `adding` more bytes keeps a lane within [`MAX_BYTES`], given what earlier entries brought and what this entry has
/// written so far. Checked on the bytes read, since the sizes listed beforehand can be out of date by the time a file is read.
fn within_budget(brought: u64, entry: u64, adding: u64) -> bool {
    brought.saturating_add(entry).saturating_add(adding) <= MAX_BYTES
}

fn is_link(p: &Path) -> bool {
    fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(false)
}

/// Makes each missing folder from `wt` down to `dir` (relative), refusing a link or a file on the way: nothing is written
/// through a link. The folders it made, outermost first.
fn make_dirs(wt: &Path, dir: &Path) -> Option<Vec<PathBuf>> {
    let mut at = wt.to_path_buf();
    let mut made = Vec::new();
    for c in dir.components() {
        let Component::Normal(n) = c else { return None };
        at.push(n);
        match fs::symlink_metadata(&at) {
            Ok(m) if m.is_dir() && !m.file_type().is_symlink() => {}
            Ok(_) => return None,
            Err(_) => {
                fs::create_dir(&at).ok()?;
                made.push(at.clone());
            }
        }
    }
    Some(made)
}

/// Writes `bytes` to the new file `path`, for this account only (and runnable by it when `exec`), never through a file or
/// link already there.
fn write_new(path: &Path, bytes: &[u8], exec: bool) -> std::io::Result<()> {
    use std::io::Write;
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, if exec { 0o700 } else { 0o600 });
    #[cfg(not(unix))]
    let _ = exec;
    let mut f = o.open(path)?;
    f.write_all(bytes).inspect_err(|_| {
        let _ = fs::remove_file(path);
    })
}

#[cfg(unix)]
fn runnable(m: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    m.permissions().mode() & 0o100 != 0
}

#[cfg(not(unix))]
fn runnable(_: &fs::Metadata) -> bool {
    false
}

/// The path `name` (one of [`PROJECT_FILES`] or [`OWN_FOLDERS`]) at each level, relative to the lane's top.
fn at_levels<'a>(prefix: &'a str, names: &'a [&'a str]) -> impl Iterator<Item = String> + 'a {
    levels(prefix).into_iter().flat_map(move |l| names.iter().map(move |n| if l.is_empty() { (*n).to_string() } else { format!("{l}/{n}") }))
}

/// Whether `rel` (a file, relative to a lane's top) is one [`bring`] may have put there: an agent settings file of
/// [`PROJECT_FILES`] at a level down to `prefix`, or in one of its folders, or the `.gitignore` it writes in an agent folder it
/// makes. A clean-up may take these with the folder (`lane::Git::ignored_own`): the developer's own copy stays in their folder.
pub(crate) fn brought_here(rel: &str, prefix: &str) -> bool {
    plain(rel)
        && (at_levels(prefix, &PROJECT_FILES).any(|p| rel == p || rel.starts_with(&format!("{p}/")))
            || at_levels(prefix, &OWN_FOLDERS).any(|f| rel == format!("{f}/.gitignore")))
}

/// Whether the folder `rel` (relative to a lane's top, no `/` at the end) is, holds or is inside a place [`bring`] copies into,
/// so a list of what git ignores that names it as one folder has to be read inside it.
pub(crate) fn may_hold_brought(rel: &str, prefix: &str) -> bool {
    plain(rel) && at_levels(prefix, &PROJECT_FILES).chain(at_levels(prefix, &OWN_FOLDERS)).any(|p| p == rel || p.starts_with(&format!("{rel}/")) || rel.starts_with(&format!("{p}/")))
}

/// The paths `git status` lists as new in `wt` (untracked and not ignored), every one listed by itself.
fn new_in(git: &Git, wt: &Path) -> Option<HashSet<String>> {
    let ran = git.run(wt, &["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"]).ok()?;
    if ran.code != Some(0) {
        return None;
    }
    Some(ran.out.split('\0').filter_map(|e| e.strip_prefix("?? ")).map(str::to_string).collect())
}

/// Brings the developer's agent settings that git does not hold from `top` (their repository's top) into the lane `wt`, at
/// the same paths. `prefix` is the folder inside the repository the session started in (`apps/web`, or ""). Never fails the
/// lane: whatever cannot come is counted as stayed.
pub(crate) fn bring(git: &Git, top: &Path, wt: &Path, prefix: &str) -> Brought {
    let mut out = Brought::default();
    let Some(all) = untracked(git, top, prefix, false) else { return out };
    if all.is_empty() {
        return out;
    }
    let open: HashSet<String> = untracked(git, top, prefix, true).unwrap_or_default().into_iter().collect();
    let lv = levels(prefix);
    let all: BTreeSet<String> = all.into_iter().collect();
    // the agent folders made here, each with its `.gitignore`, and every other folder made on the way
    let mut own_made: Vec<PathBuf> = Vec::new();
    let mut dirs_made: Vec<PathBuf> = Vec::new();
    let mut copied: Vec<String> = Vec::new();
    // the entry git listed that each copy came from, so the count of what did not come along leaves out a resolved skill once
    let mut from: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut bytes = 0u64;
    for entry in &all {
        let Some(files) = files_of(entry, top, &lv) else {
            out.stayed += 1;
            continue;
        };
        let size: u64 = files.iter().map(|(_, _, m)| m.len()).sum();
        if copied.len() + files.len() > MAX_FILES || bytes + size > MAX_BYTES {
            out.stayed += 1;
            continue;
        }
        if fs::symlink_metadata(wt.join(entry.trim_end_matches('/'))).is_ok() {
            // the lane's own commit has it: that one stays
            continue;
        }
        // one entry comes whole or not at all: a skill missing half its files is worse than none
        let mut done: Vec<String> = Vec::new();
        let mut whole = true;
        // what was read, not what was listed: a file can grow between the two
        let mut read_bytes = 0u64;
        for (rel, src, meta) in &files {
            let dst = wt.join(rel);
            if fs::symlink_metadata(&dst).is_ok() {
                whole = false;
                break;
            }
            // an agent folder the lane does not have is made with a `.gitignore` that ignores everything in it, itself too
            if let Some(own) = own_folder(rel, &lv) {
                let own_path = wt.join(&own);
                if fs::symlink_metadata(&own_path).is_err() {
                    let Some(made) = make_dirs(wt, Path::new(&own)) else {
                        whole = false;
                        break;
                    };
                    dirs_made.extend(made);
                    if write_new(&own_path.join(".gitignore"), b"*\n", false).is_err() {
                        whole = false;
                        break;
                    }
                    own_made.push(own_path);
                }
            }
            let parent = Path::new(rel).parent().unwrap_or(Path::new(""));
            let Some(made) = make_dirs(wt, parent) else {
                whole = false;
                break;
            };
            dirs_made.extend(made);
            let mut data = Vec::new();
            let read = fs::File::open(src).and_then(|f| f.take(MAX_FILE + 1).read_to_end(&mut data));
            if read.is_err() || data.len() as u64 > MAX_FILE || is_link(src) || !within_budget(bytes, read_bytes, data.len() as u64) {
                whole = false;
                break;
            }
            if write_new(&dst, &data, runnable(meta)).is_err() {
                whole = false;
                break;
            }
            read_bytes += data.len() as u64;
            done.push(rel.clone());
        }
        if !whole {
            for rel in &done {
                let _ = fs::remove_file(wt.join(rel));
            }
            out.stayed += 1;
            continue;
        }
        bytes += read_bytes;
        for rel in done {
            from.insert(rel.clone(), entry.clone());
            copied.push(rel);
        }
    }
    // a copy git would list as new in the lane goes again: it could be committed, and a clean-up would keep the folder for it
    // (a resolved skill goes whole, counted once)
    let seen = new_in(git, wt);
    let listed: HashSet<&String> = copied.iter().filter(|rel| seen.as_ref().is_none_or(|s| s.contains(*rel))).filter_map(|rel| from.get(rel)).collect();
    out.stayed += listed.len() as u32;
    let mut kept = Vec::new();
    for rel in &copied {
        if from.get(rel).is_some_and(|e| listed.contains(e)) {
            let _ = fs::remove_file(wt.join(rel));
        } else {
            kept.push(rel.clone());
        }
    }
    // an agent folder made here that still shows (its `.gitignore` was not read) goes with everything in it
    let still = new_in(git, wt).unwrap_or_default();
    for own in &own_made {
        let rel = own.strip_prefix(wt).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        if still.iter().any(|p| p == &format!("{rel}/.gitignore") || p.starts_with(&format!("{rel}/"))) {
            let gone: HashSet<&String> = kept.iter().filter(|k| k.starts_with(&format!("{rel}/"))).filter_map(|k| from.get(k)).collect();
            out.stayed += gone.len() as u32;
            kept.retain(|k| !k.starts_with(&format!("{rel}/")));
            let _ = fs::remove_dir_all(own);
        }
    }
    // folders made for copies that went are taken away again, innermost first (a folder with anything in it stays)
    for d in dirs_made.iter().rev() {
        let _ = fs::remove_dir(d);
    }
    for own in &own_made {
        // an agent folder made here that holds nothing but its `.gitignore` goes too
        let only_ignore = fs::read_dir(own).map(|r| r.flatten().all(|e| e.file_name() == ".gitignore")).unwrap_or(false);
        if only_ignore {
            let _ = fs::remove_dir_all(own);
        }
    }
    out.files = kept.len() as u32;
    // the developer's folder lists a link or a nested repository as one new entry, so a resolved skill counts once
    out.counted = kept.iter().filter_map(|k| from.get(k)).collect::<HashSet<_>>().into_iter().filter(|e| open.contains(*e)).count() as u32;
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lane::tests::{repo, sh};

    const SECRET: &str = "ghp_SECRET_never_committed";

    /// A file at `rel` under `dir`, its folders made.
    fn put(dir: &Path, rel: &str, text: &str) {
        let p = dir.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn read(dir: &Path, rel: &str) -> Option<String> {
        fs::read_to_string(dir.join(rel)).ok()
    }

    #[test]
    fn levels_run_from_the_top_to_the_sessions_folder() {
        assert_eq!(levels(""), vec![""]);
        assert_eq!(levels("apps/web"), vec!["", "apps", "apps/web"]);
        assert_eq!(own_folder(".claude/skills/a/SKILL.md", &levels("")), Some(".claude".into()));
        assert_eq!(own_folder("apps/web/.agents/skills/a/SKILL.md", &levels("apps/web")), Some("apps/web/.agents".into()));
        assert_eq!(own_folder(".mcp.json", &levels("")), None);
        assert_eq!(own_folder("CLAUDE.local.md", &levels("")), None);
        for bad in ["", "a/../b", "/abs", "x/.git/config", ".claude/skills/n/node_modules/x/SKILL.md", "a\\b"] {
            assert!(!plain(bad), "{bad}");
        }
        // every name is one a CLI's own documentation gives, and none is a credentials file
        for n in PROJECT_FILES {
            assert!(!n.contains("credentials") && !n.contains("auth") && !n.contains(".env"), "{n}");
        }
    }

    #[test]
    fn what_a_clean_up_may_take_is_only_what_bring_puts_in_a_lane() {
        for ok in [".mcp.json", ".claude/settings.local.json", ".claude/skills/qr/SKILL.md", ".claude/.gitignore", "apps/web/.agents/skills/a/SKILL.md", "apps/web/.codex/.gitignore", "CLAUDE.local.md"] {
            assert!(brought_here(ok, "apps/web"), "{ok}");
        }
        for no in [".env", ".env.local", "dev.db", ".claude/notes.md", ".claude/settings.local.json.bak", "apps/.claude/x/.gitignore", "src/.mcp.json", "../.mcp.json", ".claude/skills/n/node_modules/x"] {
            assert!(!brought_here(no, "apps/web"), "{no}");
        }
        for dir in [".claude", ".claude/skills", "apps", "apps/web", "apps/web/.agents", ".claude/skills/qr"] {
            assert!(may_hold_brought(dir, "apps/web"), "{dir}");
        }
        for dir in ["data", "src", "apps/api", ".git", "node_modules"] {
            assert!(!may_hold_brought(dir, "apps/web"), "{dir}");
        }
    }

    /// The lane made through `lane::make`, so the folders and records are the app's own.
    fn lane_of(home: &Path, d: &Path) -> crate::lane::Made {
        crate::lane::make(home, d, &crate::lane::tests::names(&["kit/settings"])).unwrap()
    }

    #[test]
    fn a_lane_brings_the_projects_own_agent_settings_ignored_and_nothing_else() {
        let Some((home, d)) = repo("lcfg-bring") else { return };
        // the developer's own, never committed: an ignored `.mcp.json` with a token, local settings, an untracked skill in a
        // folder git has never seen, Codex's project config and skills, and things that must stay: `.env`, installed modules
        fs::write(d.join(".gitignore"), "node_modules/\n.mcp.json\n.env\nCLAUDE.local.md\n").unwrap();
        sh(&d, &["add", ".gitignore"]);
        sh(&d, &["commit", "-q", "-m", "ignore"]);
        put(&d, ".mcp.json", &format!(r#"{{"mcpServers":{{"gh":{{"command":"gh-mcp","env":{{"TOKEN":"{SECRET}"}}}}}}}}"#));
        put(&d, "CLAUDE.local.md", "my notes\n");
        put(&d, ".claude/settings.local.json", r#"{"permissions":{"allow":["Bash(ls)"]}}"#);
        put(&d, ".claude/skills/promptpay/SKILL.md", "---\nname: promptpay\n---\n");
        put(&d, ".agents/skills/qr/SKILL.md", "---\nname: qr\n---\n");
        put(&d, ".codex/config.toml", "[mcp_servers.x]\ncommand = \"x\"\n");
        put(&d, ".env", &format!("KEY={SECRET}\n"));
        put(&d, "node_modules/x/index.js", "x\n");
        put(&d, ".claude/worktrees/old/a.txt", "a claude worktree\n");
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        assert_eq!(read(&wt, ".mcp.json").as_deref().map(|s| s.contains(SECRET)), Some(true));
        assert_eq!(read(&wt, "CLAUDE.local.md").as_deref(), Some("my notes\n"));
        assert!(read(&wt, ".claude/settings.local.json").is_some());
        assert!(read(&wt, ".claude/skills/promptpay/SKILL.md").is_some());
        assert!(read(&wt, ".agents/skills/qr/SKILL.md").is_some());
        assert!(read(&wt, ".codex/config.toml").is_some());
        // nothing else git ignores comes along
        for no in [".env", "node_modules/x/index.js", ".claude/worktrees/old/a.txt"] {
            assert!(!wt.join(no).exists(), "{no}");
        }
        assert_eq!((made.config, made.stayed), (6, 0));
        // every copy is one git ignores in the lane: the folder reads as clean, `git add -A` takes nothing
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        sh(&wt, &["add", "-A"]);
        assert_eq!(sh(&wt, &["diff", "--cached", "--name-only"]), "");
        // the copies are for this account only
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(wt.join(".mcp.json")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // the developer's folder is as it was: the copies are the lane's own, so a change in the lane stays there
        fs::write(wt.join(".claude/settings.local.json"), "{}").unwrap();
        assert!(read(&d, ".claude/settings.local.json").unwrap().contains("Bash(ls)"));
        // and the copies go with the lane's folder: a clean-up sees nothing to keep it for
        let r = crate::lane::release(&home, &made.worktree, false).unwrap();
        assert!(r.removed, "{r:?}");
        assert!(!wt.exists());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_file_git_would_see_in_the_lane_stays_behind() {
        let Some((home, d)) = repo("lcfg-stay") else { return };
        // `.mcp.json` untracked and not ignored at the top (no folder of the app's can ignore it there), and a skill in a
        // `.claude` folder the lane has from the commit: neither may come, since either could be committed from the lane
        fs::create_dir_all(d.join(".claude")).unwrap();
        fs::write(d.join(".claude/settings.json"), "{}").unwrap();
        sh(&d, &["add", ".claude/settings.json"]);
        sh(&d, &["commit", "-q", "-m", "team settings"]);
        put(&d, ".mcp.json", &format!(r#"{{"mcpServers":{{"x":{{"url":"https://x.example/mcp?key={SECRET}"}}}}}}"#));
        put(&d, ".claude/skills/mine/SKILL.md", "---\nname: mine\n---\n");
        // the developer counts both as changed files in their folder
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        assert!(!wt.join(".mcp.json").exists());
        assert!(!wt.join(".claude/skills").exists(), "no folder is left behind for a copy that went");
        assert_eq!((made.config, made.stayed), (0, 2));
        assert_eq!(made.left, 2);
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn an_untracked_skill_in_a_new_agent_folder_comes_and_leaves_the_count_of_files_left() {
        let Some((home, d)) = repo("lcfg-own") else { return };
        // untracked and not ignored in the developer's folder: it counts there as a changed file, but it comes along now
        put(&d, ".agents/skills/qr/SKILL.md", "---\nname: qr\n---\n");
        put(&d, "notes.txt", "mine\n");
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        assert_eq!(read(&wt, ".agents/.gitignore").as_deref(), Some("*\n"));
        assert!(wt.join(".agents/skills/qr/SKILL.md").exists());
        assert_eq!((made.config, made.stayed, made.left), (1, 0, 1), "notes.txt did not come along; the skill did");
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_session_in_a_folder_brings_that_folders_settings_too() {
        let Some((home, d)) = repo("lcfg-sub") else { return };
        put(&d, "apps/web/.claude/settings.local.json", "{}");
        put(&d, ".claude/skills/top/SKILL.md", "x\n");
        let made = crate::lane::make(&home, &d.join("apps/web"), &crate::lane::tests::names(&["kit/sub"])).unwrap();
        let wt = PathBuf::from(&made.worktree);
        assert!(wt.join("apps/web/.claude/settings.local.json").exists());
        assert!(wt.join(".claude/skills/top/SKILL.md").exists());
        assert_eq!(made.config, 2);
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_never_comes_and_nothing_is_written_through_one() {
        let Some((home, d)) = repo("lcfg-link") else { return };
        let away = home.join("away");
        fs::create_dir_all(&away).unwrap();
        fs::write(away.join("SKILL.md"), "x\n").unwrap();
        fs::write(away.join("notes.md"), "not a skill\n").unwrap();
        fs::create_dir_all(d.join(".claude/skills")).unwrap();
        fs::create_dir_all(d.join(".claude/commands")).unwrap();
        // a link that is not a skill's entry stays, whether it names a file or a folder
        std::os::unix::fs::symlink(away.join("SKILL.md"), d.join("CLAUDE.local.md")).unwrap();
        std::os::unix::fs::symlink(&away, d.join(".claude/commands/linked")).unwrap();
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        assert!(fs::symlink_metadata(wt.join("CLAUDE.local.md")).is_err());
        assert!(fs::symlink_metadata(wt.join(".claude/commands/linked")).is_err());
        assert_eq!((made.config, made.stayed), (0, 2));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_skill_entry_is_one_name_directly_in_a_skills_folder() {
        let lv = levels("apps/web");
        for ok in [".claude/skills/qr", ".agents/skills/qr", ".gemini/skills/qr", ".opencode/skills/qr", "apps/web/.claude/skills/qr", "apps/.agents/skills/x"] {
            assert!(skill_entry(ok, &lv), "{ok}");
        }
        for no in [".claude/skills", ".claude/skills/", ".claude/skills/qr/scripts", ".claude/commands/qr", "src/.claude/skills/qr", ".claude/skillsx/qr", "skills/qr"] {
            assert!(!skill_entry(no, &lv), "{no}");
        }
    }

    #[test]
    fn gemini_and_opencode_project_files_come_too_and_their_programs_stay() {
        let Some((home, d)) = repo("lcfg-others") else { return };
        fs::write(d.join(".gitignore"), "node_modules/\nGEMINI.md\nopencode.json\n").unwrap();
        sh(&d, &["add", ".gitignore"]);
        sh(&d, &["commit", "-q", "-m", "ignore"]);
        put(&d, "GEMINI.md", "gemini notes\n");
        put(&d, ".gemini/settings.json", r#"{"mcpServers":{}}"#);
        put(&d, ".gemini/commands/git/commit.toml", "prompt = \"x\"\n");
        put(&d, ".gemini/skills/qr/SKILL.md", "---\nname: qr\n---\n");
        put(&d, ".gemini/.env", &format!("KEY={SECRET}\n"));
        put(&d, "opencode.json", "{}\n");
        put(&d, ".opencode/opencode.jsonc", "{}\n");
        put(&d, ".opencode/skills/deploy/SKILL.md", "x\n");
        put(&d, ".opencode/commands/review.md", "x\n");
        put(&d, ".opencode/agents/reviewer.md", "x\n");
        put(&d, ".opencode/plugins/run.ts", "export default {}\n");
        put(&d, ".opencode/tools/t.ts", "export default {}\n");
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        for yes in ["GEMINI.md", ".gemini/settings.json", ".gemini/commands/git/commit.toml", ".gemini/skills/qr/SKILL.md", "opencode.json", ".opencode/opencode.jsonc", ".opencode/skills/deploy/SKILL.md", ".opencode/commands/review.md", ".opencode/agents/reviewer.md"] {
            assert!(wt.join(yes).is_file(), "{yes}");
        }
        for no in [".gemini/.env", ".opencode/plugins/run.ts", ".opencode/tools/t.ts"] {
            assert!(!wt.join(no).exists(), "{no}");
        }
        assert_eq!(read(&wt, ".gemini/.gitignore").as_deref(), Some("*\n"));
        assert_eq!(read(&wt, ".opencode/.gitignore").as_deref(), Some("*\n"));
        assert_eq!((made.config, made.stayed), (9, 0));
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        // and they go with the folder
        let r = crate::lane::release(&home, &made.worktree, false).unwrap();
        assert!(r.removed, "{r:?}");
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    fn is_runnable(p: &Path) -> bool {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(p).unwrap().permissions().mode() & 0o100 != 0
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_skill_comes_resolved_as_plain_files() {
        let Some((home, d)) = repo("lcfg-linked-skill") else { return };
        // the person's shared skills, outside the project, one linked into it
        let shared = home.join("shared-skills/promptpay");
        put(&shared, "SKILL.md", "---\nname: promptpay\n---\n");
        put(&shared, "scripts/qr.sh", "echo qr\n");
        put(&shared, "references/deep/a/b/c/d/e/too-deep.md", "x\n");
        put(&shared, ".env", &format!("KEY={SECRET}\n"));
        put(&shared, ".git/config", "[core]\n");
        put(&shared, "node_modules/x/index.js", "x\n");
        put(&home, "elsewhere/secret.txt", SECRET);
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(shared.join("scripts/qr.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        }
        std::os::unix::fs::symlink(home.join("elsewhere"), shared.join("linked-away")).unwrap();
        std::os::unix::fs::symlink(home.join("elsewhere/secret.txt"), shared.join("secret.txt")).unwrap();
        fs::create_dir_all(d.join(".claude/skills")).unwrap();
        std::os::unix::fs::symlink(&shared, d.join(".claude/skills/promptpay")).unwrap();
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        let skill = wt.join(".claude/skills/promptpay");
        // a folder of the lane's own, not a link: a write in the lane never reaches the shared skills
        let m = fs::symlink_metadata(&skill).unwrap();
        assert!(m.is_dir() && !m.file_type().is_symlink());
        assert_eq!(read(&skill, "SKILL.md").as_deref(), Some("---\nname: promptpay\n---\n"));
        assert_eq!(read(&skill, "scripts/qr.sh").as_deref(), Some("echo qr\n"));
        assert!(is_runnable(&skill.join("scripts/qr.sh")));
        // no dot-name, no installed package, no link inside, nothing deeper than the limit
        for no in [".env", ".git", "node_modules", "linked-away", "secret.txt", "references/deep/a/b/c/d/e/too-deep.md"] {
            assert!(fs::symlink_metadata(skill.join(no)).is_err(), "{no}");
        }
        // one entry, two files; the link was one new entry in the developer's folder, so nothing is left behind uncounted
        assert_eq!((made.config, made.stayed, made.left), (2, 0, 0));
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        fs::write(skill.join("SKILL.md"), "changed in the lane\n").unwrap();
        assert_eq!(read(&shared, "SKILL.md").as_deref(), Some("---\nname: promptpay\n---\n"));
        let r = crate::lane::release(&home, &made.worktree, false).unwrap();
        assert!(r.removed, "{r:?}");
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn a_skill_that_is_a_nested_repository_comes_without_its_git_data() {
        let Some((home, d)) = repo("lcfg-nested") else { return };
        let nested = d.join(".agents/skills/qr");
        put(&nested, "SKILL.md", "---\nname: qr\n---\n");
        put(&nested, "scripts/make.py", "print(1)\n");
        sh(&nested, &["init", "-q"]);
        sh(&nested, &["add", "."]);
        sh(&nested, &["commit", "-q", "-m", "skill"]);
        // the nested repository's own config names a program git would run there: nothing here runs git in it
        sh(&nested, &["config", "core.fsmonitor", "touch ran-fsmonitor"]);
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        let skill = wt.join(".agents/skills/qr");
        assert!(skill.join("SKILL.md").is_file());
        assert!(skill.join("scripts/make.py").is_file());
        assert!(!skill.join(".git").exists());
        assert!(!nested.join("ran-fsmonitor").exists() && !skill.join("ran-fsmonitor").exists());
        assert_eq!((made.config, made.stayed, made.left), (2, 0, 0));
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        let _ = fs::remove_dir_all(home);
    }

    /// The lane's byte limit is counted on what was read, with the sizes listed beforehand only an early check.
    #[test]
    fn the_byte_limit_counts_what_was_read() {
        assert!(within_budget(0, 0, MAX_BYTES));
        assert!(!within_budget(0, 0, MAX_BYTES + 1));
        // nine files that each grew from one byte to 1 MiB: each passes alone, the ninth does not
        assert!(within_budget(0, 7 * MAX_FILE, MAX_FILE));
        assert!(!within_budget(0, 8 * MAX_FILE, MAX_FILE));
        assert!(!within_budget(MAX_BYTES, 0, 1));
        assert!(!within_budget(u64::MAX, 1, 1));
    }

    /// A folder in a skill that cannot be listed leaves the whole skill behind, never a skill without that folder.
    #[cfg(unix)]
    #[test]
    fn a_skill_with_a_folder_that_cannot_be_read_stays_whole() {
        use std::os::unix::fs::PermissionsExt;
        let Some((home, d)) = repo("lcfg-skill-unreadable") else { return };
        fs::create_dir_all(d.join(".claude/skills")).unwrap();
        let skill = home.join("skill");
        put(&skill, "SKILL.md", "x\n");
        put(&skill, "sub/inner.md", "y\n");
        std::os::unix::fs::symlink(&skill, d.join(".claude/skills/s")).unwrap();
        let sub = skill.join("sub");
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o000)).unwrap();
        // a user who can read it anyway (root) makes this check meaningless
        let readable = fs::read_dir(&sub).is_ok();
        let made = lane_of(&home, &d);
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o755)).unwrap();
        if !readable {
            let wt = PathBuf::from(&made.worktree);
            assert!(!wt.join(".claude/skills/s").exists(), "no half of the skill came");
            assert_eq!((made.config, made.stayed), (0, 1));
        }
        let _ = fs::remove_dir_all(home);
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_skill_that_is_no_skill_or_too_big_stays_whole() {
        let Some((home, d)) = repo("lcfg-skill-stays") else { return };
        fs::create_dir_all(d.join(".claude/skills")).unwrap();
        // a link to the project's own parent folder would bring the whole project, even with a SKILL.md there
        fs::write(home.join("code/SKILL.md"), "x\n").unwrap();
        std::os::unix::fs::symlink(home.join("code"), d.join(".claude/skills/up")).unwrap();
        // a folder with no SKILL.md at its top is not a skill
        put(&home, "plain/readme.md", "x\n");
        std::os::unix::fs::symlink(home.join("plain"), d.join(".claude/skills/plain")).unwrap();
        // a file over the limit: none of the skill comes, not even its SKILL.md
        let big = home.join("big");
        put(&big, "SKILL.md", "x\n");
        fs::write(big.join("blob.bin"), vec![0u8; (MAX_FILE + 1) as usize]).unwrap();
        std::os::unix::fs::symlink(&big, d.join(".claude/skills/big")).unwrap();
        // a link to a file in a skills folder stays as any link
        std::os::unix::fs::symlink(big.join("SKILL.md"), d.join(".claude/skills/file")).unwrap();
        let made = lane_of(&home, &d);
        let wt = PathBuf::from(&made.worktree);
        assert!(!wt.join(".claude/skills").exists(), "nothing came and no folder is left for it");
        assert_eq!((made.config, made.stayed), (0, 4));
        assert_eq!(sh(&wt, &["status", "--porcelain", "--untracked-files=all"]), "");
        let _ = fs::remove_dir_all(home);
    }
}
