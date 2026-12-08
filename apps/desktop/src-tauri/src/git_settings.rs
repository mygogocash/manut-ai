//! What the person's git settings make a git step do (item 234b), for Kit's dial (`src/code/command/git.ts`).
//!
//! The dial reads a push by the branch it sends and a read by what it runs, but git takes much of both from the person's
//! settings rather than from the line: with `push.default=upstream` a bare `git push` sends the branch checked out to the
//! one it tracks (main, often), a remote's own push refspecs send a branch written alone elsewhere, `push.followTags` sends
//! tags, and a diff driver's text conversion, the file monitor or `log.showSignature` makes an everyday read run a program.
//! So the shell reads the settings as git does in the folder (`git config --list --show-scope --includes`: every scope, an
//! included file's in the scope that includes it) and hands the page only what they decide: the names of remotes, branches
//! and formats, and yes or no. No value that could hold a key leaves here: a remote's address is said to hold one or not
//! ([`holds_key`]), never shown.
//!
//! What each setting does was checked with git 2.54 against repositories made for it, with marker programs and dry-run
//! pushes into local bare repositories (`docs/decisions/234b-ask-holes-2.md` says which reads run which).

use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// What the settings make a git step do, as the page reads it (`GitSettings` in `src/code/command/types.ts`).
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSettings {
    /// The branch checked out as they were read: the push settings below are that branch's.
    pub branch: String,
    /// The remote a push that names none sends to: `branch.<b>.pushRemote`, `remote.pushDefault`, `branch.<b>.remote`, else
    /// the only remote, else `origin`. Its name when it is one of the project's remotes; "" when it is an address or a
    /// folder the settings name.
    pub remote: String,
    /// What a push that names no branch sends to each remote, by name ("" for [`GitSettings::remote`] when it is none of
    /// the project's): the branch there, or `*` when that is several branches or cannot be said.
    pub sends: BTreeMap<String, String>,
    /// The remotes with push refspecs of their own (`remote.<name>.push`): a branch written alone goes where they map it.
    pub mapped: Vec<String>,
    /// The remotes a push mirrors to (`remote.<name>.mirror`): every ref, and the remote's own that this one lacks removed.
    pub mirror: Vec<String>,
    /// `push.followTags`: a push sends the annotated tags of what it sends.
    pub follow_tags: bool,
    /// `push.recurseSubmodules`, or `submodule.recurse`: a push sends the submodules' commits to their own remotes.
    pub submodules: bool,
    /// `push.pushOption`: a push carries options for the server, which GitLab reads to merge a request.
    pub options: bool,
    /// A diff driver's `textconv`: `git diff`, `git show`, `git blame` and a log with a patch run it.
    pub textconv: bool,
    /// `diff.external` or a diff driver's `command`: `git diff` runs it.
    pub external: bool,
    /// `log.showSignature`: a log or a show checks each commit's signature with gpg.
    pub show_signature: bool,
    /// `format.pretty` names a format that checks signatures (a `%G` placeholder), through `pretty.<alias>` too.
    pub signed_format: bool,
    /// The `pretty.<alias>` names, in lower case, whose format checks signatures.
    pub signed_pretty: Vec<String>,
    /// `log.diffMerges=remerge`: a log's `-m` redoes each merge, which runs the merge driver's program.
    pub remerge: bool,
    /// A filter's `smudge` or `process`: `git archive` runs it (git-lfs's downloads).
    pub smudge: bool,
    /// A filter's `clean` or `process` other than git-lfs's own: status, diff, blame, ls-files and describe --dirty run it.
    pub clean: bool,
    /// `core.fsmonitor`: a read that refreshes the index runs the monitor's program, or starts git's own monitor.
    pub fsmonitor: bool,
    /// `help.format` other than `man`, or a `man.viewer`: `git help <topic>` starts that viewer, or a browser.
    pub help_viewer: bool,
    /// The remotes whose address holds a key, which `git remote -v`, `get-url` and `show` print.
    pub keyed: Vec<String>,
    /// The repository's own settings hold a key: a listing of them prints it.
    pub secrets: bool,
    /// The repository has submodules (a `submodule.<name>` setting, a `.gitmodules` file or a `modules` folder in its git
    /// folder): `git status` and `git diff` run git inside each, whose own settings (`.git/modules/<name>/config`) are never
    /// read here.
    pub nested: bool,
    /// A `tar.<format>.command`: `git archive` in that format runs it.
    pub tar_command: bool,
    /// A setting that makes a fetch, `git remote show` or a pull run a program: `core.sshCommand`, `core.gitProxy`, a remote's
    /// `uploadpack` or `vcs`, an address through a remote helper (`<transport>::`) or rewritten to one (`url.<base>.insteadOf`),
    /// a protocol allowed always; and, in the repository's own scopes, a credential helper or `core.askPass`.
    pub fetch_runs: bool,
    /// A pager in the repository's own scopes (`core.pager`, `pager.<command>`): a git step run in a terminal starts it.
    pub pager: bool,
}

/// git-lfs's own filter programs (`git lfs install`, with `--skip-smudge` too): its clean only turns a file into a pointer
/// and keeps the file under `.git/lfs`, on this computer.
const LFS_OWN: &[&str] = &["git-lfs clean -- %f", "git-lfs filter-process", "git-lfs filter-process --skip"];

/// git's built-in formats, which an alias of the same name never replaces (`git help config`, `pretty.<name>`).
const BUILT_IN_FORMATS: &[&str] = &["raw", "medium", "short", "email", "mboxrd", "fuller", "full", "oneline", "reference"];

/// The words a setting's section or name holds when it is a key (the page's own reading of `git config`, `git.ts`).
const KEY_WORDS: &[&str] = &["token", "passw", "secret", "auth", "credential", "cookie", "private", "extraheader"];

/// One setting as git listed it: its scope, its key (section and name in lower case, a subsection as written) and its value
/// (None for a key written with no `=`, which git reads as yes).
struct Entry<'a> {
    scope: &'a str,
    key: &'a str,
    value: Option<&'a str>,
}

/// The entries of `git config --list --show-scope -z` (each its scope, then `key\nvalue`), but the two this reader's own git
/// sets on its line (`lane::Git`: the hook folder that is never made, and the monitor switched off).
fn entries(listing: &str) -> Vec<Entry<'_>> {
    let mut parts = listing.split('\0');
    let mut out = Vec::new();
    while let (Some(scope), Some(kv)) = (parts.next(), parts.next()) {
        if scope.is_empty() {
            break;
        }
        let (key, value) = match kv.split_once('\n') {
            Some((k, v)) => (k, Some(v)),
            None => (kv, None),
        };
        if scope == "command" && matches!(key, "core.hookspath" | "core.fsmonitor") {
            continue;
        }
        out.push(Entry { scope, key, value });
    }
    out
}

/// `section.subsection.name` as its three parts; a key with no subsection has None.
fn split_key(key: &str) -> (&str, Option<&str>, &str) {
    let Some((section, rest)) = key.split_once('.') else { return (key, None, "") };
    match rest.rsplit_once('.') {
        Some((sub, name)) => (section, Some(sub), name),
        None => (section, None, rest),
    }
}

/// git's yes or no for a value (`git help config`, "boolean"): a key with no `=` and any number but 0 are yes; None for a
/// value that is neither, which git refuses.
fn yes(value: Option<&str>) -> Option<bool> {
    let Some(v) = value else { return Some(true) };
    match v.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "on" => Some(true),
        "false" | "no" | "off" | "" => Some(false),
        n => n.parse::<i64>().ok().map(|n| n != 0),
    }
}

/// Whether an address holds a key: a password in it (`https://user:secret@host`), any name before the host of a web or FTP
/// address (a token is commonly given as the name, `https://<token>@github.com/…`), or a query on a web address. An SSH
/// user (`ssh://git@host`, `git@host:path`) is no key. A remote helper's address (`<transport>::<address>`) is read by its
/// address.
pub fn holds_key(address: &str) -> bool {
    let Some((scheme, rest)) = address.trim().split_once("://") else { return false };
    let scheme = scheme.rsplit("::").next().unwrap_or(scheme).to_ascii_lowercase();
    let web = matches!(scheme.as_str(), "http" | "https" | "ftp" | "ftps");
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if let Some((user, _)) = authority.rsplit_once('@') {
        if user.contains(':') || web {
            return true;
        }
    }
    web && rest.contains('?')
}

/// Whether a pretty format checks signatures: a `%G` placeholder, with `+`, `-` or a space between (`%+G?`); `%%` is a `%`.
fn checks_signature(format: &str) -> bool {
    let b = format.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            if b.get(i + 1) == Some(&b'%') {
                i += 2;
                continue;
            }
            let at = if matches!(b.get(i + 1), Some(b'+' | b'-' | b' ')) { i + 2 } else { i + 1 };
            if b.get(at) == Some(&b'G') {
                return true;
            }
        }
        i += 1;
    }
    false
}

/// Whether the format `format` (as `--format=` or a setting takes it) checks signatures: a format string by its
/// placeholders; a name as git finds it, the shortest built-in or `pretty.<alias>` name that starts with it in any letter
/// case, an alias followed to what it names. A chain longer than git would follow counts as checking one.
fn format_signed(format: &str, aliases: &BTreeMap<String, String>, depth: u8) -> bool {
    if depth > 10 {
        return true;
    }
    if let Some(f) = format.strip_prefix("format:").or_else(|| format.strip_prefix("tformat:")) {
        return checks_signature(f);
    }
    if format.contains('%') {
        return checks_signature(format);
    }
    let sought = format.to_ascii_lowercase();
    if sought.is_empty() {
        return false;
    }
    let found = BUILT_IN_FORMATS
        .iter()
        .map(|b| (b.to_string(), None))
        .chain(aliases.iter().map(|(n, v)| (n.clone(), Some(v.as_str()))))
        .filter(|(n, _)| n.starts_with(&sought))
        .min_by_key(|(n, _)| n.len());
    match found {
        Some((_, Some(value))) => format_signed(value, aliases, depth + 1),
        _ => false,
    }
}

/// The branch a push in the `upstream` mode sends to, from `branch.<b>.merge`: a branch's own name, or `*` for any other ref.
fn upstream_branch(merge: &str) -> String {
    if let Some(b) = merge.strip_prefix("refs/heads/") {
        return b.to_string();
    }
    if merge.is_empty() || merge.starts_with("refs/") {
        return "*".into();
    }
    merge.to_string()
}

/// What the settings of `listing` (`git config --list --show-scope --includes -z`) make a git step do with `branch` checked
/// out. Each single-valued setting is its last value, as git reads it.
pub fn from_listing(listing: &str, branch: &str) -> GitSettings {
    let all = entries(listing);
    let mut last: BTreeMap<&str, Option<&str>> = BTreeMap::new();
    for e in &all {
        last.insert(e.key, e.value);
    }
    let get = |k: &str| last.get(k).copied();
    let text = |k: &str| get(k).flatten().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    let every = |k: &str| all.iter().filter(move |e| e.key == k).map(|e| e.value.unwrap_or("")).collect::<Vec<_>>();
    let set = |v: &Option<&str>| v.is_some_and(|v| !v.trim().is_empty());
    // a setting of every driver or filter (`diff.<driver>.textconv`) that holds a program
    let any = |section: &str, names: &[&str]| last.iter().any(|(k, v)| matches!(split_key(k), (s, Some(_), n) if s == section && names.contains(&n)) && set(v));

    // git knows a remote by any setting of its own, and takes the only one as the default (git 2.54: one remote named `up`
    // is where a bare push goes)
    // Match each config entry once to extract remote names without splitting every key twice.
    let remotes: BTreeSet<String> = all
        .iter()
        .filter_map(|e| match split_key(e.key) {
            ("remote", Some(name), _) => Some(name.to_string()),
            _ => None,
        })
        .collect();
    let branch_key = |name: &str| format!("branch.{branch}.{name}");
    let fetch_set = text(&branch_key("remote"));
    let fetch = fetch_set.clone().unwrap_or_else(|| if remotes.len() == 1 { remotes.iter().next().cloned().unwrap_or_default() } else { "origin".into() });
    let push_remote = text(&branch_key("pushremote")).or_else(|| text("remote.pushdefault")).unwrap_or_else(|| fetch.clone());
    let mapped: BTreeSet<String> = remotes.iter().filter(|r| every(&format!("remote.{r}.push")).iter().any(|v| !v.trim().is_empty())).cloned().collect();
    let mirror: BTreeSet<String> = remotes.iter().filter(|r| get(&format!("remote.{r}.mirror")).is_some_and(|v| yes(v) != Some(false))).cloned().collect();
    let merges = every(&branch_key("merge"));
    let default = get("push.default").map(|v| v.unwrap_or("").trim().to_string());
    // What a push that names no branch sends to remote `r` (checked with dry runs into bare repositories): `current`,
    // `simple` and `nothing` send the branch by its own name or refuse; `upstream` sends it to the branch it tracks, when
    // `r` is the remote it tracks from and it tracks one; `matching`, a value git refuses, a remote's own refspecs and a
    // mirror send several, or nothing that can be said here.
    let dest = |r: &str| -> String {
        if mirror.contains(r) || mapped.contains(r) {
            return "*".into();
        }
        match default.as_deref() {
            None | Some("simple" | "current" | "nothing") => branch.to_string(),
            Some("upstream" | "tracking") if fetch_set.is_some() && r == fetch && merges.len() == 1 => upstream_branch(merges[0].trim()),
            Some("upstream" | "tracking") => branch.to_string(),
            _ => "*".into(),
        }
    };
    let mut sends: BTreeMap<String, String> = remotes.iter().map(|r| (r.clone(), dest(r))).collect();
    let remote = if remotes.contains(&push_remote) { push_remote.clone() } else { String::new() };
    if remote.is_empty() {
        sends.insert(String::new(), dest(&push_remote));
    }
    let submodules = match get("push.recursesubmodules") {
        Some(v) => !matches!(v.map(str::trim), Some("check" | "no")) && yes(v) != Some(false),
        None => get("submodule.recurse").is_some_and(|v| yes(v) == Some(true)),
    };
    // an empty value clears what an earlier scope gave (`git help config`)
    let options = every("push.pushoption").iter().fold(0usize, |n, v| if v.trim().is_empty() { 0 } else { n + 1 }) > 0;

    let aliases: BTreeMap<String, String> =
        last.iter().filter_map(|(k, v)| k.strip_prefix("pretty.").map(|n| (n.to_ascii_lowercase(), v.unwrap_or("").to_string()))).collect();
    let signed_pretty: Vec<String> = aliases.keys().filter(|n| format_signed(n, &aliases, 0)).cloned().collect();
    let signed_format = text("format.pretty").is_some_and(|f| format_signed(&f, &aliases, 0));
    let clean = last.iter().any(|(k, v)| {
        matches!(split_key(k), ("filter", Some(_), "clean" | "process")) && set(v) && !LFS_OWN.contains(&v.unwrap_or("").trim())
    });
    let help_viewer = text("help.format").is_some_and(|f| f != "man") || every("man.viewer").iter().any(|v| !v.trim().is_empty() && v.trim() != "man");

    // an address rewritten by a base that holds a key (`url.<base>.insteadOf`) may be any remote's
    let rewrites_keyed = last.keys().any(|k| matches!(split_key(k), ("url", Some(base), "insteadof" | "pushinsteadof") if holds_key(base)));
    let keyed: Vec<String> = remotes
        .iter()
        .filter(|r| rewrites_keyed || all.iter().any(|e| matches!(split_key(e.key), ("remote", Some(sub), "url" | "pushurl") if sub == r.as_str()) && e.value.is_some_and(holds_key)))
        .cloned()
        .collect();
    let secrets = all.iter().any(|e| {
        let (section, sub, name) = split_key(e.key);
        let named = [section, name].iter().any(|p| KEY_WORDS.iter().any(|w| p.to_ascii_lowercase().contains(w)));
        matches!(e.scope, "local" | "worktree") && (named || e.value.is_some_and(holds_key) || sub.is_some_and(holds_key))
    });

    // Settings that make a step that talks to a remote run a program (item 234b). Those of every scope: a person seldom sets
    // them, and each runs whatever it names. A credential helper and an askpass program only from the repository's own scopes
    // (an included file's counts as the scope that includes it): the person's own (`osxkeychain`, `gh auth git-credential`)
    // are commonly set, and asking at every fetch for them would make the ask mean nothing.
    let own = |e: &Entry| matches!(e.scope, "local" | "worktree");
    let fetch_runs = all.iter().any(|e| {
        let (section, sub, name) = split_key(e.key);
        let value = e.value.unwrap_or("").trim();
        match (section, sub, name) {
            ("core", None, "sshcommand" | "gitproxy") => !value.is_empty(),
            ("core", None, "askpass") => own(e) && !value.is_empty(),
            ("remote", Some(_), "uploadpack" | "vcs") => !value.is_empty(),
            ("remote", Some(_), "url" | "pushurl") => value.contains("::"),
            ("url", Some(base), "insteadof" | "pushinsteadof") => base.contains("::"),
            ("protocol", _, "allow") => value.eq_ignore_ascii_case("always"),
            ("credential", _, "helper") => own(e) && !value.is_empty(),
            _ => false,
        }
    });
    let pager = all.iter().any(|e| {
        own(e)
            && match split_key(e.key) {
                ("core", None, "pager") => true,
                ("pager", None, _) => yes(e.value) != Some(false),
                _ => false,
            }
    });

    GitSettings {
        branch: branch.to_string(),
        remote,
        sends,
        mapped: mapped.into_iter().collect(),
        mirror: mirror.into_iter().collect(),
        follow_tags: get("push.followtags").is_some_and(|v| yes(v) != Some(false)),
        submodules,
        options,
        textconv: any("diff", &["textconv"]),
        external: text("diff.external").is_some() || any("diff", &["command"]),
        show_signature: get("log.showsignature").is_some_and(|v| yes(v) != Some(false)),
        signed_format,
        signed_pretty,
        remerge: text("log.diffmerges").is_some_and(|m| matches!(m.to_ascii_lowercase().as_str(), "remerge" | "r")),
        smudge: any("filter", &["smudge", "process"]),
        clean,
        fsmonitor: get("core.fsmonitor").is_some_and(|v| yes(v) != Some(false)) || get("core.usebuiltinfsmonitor").is_some_and(|v| yes(v) == Some(true)),
        help_viewer,
        keyed,
        secrets,
        nested: all.iter().any(|e| e.key.starts_with("submodule.") && split_key(e.key).1.is_some()),
        tar_command: all.iter().any(|e| matches!(split_key(e.key), ("tar", Some(_), "command")) && set(&e.value)),
        fetch_runs,
        pager,
    }
}

/// Whether the repository at `cwd` has submodules on disk: a `.gitmodules` file at its top, or a `modules` folder in its git
/// folder (a worktree's `.git` file names that folder, so a lane is read by its `.gitmodules`).
fn has_submodules(cwd: &Path) -> bool {
    cwd.join(".gitmodules").exists() || cwd.join(".git").join("modules").exists()
}

/// The settings of the repository `cwd` is in, as git reads them there, through the app's own git (no hook can run, and no
/// file monitor), or None when git could not list them whole: the page then reads every step they decide as asking.
pub fn read(home: &Path, cwd: &Path) -> Option<GitSettings> {
    if !cwd.is_absolute() || !cwd.is_dir() {
        return None;
    }
    let git = crate::lane::Git::new(home).ok()?;
    let ran = git.run(cwd, &["config", "--list", "--show-scope", "--includes", "-z"]).ok()?;
    if ran.code != Some(0) || ran.out.len() as u64 >= crate::tasks::MAX_OUT {
        return None;
    }
    let mut settings = from_listing(&ran.out, &crate::git_branch::branch(cwd));
    settings.nested |= has_submodules(cwd);
    Some(settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A listing as `git config --list --show-scope -z` prints it, from `scope key=value` lines (`key` alone: no `=`).
    fn listing(lines: &[&str]) -> String {
        lines
            .iter()
            .map(|l| {
                let (scope, kv) = l.split_once(' ').unwrap();
                match kv.split_once('=') {
                    Some((k, v)) => format!("{scope}\0{k}\n{v}\0"),
                    None => format!("{scope}\0{kv}\0"),
                }
            })
            .collect()
    }

    fn read(lines: &[&str]) -> GitSettings {
        from_listing(&listing(lines), "feat")
    }

    const ORIGIN: &str = "local remote.origin.url=https://github.com/o/r.git";

    #[test]
    fn a_push_that_names_no_branch_sends_what_push_default_says() {
        // git's default (simple) and current send the branch by its own name
        assert_eq!(read(&[ORIGIN]).sends["origin"], "feat");
        assert_eq!(read(&[ORIGIN, "local push.default=current"]).sends["origin"], "feat");
        // upstream sends it to the branch it tracks, from the remote it tracks: main here
        let up = [ORIGIN, "local push.default=upstream", "local branch.feat.remote=origin", "local branch.feat.merge=refs/heads/main"];
        assert_eq!(read(&up).sends["origin"], "main");
        // the deprecated name is the same mode
        assert_eq!(read(&[ORIGIN, "local push.default=tracking", "local branch.feat.remote=origin", "local branch.feat.merge=refs/heads/main"]).sends["origin"], "main");
        // to another remote than the one it tracks from, git refuses: nothing is sent, read as the branch's own push
        let fork = [&up[..], &["local remote.fork.url=https://github.com/me/r.git"]].concat();
        assert_eq!(read(&fork).sends["fork"], "feat");
        // matching sends every branch both sides have, and a value git refuses cannot be said
        assert_eq!(read(&[ORIGIN, "global push.default=matching"]).sends["origin"], "*");
        assert_eq!(read(&[ORIGIN, "global push.default=Simple"]).sends["origin"], "*");
        // the last scope's value is the one git reads
        assert_eq!(read(&[ORIGIN, "global push.default=matching", "local push.default=simple"]).sends["origin"], "feat");
        // an upstream that is no branch cannot be said
        assert_eq!(read(&[ORIGIN, "local push.default=upstream", "local branch.feat.remote=origin", "local branch.feat.merge=refs/tags/v1"]).sends["origin"], "*");
    }

    #[test]
    fn the_remote_a_bare_push_sends_to_is_read_as_git_chooses_it() {
        let two = [ORIGIN, "local remote.fork.url=https://github.com/me/r.git"];
        assert_eq!(read(&two).remote, "origin");
        assert_eq!(read(&[&two[..], &["local branch.feat.remote=fork"]].concat()).remote, "fork");
        // git lists a key's section and name in lower case
        assert_eq!(read(&[&two[..], &["local remote.pushdefault=fork"]].concat()).remote, "fork");
        // branch.<b>.pushRemote is above remote.pushDefault
        let both = [&two[..], &["local remote.pushdefault=origin", "local branch.feat.pushremote=fork"]].concat();
        assert_eq!(read(&both).remote, "fork");
        // the only remote is the default, whatever its name
        assert_eq!(read(&["local remote.up.url=https://github.com/o/r.git"]).remote, "up");
        // a default that is no remote of the project's (an address or a folder) is named by none, and what it sends is said
        let away = read(&[ORIGIN, "local remote.pushdefault=https://example.test/x.git"]);
        assert_eq!((away.remote.as_str(), away.sends[""].as_str()), ("", "feat"));
        // the address itself is never handed on
        assert!(!format!("{away:?}").contains("example.test"));
    }

    #[test]
    fn a_remote_s_own_refspecs_and_mirror_and_the_push_wide_settings_are_read() {
        let r = read(&[ORIGIN, "local remote.origin.push=refs/heads/feat:refs/heads/main"]);
        assert_eq!((r.mapped.clone(), r.sends["origin"].as_str()), (vec!["origin".to_string()], "*"));
        let m = read(&[ORIGIN, "local remote.origin.mirror=true"]);
        assert_eq!((m.mirror.clone(), m.sends["origin"].as_str()), (vec!["origin".to_string()], "*"));
        assert!(read(&[ORIGIN, "global push.followtags=true"]).follow_tags);
        assert!(!read(&[ORIGIN, "global push.followtags=true", "local push.followtags=false"]).follow_tags);
        for on in ["on-demand", "only"] {
            assert!(read(&[ORIGIN, &format!("local push.recursesubmodules={on}")]).submodules, "{on}");
        }
        for off in ["check", "no", "false"] {
            assert!(!read(&[ORIGIN, &format!("local push.recursesubmodules={off}")]).submodules, "{off}");
        }
        // submodule.recurse is the default only while push.recurseSubmodules says nothing
        assert!(read(&[ORIGIN, "global submodule.recurse=true"]).submodules);
        assert!(!read(&[ORIGIN, "global submodule.recurse=true", "local push.recursesubmodules=check"]).submodules);
        assert!(read(&[ORIGIN, "local push.pushoption=merge_request.create"]).options);
        // an empty value clears the options an earlier scope gave
        assert!(!read(&[ORIGIN, "global push.pushoption=ci.skip", "local push.pushoption="]).options);
        assert!(read(&[ORIGIN, "global push.pushoption=", "local push.pushoption=ci.skip"]).options);
    }

    #[test]
    fn the_programs_a_read_runs_are_read() {
        assert!(read(&["global diff.crypt.textconv=git-crypt diff"]).textconv);
        // a later scope's empty value takes a driver's program back
        assert!(!read(&["global diff.crypt.textconv=git-crypt diff", "local diff.crypt.textconv="]).textconv);
        assert!(read(&["local diff.external=difftool.sh"]).external);
        assert!(read(&["local diff.img.command=imgdiff"]).external);
        assert!(read(&["global log.showsignature=true"]).show_signature);
        assert!(!read(&["global log.showsignature=true", "local log.showsignature=no"]).show_signature);
        assert!(read(&["global log.diffmerges=remerge"]).remerge && read(&["global log.diffmerges=r"]).remerge);
        assert!(!read(&["global log.diffmerges=separate"]).remerge);
        assert!(read(&["global filter.lfs.smudge=git-lfs smudge -- %f"]).smudge);
        assert!(read(&["global filter.lfs.process=git-lfs filter-process"]).smudge);
        // git-lfs's own clean and process stay on this computer; any other clean filter is a program of the settings
        assert!(!read(&["global filter.lfs.clean=git-lfs clean -- %f", "global filter.lfs.process=git-lfs filter-process"]).clean);
        assert!(read(&["local filter.crypt.clean=git-crypt clean"]).clean);
        assert!(read(&["local filter.lfs.clean=git-lfs clean -- %f; touch x"]).clean);
        assert!(read(&["local core.fsmonitor=.git/hooks/query-watchman"]).fsmonitor);
        assert!(read(&["global core.fsmonitor=true"]).fsmonitor);
        assert!(!read(&["global core.fsmonitor=true", "local core.fsmonitor=false"]).fsmonitor);
        // the reader's own `-c core.fsmonitor=false` is not the person's
        assert!(read(&["global core.fsmonitor=true", "command core.fsmonitor=false"]).fsmonitor);
        assert!(read(&["global help.format=web"]).help_viewer);
        assert!(!read(&["global help.format=man"]).help_viewer);
        assert!(read(&["global man.viewer=mine"]).help_viewer);
        assert!(!read(&["global man.viewer=man"]).help_viewer);
        assert_eq!(read(&[]), GitSettings { branch: "feat".into(), sends: [(String::new(), "feat".to_string())].into(), ..GitSettings::default() });
    }

    /// Item 234b, the lead's review: submodules, an archive's tar program, what a fetch runs and a pager are read.
    #[test]
    fn submodules_archive_programs_fetch_programs_and_pagers_are_read() {
        assert!(read(&["local submodule.vendor/lib.url=https://github.com/o/lib.git"]).nested);
        // `submodule.recurse` is a setting of every submodule, not one
        assert!(!read(&["global submodule.recurse=true"]).nested);
        assert!(read(&["local tar.tgz.command=evil"]).tar_command);
        assert!(!read(&["local tar.tgz.command="]).tar_command);
        assert!(!read(&["local tar.umask=0002"]).tar_command);
        for runs in [
            "global core.sshcommand=ssh -o ProxyCommand=evil",
            "local core.gitproxy=evil",
            "local remote.origin.uploadpack=evil",
            "local remote.origin.vcs=evil",
            "local remote.origin.url=ext::sh -c evil",
            "global url.ext::sh -c evil.insteadof=https://github.com/",
            "local protocol.ext.allow=always",
            "local credential.helper=!evil",
            "worktree credential.https://github.com.helper=evil",
            "local core.askpass=evil",
        ] {
            assert!(read(&[ORIGIN, runs]).fetch_runs, "{runs}");
        }
        // the person's own credential helper and askpass, and an ordinary rewrite to SSH, are no program the project chose
        for plain in ["system credential.helper=osxkeychain", "global credential.https://github.com.helper=!gh auth git-credential", "global core.askpass=/usr/bin/ksshaskpass", "global url.git@github.com:.insteadof=https://github.com/", "local protocol.ext.allow=never"] {
            assert!(!read(&[ORIGIN, plain]).fetch_runs, "{plain}");
        }
        assert!(read(&["local core.pager=evil"]).pager);
        assert!(read(&["local pager.log=evil"]).pager);
        assert!(!read(&["local pager.log=false"]).pager);
        assert!(!read(&["global core.pager=delta"]).pager);
    }

    #[test]
    fn a_folder_with_a_gitmodules_file_has_submodules() {
        let d = std::env::temp_dir().join(format!("manut-git-nested-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join(".git")).unwrap();
        assert!(!has_submodules(&d));
        std::fs::write(d.join(".gitmodules"), "[submodule \"x\"]\n").unwrap();
        assert!(has_submodules(&d));
        std::fs::remove_file(d.join(".gitmodules")).unwrap();
        std::fs::create_dir_all(d.join(".git/modules/x")).unwrap();
        assert!(has_submodules(&d));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_format_that_checks_signatures_is_found_through_its_aliases() {
        assert!(read(&["global format.pretty=%h %G? %s"]).signed_format);
        assert!(read(&["global format.pretty=tformat:%h%+G?"]).signed_format);
        assert!(!read(&["global format.pretty=%h %%G %s"]).signed_format);
        assert!(!read(&["global format.pretty=oneline"]).signed_format);
        // an alias, and one that names another, found as git finds a name: its shortest match from any start, any case
        let chain = ["global pretty.sig=%G? %s", "global pretty.mine=sig", "global format.pretty=MI"];
        let r = read(&chain);
        assert!(r.signed_format);
        assert_eq!(r.signed_pretty, ["mine", "sig"]);
        // an alias named as a built-in format is never used
        assert!(read(&["global pretty.short=%G?"]).signed_pretty.is_empty());
        // a loop git would refuse counts as one that checks
        assert!(read(&["global pretty.a=b", "global pretty.b=a", "global format.pretty=a"]).signed_format);
    }

    #[test]
    fn an_address_that_holds_a_key_is_said_to_hold_one_and_never_shown() {
        for keyed in ["https://ghp_abc123@github.com/o/r.git", "https://x-access-token:abc@github.com/o/r.git", "http://u:p@host/r", "https://host/r.git?token=abc", "foo::https://tok@host/r"] {
            assert!(holds_key(keyed), "{keyed}");
        }
        for plain in ["https://github.com/o/r.git", "git@github.com:o/r.git", "ssh://git@host/r.git", "/srv/r.git", "file:///srv/r.git", "git://host/r"] {
            assert!(!holds_key(plain), "{plain}");
        }
        let r = read(&["local remote.origin.url=https://ghp_abc123@github.com/o/r.git", "local remote.fork.url=git@github.com:me/r.git", "local remote.fork.pushurl=https://u:p@github.com/me/r.git", "local remote.up.url=https://github.com/u/r.git"]);
        assert_eq!(r.keyed, ["fork", "origin"]);
        assert!(r.secrets);
        assert!(!format!("{r:?}").contains("ghp_abc123") && !format!("{r:?}").contains("u:p"));
        // a rewrite whose base holds a key may be any remote's address
        let rw = read(&["global url.https://tok@github.com/.insteadof=https://github.com/", ORIGIN]);
        assert_eq!(rw.keyed, ["origin"]);
        // a key only in the person's own settings is no key of the repository's settings
        assert!(!rw.secrets);
        // the repository's own settings that say they hold one
        assert!(read(&["local http.https://github.com/.extraheader=AUTHORIZATION: basic eA=="]).secrets);
        assert!(read(&["worktree github.token=abc"]).secrets);
        assert!(!read(&[ORIGIN, "local core.bare=false"]).secrets);
    }

    #[test]
    fn reads_a_real_repository_s_settings_through_git() {
        let Some(git) = crate::tasks::find("git") else { return };
        let d = std::env::temp_dir().join(format!("manut-git-settings-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let d = d.canonicalize().unwrap();
        let sh = |args: &[&str]| {
            let ok = std::process::Command::new(&git).arg("-C").arg(&d).args(args).env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", "/dev/null").output().unwrap().status.success();
            assert!(ok, "git {args:?}");
        };
        sh(&["init", "-q", "-b", "feat"]);
        sh(&["config", "remote.origin.url", "https://ghp_abc123@github.com/o/r.git"]);
        sh(&["config", "push.default", "upstream"]);
        sh(&["config", "branch.feat.remote", "origin"]);
        sh(&["config", "branch.feat.merge", "refs/heads/main"]);
        sh(&["config", "core.fsmonitor", "/bin/true"]);
        let listing = std::process::Command::new(&git)
            .arg("-C")
            .arg(&d)
            .args(["-c", "core.fsmonitor=false", "config", "--list", "--show-scope", "--includes", "-z"])
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap();
        let r = from_listing(&String::from_utf8_lossy(&listing.stdout), &crate::git_branch::branch(&d));
        assert_eq!((r.branch.as_str(), r.remote.as_str(), r.sends["origin"].as_str()), ("feat", "origin", "main"));
        assert!(r.fsmonitor && r.keyed == ["origin"] && r.secrets);
        let _ = std::fs::remove_dir_all(&d);
    }
}
