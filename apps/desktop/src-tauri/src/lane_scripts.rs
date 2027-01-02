//! Repository commands are data until the person allows their exact list. The shell owns the allowance and rereads the
//! source before every start, so neither a changed checkout nor the page's own command text can bypass the card.
use crate::{
    lane,
    sessions::{Output, Sessions},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    ffi::OsString,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, LazyLock, Mutex},
    time::Duration,
};

const FILE_MAX: u64 = 64 * 1024;
const LIST_MAX: usize = 20;
const COMMAND_MAX: usize = 2_000;
pub(crate) const TEARDOWN_WAIT: Duration = Duration::from_secs(120);
static ALLOW_WRITING: Mutex<()> = Mutex::new(());
static DONE: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);
static RUNNING: LazyLock<Mutex<BTreeSet<String>>> = LazyLock::new(Default::default);

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    #[serde(default)]
    setup: Vec<String>,
    #[serde(default)]
    teardown: Vec<String>,
    #[serde(default)]
    run: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct List {
    pub commands: Vec<String>,
    pub hash: String,
    pub allowed: bool,
    /// Only an agent's public label, never an argument or an environment value.
    pub refused: Option<String>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub worktree: Option<String>,
    pub source: Option<String>,
    pub unreadable: bool,
    pub setup: Option<List>,
    pub teardown: Option<List>,
    pub run: Option<List>,
}

fn parse(bytes: &[u8]) -> Option<Config> {
    if bytes.len() > FILE_MAX as usize {
        return None;
    }
    let c: Config = serde_json::from_slice(bytes).ok()?;
    [&c.setup, &c.teardown, &c.run]
        .iter()
        .all(|list| {
            list.len() <= LIST_MAX
                && list.iter().all(|s| {
                    s.chars().count() <= COMMAND_MAX
                        && !s.chars().any(|c| c.is_control() && c != '\t')
                })
        })
        .then_some(c)
}

/// The first existing file wins as a whole, including an unreadable first file. No local overrides or shell fallback.
fn config(project: &Path) -> (Option<String>, Option<Config>) {
    for name in [
        ".manut/lane.json",
        ".paradev/config.json",
        ".superset/config.json",
    ] {
        let path = project.join(name);
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // A dangling or linked parent is an unreadable source, not permission to try a lower priority file.
                if path.parent().is_some_and(|p| p.is_symlink()) {
                    return (Some(name.into()), None);
                }
                continue;
            }
            Err(_) => return (Some(name.into()), None),
            Ok(m)
                if !m.is_file()
                    || m.len() > FILE_MAX
                    || path.parent().is_some_and(|p| p.is_symlink()) =>
            {
                return (Some(name.into()), None)
            }
            _ => {}
        }
        let read = || {
            let mut bytes = Vec::new();
            fs::File::open(path)
                .ok()?
                .take(FILE_MAX + 1)
                .read_to_end(&mut bytes)
                .ok()?;
            parse(&bytes)
        };
        return (Some(name.into()), read());
    }
    (None, Some(Config::default()))
}

/// Array encoding keeps order, spaces and command boundaries significant, without storing any command in the allowance.
fn hash(commands: &[String]) -> String {
    Sha256::digest(serde_json::to_vec(commands).expect("strings serialize"))
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Tokens are inspected conservatively across shell operators and wrappers. Quotes and escapes cannot hide a known
/// executable or option. This is a refusal for visible known launches, not a promise to interpret arbitrary shell code.
pub(crate) fn agent_refusal(command: &str) -> Option<String> {
    let mut tokens = Vec::new();
    let mut word = String::new();
    let mut quote = None;
    let mut escaped = false;
    for c in command.chars() {
        if escaped {
            word.push(c);
            escaped = false;
            continue;
        }
        if c == '\\' && quote != Some('\'') {
            escaped = true;
            continue;
        }
        if matches!(c, '\'' | '"') {
            if quote == Some(c) {
                quote = None;
            } else if quote.is_none() {
                quote = Some(c);
            } else {
                word.push(c);
            }
        } else if c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')' | '`') {
            if !word.is_empty() {
                tokens.push(std::mem::take(&mut word));
            }
            if !c.is_whitespace() {
                tokens.push(";".into());
            }
        } else {
            word.push(c);
        }
    }
    if !word.is_empty() {
        tokens.push(word);
    }
    for (i, token) in tokens.iter().enumerate() {
        let start = tokens[..i]
            .iter()
            .rposition(|s| s == ";")
            .map_or(0, |at| at + 1);
        let prefix = &tokens[start..i];
        let launcher = prefix.iter().find(|s| !s.contains('='));
        let wrapped = launcher.is_some_and(|s| {
            [
                "env", "sudo", "command", "exec", "eval", "npx", "pnpm", "npm", "yarn", "bun",
                "sh", "bash", "zsh", "dash", "fish",
            ]
            .contains(&s.as_str())
        });
        if launcher.is_some() && !wrapped {
            continue;
        }
        let program = token.rsplit('/').next().unwrap_or(token);
        let a = crate::sessions::AGENTS
            .iter()
            .chain(crate::acp_agents::ACP_LIST.iter().map(|a| &a.agent))
            .find(|a| a.id == program || a.program == program);
        let Some(a) = a else { continue };
        if crate::sessions::NO_ASKS.contains(&a.id) {
            return Some(a.label.into());
        }
        // Check each option independently: a harmless prompt or positional word must not hide a later bypass flag.
        for arg in tokens
            .iter()
            .skip(i + 1)
            .take_while(|s| s.as_str() != ";")
            .filter(|s| s.starts_with('-'))
        {
            if crate::providers::check_args(a.id, std::slice::from_ref(arg)).is_err() {
                return Some(a.label.into());
            }
        }
    }
    None
}

fn allowance_key(project: &Path, kind: &str) -> String {
    serde_json::to_string(&(project.to_string_lossy(), kind)).expect("strings serialize")
}

fn allowance_path(home: &Path) -> PathBuf {
    home.join(".manut/lane-script-allow.json")
}

fn allowances(home: &Path) -> Result<BTreeMap<String, String>, String> {
    let p = allowance_path(home);
    if home.join(".manut").is_symlink() || p.is_symlink() {
        return Err("allow_store".into());
    }
    match fs::symlink_metadata(&p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Ok(m) if m.is_file() && m.len() <= 1024 * 1024 => fs::read(p)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .ok_or_else(|| "allow_store".into()),
        _ => Err("allow_store".into()),
    }
}

fn save_allowance(home: &Path, key: String, digest: String) -> Result<(), String> {
    let _turn = ALLOW_WRITING.lock().unwrap();
    let mut keys = allowances(home)?;
    keys.insert(key, digest);
    let p = allowance_path(home);
    fs::create_dir_all(p.parent().unwrap()).map_err(|_| "allow_store")?;
    let temp = p.with_extension("tmp");
    let mut opts = fs::OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&temp).map_err(|_| "allow_store")?;
    let result = (|| {
        f.write_all(&serde_json::to_vec(&keys).map_err(|_| "allow_store")?)
            .map_err(|_| "allow_store")?;
        fs::rename(&temp, &p).map_err(|_| "allow_store")
    })();
    // Only remove the temporary file this call created.
    if result.is_err() && temp.is_file() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(str::to_string)
}

pub(crate) fn context(
    home: &Path,
    worktree: &str,
) -> Result<(PathBuf, PathBuf, lane::Record), String> {
    let actual = lane::records(home)
        .into_iter()
        .find(|(_, r)| Path::new(&r.worktree).join(&r.prefix) == Path::new(worktree))
        .map(|(_, r)| r.worktree)
        .unwrap_or_else(|| worktree.into());
    let (wt, _, rec) = lane::own_lane(home, &actual)?;
    let project = fs::canonicalize(&rec.project).map_err(|_| "not_a_lane")?;
    let dir = fs::canonicalize(wt.join(&rec.prefix)).map_err(|_| "not_a_lane")?;
    if !dir.starts_with(&wt) || project != Path::new(&rec.project) {
        return Err("not_a_lane".into());
    }
    Ok((project, dir, rec))
}

pub fn read(home: &Path, worktree: &str) -> Result<View, String> {
    let (project, _, rec) = context(home, worktree)?;
    let mut view = read_project(home, &project);
    view.worktree = Some(rec.worktree);
    Ok(view)
}

fn read_project(home: &Path, project: &Path) -> View {
    let (source, c) = config(project);
    let Some(c) = c else {
        return View {
            source,
            unreadable: true,
            ..View::default()
        };
    };
    let allowed = allowances(home).unwrap_or_default();
    let list = |kind: &str, commands: Vec<String>| {
        if commands.is_empty() {
            return None;
        }
        let hash = hash(&commands);
        let refused = commands.iter().find_map(|s| agent_refusal(s));
        Some(List {
            allowed: allowed.get(&allowance_key(project, kind)) == Some(&hash),
            commands,
            hash,
            refused,
        })
    };
    View {
        source,
        unreadable: false,
        setup: list("setup", c.setup),
        teardown: list("teardown", c.teardown),
        run: list("run", c.run),
        ..View::default()
    }
}

fn selected(view: View, kind: &str) -> Result<List, String> {
    if view.unreadable {
        return Err("unreadable".into());
    }
    match kind {
        "setup" => view.setup,
        "teardown" => view.teardown,
        "run" => view.run,
        _ => None,
    }
    .ok_or_else(|| "changed".into())
}

fn checked(
    home: &Path,
    worktree: &str,
    kind: &str,
    digest: &str,
    must_allow: bool,
) -> Result<List, String> {
    let list = selected(read(home, worktree)?, kind)?;
    if list.hash != digest {
        return Err("changed".into());
    }
    if let Some(agent) = &list.refused {
        return Err(format!("agent:{agent}"));
    }
    if must_allow && !list.allowed {
        return Err("not_allowed".into());
    }
    Ok(list)
}

pub fn allow(home: &Path, worktree: &str, kind: &str, digest: &str) -> Result<(), String> {
    checked(home, worktree, kind, digest, false)?;
    let (project, _, _) = context(home, worktree)?;
    save_allowance(home, allowance_key(&project, kind), digest.into())
}

pub fn variables(project: &Path, dir: &Path, name: &str) -> Vec<(String, String)> {
    let mut env = Vec::new();
    for prefix in ["MANUT", "PARADEV", "SUPERSET"] {
        env.push((
            format!("{prefix}_ROOT_PATH"),
            project.to_string_lossy().into_owned(),
        ));
        env.push((
            format!(
                "{prefix}_{}_NAME",
                if prefix == "MANUT" {
                    "LANE"
                } else {
                    "WORKSPACE"
                }
            ),
            name.into(),
        ));
        env.push((
            format!(
                "{prefix}_{}_PATH",
                if prefix == "MANUT" {
                    "LANE"
                } else {
                    "WORKSPACE"
                }
            ),
            dir.to_string_lossy().into_owned(),
        ));
    }
    env
}

/// The body is fixed; every original command is a positional argument, never interpolated into the wrapper.
pub(crate) fn argv(commands: &[String]) -> Vec<OsString> {
    ["/bin/sh", "-c", "for _manut_command do eval \"$_manut_command\"; _manut_code=$?; if [ \"$_manut_code\" -ne 0 ]; then exit \"$_manut_code\"; fi; done", "manut-lane"].into_iter().map(OsString::from).chain(commands.iter().map(OsString::from)).collect()
}

#[derive(Clone, Serialize)]
pub struct ResultOf {
    pub code: Option<u32>,
    pub timed_out: bool,
}

pub fn execute(
    home: &Path,
    worktree: &str,
    kind: &str,
    digest: &str,
    sessions: Arc<Sessions>,
    sink: impl FnMut(String) + Send + 'static,
) -> Result<ResultOf, String> {
    execute_with_secrets(home, worktree, kind, digest, &[], sessions, sink)
}

/// Executes an allowed lane `setup` or `teardown` script with transient secrets injected only into the child
/// environment. Any secret values printed by the script are masked before leaving the shell.
fn execute_with_secrets(
    home: &Path,
    worktree: &str,
    kind: &str,
    digest: &str,
    secrets: &[(String, String)],
    sessions: Arc<Sessions>,
    sink: impl FnMut(String) + Send + 'static,
) -> Result<ResultOf, String> {
    if !matches!(kind, "setup" | "teardown") {
        return Err("bad_kind".into());
    }
    let (_, _, before) = context(home, worktree)?;
    let lock = crate::lane_land::lead_lock(
        before
            .helper
            .as_ref()
            .map_or(before.worktree.as_str(), |h| h.lead.as_str()),
    );
    let _turn = lock.lock().unwrap_or_else(|e| e.into_inner());
    let list = checked(home, worktree, kind, digest, true)?;
    let (project, dir, rec) = context(home, worktree)?;
    // The record's own name for the folder, so `busy` and the removal receipt agree with `lane::remove` however the page named it.
    let key = format!("{}:{kind}", rec.worktree);
    if !RUNNING.lock().unwrap().insert(key.clone()) {
        return Err("running".into());
    }
    let result = execute_with(
        &dir,
        &argv(&list.commands),
        &variables(&project, &dir, &rec.branch),
        secrets,
        sessions,
        if kind == "teardown" {
            TEARDOWN_WAIT
        } else {
            Duration::from_secs(600)
        },
        sink,
    );
    RUNNING.lock().unwrap().remove(&key);
    if kind == "teardown" {
        DONE.lock().unwrap().insert(rec.worktree, digest.into());
    }
    result
}

fn redact_script_text(raw: &str, secret_values: &[zeroize::Zeroizing<String>]) -> String {
    let mut text = zeroize::Zeroizing::new(raw.to_string());
    for val in secret_values {
        if val.len() >= 4 {
            *text = text.replace(val.as_str(), "••••");
        }
    }
    crate::mask::mask_secrets(&text)
}

fn execute_with(
    dir: &Path,
    argv: &[OsString],
    env: &[(String, String)],
    secrets: &[(String, String)],
    sessions: Arc<Sessions>,
    wait: Duration,
    mut sink: impl FnMut(String) + Send + 'static,
) -> Result<ResultOf, String> {
    let began = std::time::Instant::now();
    let (tx, rx) = mpsc::channel();
    let (data_tx, data_rx) = mpsc::channel();
    let secret_values: Vec<zeroize::Zeroizing<String>> = secrets
        .iter()
        .map(|(_, v)| zeroize::Zeroizing::new(v.clone()))
        .collect();
    let id = sessions.spawn_with_secrets(
        argv.to_vec(),
        dir,
        Some(
            crate::sessions::host_dirs()
                .iter()
                .fold(OsString::new(), |mut s, p| {
                    if !s.is_empty() {
                        s.push(":");
                    }
                    s.push(p);
                    s
                }),
        ),
        env,
        secrets,
        100,
        28,
        move |out| match out {
            Output::Data(bytes) => {
                let _ = data_tx.send(bytes);
            }
            Output::Exit(code) => {
                let _ = tx.send(code);
            }
        },
    )?;
    let ack = sessions.clone();
    let reader = std::thread::spawn(move || {
        #[cfg(unix)]
        let mut masker = crate::term_daemon::mask_stream::StreamMasker::new();
        for data in data_rx {
            let len = data.len();
            #[cfg(unix)]
            let chunk = {
                let out = masker.feed(&data, std::time::Instant::now());
                String::from_utf8_lossy(&out).into_owned()
            };
            #[cfg(not(unix))]
            let chunk = String::from_utf8_lossy(&data).into_owned();
            if !chunk.is_empty() {
                sink(redact_script_text(&chunk, &secret_values));
            }
            ack.ack(id, len as u64);
        }
        #[cfg(unix)]
        {
            let tail = masker.flush();
            if !tail.is_empty() {
                sink(redact_script_text(&String::from_utf8_lossy(&tail), &secret_values));
            }
        }
    });
    // Leave room inside the bound for the terminal's writer to close. No grace period lets teardown run past its limit.
    let result =
        match rx.recv_timeout(wait.saturating_sub(began.elapsed() + Duration::from_millis(200))) {
            Ok(code) => ResultOf {
                code,
                timed_out: false,
            },
            Err(_) => ResultOf {
                code: None,
                timed_out: true,
            },
        };
    sessions.finish_script(id);
    let _ = reader.join();
    Ok(result)
}

pub fn skip(home: &Path, worktree: &str, digest: &str) -> Result<(), String> {
    let view = read(home, worktree)?;
    let key = view.worktree.clone().unwrap_or_else(|| worktree.into());
    let list = selected(view, "teardown")?;
    if list.hash != digest {
        return Err("changed".into());
    }
    DONE.lock().unwrap().insert(key, digest.into());
    Ok(())
}

/// Whether a setup or a teardown of this lane runs now. `lane::remove` asks before it takes any lock: the running list holds the
/// lane's lock for as long as ten minutes, and a removal waiting behind it would hold `WRITING`, which every new lane needs.
pub(crate) fn busy(worktree: &str) -> bool {
    let running = RUNNING.lock().unwrap();
    ["setup", "teardown"].iter().any(|kind| running.contains(&format!("{worktree}:{kind}")))
}

/// Every removal, automatic clean-up included, passes here. A receipt is one use and bound to the current list.
pub(crate) fn before_remove(home: &Path, worktree: &str) -> Result<(), String> {
    if busy(worktree) {
        return Err("lane_scripts_running".into());
    }
    let view = read(home, worktree)?;
    if let Some(list) = view.teardown {
        if DONE.lock().unwrap().remove(worktree).as_deref() != Some(list.hash.as_str()) {
            return Err("lane_scripts_needed".into());
        }
    }
    Ok(())
}

/// What Run starts and with what environment: only the list the person allowed, read again now, so the page's own text of it
/// is never what runs.
pub(crate) fn preview(
    home: &Path,
    dir: &Path,
    digest: &str,
) -> Result<(Vec<OsString>, Vec<(String, String)>), String> {
    let (_, rec) = lane::records(home)
        .into_iter()
        .find(|(_, r)| Path::new(&r.worktree).join(&r.prefix) == dir)
        .ok_or("not_a_lane")?;
    let list = checked(home, &rec.worktree, "run", digest, true)?;
    let (project, cwd, _) = context(home, &rec.worktree)?;
    Ok((argv(&list.commands), variables(&project, &cwd, &rec.branch)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lane::tests::{names, repo, tmp};
    use serde_json::json;

    fn put(project: &Path, name: &str, text: &str) {
        let p = project.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn fixture(name: &str, text: &str) -> (PathBuf, PathBuf, lane::Made) {
        let (home, project) = repo(name).expect("git is required for the lane script contract");
        let made = lane::make(&home, &project, &names(&["kit/scripts"])).unwrap();
        put(&project, ".manut/lane.json", text);
        (home, project, made)
    }

    #[test]
    fn every_file_and_command_bound_from_a_table() {
        let list = |n| json!({"setup": vec!["true"; n]}).to_string().into_bytes();
        let command = |n| json!({"run": ["界".repeat(n)]}).to_string().into_bytes();
        // The literal 64 KiB, not FILE_MAX: a bound that moved with the constant would test nothing.
        let mut exact = b"{}".to_vec();
        exact.resize(64 * 1024, b' ');
        let mut over = exact.clone();
        over.push(b' ');
        let cases = [
            ("empty", b"{}".to_vec(), true),
            ("20 commands", list(20), true),
            ("21 commands", list(21), false),
            ("2000 characters", command(2000), true),
            ("2001 characters", command(2001), false),
            ("64 KiB", exact, true),
            ("over 64 KiB", over, false),
            ("tab", br#"{"setup":["echo\tthere"]}"#.to_vec(), true),
            (
                "unknown field",
                br#"{"cwd":"elsewhere","setup":["true"]}"#.to_vec(),
                false,
            ),
            ("wrong field type", br#"{"setup":"true"}"#.to_vec(), false),
            ("wrong command type", br#"{"setup":[1]}"#.to_vec(), false),
            ("null", br#"{"run":null}"#.to_vec(), false),
            (
                "duplicate",
                br#"{"setup":[],"setup":["true"]}"#.to_vec(),
                false,
            ),
            ("invalid UTF8", vec![0xff], false),
            ("broken JSON", b"{".to_vec(), false),
        ];
        for (name, bytes, valid) in cases {
            assert_eq!(parse(&bytes).is_some(), valid, "{name}");
        }
        for field in ["setup", "teardown", "run"] {
            for (count, valid) in [(20, true), (21, false)] {
                assert_eq!(
                    parse(json!({field: vec!["true"; count]}).to_string().as_bytes()).is_some(),
                    valid
                );
            }
            for (count, valid) in [(2000, true), (2001, false)] {
                assert_eq!(
                    parse(json!({field: ["a".repeat(count)]}).to_string().as_bytes()).is_some(),
                    valid
                );
            }
        }
        for c in (0..=0x9f)
            .filter_map(char::from_u32)
            .filter(|c| c.is_control() && *c != '\t')
        {
            for field in ["setup", "teardown", "run"] {
                assert!(
                    parse(json!({field: [format!("echo {c}")]}).to_string().as_bytes()).is_none()
                );
            }
        }
    }

    #[test]
    fn first_existing_file_wins_whole_and_unreadable_never_falls_through() {
        let project = tmp("script-priority");
        assert!(config(&project).0.is_none());
        for name in [
            ".superset/config.json",
            ".paradev/config.json",
            ".manut/lane.json",
        ] {
            put(&project, name, &json!({"setup": [name]}).to_string());
            assert_eq!(config(&project).1.unwrap().setup, vec![name]);
        }
        for bytes in [b"{".to_vec(), vec![b' '; 64 * 1024 + 1], vec![0xff]] {
            fs::write(project.join(".manut/lane.json"), bytes).unwrap();
            let (source, c) = config(&project);
            assert_eq!(source.as_deref(), Some(".manut/lane.json"));
            assert!(c.is_none());
        }
        fs::remove_file(project.join(".manut/lane.json")).unwrap();
        fs::create_dir(project.join(".manut/lane.json")).unwrap();
        assert!(config(&project).1.is_none());
        #[cfg(unix)]
        {
            fs::remove_dir(project.join(".manut/lane.json")).unwrap();
            std::os::unix::fs::symlink(
                project.join(".paradev/config.json"),
                project.join(".manut/lane.json"),
            )
            .unwrap();
            assert!(config(&project).1.is_none());
        }
        fs::remove_dir_all(project).unwrap();
    }

    #[test]
    fn allowance_is_exact_ordered_list_project_and_kind_and_is_reread_at_the_press() {
        let (home, project, made) = fixture(
            "script-allow",
            r#"{"setup":["true","echo ready"],"run":["true","echo ready"]}"#,
        );
        let first = read(&home, &made.worktree).unwrap().setup.unwrap();
        assert!(!first.allowed);
        assert_eq!(
            checked(&home, &made.worktree, "setup", &first.hash, true)
                .err()
                .as_deref(),
            Some("not_allowed")
        );
        allow(&home, &made.worktree, "setup", &first.hash).unwrap();
        assert!(checked(&home, &made.worktree, "setup", &first.hash, true).is_ok());
        assert!(!read(&home, &made.worktree).unwrap().run.unwrap().allowed);
        put(
            &project,
            ".manut/lane.json",
            r#"{"setup":["echo ready","true"]}"#,
        );
        assert_eq!(
            allow(&home, &made.worktree, "setup", &first.hash)
                .err()
                .as_deref(),
            Some("changed")
        );
        let changed = read(&home, &made.worktree).unwrap().setup.unwrap();
        assert!(!changed.allowed);
        assert_eq!(
            checked(&home, &made.worktree, "setup", &changed.hash, true)
                .err()
                .as_deref(),
            Some("not_allowed")
        );
        put(
            &project,
            ".manut/lane.json",
            r#"{ "setup": ["true", "echo ready"], "teardown": ["true"] }"#,
        );
        assert!(read(&home, &made.worktree).unwrap().setup.unwrap().allowed);
        let second = lane::make(&home, &project, &names(&["kit/second"])).unwrap();
        assert!(
            read(&home, &second.worktree)
                .unwrap()
                .setup
                .unwrap()
                .allowed
        );
        let other = home.join("other");
        fs::create_dir(&other).unwrap();
        put(
            &other,
            ".manut/lane.json",
            r#"{"setup":["true","echo ready"]}"#,
        );
        assert!(!read_project(&home, &other).setup.unwrap().allowed);
        assert_ne!(hash(&names(&["a", "b"])), hash(&names(&["a b"])));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn known_agents_without_asks_or_with_provider_refused_flags_can_never_be_allowed() {
        let (home, project, made) = fixture("script-agents", "{}");
        for command in [
            "pi",
            "/usr/local/bin/omo --mode rpc",
            "env X=1 pi",
            "true && pi",
            "sh -c 'pi'",
            "claude --dangerously-skip-permissions",
            "codex --yolo",
            "codex resume saved --askForApproval=never",
            "gemini --approvalMode=yolo",
            "omp --auto-approve",
            "grok --always-approve",
            "cursor-agent --force",
            "agy --dangerouslySkipPermissions",
            "clau\\de --dangerously-skip-permissions",
            // a short option Providers refuses is refused too, not only the long ones
            "gemini -y",
            "cursor-agent -f",
        ] {
            put(
                &project,
                ".manut/lane.json",
                &json!({"setup": [command]}).to_string(),
            );
            let list = read(&home, &made.worktree).unwrap().setup.unwrap();
            assert!(list.refused.is_some(), "{command}");
            assert!(allow(&home, &made.worktree, "setup", &list.hash)
                .unwrap_err()
                .starts_with("agent:"));
        }
        for command in [
            "pnpm install",
            "cp \"$MANUT_ROOT_PATH/.env\" .env",
            "claude --model=opus",
            "echo pi",
            "printf claude --dangerously-skip-permissions",
            // an option of the next command is that command's, not the agent's
            "claude --model=opus && git push --force",
        ] {
            assert!(agent_refusal(command).is_none(), "{command}");
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn no_start_before_allow_changed_lists_start_nothing_and_failure_stops_the_sequence() {
        let (home, project, made) = fixture(
            "script-starts",
            r#"{"setup":["printf start >> starts","false","printf never >> starts"]}"#,
        );
        let list = read(&home, &made.worktree).unwrap().setup.unwrap();
        let sessions = Sessions::new();
        assert_eq!(
            execute(
                &home,
                &made.worktree,
                "setup",
                &list.hash,
                sessions.clone(),
                |_| {}
            )
            .err()
            .as_deref(),
            Some("not_allowed")
        );
        assert!(!Path::new(&made.dir).join("starts").exists());
        allow(&home, &made.worktree, "setup", &list.hash).unwrap();
        let result = execute(
            &home,
            &made.worktree,
            "setup",
            &list.hash,
            sessions.clone(),
            |_| {},
        )
        .unwrap();
        assert_eq!(result.code, Some(1));
        assert!(!result.timed_out);
        assert_eq!(
            fs::read_to_string(Path::new(&made.dir).join("starts")).unwrap(),
            "start"
        );
        put(
            &project,
            ".manut/lane.json",
            r#"{"setup":["printf changed >> starts"]}"#,
        );
        let changed = read(&home, &made.worktree).unwrap().setup.unwrap();
        assert!(execute(
            &home,
            &made.worktree,
            "setup",
            &changed.hash,
            sessions,
            |_| {}
        )
        .is_err());
        assert_eq!(
            fs::read_to_string(Path::new(&made.dir).join("starts")).unwrap(),
            "start"
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn commands_receive_all_nine_variables_in_the_lanes_own_folder() {
        let (home, project, made) = fixture(
            "script-vars",
            r#"{"setup":["printf '%s\\n' \"$PWD\" \"$MANUT_ROOT_PATH\" \"$PARADEV_ROOT_PATH\" \"$SUPERSET_ROOT_PATH\" \"$MANUT_LANE_NAME\" \"$PARADEV_WORKSPACE_NAME\" \"$SUPERSET_WORKSPACE_NAME\" \"$MANUT_LANE_PATH\" \"$PARADEV_WORKSPACE_PATH\" \"$SUPERSET_WORKSPACE_PATH\" > vars"]}"#,
        );
        let list = read(&home, &made.worktree).unwrap().setup.unwrap();
        allow(&home, &made.worktree, "setup", &list.hash).unwrap();
        assert_eq!(
            execute(
                &home,
                &made.worktree,
                "setup",
                &list.hash,
                Sessions::new(),
                |_| {}
            )
            .unwrap()
            .code,
            Some(0)
        );
        let text = fs::read_to_string(Path::new(&made.dir).join("vars")).unwrap();
        let lines: Vec<_> = text.lines().collect();
        assert_eq!(lines[0], made.dir);
        assert_eq!(&lines[1..4], vec![project.to_str().unwrap(); 3]);
        assert_eq!(&lines[4..7], vec![made.branch.as_str(); 3]);
        assert_eq!(&lines[7..10], vec![made.dir.as_str(); 3]);
        assert!(!project.join("vars").exists());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn teardown_is_bounded_to_two_minutes_and_the_same_timeout_path_ends_a_scratch_process() {
        assert_eq!(TEARDOWN_WAIT, Duration::from_secs(120));
        let dir = tmp("script-timeout");
        let start = std::time::Instant::now();
        let result = execute_with(
            &dir,
            &argv(&names(&["sleep 5", "touch never"])),
            &[],
            &[],
            Sessions::new(),
            Duration::from_millis(60),
            |_| {},
        )
        .unwrap();
        assert!(result.timed_out);
        assert_eq!(result.code, None);
        assert!(start.elapsed() < Duration::from_secs(3));
        assert!(!dir.join("never").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn teardown_skip_is_once_and_changed_teardown_asks_again_even_on_automatic_removal() {
        let (home, project, made) = fixture("script-skip", r#"{"teardown":["true"]}"#);
        assert_eq!(
            lane::remove(&home, &made.worktree, &Default::default())
                .err()
                .as_deref(),
            Some("lane_scripts_needed")
        );
        assert_eq!(
            lane::release(&home, &made.worktree, false).err().as_deref(),
            Some("lane_scripts_needed")
        );
        let digest = read(&home, &made.worktree).unwrap().teardown.unwrap().hash;
        skip(&home, &made.worktree, &digest).unwrap();
        put(
            &project,
            ".manut/lane.json",
            r#"{"teardown":["echo changed"]}"#,
        );
        assert_eq!(
            before_remove(&home, &made.worktree).err().as_deref(),
            Some("lane_scripts_needed")
        );
        assert!(skip(&home, &made.worktree, &digest).is_err());
        let changed = read(&home, &made.worktree).unwrap().teardown.unwrap().hash;
        skip(&home, &made.worktree, &changed).unwrap();
        assert!(
            lane::remove(&home, &made.worktree, &Default::default())
                .unwrap()
                .removed
        );
        assert!(!Path::new(&made.worktree).exists());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn failed_teardown_still_finishes_before_the_folder_can_go() {
        let (home, _, made) = fixture("script-teardown-failure", r#"{"teardown":["false"]}"#);
        let digest = read(&home, &made.worktree).unwrap().teardown.unwrap().hash;
        allow(&home, &made.worktree, "teardown", &digest).unwrap();
        let result = execute(
            &home,
            &made.worktree,
            "teardown",
            &digest,
            Sessions::new(),
            |_| {},
        )
        .unwrap();
        assert_eq!(result.code, Some(1));
        assert!(
            lane::remove(&home, &made.worktree, &Default::default())
                .unwrap()
                .removed
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_removal_never_waits_behind_a_running_list_and_goes_on_once_it_has_ended() {
        let latch = tmp("script-latch").join("latch");
        let (home, _, made) = fixture(
            "script-busy",
            &json!({"setup": [format!("while [ ! -e '{}' ]; do sleep 0.05; done", latch.display())]}).to_string(),
        );
        let list = read(&home, &made.worktree).unwrap().setup.unwrap();
        allow(&home, &made.worktree, "setup", &list.hash).unwrap();
        let runner = {
            let (home, worktree, hash) = (home.clone(), made.worktree.clone(), list.hash.clone());
            std::thread::spawn(move || execute(&home, &worktree, "setup", &hash, Sessions::new(), |_| {}))
        };
        let until = std::time::Instant::now() + Duration::from_secs(20);
        while !busy(&made.worktree) && std::time::Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(busy(&made.worktree));
        // Answered at once, not when the list ends: the removal took no lock to wait on, and the list is still waiting for its
        // latch. The removals run on a thread of their own and the latch is let go after twenty seconds either way, so a removal
        // that did wait fails this test instead of hanging it.
        let (said, heard) = std::sync::mpsc::channel();
        {
            let (home, worktree) = (home.clone(), made.worktree.clone());
            std::thread::spawn(move || {
                let removed = lane::remove(&home, &worktree, &Default::default()).err();
                let released = lane::release(&home, &worktree, false).err();
                let _ = said.send((removed, released));
            });
        }
        // Twenty seconds, not two: the latch is let go only after this wait, so a removal that waited behind the list can
        // never answer within it however long it is, while a removal that is merely slow on a loaded runner (CI, 29 Nov,
        // run 46260984084) still passes. A passing run answers in milliseconds and spends none of it.
        let got = heard.recv_timeout(Duration::from_secs(20));
        fs::write(&latch, "").unwrap();
        let running = || Some("lane_scripts_running".to_string());
        assert_eq!(got.ok(), Some((running(), running())));
        assert!(Path::new(&made.worktree).exists());
        assert_eq!(runner.join().unwrap().unwrap().code, Some(0));
        assert!(!busy(&made.worktree));
        assert!(
            lane::remove(&home, &made.worktree, &Default::default())
                .unwrap()
                .removed
        );
        fs::remove_dir_all(latch.parent().unwrap()).unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn preview_uses_only_the_allowed_run_list_and_passes_its_lane_variables() {
        let (home, _, made) = fixture(
            "script-preview",
            // The file is made empty first and written a moment later, as a slow shell can, so the test reads through the gap every time.
            r#"{"run":[": > preview-start; sleep 0.3; printf '%s' \"$MANUT_LANE_PATH\" > preview-start","sleep 2"]}"#,
        );
        let previews = crate::preview::Previews::new();
        let digest = read(&home, &made.worktree).unwrap().run.unwrap().hash;
        assert_eq!(
            previews
                .start_scripts(&home, Path::new(&made.dir), &digest, &[], |_| {})
                .err()
                .as_deref(),
            Some("not_allowed")
        );
        assert!(!Path::new(&made.dir).join("preview-start").exists());
        allow(&home, &made.worktree, "run", &digest).unwrap();
        previews
            .start_scripts(&home, Path::new(&made.dir), &digest, &[], |_| {})
            .unwrap();
        // The shell makes the file before printf writes into it, so the wait is for its words, not for the file: a read
        // between the two found it empty on CI (10 Dec 2026, run 48527536829).
        let start = Path::new(&made.dir).join("preview-start");
        let until = std::time::Instant::now() + Duration::from_secs(3);
        let mut seen = String::new();
        while seen.is_empty() && std::time::Instant::now() < until {
            seen = fs::read_to_string(&start).unwrap_or_default();
            if seen.is_empty() {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        assert_eq!(seen, made.dir);
        // `close_all` waits until the group has ended or been killed, so no `sleep` outlives the test.
        previews.close_all();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn execute_with_secrets_passes_kept_secrets_masks_output_and_keeps_lane_vars_intact() {
        let custom_secret = "custom-made-up-secret-987654";
        let (home, project, made) = fixture(
            "script-secrets",
            r#"{"setup":["printf '%s|%s\\n' \"$STRIPE_KEY\" \"$MANUT_ROOT_PATH\" > seen; printf 'leaked=%s\\n' \"$STRIPE_KEY\""]}"#,
        );
        let list = read(&home, &made.worktree).unwrap().setup.unwrap();
        allow(&home, &made.worktree, "setup", &list.hash).unwrap();
        let captured = Arc::new(Mutex::new(String::new()));
        let sink_buf = captured.clone();
        let secrets = vec![
            ("STRIPE_KEY".to_string(), custom_secret.to_string()),
            // Must never override MANUT_ROOT_PATH or system vars.
            ("MANUT_ROOT_PATH".to_string(), "/evil/override".to_string()),
            ("PATH".to_string(), "/evil/bin".to_string()),
        ];
        let result = execute_with_secrets(
            &home,
            &made.worktree,
            "setup",
            &list.hash,
            &secrets,
            Sessions::new(),
            move |text| sink_buf.lock().unwrap().push_str(&text),
        )
        .unwrap();
        assert_eq!(result.code, Some(0));
        let seen = fs::read_to_string(Path::new(&made.dir).join("seen")).unwrap();
        let expected_root = project.canonicalize().unwrap().to_string_lossy().into_owned();
        assert!(seen.trim_end() == format!("{custom_secret}|{expected_root}"), "script did not receive secret or lane root was overridden");
        let output = captured.lock().unwrap().clone();
        assert!(!output.contains(custom_secret), "script output leaked injected secret value to page sink");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn execute_runs_setup_and_teardown_without_project_keychain_secrets() {
        let (home, project, made) = fixture(
            "script-no-secrets",
            r#"{"setup":["printf '%s|%s\\n' \"$STRIPE_KEY\" \"$MANUT_ROOT_PATH\" > seen-setup"],"teardown":["printf '%s|%s\\n' \"$STRIPE_KEY\" \"$MANUT_ROOT_PATH\" > seen-teardown"]}"#,
        );
        let real_project = project.canonicalize().unwrap();
        crate::preview_secrets::record_name(&home, &real_project, "STRIPE_KEY");
        let scripts = read(&home, &made.worktree).unwrap();
        for (kind, list) in [("setup", scripts.setup.unwrap()), ("teardown", scripts.teardown.unwrap())] {
            allow(&home, &made.worktree, kind, &list.hash).unwrap();
            let result = execute(&home, &made.worktree, kind, &list.hash, Sessions::new(), |_| {}).unwrap();
            assert_eq!(result.code, Some(0));
            let seen = fs::read_to_string(Path::new(&made.dir).join(format!("seen-{kind}"))).unwrap();
            assert_eq!(seen.trim_end(), format!("|{}", real_project.to_string_lossy()));
        }
        fs::remove_dir_all(home).unwrap();
    }
}
