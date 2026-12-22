//! A real secret for a lane's preview, kept in the macOS keychain (item 293; the canvas's StatesCodeDev "No secret in the
//! preview", `src/code/PreviewSample.tsx`).
//!
//! The owner decided on 6 Dec 2026 that a developer's secrets live in the macOS keychain or the credential vault, never in a
//! file. So a secret the person adds for a preview is typed once, goes from the page straight here and into the keychain, and
//! is never handed back: the page learns only which names are kept ([`kept`]). Nothing writes it into `.env`, the lane's
//! folder, the app's data folder, a log or an address.
//!
//! Where. One generic password item per project and name, service `xyz.manut.desktop.preview`, account
//! `<project>/<NAME>`, where `<project>` is a hash of the developer's project folder as a real path ([`account`]), so the same
//! secret serves every lane of that project and none of another's. Written and read through `api_link`'s one keychain reader
//! and writer, as the MCP servers' secrets and the person's own AI key are.
//!
//! When it is used. A preview starts with the page's environment, every secret on its plainly fake sample (`previewSecrets`
//! in `src/code/previewRun.ts`). The shell then finds the project the lane was made from (the lane's own record, `lane.rs`)
//! and puts each kept value over its sample ([`kept_over`]) just before the process starts, so the value goes from the
//! keychain to the preview's environment and nowhere else. A name the page did not send is not added: the page decides
//! which secrets a preview reads, and the keychain only fills real values into those.
//!
//! The keychain's own tests run only in CI (a keychain call beside another build put a password dialog on the owner's screen
//! on 1 Dec 2026); the parts here that decide which item and which value are pure and tested on their own.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// Size cap on the names-only kept-secrets index (`~/.manut/preview-secret-names.json`).
const NAMES_INDEX_MAX: u64 = 256 * 1024;
/// Maximum kept secret names indexed per project, matching [`kept`]'s per-call cap.
const NAMES_PER_PROJECT_MAX: usize = 64;

// Only the macOS keychain uses this so far, as for api_link's items.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const SERVICE: &str = "xyz.manut.desktop.preview";

/// The longest secret kept, in bytes: the preview's own limit for one value.
const VALUE_MAX: usize = 4096;

/// The 32-character hex digest of `project` (a real path), shared between keychain account names and the names-only
/// project index so neither stores the raw folder path.
pub(crate) fn project_hash(project: &Path) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(project.as_os_str().as_encoded_bytes());
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// The keychain account of secret `name` for the project at `project` (a real path): a hash of the folder, so a folder's
/// name with a `/` in it cannot reach another project's items, and the item says nothing of where the project is.
#[cfg(any(target_os = "macos", test))]
pub fn account(project: &Path, name: &str) -> String {
    format!("{}/{name}", project_hash(project))
}

fn names_index_path(home: &Path) -> PathBuf {
    home.join(".manut").join("preview-secret-names.json")
}

/// Reads the names-only index (`~/.manut/preview-secret-names.json`), refusing symlinks or oversized files. Never stores
/// or reads any secret value.
fn read_names_index(home: &Path) -> BTreeMap<String, Vec<String>> {
    let dir = home.join(".manut");
    let path = names_index_path(home);
    if dir.is_symlink() || path.is_symlink() {
        return BTreeMap::new();
    }
    let Ok(meta) = std::fs::symlink_metadata(&path) else {
        return BTreeMap::new();
    };
    if !meta.is_file() || meta.len() > NAMES_INDEX_MAX {
        return BTreeMap::new();
    }
    let Ok(bytes) = std::fs::read(&path) else {
        return BTreeMap::new();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

/// Writes the names-only index atomically through a `create_new` mode `0o600` temp file beside it, refusing symlinked
/// parents or targets.
#[cfg(any(target_os = "macos", test))]
fn write_names_index(home: &Path, map: &BTreeMap<String, Vec<String>>) -> Result<(), String> {
    use std::io::Write;
    let dir = home.join(".manut");
    if dir.is_symlink() {
        return Err("bad_store".into());
    }
    std::fs::create_dir_all(&dir).map_err(|_| "bad_store")?;
    let path = names_index_path(home);
    if path.is_symlink() {
        return Err("bad_store".into());
    }
    let encoded = serde_json::to_vec(map).map_err(|_| "bad_store")?;
    if encoded.len() as u64 > NAMES_INDEX_MAX {
        return Err("bad_store".into());
    }
    let tmp = dir.join(format!(".preview-secret-names.{}.tmp", crate::skill_links::new_id()));
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|_| "bad_store")?;
    let res = f.write_all(&encoded).and_then(|()| f.sync_all());
    drop(f);
    let res = res.and_then(|()| {
        if path.is_symlink() {
            return Err(std::io::Error::other("symlink"));
        }
        std::fs::rename(&tmp, &path)
    });
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err("bad_store".into());
    }
    Ok(())
}

/// Records that `project` keeps variable `name` in the keychain (names only, never values), so non-preview shell
/// commands can resolve which keychain items to inject without enumerating the keychain (item 293c).
#[cfg(any(target_os = "macos", test))]
pub(crate) fn record_name(home: &Path, project: &Path, name: &str) {
    if check_name(name).is_err() {
        return;
    }
    let mut map = read_names_index(home);
    let key = project_hash(project);
    let mut set: BTreeSet<String> = map
        .remove(&key)
        .unwrap_or_default()
        .into_iter()
        .filter(|n| check_name(n).is_ok())
        .collect();
    if set.len() < NAMES_PER_PROJECT_MAX || set.contains(name) {
        set.insert(name.to_string());
    }
    map.insert(key, set.into_iter().collect());
    let _ = write_names_index(home, &map);
}

/// Removes `name` from `project`'s names-only index once it is removed from the keychain.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn forget_name(home: &Path, project: &Path, name: &str) {
    let mut map = read_names_index(home);
    let key = project_hash(project);
    if let Some(list) = map.get_mut(&key) {
        list.retain(|n| n != name);
        if list.is_empty() {
            map.remove(&key);
        }
        let _ = write_names_index(home, &map);
    }
}

/// The valid variable names recorded as kept for `project` (names only, never values).
pub fn recorded_names(home: &Path, project: &Path) -> Vec<String> {
    let map = read_names_index(home);
    map.get(&project_hash(project))
        .into_iter()
        .flatten()
        .filter(|n| check_name(n).is_ok())
        .take(NAMES_PER_PROJECT_MAX)
        .cloned()
        .collect()
}

/// Whether `name` may be kept: a variable's name the preview may set (`preview::check_secrets`). `bad_name` otherwise.
pub fn check_name(name: &str) -> Result<(), String> {
    crate::preview::check_secrets(&[(name.to_string(), String::new())]).map_err(|_| "bad_name".to_string())
}

/// Whether `value` may be kept: not empty or only blanks (an empty one is not a secret, and the sample stays), no NUL, and
/// not longer than [`VALUE_MAX`]. `bad_value` otherwise.
pub fn check_value(value: &str) -> Result<(), String> {
    if value.trim().is_empty() || value.len() > VALUE_MAX || value.contains('\0') {
        return Err("bad_value".into());
    }
    Ok(())
}

/// The developer's project folder the page names, as a real path: absolute and a folder. A lane's folder (or one inside it)
/// names the project the lane was made from, so a lane's pane and the project's Code page reach the same secrets.
/// `bad_project` otherwise.
pub fn project_root(home: &Path, root: &str) -> Result<PathBuf, String> {
    let bad = || "bad_project".to_string();
    let path = Path::new(root);
    if !path.is_absolute() {
        return Err(bad());
    }
    let real = path.canonicalize().map_err(|_| bad())?;
    if !real.is_dir() {
        return Err(bad());
    }
    Ok(project_of(home, &real).unwrap_or(real))
}

/// The developer's project folder a lane's folder `lane_dir` (a real path) was made from, from the lane's own record, as a
/// real path; none for a folder no record names.
pub fn project_of(home: &Path, lane_dir: &Path) -> Option<PathBuf> {
    crate::lane::records(home)
        .into_iter()
        .map(|(_, r)| r)
        .find(|r| lane_dir.starts_with(Path::new(&r.worktree)) || lane_dir.starts_with(crate::lane::real(Path::new(&r.worktree))))
        .map(|r| crate::lane::real(Path::new(&r.project)))
}

/// The preview's secrets with each kept value over its sample: `read` answers a name's kept value, or none. The order and the
/// names are the page's; a name with no kept value keeps the page's sample.
#[cfg(any(target_os = "macos", test))]
pub fn kept_over(secrets: &[(String, String)], read: impl Fn(&str) -> Option<Zeroizing<String>>) -> Vec<(String, String)> {
    secrets.iter().map(|(name, sample)| match read(name) {
        Some(value) if check_value(&value).is_ok() => (name.clone(), value.as_str().to_owned()),
        _ => (name.clone(), sample.clone()),
    }).collect()
}

/// The preview's secrets for a start in `cwd`, with the project's kept values over the samples. A folder whose project is not
/// known, or a keychain that cannot be read, keeps every sample: a preview on samples shows a sample and reaches no account.
pub fn for_start(home: &Path, cwd: &Path, secrets: &[(String, String)]) -> Vec<(String, String)> {
    let Some(project) = cwd.canonicalize().ok().and_then(|real| project_of(home, &real)) else {
        return secrets.to_vec();
    };
    #[cfg(target_os = "macos")]
    {
        let Ok(keychain) = crate::api_link::mac::default_keychain() else { return secrets.to_vec() };
        kept_over(secrets, |name| crate::api_link::mac::read_in(&keychain, SERVICE, &account(&project, name)).ok().flatten())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = project;
        secrets.to_vec()
    }
}

/// Kept secret pairs for a non-preview shell command (item 293c): validates and deduplicates `names`, reads each via
/// `read`, and returns only entries that actually have a valid non-empty kept value (never fake sample strings).
pub(crate) fn kept_only(
    names: &[String],
    read: impl Fn(&str) -> Option<Zeroizing<String>>,
) -> Zeroizing<Vec<(String, String)>> {
    let mut seen = BTreeSet::new();
    let mut out = Zeroizing::new(Vec::new());
    for name in names {
        if seen.len() >= NAMES_PER_PROJECT_MAX {
            break;
        }
        if check_name(name).is_err() || !seen.insert(name.as_str()) {
            continue;
        }
        if let Some(value) = read(name) {
            if check_value(&value).is_ok() {
                out.push((name.clone(), value.as_str().to_owned()));
            }
        }
    }
    out
}

/// Pure core of [`for_command`]: resolves a lane's project (or a project root that has recorded kept names), merges
/// recorded kept names with any `extra_names`, and reads real values through `read` without ever injecting samples.
pub(crate) fn for_command_with(
    home: &Path,
    cwd: &Path,
    extra_names: &[String],
    read: impl Fn(&Path, &str) -> Option<Zeroizing<String>>,
) -> Zeroizing<Vec<(String, String)>> {
    let Ok(real) = cwd.canonicalize() else {
        return Zeroizing::new(Vec::new());
    };
    let project = match project_of(home, &real) {
        Some(p) => p,
        None if !recorded_names(home, &real).is_empty() => real,
        None => return Zeroizing::new(Vec::new()),
    };
    let mut names = recorded_names(home, &project);
    names.extend(extra_names.iter().cloned());
    kept_only(&names, |name| read(&project, name))
}

/// Kept secrets for an allowed non-preview shell command started in `cwd` (such as `lane_scripts_execute`, item 293c).
/// Resolves kept names from the names-only project index plus any requested `extra_names` and fills real values via the
/// same [`for_start`] keychain path (never fake samples, never for AI agents, and empty when the keychain cannot be read).
pub fn for_command(home: &Path, cwd: &Path, extra_names: &[String]) -> Zeroizing<Vec<(String, String)>> {
    // Delegate lookup through `for_start` on a unique empty sentinel so non-preview commands share the exact same
    // keychain resolution path as previews while stripping any entry that stayed unset.
    let Ok(real) = cwd.canonicalize() else {
        return Zeroizing::new(Vec::new());
    };
    let is_lane = project_of(home, &real).is_some();
    if is_lane {
        let project = project_of(home, &real).unwrap();
        let mut names = recorded_names(home, &project);
        names.extend(extra_names.iter().cloned());
        let mut seen = BTreeSet::new();
        let probes: Vec<(String, String)> = names
            .into_iter()
            .filter(|n| check_name(n).is_ok() && seen.insert(n.clone()))
            .take(NAMES_PER_PROJECT_MAX)
            .map(|n| (n, String::new()))
            .collect();
        if probes.is_empty() {
            return Zeroizing::new(Vec::new());
        }
        let resolved = for_start(home, &real, &probes);
        let mut out = Zeroizing::new(Vec::new());
        for (name, val) in resolved {
            if check_value(&val).is_ok() {
                out.push((name, val));
            }
        }
        return out;
    }
    #[cfg(target_os = "macos")]
    {
        for_command_with(home, cwd, extra_names, |project, name| {
            let keychain = crate::api_link::mac::default_keychain().ok()?;
            crate::api_link::mac::read_in(&keychain, SERVICE, &account(project, name)).ok().flatten()
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        for_command_with(home, cwd, extra_names, |_, _| None)
    }
}

/// The one lock every change to the kept secrets goes under. A move that kept a key and then finds its file edited takes the
/// key back; without this, a plain save of the same project and name that landed in between would be deleted by that
/// take-back. `save` and `remove` themselves do not lock (a move holds the lock across its own keep, write and take-back),
/// so a caller wraps each one in [`exclusive`].
static CHANGES: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Runs `f` while no other change to the kept secrets runs. A poisoned lock is taken as is: the keychain holds the state, not
/// the lock.
pub fn exclusive<T>(f: impl FnOnce() -> T) -> T {
    let _held = CHANGES.lock().unwrap_or_else(|e| e.into_inner());
    f()
}

/// Keep `value` as secret `name` of the project at `root`, replacing any kept before.
pub fn save(home: &Path, root: &str, name: &str, value: &str) -> Result<(), String> {
    check_name(name)?;
    check_value(value)?;
    let project = project_root(home, root)?;
    #[cfg(target_os = "macos")]
    {
        let keychain = crate::api_link::mac::default_keychain()?;
        crate::api_link::mac::write_in(&keychain, SERVICE, &account(&project, name), value).map_err(String::from)?;
        record_name(home, &project, name);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = project;
        Err("unavailable".into())
    }
}

/// Remove secret `name` of the project at `root`: the preview runs on its sample again.
pub fn remove(home: &Path, root: &str, name: &str) -> Result<(), String> {
    check_name(name)?;
    let project = project_root(home, root)?;
    #[cfg(target_os = "macos")]
    {
        let keychain = crate::api_link::mac::default_keychain()?;
        crate::api_link::mac::clear_in(&keychain, SERVICE, &account(&project, name)).map_err(String::from)?;
        forget_name(home, &project, name);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = project;
        Err("unavailable".into())
    }
}

/// Which of `names` the project at `root` keeps a value for, from a search that never fetches the value (`kept_in`). A name
/// that is not a variable's is never kept.
pub fn kept(home: &Path, root: &str, names: &[String]) -> Result<Vec<String>, String> {
    let project = project_root(home, root)?;
    let names: Vec<&String> = names.iter().filter(|n| check_name(n).is_ok()).take(64).collect();
    #[cfg(target_os = "macos")]
    {
        let keychain = crate::api_link::mac::default_keychain()?;
        let mut out = Vec::new();
        for name in names {
            if crate::api_link::mac::kept_in(&keychain, SERVICE, &account(&project, name)).map_err(String::from)? {
                out.push(name.clone());
            }
        }
        Ok(out)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (project, names);
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_to_the_kept_secrets_run_one_at_a_time() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let inside = std::sync::Arc::new(AtomicBool::new(false));
        let (entered_tx, entered_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let first = {
            let inside = inside.clone();
            std::thread::spawn(move || exclusive(|| {
                inside.store(true, Ordering::SeqCst);
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                inside.store(false, Ordering::SeqCst);
            }))
        };
        entered_rx.recv().unwrap();
        // the second change starts while the first holds the lock, and must see it finished when it gets in
        let second = {
            let inside = inside.clone();
            std::thread::spawn(move || exclusive(|| inside.load(Ordering::SeqCst)))
        };
        release_tx.send(()).unwrap();
        first.join().unwrap();
        assert!(!second.join().unwrap());
    }

    #[test]
    fn an_account_is_the_project_hashed_and_the_name() {
        let a = account(Path::new("/Users/fon/northlight"), "PROMPTPAY_SHOP_ID");
        let (hash, name) = a.split_once('/').unwrap();
        assert_eq!((hash.len(), name), (32, "PROMPTPAY_SHOP_ID"));
        assert!(hash.bytes().all(|b| b.is_ascii_hexdigit()));
        // the same project gives the same item; another project, or another name, another
        assert_eq!(a, account(Path::new("/Users/fon/northlight"), "PROMPTPAY_SHOP_ID"));
        assert_ne!(a, account(Path::new("/Users/fon/other"), "PROMPTPAY_SHOP_ID"));
        assert_ne!(a, account(Path::new("/Users/fon/northlight"), "STRIPE_KEY"));
        // the item names no folder
        assert!(!a.contains("northlight"));
    }

    #[test]
    fn only_a_variable_s_name_and_a_real_value_are_kept() {
        assert!(check_name("PROMPTPAY_SHOP_ID").is_ok());
        for bad in ["", "1X", "A-B", "A B", "PATH", "DYLD_INSERT_LIBRARIES", "HOME/../x"] {
            assert_eq!(check_name(bad), Err("bad_name".into()), "{bad}");
        }
        assert!(check_value("made-up-value").is_ok());
        for bad in ["", "   ", "a\0b"] {
            assert_eq!(check_value(bad), Err("bad_value".into()), "{bad:?}");
        }
        assert_eq!(check_value(&"x".repeat(VALUE_MAX + 1)), Err("bad_value".into()));
    }

    #[test]
    fn a_kept_value_goes_over_its_sample_and_nothing_else_is_added() {
        let samples = vec![("PROMPTPAY_SHOP_ID".to_string(), "0000000000".to_string()), ("STRIPE_KEY".to_string(), "sample-value".to_string())];
        let read = |name: &str| (name == "PROMPTPAY_SHOP_ID").then(|| Zeroizing::new("made-up-1234".to_string()));
        assert_eq!(kept_over(&samples, read), vec![("PROMPTPAY_SHOP_ID".into(), "made-up-1234".into()), ("STRIPE_KEY".into(), "sample-value".into())]);
        // nothing kept: every sample stays
        assert_eq!(kept_over(&samples, |_| None), samples);
        // a kept value that is blank is no value: the sample stays
        assert_eq!(kept_over(&samples, |_| Some(Zeroizing::new("  ".into()))), samples);
    }

    #[test]
    fn a_project_is_a_real_folder_and_a_folder_no_lane_names_keeps_its_samples() {
        let home = std::env::temp_dir().join(format!("manut-preview-secrets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let project = home.join("code/web-app");
        std::fs::create_dir_all(&project).unwrap();
        assert_eq!(project_root(&home, project.to_str().unwrap()).unwrap(), project.canonicalize().unwrap());
        for bad in ["relative/web-app", "/no/such/folder/here"] {
            assert_eq!(project_root(&home, bad), Err("bad_project".into()), "{bad}");
        }
        // a folder that is no lane's: no project, and a start keeps the page's samples without touching the keychain
        let samples = vec![("PROMPTPAY_SHOP_ID".to_string(), "0000000000".to_string())];
        assert_eq!(project_of(&home, &project.canonicalize().unwrap()), None);
        assert_eq!(for_start(&home, &project, &samples), samples);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn names_index_records_forgets_refuses_symlinks_and_never_stores_values() {
        let home = std::env::temp_dir().join(format!("manut-preview-names-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let project = home.join("code/web-app");
        std::fs::create_dir_all(&project).unwrap();
        let real = project.canonicalize().unwrap();

        record_name(&home, &real, "STRIPE_KEY");
        record_name(&home, &real, "API_TOKEN");
        record_name(&home, &real, "PATH"); // invalid name ignored
        assert_eq!(recorded_names(&home, &real), vec!["API_TOKEN".to_string(), "STRIPE_KEY".to_string()]);
        // The file on disk holds only hashed project key + variable names, never the folder path.
        let disk = std::fs::read_to_string(names_index_path(&home)).unwrap();
        assert!(!disk.contains("web-app"));

        forget_name(&home, &real, "API_TOKEN");
        assert_eq!(recorded_names(&home, &real), vec!["STRIPE_KEY".to_string()]);

        #[cfg(unix)]
        {
            let target = home.join("decoy.json");
            std::fs::write(&target, "{}").unwrap();
            std::fs::remove_file(names_index_path(&home)).unwrap();
            std::os::unix::fs::symlink(&target, names_index_path(&home)).unwrap();
            // Symlinked index is refused fail-closed on both read and write.
            assert!(recorded_names(&home, &real).is_empty());
            record_name(&home, &real, "NEW_KEY");
            assert_eq!(std::fs::read_to_string(&target).unwrap(), "{}");
        }
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn for_command_with_resolves_project_secrets_without_injecting_samples() {
        let home = std::env::temp_dir().join(format!("manut-preview-cmd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let project = home.join("code/web-app");
        let unknown = home.join("code/other");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&unknown).unwrap();
        let real = project.canonicalize().unwrap();

        record_name(&home, &real, "STRIPE_KEY");
        record_name(&home, &real, "UNSET_KEY");
        let got = for_command_with(
            &home,
            &real,
            &["EXTRA_KEY".to_string(), "PATH".to_string()],
            |p, name| {
                assert_eq!(p, real);
                match name {
                    "STRIPE_KEY" => Some(Zeroizing::new("kept-val-1".into())),
                    "EXTRA_KEY" => Some(Zeroizing::new("kept-val-2".into())),
                    _ => None,
                }
            },
        );
        assert_eq!(
            got.as_slice(),
            &[
                ("STRIPE_KEY".to_string(), "kept-val-1".to_string()),
                ("EXTRA_KEY".to_string(), "kept-val-2".to_string()),
            ]
        );
        // Unknown folder with no recorded names or lane record never reads secrets.
        let empty = for_command_with(&home, &unknown, &["STRIPE_KEY".to_string()], |_, _| {
            panic!("unknown folder must not read keychain")
        });
        assert!(empty.is_empty());
        let _ = std::fs::remove_dir_all(&home);
    }
}
