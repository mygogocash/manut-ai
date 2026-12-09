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

use std::path::{Path, PathBuf};
#[cfg(any(target_os = "macos", test))]
use zeroize::Zeroizing;

// Only the macOS keychain uses this so far, as for api_link's items.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const SERVICE: &str = "xyz.manut.desktop.preview";

/// The longest secret kept, in bytes: the preview's own limit for one value.
const VALUE_MAX: usize = 4096;

/// The keychain account of secret `name` for the project at `project` (a real path): a hash of the folder, so a folder's
/// name with a `/` in it cannot reach another project's items, and the item says nothing of where the project is.
#[cfg(any(target_os = "macos", test))]
pub fn account(project: &Path, name: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(project.as_os_str().as_encoded_bytes());
    let hex: String = digest.iter().take(16).map(|b| format!("{b:02x}")).collect();
    format!("{hex}/{name}")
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
        crate::api_link::mac::write_in(&keychain, SERVICE, &account(&project, name), value).map_err(String::from)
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
        crate::api_link::mac::clear_in(&keychain, SERVICE, &account(&project, name)).map_err(String::from)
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
        let a = account(Path::new("/Users/fon/baanmali"), "PROMPTPAY_SHOP_ID");
        let (hash, name) = a.split_once('/').unwrap();
        assert_eq!((hash.len(), name), (32, "PROMPTPAY_SHOP_ID"));
        assert!(hash.bytes().all(|b| b.is_ascii_hexdigit()));
        // the same project gives the same item; another project, or another name, another
        assert_eq!(a, account(Path::new("/Users/fon/baanmali"), "PROMPTPAY_SHOP_ID"));
        assert_ne!(a, account(Path::new("/Users/fon/other"), "PROMPTPAY_SHOP_ID"));
        assert_ne!(a, account(Path::new("/Users/fon/baanmali"), "STRIPE_KEY"));
        // the item names no folder
        assert!(!a.contains("baanmali"));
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
}
