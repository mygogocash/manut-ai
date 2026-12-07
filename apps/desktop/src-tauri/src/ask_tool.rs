//! What a coding agent asked to do, read from the agent's own message: `tool` on an `approval.request` (`AskTool` in
//! src/lib/protocol.ts), which Kit's dial reads on the page (src/code/ask.ts).
//!
//! An ask's title and command are for the person. The title is a sentence the shell made ("Run this command?", "Allow
//! Edit to change src/a.ts?"), and the command is cut to one short line, so a command written on two lines reads there
//! as one other command, and a long list of files is cut short. Kit's dial must not decide from those words. So each
//! adapter also names, from what the agent itself sent:
//!
//! - `kind`: `command`, `edit`, `write`, `read` (a file read, or a search in a folder), `delete`, `fetch` or `other`;
//! - `name`: the agent's own name for the tool (`Bash`, `Edit`, `write`);
//! - `line`: a command's whole line as the agent runs it, never cut and with its line breaks;
//! - `paths`: every path the step names, as the agent wrote it;
//! - `cwd`: the folder the step runs in;
//! - `server`: for an MCP tool, the server it belongs to (`mcp__<server>__<tool>`), shown only and never decided on.
//!
//! A part that cannot be read whole is left out, and the dial then asks the person, as every ask did before it. A
//! command line can hold a key: this goes to the page and nowhere else, the page masks keys wherever it shows a
//! command, and nothing here logs a line or puts one in an error.

use std::path::Path;

use serde_json::{json, Value};

/// The longest command line an ask carries. A longer one is left out: the dial asks rather than read part of it.
const LINE_CHARS: usize = 10_000;
/// The most paths an ask carries, and the longest path. A step that names more, or a longer one, carries none, since
/// a list the dial cannot read whole is not read at all.
const MAX_PATHS: usize = 200;
const PATH_CHARS: usize = 4_096;
/// The longest tool name kept. A name is only shown, never decided on.
const NAME_CHARS: usize = 120;

/// `tool` for an ask. Each part that is missing, empty or too long is left out; `kind` is always there.
pub(crate) fn ask_tool(kind: &str, name: &str, line: Option<&str>, paths: Option<Vec<String>>, cwd: &str) -> Value {
    let mut t = json!({ "kind": kind });
    let name = name.trim();
    if !name.is_empty() {
        t["name"] = Value::String(name.chars().take(NAME_CHARS).collect());
    }
    if let Some(l) = line.filter(|l| !l.trim().is_empty()) {
        if l.chars().count() <= LINE_CHARS {
            t["line"] = Value::String(l.to_string());
        } else {
            // The dial never reads this, but the person approving must still see the exact action, so the card gets
            // the whole line in a field of its own (CodeRabbit, #466; rule: an approval names the exact action).
            t["shownLine"] = Value::String(l.to_string());
        }
    }
    if let Some(p) = paths.filter(|p| !p.is_empty() && p.len() <= MAX_PATHS && p.iter().all(|x| !x.trim().is_empty() && x.chars().count() <= PATH_CHARS)) {
        // a read is weighed by where it really goes (item 309b): the page reads paths by their letters alone, so a link
        // inside the project that leads out of it is named again here by its target
        let p = if kind == "read" { real_paths(p, cwd) } else { p };
        t["paths"] = json!(p);
    }
    if !cwd.trim().is_empty() {
        t["cwd"] = Value::String(cwd.to_string());
    }
    t
}

/// The most links followed for one path, as the system's own limit on links in a row stops a loop of them.
const MAX_LINKS: usize = 40;

/// `paths`, with each one that is a link, or runs through one, named again by where it really goes (item 309b).
///
/// Kit's dial on the page decides what an agent may read alone by whether a path is inside the project, and it reads a
/// path by its letters, with `..` taken out of them. The disk does not: a link inside the project can lead anywhere,
/// and a `..` after a link climbs from where the link leads, not from where it sits (`link/../x`). So each path is
/// resolved here as the disk resolves it, and where that lands somewhere its letters do not say, the place it lands is
/// added beside it. The page then weighs both: a link out of the project reads as outside it, and a link named like an
/// everyday file whose target is a key file is refused as that file.
///
/// The place is written from the folder the step runs in as the page knows it: a system link above that folder
/// (macOS's `/var` to `/private/var`) is not counted as leaving the project. That folder is the session's own, which
/// the person chose; a link the agent made inside it is what this is for. Nothing is read but the links' own targets.
/// A path that is not there yet is read by its letters, as only a step made later could put a link on it.
fn real_paths(paths: Vec<String>, cwd: &str) -> Vec<String> {
    if cwd.trim().is_empty() {
        return paths;
    }
    let mut out = paths.clone();
    for p in &paths {
        if let Some(real) = real_path(p, Path::new(cwd)) {
            push_new(&mut out, &real);
        }
    }
    out
}

/// Where `written` really goes, written from `cwd` as the page knows it, when that is not where its letters say; `None`
/// when they agree, or for a path the page reads without a folder (an address, `~user`).
fn real_path(written: &str, cwd: &Path) -> Option<String> {
    let w = written.trim();
    if w.contains("://") || (w.starts_with('~') && w != "~" && !w.starts_with("~/")) {
        return None;
    }
    let full = if w == "~" || w.starts_with("~/") {
        let home = std::env::var_os("HOME")?;
        Path::new(&home).join(w.trim_start_matches('~').trim_start_matches('/'))
    } else {
        cwd.join(w)
    };
    let real = from_cwd(&physical(&full, 0)?, cwd);
    (real != by_letters(&full)).then(|| real.to_string_lossy().into_owned())
}

/// `p` with `.` and `..` taken out by its letters alone, as the page takes them out (`parts` in src/code/command/paths.ts).
fn by_letters(p: &Path) -> std::path::PathBuf {
    let mut out = std::path::PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                out.pop();
            }
            c => out.push(c),
        }
    }
    out
}

/// `full` as the disk resolves it: every link followed, `..` climbing from where a link leads. The part that is not on
/// the disk is read by its letters. `None` when it cannot be known: too many links in a row.
fn physical(full: &Path, links: usize) -> Option<std::path::PathBuf> {
    if links > MAX_LINKS {
        return None;
    }
    if let Ok(c) = std::fs::canonicalize(full) {
        return Some(c);
    }
    // the deepest folder above it that is on the disk, and the names after it
    let comps: Vec<_> = full.components().collect();
    let mut k = comps.len();
    let canon = loop {
        if k == 0 {
            return None;
        }
        k -= 1;
        let base: std::path::PathBuf = comps[..k].iter().collect();
        if base.as_os_str().is_empty() {
            return None;
        }
        if let Ok(c) = std::fs::canonicalize(&base) {
            break c;
        }
    };
    let rest = &comps[k..];
    // the first name after it is on the disk only as a link that goes nowhere yet: follow it to where it would go
    if let Some(std::path::Component::Normal(first)) = rest.first() {
        let at = canon.join(first);
        if let Ok(target) = std::fs::read_link(&at) {
            let mut next = canon.join(target);
            for c in &rest[1..] {
                next.push(c);
            }
            return physical(&next, links + 1);
        }
    }
    Some(by_letters(&rest.iter().fold(canon, |mut p, c| {
        p.push(c);
        p
    })))
}

/// `real`, a place on the disk, written from `cwd` as the page knows it: through the nearest folder above `cwd` (or
/// `cwd` itself) that the place is inside once that folder's own links are followed.
fn from_cwd(real: &Path, cwd: &Path) -> std::path::PathBuf {
    for a in cwd.ancestors() {
        if let Ok(ca) = std::fs::canonicalize(a) {
            if let Ok(rest) = real.strip_prefix(&ca) {
                return by_letters(&a.join(rest));
            }
        }
    }
    real.to_path_buf()
}

/// `v`'s text field `k`, when it is text and not blank.
fn text<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str).filter(|x| !x.trim().is_empty())
}

/// Adds `p` to `paths` unless it is there already.
fn push_new(paths: &mut Vec<String>, p: &str) {
    if !paths.iter().any(|x| x == p) {
        paths.push(p.to_string());
    }
}

/// A glob pattern that stays inside the folder it is matched from: not absolute, not from `~`, and no `..` anywhere, a
/// part of its own or inside braces (`{src,../..}/x` climbs out where braces are read; item 234b).
fn stays_under(pattern: &str) -> bool {
    let p = pattern.trim();
    let absolute = p.starts_with('/') || p.starts_with('\\') || p.starts_with('~') || p.get(1..2) == Some(":");
    !absolute && !p.contains("..")
}

/// Every character that can make a glob pattern's part match more than its own name, in any of the glob readers an agent
/// may use: wildcards, classes, braces and the extended forms (`!(x)`, `@(x)`, `+(x)`).
const GLOB_SPECIAL: &[char] = &['*', '?', '[', ']', '{', '}', '!', '(', ')', '+', '@'];

/// The folders a glob search reads (item 234b): the folder it is matched from (`folder`), and for a pattern that reaches
/// past it, the pattern's own fixed start as well, the folder its first wildcard is under. Claude Code 2.1.336 (read in
/// this Mac's copy) searches an absolute pattern from that start (`$as` in its Glob tool cuts the pattern at the last `/` before its first `*?[{`, or
/// takes the folder of a pattern with none) and any other pattern under the folder, as `rg --glob`; the start is named
/// for a pattern from `~` or one that climbs with `..` too, since a reader that follows them would read from there. A
/// relative start is read from the folder. `None`, so that the step asks, when the reach cannot be known: a `\` (a
/// Windows separator, or an escape), a drive letter, a `~` start whose first part holds a wildcard (`~*`), or a `..` after
/// the fixed start, which a wildcard before it lets climb anywhere.
fn glob_reach(pattern: &str, folder: &str) -> Option<Vec<String>> {
    let p = pattern.trim();
    if folder.trim().is_empty() {
        return None;
    }
    if stays_under(p) {
        return Some(vec![folder.to_string()]);
    }
    if p.contains('\\') || p.get(1..2) == Some(":") {
        return None;
    }
    let fixed = p.find(GLOB_SPECIAL).map_or(p, |i| &p[..i]);
    let (start, rest) = match fixed.rfind('/') {
        Some(j) => (&p[..j], &p[j + 1..]),
        None if p.starts_with('~') => return None,
        None => ("", p),
    };
    if rest.contains("..") {
        return None;
    }
    let mut paths = vec![folder.to_string()];
    match start {
        "" if p.starts_with('/') => push_new(&mut paths, "/"),
        "" => {}
        s if s.starts_with('/') || s.starts_with('~') => push_new(&mut paths, s),
        s => push_new(&mut paths, &format!("{}/{s}", folder.trim_end_matches('/'))),
    }
    Some(paths)
}

/// The folder a command runs in when its own arguments name one (`cwd`, `workdir` or `directory`, or Antigravity's
/// `Cwd`, read from the session's folder when relative), else the session's folder, where the agent was started.
fn run_folder(args: &Value, session: &str) -> String {
    match ["cwd", "workdir", "directory", "Cwd"].into_iter().find_map(|k| text(args, k)) {
        Some(d) => Path::new(session).join(d).to_string_lossy().into_owned(),
        None => session.to_string(),
    }
}

/// The ask's `tool` for a Claude Code permission request (`can_use_tool`), from its `tool_name` and `input`. Claude
/// Code's file tools name absolute paths. The path Claude Code itself found the step reaching outside its folders
/// (`blocked_path`) is named too, for a command as well, so a path its line does not show plainly is still checked.
///
/// A command runs where Claude Code's shell is: the session's folder, unless an earlier command moved it with `cd`
/// inside the folders Claude Code may use, which the request does not say. `cwd` is the session's folder.
///
/// A command that asks to run outside Claude Code's sandbox (`dangerouslyDisableSandbox`) is `other`: lifting the
/// sandbox is the person's to allow, as the shell offers no mode that lifts it.
pub(crate) fn claude_tool(name: &str, input: &Value, blocked: &str, cwd: &str) -> Value {
    let with_blocked = |mut paths: Vec<String>| {
        if !blocked.trim().is_empty() {
            push_new(&mut paths, blocked);
        }
        paths
    };
    let file = |k: &str| text(input, k).map(|p| with_blocked(vec![p.to_string()]));
    let unsandboxed = input.get("dangerouslyDisableSandbox").and_then(Value::as_bool) == Some(true);
    let (kind, line, paths) = match name {
        "Bash" if unsandboxed => ("other", None, None),
        "Bash" => ("command", text(input, "command"), Some(with_blocked(vec![]))),
        "Edit" | "MultiEdit" => ("edit", None, file("file_path")),
        "NotebookEdit" => ("edit", None, file("notebook_path")),
        "Write" => ("write", None, file("file_path")),
        "Read" => ("read", None, file("file_path")),
        "NotebookRead" => ("read", None, file("notebook_path")),
        "LS" => ("read", None, file("path")),
        // with no `path`, Claude Code searches its working directory ("Defaults to current working directory"), which is
        // the session's folder: a relative `path` is read from there too (item 234b)
        "Grep" => ("read", None, Some(with_blocked(vec![text(input, "path").unwrap_or(cwd).to_string()]))),
        // the folder searched, and where a pattern from the root or from `~`, or one that climbs out with `..`, reaches
        "Glob" => ("read", None, text(input, "pattern").and_then(|p| glob_reach(p, text(input, "path").unwrap_or(cwd))).map(&with_blocked)),
        "WebFetch" => ("fetch", None, None),
        _ => ("other", None, None),
    };
    let mut t = ask_tool(kind, name, line, paths, cwd);
    // an MCP tool (`mcp__<server>__<tool>`) also names its server, which the card and Needs you show beside the tool
    if let Some((server, _)) = crate::agent_chat::mcp_parts(name) {
        t["server"] = Value::String(server.chars().take(NAME_CHARS).collect());
    }
    t
}

/// A command line split into words the way a POSIX shell splits it, or `None` when it holds anything but plain
/// words: an unquoted `$`, backtick, `;`, `&`, `|`, `<`, `>`, `(`, `)`, glob or brace, a `~` or `#` starting a word, a
/// line break, a `$` or backtick inside double quotes, or a quote that is not closed. It is used only to take the
/// script out of a `sh -c '…'` wrapper exactly, so it refuses rather than guesses.
fn sh_words(t: &str) -> Option<Vec<String>> {
    let mut words = Vec::new();
    let mut cur = String::new();
    let mut in_word = false;
    let mut chars = t.chars();
    while let Some(c) = chars.next() {
        match c {
            ' ' | '\t' => {
                if in_word {
                    words.push(std::mem::take(&mut cur));
                    in_word = false;
                }
            }
            '\'' => {
                in_word = true;
                loop {
                    match chars.next()? {
                        '\'' => break,
                        x => cur.push(x),
                    }
                }
            }
            '"' => {
                in_word = true;
                loop {
                    match chars.next()? {
                        '"' => break,
                        '\\' => match chars.next()? {
                            x @ ('"' | '\\' | '$' | '`') => cur.push(x),
                            '\n' => {}
                            x => {
                                cur.push('\\');
                                cur.push(x);
                            }
                        },
                        '$' | '`' => return None,
                        x => cur.push(x),
                    }
                }
            }
            '\\' => {
                in_word = true;
                match chars.next()? {
                    '\n' => {}
                    x => cur.push(x),
                }
            }
            '$' | '`' | ';' | '&' | '|' | '<' | '>' | '(' | ')' | '*' | '?' | '[' | '{' | '}' => return None,
            '#' | '~' if !in_word => return None,
            x if x.is_control() => return None,
            x => {
                in_word = true;
                cur.push(x);
            }
        }
    }
    if in_word {
        words.push(cur);
    }
    Some(words)
}

/// The command line a Codex command approval runs: the script of its `sh -c` wrapper (`/bin/zsh -lc 'mkdir -p d1'`),
/// taken out exactly, or the command as Codex sent it when it is no wrapper. `None` for a wrapper that is not one
/// plainly quoted script (more words after it, an expansion in it), whose script cannot be known for sure.
fn codex_line(raw: &str) -> Option<String> {
    let t = raw.trim();
    let first = t.split_whitespace().next()?;
    let program = first.rsplit(['/', '\\']).next().unwrap_or(first);
    if !matches!(program, "sh" | "bash" | "zsh") {
        return Some(t.to_string());
    }
    match sh_words(t)?.as_slice() {
        [_, flag, script] if matches!(flag.as_str(), "-c" | "-lc" | "-lic" | "-ic") && !script.trim().is_empty() => Some(script.clone()),
        _ => None,
    }
}

/// The ask's `tool` for a Codex command approval (`item/commandExecution/requestApproval`): the line Codex runs, in
/// the folder Codex names for it (`cwd`, else the session's). A request of another `kind` than `command` is `other`.
pub(crate) fn codex_command_tool(p: &Value, session: &str) -> Value {
    if p.get("kind").and_then(Value::as_str).is_some_and(|k| k != "command") {
        return ask_tool("other", "", None, None, session);
    }
    let cwd = text(p, "cwd").unwrap_or(session);
    let line = p.get("command").and_then(Value::as_str).and_then(codex_line);
    ask_tool("command", "", line.as_deref(), None, cwd)
}

/// What a Codex file change names, from its `fileChange` item: each change's path and the path a move takes the file
/// to, and whether it deletes a file. `None` when a change names no path or is of a kind not known here (`add`,
/// `update`, `delete`), since a list read in part is not read at all.
pub(crate) fn codex_change(item: &Value) -> Option<(Vec<String>, bool)> {
    let changes = item.get("changes")?.as_array()?;
    let mut paths = Vec::new();
    let mut deletes = false;
    for c in changes {
        push_new(&mut paths, text(c, "path")?);
        let kind = c.get("kind");
        match kind.and_then(|k| k.as_str().or_else(|| text(k, "type")))? {
            "add" | "update" => {}
            "delete" => deletes = true,
            _ => return None,
        }
        for to in ["move_path", "movePath"].into_iter().filter_map(|k| kind.and_then(|x| text(x, k))) {
            push_new(&mut paths, to);
        }
    }
    (!paths.is_empty()).then_some((paths, deletes))
}

/// The ask's `tool` for a Codex file change approval (`item/fileChange/requestApproval`): the paths of its item, read
/// when the item started (`codex_change`), and the folder Codex asks to write under for the rest of the session
/// (`grantRoot`), when it names one. Codex names absolute paths.
pub(crate) fn codex_change_tool(change: Option<&(Vec<String>, bool)>, p: &Value, cwd: &str) -> Value {
    let Some((paths, deletes)) = change else { return ask_tool("edit", "", None, None, cwd) };
    let mut paths = paths.clone();
    if let Some(root) = text(p, "grantRoot") {
        push_new(&mut paths, root);
    }
    ask_tool(if *deletes { "delete" } else { "edit" }, "", None, Some(paths), cwd)
}

/// The ask's `tool` for an ACP permission request (`session/request_permission`): the tool call's own `kind`, one of
/// ACP's (`execute`, `read`, `edit`, `delete`, `search`, `move`, `fetch` …), and from the call's input (`rawInput`) an
/// `execute`'s command line and folder, and the file a file tool names, with the file of each diff the call carries
/// (ACP's `content` of `type: "diff"`, which is the change itself). A search is not known to name its folder, and may be
/// a tool that reaches the network (OpenCode 2.4.2 gives context7's documentation tools that kind), and a move names no
/// destination, so neither carries paths (item 234b kept them so). A call with no `kind`, or another one, is `other`;
/// the call's title is the agent's words for the person and is never read for it (Cursor's requests carry no input, so
/// its dial asks).
///
/// Antigravity's own names (item 101a: its `run_command` takes `CommandLine` and `Cwd`, "the working directory is `Cwd`
/// if given, else `WORKSPACES[0]`", in its binary's tool description; its file tools `TargetFile` and `AbsolutePath`, as
/// GoSpark's Antigravity adapter reads them) are read as the others' are.
pub(crate) fn acp_tool(tc: &Value, session: &str) -> Value {
    let raw = tc.get("rawInput").unwrap_or(&Value::Null);
    let file = || {
        let mut paths: Vec<String> = ["filePath", "file_path", "path", "filepath", "TargetFile", "AbsolutePath"].into_iter().find_map(|k| text(raw, k)).map(|p| vec![p.to_string()]).unwrap_or_default();
        for c in tc.get("content").and_then(Value::as_array).into_iter().flatten().filter(|c| c.get("type").and_then(Value::as_str) == Some("diff")) {
            if let Some(p) = text(c, "path") {
                push_new(&mut paths, p);
            }
        }
        (!paths.is_empty()).then_some(paths)
    };
    let line = text(raw, "command").or_else(|| text(raw, "CommandLine"));
    match tc.get("kind").and_then(Value::as_str).unwrap_or("") {
        "execute" => ask_tool("command", "", line, None, &run_folder(raw, session)),
        "read" => ask_tool("read", "", None, file(), session),
        "edit" => ask_tool("edit", "", None, file(), session),
        "delete" => ask_tool("delete", "", None, file(), session),
        "search" => ask_tool("read", "", None, None, session),
        "move" => ask_tool("edit", "", None, None, session),
        "fetch" => ask_tool("fetch", "", None, None, session),
        _ => ask_tool("other", "", None, None, session),
    }
}

/// oh-my-pi's own edit, read in the two forms its schemas give a call that names its file (`edit/schemas.ts` in 19.4.1).
/// A replace (`{path, old_string, new_string, replace_all?}`) names its file. A patch (`{path, edits: [{op?, rename?,
/// diff?}]}`) names its file and, for each entry that moves it, where it goes (`rename`, which no ask named before item
/// 234b, so a file moved out of the project read as an edit inside it), and an entry whose `op` is `delete` deletes it.
/// Which form runs is omp's own setting (`edit.mode`), so the call's shape is all there is to read: the forms that carry
/// their files inside a patch (`input`), and a shape with any key neither form has, which a later omp may act on, name
/// no file.
fn pi_edit(a: &Value) -> (&'static str, Option<Vec<String>>) {
    let none = ("edit", None);
    let (Some(o), Some(path)) = (a.as_object(), text(a, "path")) else { return none };
    let only = |o: &serde_json::Map<String, Value>, keys: &[&str]| o.keys().all(|k| keys.contains(&k.as_str()));
    if only(o, &["path", "old_string", "new_string", "replace_all"]) {
        return ("edit", Some(vec![path.to_string()]));
    }
    let Some(edits) = o.get("edits").and_then(Value::as_array).filter(|e| !e.is_empty() && only(o, &["path", "edits"])) else { return none };
    let mut paths = vec![path.to_string()];
    let mut kind = "edit";
    for e in edits {
        let Some(entry) = e.as_object().filter(|x| only(x, &["op", "rename", "diff"])) else { return none };
        match entry.get("op").map(Value::as_str) {
            None | Some(Some("create" | "update")) => {}
            Some(Some("delete")) => kind = "delete",
            Some(_) => return none,
        }
        match entry.get("rename").map(|r| r.as_str().filter(|r| !r.trim().is_empty())) {
            None => {}
            Some(Some(to)) => push_new(&mut paths, to),
            Some(None) => return none,
        }
    }
    (kind, Some(paths))
}

/// The ask's `tool` for an oh-my-pi tool approval: the tool its dialog names (`Allow tool: bash`) and the arguments
/// of that tool's one running call, which pi announced (`tool_execution_start`) before the dialog. The dialog names no
/// call, so when no call of that tool is running, or several are, `args` is `None` and the arguments are left out.
/// pi's own edit is read in its own forms ([`pi_edit`]); its searches, whose `path` may be a glob, an internal URL or
/// several at once, carry no path.
pub(crate) fn pi_tool(name: &str, args: Option<&Value>, session: &str) -> Value {
    let a = args.unwrap_or(&Value::Null);
    let file = || text(a, "path").map(|p| vec![p.to_string()]);
    match name {
        "bash" => ask_tool("command", name, text(a, "command"), None, &run_folder(a, session)),
        "write" => ask_tool("write", name, None, file(), session),
        "edit" => {
            let (kind, paths) = pi_edit(a);
            ask_tool(kind, name, None, paths, session)
        }
        "read" => ask_tool("read", name, None, file(), session),
        "grep" | "find" | "ls" => ask_tool("read", name, None, None, session),
        _ => ask_tool("other", name, None, None, session),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_that_cannot_be_read_whole_is_left_out() {
        assert_eq!(ask_tool("command", "Bash", Some("pnpm test"), None, "/w/proj"), json!({"kind": "command", "name": "Bash", "line": "pnpm test", "cwd": "/w/proj"}));
        // a line over the limit is not cut: it is left out, and the dial asks
        let long = "echo ".to_string() + &"a".repeat(LINE_CHARS);
        assert_eq!(ask_tool("command", "Bash", Some(&long), None, "/w/proj").get("line"), None);
        // but the card still gets it whole, so the person sees what they approve
        assert_eq!(ask_tool("command", "Bash", Some(&long), None, "/w/proj").get("shownLine"), Some(&json!(long)));
        assert_eq!(ask_tool("command", "Bash", Some("ls"), None, "/w/proj").get("shownLine"), None);
        assert_eq!(ask_tool("command", "", Some("  "), None, "").get("line"), None);
        // a list with a blank, a too long or one too many path is not sent in part
        assert_eq!(ask_tool("edit", "", None, Some(vec!["a.ts".into(), " ".into()]), "/w").get("paths"), None);
        assert_eq!(ask_tool("edit", "", None, Some(vec!["a".repeat(PATH_CHARS + 1)]), "/w").get("paths"), None);
        assert_eq!(ask_tool("edit", "", None, Some((0..=MAX_PATHS).map(|i| format!("f{i}.ts")).collect()), "/w").get("paths"), None);
        assert_eq!(ask_tool("edit", "", None, Some(vec![]), "/w").get("paths"), None);
        assert_eq!(ask_tool("other", "", None, None, ""), json!({"kind": "other"}));
    }

    #[test]
    fn a_command_keeps_its_whole_line_with_its_line_breaks() {
        let t = claude_tool("Bash", &json!({"command": "pnpm test\ngit push origin main", "description": "Test, then push"}), "", "/w/proj");
        assert_eq!(t, json!({"kind": "command", "name": "Bash", "line": "pnpm test\ngit push origin main", "cwd": "/w/proj"}));
        // two spaces inside quotes are two spaces
        assert_eq!(claude_tool("Bash", &json!({"command": "echo 'a  b'"}), "", "/w").get("line"), Some(&json!("echo 'a  b'")));
    }

    #[test]
    fn claude_codes_tools_name_their_kind_and_paths() {
        let cases = [
            ("Edit", json!({"file_path": "/w/proj/src/a.ts", "old_string": "a", "new_string": "b"}), json!({"kind": "edit", "name": "Edit", "paths": ["/w/proj/src/a.ts"], "cwd": "/w/proj"})),
            ("MultiEdit", json!({"file_path": "/w/proj/a.ts", "edits": []}), json!({"kind": "edit", "name": "MultiEdit", "paths": ["/w/proj/a.ts"], "cwd": "/w/proj"})),
            ("NotebookEdit", json!({"notebook_path": "/w/proj/n.ipynb"}), json!({"kind": "edit", "name": "NotebookEdit", "paths": ["/w/proj/n.ipynb"], "cwd": "/w/proj"})),
            ("Write", json!({"file_path": "/w/proj/notes.txt", "content": "hi"}), json!({"kind": "write", "name": "Write", "paths": ["/w/proj/notes.txt"], "cwd": "/w/proj"})),
            ("Read", json!({"file_path": "/w/elsewhere/plan.txt", "limit": 1}), json!({"kind": "read", "name": "Read", "paths": ["/w/elsewhere/plan.txt"], "cwd": "/w/proj"})),
            ("LS", json!({"path": "/w/other"}), json!({"kind": "read", "name": "LS", "paths": ["/w/other"], "cwd": "/w/proj"})),
            ("Grep", json!({"pattern": "TODO", "path": "src"}), json!({"kind": "read", "name": "Grep", "paths": ["src"], "cwd": "/w/proj"})),
            ("Glob", json!({"pattern": "**/*.ts", "path": "/w/proj/src"}), json!({"kind": "read", "name": "Glob", "paths": ["/w/proj/src"], "cwd": "/w/proj"})),
            ("WebFetch", json!({"url": "https://example.com", "prompt": "read it"}), json!({"kind": "fetch", "name": "WebFetch", "cwd": "/w/proj"})),
            ("WebSearch", json!({"query": "qr"}), json!({"kind": "other", "name": "WebSearch", "cwd": "/w/proj"})),
            // an MCP tool also names the server it belongs to, which the card shows beside the tool (item 67)
            ("mcp__shop__orders", json!({"status": "open"}), json!({"kind": "other", "name": "mcp__shop__orders", "cwd": "/w/proj", "server": "shop"})),
        ];
        for (name, input, want) in cases {
            assert_eq!(claude_tool(name, &input, "", "/w/proj"), want, "{name}");
        }
    }

    /// Item 234b: a search names the folders it reads. With no `path`, Claude Code's Grep and Glob search its working
    /// directory, the session's folder; a Glob whose pattern reaches past its folder names the pattern's fixed start
    /// too, read from that folder when relative; a reach that cannot be known names nothing, and the step asks.
    #[test]
    fn a_search_names_the_folders_it_reads_and_none_it_cannot_know() {
        let paths = |name: &str, input: Value| claude_tool(name, &input, "", "/w/proj").get("paths").cloned();
        assert_eq!(paths("Grep", json!({"pattern": "TODO"})), Some(json!(["/w/proj"])));
        assert_eq!(paths("Grep", json!({"pattern": "TODO", "glob": "*.ts", "path": "/w/other"})), Some(json!(["/w/other"])));
        let cases = [
            (json!({"pattern": "**/*.ts"}), json!(["/w/proj"])),
            (json!({"pattern": "src/**/*.ts", "path": "packages/web"}), json!(["packages/web"])),
            // from the root: where Claude Code itself searches it, the folder above its first wildcard
            // macOS's `/etc` is a link to `/private/etc`, which a read through it names too (item 309b)
            (json!({"pattern": "/etc/**", "path": "/w/proj"}), if cfg!(target_os = "macos") { json!(["/w/proj", "/etc", "/private/etc"]) } else { json!(["/w/proj", "/etc"]) }),
            (json!({"pattern": "/w/other/src/*.ts"}), json!(["/w/proj", "/w/other/src"])),
            (json!({"pattern": "/w/other/notes.md"}), json!(["/w/proj", "/w/other"])),
            (json!({"pattern": "/*.txt"}), json!(["/w/proj", "/"])),
            (json!({"pattern": "/w/{a,b}/*.ts"}), json!(["/w/proj", "/w"])),
            (json!({"pattern": "/w/proj/@(a|b)/x"}), json!(["/w/proj"])),
            // climbing with `..`, read from the folder searched, and from `~`, read as the home folder
            (json!({"pattern": "../../**/*.env", "path": "/w/proj"}), json!(["/w/proj", "/w/proj/../.."])),
            (json!({"pattern": "src/../../x/*.ts"}), json!(["/w/proj", "/w/proj/src/../../x"])),
            (json!({"pattern": "~/x/*", "path": "/w/proj"}), json!(["/w/proj", "~/x"])),
            (json!({"pattern": "~user/.ssh/*"}), json!(["/w/proj", "~user/.ssh"])),
            // a `\` in a pattern that stays under its folder only escapes the next character there
            (json!({"pattern": "src\\*.ts"}), json!(["/w/proj"])),
        ];
        for (input, want) in cases {
            assert_eq!(paths("Glob", input.clone()), Some(want), "{input}");
        }
        // a reach that cannot be known; a `..` anywhere in a name is read as a climb, since braces can make one a part
        for pattern in ["C:\\x\\*", "..\\..\\x\\*", "**/../../x", "/w/proj/*/../../etc/*", "{src,../..}/x", "../*/..", "~*/x", "~", "/w/../..", "notes..md"] {
            assert_eq!(paths("Glob", json!({"pattern": pattern})), None, "{pattern}");
        }
        // with no folder to read from, nothing; with no pattern, nothing
        assert_eq!(claude_tool("Glob", &json!({"pattern": "*.ts"}), "", "").get("paths"), None);
        assert_eq!(claude_tool("Grep", &json!({"pattern": "x"}), "", "").get("paths"), None);
        assert_eq!(paths("Glob", json!({"path": "/w/proj"})), None);
        // the path Claude Code found outside is named beside them
        assert_eq!(claude_tool("Glob", &json!({"pattern": "/w/other/*"}), "/w/other", "/w/proj")["paths"], json!(["/w/proj", "/w/other"]));
        assert_eq!(claude_tool("Grep", &json!({"pattern": "x"}), "/w/x", "/w/proj")["paths"], json!(["/w/proj", "/w/x"]));
        // a file tool that names no path carries none
        assert_eq!(claude_tool("Edit", &json!({"old_string": "a"}), "", "/w/proj").get("paths"), None);
        assert_eq!(claude_tool("Bash", &json!({"command": ["ls"]}), "", "/w/proj").get("line"), None);
    }

    #[test]
    fn a_command_asking_to_leave_claude_codes_sandbox_is_left_to_the_person() {
        let input = json!({"command": "pnpm test", "dangerouslyDisableSandbox": true});
        assert_eq!(claude_tool("Bash", &input, "", "/w/proj"), json!({"kind": "other", "name": "Bash", "cwd": "/w/proj"}));
        let input = json!({"command": "pnpm test", "dangerouslyDisableSandbox": false});
        assert_eq!(claude_tool("Bash", &input, "", "/w/proj")["kind"], "command");
    }

    #[test]
    fn the_path_claude_code_found_outside_is_named_too() {
        let t = claude_tool("Bash", &json!({"command": "echo gamma > c.txt"}), "/w/proj/c.txt", "/w/proj");
        assert_eq!(t["paths"], json!(["/w/proj/c.txt"]));
        let t = claude_tool("Read", &json!({"file_path": "/w/x/a.txt"}), "/w/x/a.txt", "/w/proj");
        assert_eq!(t["paths"], json!(["/w/x/a.txt"]));
        let t = claude_tool("Edit", &json!({"file_path": "/w/proj/a.ts"}), "/w/x", "/w/proj");
        assert_eq!(t["paths"], json!(["/w/proj/a.ts", "/w/x"]));
    }

    #[test]
    fn a_shell_wrapper_gives_its_script_only_when_it_is_read_exactly() {
        assert_eq!(codex_line("/bin/zsh -lc 'mkdir -p d1'").as_deref(), Some("mkdir -p d1"));
        assert_eq!(codex_line("/bin/zsh -lc 'sleep 30; echo finished'").as_deref(), Some("sleep 30; echo finished"));
        assert_eq!(codex_line("/bin/zsh -lc pwd").as_deref(), Some("pwd"));
        assert_eq!(codex_line(r#"bash -c "pnpm test && echo \"ok\"""#).as_deref(), Some(r#"pnpm test && echo "ok""#));
        // a quote inside a single-quoted script, as a shell writes it
        assert_eq!(codex_line(r"bash -lc 'echo '\''hi'\'''").as_deref(), Some("echo 'hi'"));
        // a line break inside the quotes is the script's own
        assert_eq!(codex_line("/bin/zsh -lc 'pnpm test\ngit push origin main'").as_deref(), Some("pnpm test\ngit push origin main"));
        // no wrapper: the command as Codex sent it
        assert_eq!(codex_line("ls -la | head").as_deref(), Some("ls -la | head"));
        // a wrapper whose script cannot be known for sure
        for raw in ["bash -c 'echo $0' x", "zsh -lc \"echo $HOME\"", "bash -lc 'unclosed", "sh script.sh", "bash -lc ''", "bash -lc 'a' ; rm -rf /", "bash -x -c 'ls'", ""] {
            assert_eq!(codex_line(raw), None, "{raw}");
        }
    }

    #[test]
    fn codex_names_its_command_and_folder() {
        let p = json!({"kind": "command", "command": "/bin/zsh -lc 'mkdir -p d1'", "cwd": "/w/proj/sub"});
        assert_eq!(codex_command_tool(&p, "/w/proj"), json!({"kind": "command", "line": "mkdir -p d1", "cwd": "/w/proj/sub"}));
        // an older request with no kind is a command too; with no folder, the session's
        assert_eq!(codex_command_tool(&json!({"command": "pnpm test"}), "/w/proj"), json!({"kind": "command", "line": "pnpm test", "cwd": "/w/proj"}));
        // a wrapper that is not read exactly carries no line
        assert_eq!(codex_command_tool(&json!({"command": "bash -c 'echo $0' x"}), "/w/proj"), json!({"kind": "command", "cwd": "/w/proj"}));
        // another kind of request is not a command
        assert_eq!(codex_command_tool(&json!({"kind": "network", "command": "curl x"}), "/w/proj"), json!({"kind": "other", "cwd": "/w/proj"}));
    }

    #[test]
    fn a_codex_file_change_names_every_path_and_whether_it_deletes() {
        let item = json!({"changes": [
            {"path": "/w/proj/a.ts", "kind": {"type": "update", "move_path": null}},
            {"path": "/w/proj/b.ts", "kind": {"type": "add"}},
        ]});
        assert_eq!(codex_change(&item), Some((vec!["/w/proj/a.ts".into(), "/w/proj/b.ts".into()], false)));
        // a move names where the file goes too, and a delete says so
        let item = json!({"changes": [{"path": "/w/proj/a.ts", "kind": {"type": "update", "move_path": "/w/elsewhere/a.ts"}}, {"path": "/w/proj/old.ts", "kind": {"type": "delete"}}]});
        assert_eq!(codex_change(&item), Some((vec!["/w/proj/a.ts".into(), "/w/elsewhere/a.ts".into(), "/w/proj/old.ts".into()], true)));
        // a change it cannot read whole makes the whole list unknown
        for item in [json!({"changes": [{"path": "/w/proj/a.ts", "kind": {"type": "rename"}}]}), json!({"changes": [{"kind": {"type": "add"}}]}), json!({"changes": []}), json!({})] {
            assert_eq!(codex_change(&item), None, "{item}");
        }
        let change = codex_change(&json!({"changes": [{"path": "/w/proj/a.ts", "kind": "delete"}]}));
        assert_eq!(codex_change_tool(change.as_ref(), &json!({"grantRoot": null}), "/w/proj"), json!({"kind": "delete", "paths": ["/w/proj/a.ts"], "cwd": "/w/proj"}));
        // the folder Codex asks to keep writing under is named with the files
        let change = codex_change(&json!({"changes": [{"path": "/w/proj/a.ts", "kind": {"type": "add"}}]}));
        assert_eq!(codex_change_tool(change.as_ref(), &json!({"grantRoot": "/"}), "/w/proj")["paths"], json!(["/w/proj/a.ts", "/"]));
        // an item never seen names no path
        assert_eq!(codex_change_tool(None, &json!({}), "/w/proj"), json!({"kind": "edit", "cwd": "/w/proj"}));
    }

    #[test]
    fn an_acp_call_is_read_by_its_own_kind_never_its_title() {
        let call = |kind: Value, raw: Value| json!({"toolCallId": "c", "title": "bash", "kind": kind, "rawInput": raw});
        assert_eq!(acp_tool(&call(json!("execute"), json!({"command": "echo hi > a.txt"})), "/w/proj"), json!({"kind": "command", "line": "echo hi > a.txt", "cwd": "/w/proj"}));
        // a folder the call names is where it runs, read from the session's folder
        assert_eq!(acp_tool(&call(json!("execute"), json!({"command": "ls", "workdir": "sub"})), "/w/proj")["cwd"], json!("/w/proj/sub"));
        assert_eq!(acp_tool(&call(json!("execute"), json!({"command": "ls", "directory": "/w/other"})), "/w/proj")["cwd"], json!("/w/other"));
        assert_eq!(acp_tool(&call(json!("edit"), json!({"filePath": "/w/proj/a.ts", "oldString": "a"})), "/w/proj"), json!({"kind": "edit", "paths": ["/w/proj/a.ts"], "cwd": "/w/proj"}));
        assert_eq!(acp_tool(&call(json!("read"), json!({"filepath": "/w/x.txt"})), "/w/proj")["paths"], json!(["/w/x.txt"]));
        assert_eq!(acp_tool(&call(json!("delete"), json!({"path": "old.ts"})), "/w/proj"), json!({"kind": "delete", "paths": ["old.ts"], "cwd": "/w/proj"}));
        assert_eq!(acp_tool(&call(json!("search"), json!({"pattern": "x", "path": "/w"})), "/w/proj"), json!({"kind": "read", "cwd": "/w/proj"}));
        assert_eq!(acp_tool(&call(json!("move"), json!({"path": "a.ts"})), "/w/proj"), json!({"kind": "edit", "cwd": "/w/proj"}));
        assert_eq!(acp_tool(&call(json!("fetch"), json!({"url": "https://x"})), "/w/proj"), json!({"kind": "fetch", "cwd": "/w/proj"}));
        // no kind, or one ACP does not define: the title "bash" is not read
        for kind in [Value::Null, json!("think"), json!("terminal")] {
            assert_eq!(acp_tool(&call(kind.clone(), json!({"command": "ls"})), "/w/proj"), json!({"kind": "other", "cwd": "/w/proj"}), "{kind}");
        }
    }

    /// Item 101a: Antigravity's own input names, as its real request carried them (`agy-2-allow-once.jsonl`), and the
    /// folder its `run_command` takes; Cursor's requests, which carry no input, give the dial nothing to read but the file
    /// of the diff they carry.
    #[test]
    fn antigravitys_and_cursors_asks_name_what_they_carry() {
        let agy = |kind: &str, raw: Value| json!({"toolCallId": "call_1", "name": "run_command", "title": "pwd", "kind": kind, "rawInput": raw});
        assert_eq!(
            acp_tool(&agy("execute", json!({"CommandLine": "pwd", "WaitMsBeforeAsync": 5000, "toolSummary": "Print working directory"})), "/w/proj"),
            json!({"kind": "command", "line": "pwd", "cwd": "/w/proj"})
        );
        // its own folder is where the command runs, never the session's when it names another
        assert_eq!(acp_tool(&agy("execute", json!({"CommandLine": "rm -rf build", "Cwd": "/w/other"})), "/w/proj")["cwd"], json!("/w/other"));
        assert_eq!(acp_tool(&agy("edit", json!({"TargetFile": "/w/proj/a.ts", "CodeContent": "x"})), "/w/proj")["paths"], json!(["/w/proj/a.ts"]));
        assert_eq!(acp_tool(&agy("read", json!({"AbsolutePath": "/w/elsewhere/b.txt"})), "/w/proj")["paths"], json!(["/w/elsewhere/b.txt"]));
        // Cursor: a command named only in its title is not read; a write names its file in the diff it carries
        let shell = json!({"toolCallId": "t1", "title": "`npm test`", "kind": "execute", "status": "pending"});
        assert_eq!(acp_tool(&shell, "/w/proj"), json!({"kind": "command", "cwd": "/w/proj"}));
        let write = json!({"toolCallId": "t2", "title": "Edit `src/a.ts`", "kind": "edit", "status": "pending", "content": [{"type": "diff", "path": "/w/proj/src/a.ts", "oldText": "a", "newText": "b"}]});
        assert_eq!(acp_tool(&write, "/w/proj"), json!({"kind": "edit", "paths": ["/w/proj/src/a.ts"], "cwd": "/w/proj"}));
        let delete = json!({"toolCallId": "t3", "title": "Delete `old.ts`", "kind": "edit", "status": "pending"});
        assert_eq!(acp_tool(&delete, "/w/proj"), json!({"kind": "edit", "cwd": "/w/proj"}));
    }

    #[test]
    fn a_pi_approval_names_its_running_calls_arguments() {
        assert_eq!(pi_tool("bash", Some(&json!({"command": "ls -la"})), "/w/proj"), json!({"kind": "command", "name": "bash", "line": "ls -la", "cwd": "/w/proj"}));
        assert_eq!(pi_tool("write", Some(&json!({"path": "notes.txt", "content": "hi"})), "/w/proj"), json!({"kind": "write", "name": "write", "paths": ["notes.txt"], "cwd": "/w/proj"}));
        // oh-my-pi's edit names its file inside its patch: no path
        assert_eq!(pi_tool("edit", Some(&json!({"edits": [], "input": "README.md"})), "/w/proj"), json!({"kind": "edit", "name": "edit", "cwd": "/w/proj"}));
        // no running call of that tool, or several: nothing but the tool
        assert_eq!(pi_tool("bash", None, "/w/proj"), json!({"kind": "command", "name": "bash", "cwd": "/w/proj"}));
        assert_eq!(pi_tool("grep", Some(&json!({"pattern": "x", "path": "/w"})), "/w/proj"), json!({"kind": "read", "name": "grep", "cwd": "/w/proj"}));
        assert_eq!(pi_tool("task", Some(&json!({})), "/w/proj"), json!({"kind": "other", "name": "task", "cwd": "/w/proj"}));
    }

    /// Item 234b: oh-my-pi's edit is read in the two forms its schemas give a call that names its file (`edit/schemas.ts` in
    /// 19.4.1, its own examples among the rows): a replace names its file, a patch its file and where each entry moves it,
    /// and a patch entry that deletes makes the step a delete. A form that carries its files inside a patch, and any key
    /// neither form has, name none.
    #[test]
    fn an_omp_edit_names_its_file_where_it_goes_and_whether_it_deletes() {
        let edit = |args: &Value| pi_tool("edit", Some(args), "/w/proj");
        let replace = json!({"path": "src/a.ts", "old_string": "a", "new_string": "b", "replace_all": true});
        assert_eq!(edit(&replace), json!({"kind": "edit", "name": "edit", "paths": ["src/a.ts"], "cwd": "/w/proj"}));
        let moved = json!({"path": "src/app.py", "edits": [{"op": "update", "rename": "/Users/fon/.zshrc", "diff": "@@\n-a\n+b"}]});
        assert_eq!(edit(&moved)["paths"], json!(["src/app.py", "/Users/fon/.zshrc"]));
        assert_eq!(edit(&json!({"path": "hello.txt", "edits": [{"op": "create", "diff": "Hello"}]}))["paths"], json!(["hello.txt"]));
        assert_eq!(edit(&json!({"path": "a.ts", "edits": [{"diff": "x"}, {"rename": "b.ts"}, {"rename": "c.ts"}]}))["paths"], json!(["a.ts", "b.ts", "c.ts"]));
        let delete = json!({"path": "obsolete.txt", "edits": [{"op": "delete"}]});
        assert_eq!(edit(&delete), json!({"kind": "delete", "name": "edit", "paths": ["obsolete.txt"], "cwd": "/w/proj"}));
        for args in [
            json!({"input": "*** Begin Patch\n*** Update File: a.ts\n*** Move to: /w/x.ts\n*** End Patch"}),
            json!({"path": "a.ts", "input": "x"}),
            json!({"path": "a.ts", "edits": [{"op": "update", "move": "/w/x.ts"}]}),
            json!({"path": "a.ts", "edits": [{"op": "rename", "rename": "b.ts"}]}),
            json!({"path": "a.ts", "edits": [{"rename": ""}]}),
            json!({"path": "a.ts", "edits": [{"rename": 3}]}),
            json!({"path": "a.ts", "edits": ["x"]}),
            json!({"path": "a.ts", "edits": []}),
            json!({"path": "a.ts", "rename": "/w/x.ts", "edits": [{"diff": "x"}]}),
            json!({"path": "a.ts", "old_string": "a", "new_string": "b", "rename": "/w/x.ts"}),
            json!({"file_path": "a.ts", "old_string": "a", "new_string": "b"}),
            json!(["a.ts"]),
        ] {
            assert_eq!(edit(&args), json!({"kind": "edit", "name": "edit", "cwd": "/w/proj"}), "{args}");
        }
        assert_eq!(pi_tool("edit", None, "/w/proj"), json!({"kind": "edit", "name": "edit", "cwd": "/w/proj"}));
    }

    /// A throwaway folder with a project and a folder beside it, on the real disk, taken away when dropped. Its path is
    /// the one the system's temporary folder gives, which on macOS runs through the `/var` link to `/private/var`, so
    /// these tests also check that a system link above the project is not read as leaving it.
    #[cfg(unix)]
    struct Disk(std::path::PathBuf);

    #[cfg(unix)]
    impl Disk {
        fn new(tag: &str) -> Disk {
            let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
            let d = std::env::temp_dir().join(format!("manut-309b-{tag}-{}-{nanos}", std::process::id()));
            std::fs::create_dir_all(d.join("proj/src")).unwrap();
            std::fs::create_dir_all(d.join("elsewhere/deep")).unwrap();
            std::fs::write(d.join("proj/src/a.ts"), "a").unwrap();
            std::fs::write(d.join("proj/.env"), "TOKEN=FAKE").unwrap();
            std::fs::write(d.join("elsewhere/notes.txt"), "n").unwrap();
            Disk(d)
        }
        fn proj(&self) -> String {
            self.0.join("proj").to_string_lossy().into_owned()
        }
        fn at(&self, p: &str) -> String {
            self.0.join(p).to_string_lossy().into_owned()
        }
        fn link(&self, target: &str, at: &str) {
            std::os::unix::fs::symlink(target, self.0.join(at)).unwrap();
        }
        fn paths(&self, written: &[&str]) -> Value {
            let p = written.iter().map(|s| s.to_string()).collect();
            ask_tool("read", "Read", None, Some(p), &self.proj())["paths"].clone()
        }
    }

    #[cfg(unix)]
    impl Drop for Disk {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Item 309b: a read is named by where the disk really takes it. A path whose letters say where it goes carries
    /// nothing more; a link, a `..` after a link, and a link that goes nowhere yet each carry their real place beside
    /// them, written from the project's folder as the page knows it.
    #[cfg(unix)]
    #[test]
    fn a_read_names_where_a_link_really_takes_it() {
        let d = Disk::new("links");
        let proj = d.proj();
        // inside, by its letters: nothing more, absolute or relative, with a `..` that stays inside, or not there yet
        assert_eq!(d.paths(&["src/a.ts"]), json!(["src/a.ts"]));
        assert_eq!(d.paths(&[&format!("{proj}/src/a.ts")]), json!([format!("{proj}/src/a.ts")]));
        assert_eq!(d.paths(&["src/../src/a.ts"]), json!(["src/../src/a.ts"]));
        assert_eq!(d.paths(&["src/new/file.ts"]), json!(["src/new/file.ts"]));
        // outside, by its letters: nothing more, since the page already reads it as outside
        assert_eq!(d.paths(&["../elsewhere/notes.txt"]), json!(["../elsewhere/notes.txt"]));

        // a link inside the project to a file outside it
        d.link(&d.at("elsewhere/notes.txt"), "proj/notes.md");
        assert_eq!(d.paths(&["notes.md"]), json!(["notes.md", d.at("elsewhere/notes.txt")]));
        // a link to a folder outside, read through
        d.link(&d.at("elsewhere"), "proj/vendor");
        assert_eq!(d.paths(&["vendor/deep"]), json!(["vendor/deep", d.at("elsewhere/deep")]));
        // a `..` after a link climbs from where the link leads: by its letters this is the project's own src
        assert_eq!(d.paths(&["vendor/../proj/src/a.ts"]), json!(["vendor/../proj/src/a.ts", d.at("proj/src/a.ts")]));
        d.link("../../elsewhere/deep", "proj/src/deeplink");
        assert_eq!(d.paths(&["src/deeplink/../notes.txt"]), json!(["src/deeplink/../notes.txt", d.at("elsewhere/notes.txt")]));
        // a link named like an everyday file whose target is the project's .env: named by its target, which the page refuses
        d.link(".env", "proj/readme.txt");
        assert_eq!(d.paths(&["readme.txt"]), json!(["readme.txt", d.at("proj/.env")]));
        // a link that goes nowhere yet is followed to where it would go, as a later step could put the file there
        d.link(&d.at("elsewhere/later.txt"), "proj/later.txt");
        assert_eq!(d.paths(&["later.txt"]), json!(["later.txt", d.at("elsewhere/later.txt")]));
        // a link inside the project to another place inside it is named too, and the page reads both as inside
        d.link("src", "proj/code");
        assert_eq!(d.paths(&["code/a.ts"]), json!(["code/a.ts", d.at("proj/src/a.ts")]));
        // a loop of links is not followed for ever
        d.link("loop-b", "proj/loop-a");
        d.link("loop-a", "proj/loop-b");
        assert_eq!(d.paths(&["loop-a"]), json!(["loop-a"]));
    }

    /// Only a read is resolved: an edit, a write, a delete and a command carry their paths as the agent wrote them, read
    /// by the page as they always were.
    #[cfg(unix)]
    #[test]
    fn only_a_read_is_resolved() {
        let d = Disk::new("kinds");
        d.link(&d.at("elsewhere/notes.txt"), "proj/notes.md");
        for kind in ["edit", "write", "delete", "command"] {
            let t = ask_tool(kind, "x", None, Some(vec!["notes.md".to_string()]), &d.proj());
            assert_eq!(t["paths"], json!(["notes.md"]), "{kind}");
        }
        // with no folder to read from, a read's paths are left as written
        assert_eq!(ask_tool("read", "Read", None, Some(vec!["notes.md".to_string()]), "")["paths"], json!(["notes.md"]));
    }
}
