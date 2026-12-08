//! The values an ACP registry agent's environment variables take, kept in the macOS keychain (item 263c,
//! `docs/decisions/263c-acp-env.md`).
//!
//! The owner decided on 6 Dec 2026 that a developer's secrets live in this Mac's keychain, never a file. A registry entry
//! may name environment variables (`acp_registry::Offer::env`); the person types a value for each on the entry's card on
//! Settings › Providers, the value goes from the page straight here and into the keychain, and it is never handed back:
//! the page learns only which names are kept ([`kept`]). Nothing writes it into the agent's saved entry, a file, a log, an
//! address or the chat's history.
//!
//! Where. One generic password item per registry entry and name, service [`SERVICE`], account `<registry id>/<NAME>`
//! ([`account`]). Per entry, so a key given to one agent never reaches another even when both read the same name. Written
//! and read through `api_link`'s one keychain reader and writer, as the preview's secrets and the MCP servers' are.
//!
//! Which names. Only those the pinned registry's entry declares for this computer ([`crate::acp_registry::names_here`]):
//! a name it does not declare is refused on save and never filled at a start. A name the shell itself sets or that changes
//! how a program is loaded or fenced (`PATH`, `HOME`, `DYLD_*`, an account's home variable) is never one ([`name_ok`]).
//!
//! When. Just before the agent's process starts ([`for_start`]), into `Zeroizing` buffers, and only for an agent added
//! from that entry's card (its `registry` field) that still runs the entry's program with its arguments. A hand-added
//! agent gets none. A declared name with no value refuses the start and says which; a keychain that cannot be read refuses
//! it with a retry, never with an empty value.
//!
//! The keychain's own calls run only in CI (a keychain call beside another build put a password dialog on the owner's
//! screen on 1 Dec 2026); everything here that decides which item, which name and which value is pure and tested on its
//! own with a stand-in reader.

use zeroize::Zeroizing;

use crate::custom_agents::CustomAgent;

// Only the macOS keychain uses this so far, as for api_link's items.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const SERVICE: &str = "xyz.manut.desktop.acp-env";

/// The longest name kept, in bytes: the registry reader's own limit for a name.
pub const NAME_MAX: usize = crate::acp_registry::ENV_NAME_MAX;
/// The longest value kept, in bytes: the preview's limit for one secret.
pub const VALUE_MAX: usize = 4096;

/// The keychain account of variable `name` for registry entry `entry`. Neither part can hold a `/` (an entry id is
/// `[a-z0-9._-]`, a name `[A-Za-z0-9_]`, both checked before this is called), so one account names one pair.
pub fn account(entry: &str, name: &str) -> String {
    format!("{entry}/{name}")
}

/// Whether `name` may ever be filled: a registry variable's name of at most [`NAME_MAX`] bytes that a preview may also
/// set (not `PATH`, `HOME`, `TERM`, a locale, `DYLD_*`, `LD_*`, ...), and not the variable an account's agent reads for its
/// home folder, which the chat's sandbox would take as a folder to open.
pub fn name_ok(name: &str) -> bool {
    crate::acp_registry::env_name_ok(name)
        && crate::preview_secrets::check_name(name).is_ok()
        && !crate::accounts::ACCOUNT_CLIS.iter().any(|cli| crate::accounts::home_var(cli) == Some(name))
}

/// Whether `value` may be kept: not empty or only blanks, no NUL (no environment can carry one), and at most
/// [`VALUE_MAX`] bytes. `bad_value` otherwise.
pub fn check_value(value: &str) -> Result<(), String> {
    if value.trim().is_empty() || value.len() > VALUE_MAX || value.contains('\0') {
        return Err("bad_value".into());
    }
    Ok(())
}

/// `name` checked against what entry `entry` declares (`declared`, `None` for an entry the pinned copy does not list
/// here): `bad_entry` for such an entry or an id that is not an entry's, `bad_name` for a name it does not declare or one
/// that may never be filled.
pub fn check_declared(entry: &str, declared: Option<&[String]>, name: &str) -> Result<(), String> {
    if !crate::acp_registry::id_ok(entry) {
        return Err("bad_entry".into());
    }
    let declared = declared.ok_or("bad_entry")?;
    if name.len() > NAME_MAX || !name_ok(name) || !declared.iter().any(|d| d == name) {
        return Err("bad_name".into());
    }
    Ok(())
}

/// Keep `value` as `name` of entry `entry`, through `write(account, value)`, after every check.
pub fn save_in(entry: &str, declared: Option<&[String]>, name: &str, value: &str, write: impl FnOnce(&str, &str) -> Result<(), String>) -> Result<(), String> {
    check_declared(entry, declared, name)?;
    check_value(value)?;
    write(&account(entry, name), value)
}

/// Which of entry `entry`'s declared names have a kept value, by `kept_one(account)`, in the entry's order. A failed read
/// is a failure, never "nothing kept".
pub fn kept_in(entry: &str, declared: Option<&[String]>, kept_one: impl Fn(&str) -> Result<bool, String>) -> Result<Vec<String>, String> {
    if !crate::acp_registry::id_ok(entry) {
        return Err("bad_entry".into());
    }
    let declared = declared.ok_or("bad_entry")?;
    let mut out = Vec::new();
    for name in declared.iter().filter(|n| name_ok(n)) {
        if kept_one(&account(entry, name))? {
            out.push(name.clone());
        }
    }
    Ok(out)
}

/// Why a start was refused, said as the shell's other start refusals are.
pub fn missing_text(label: &str, name: &str) -> String {
    format!("{label} cannot start: no value is kept for {name}. Add it on its card in Settings › Providers, From the ACP registry.")
}

pub fn unread_text(label: &str) -> String {
    format!("{label} cannot start: the keychain could not be read for its variables. Try again.")
}

pub fn changed_text(label: &str) -> String {
    format!("{label} cannot start: it no longer runs what its ACP registry entry says. Remove it and add it again from the registry.")
}

/// The variables agent `c` starts with: none for an agent with no `registry` field (one the person added by hand, or from
/// an entry that names none); otherwise exactly the names `declared` (what its entry names now, `None` when the entry is
/// gone or `c` runs something else), each with its value from `read(account)`. Any name with no value, a value that may not
/// be kept, or a read that fails refuses the whole start: an agent never starts with some of its values or an empty one.
pub fn env_in(c: &CustomAgent, declared: Option<Vec<String>>, read: impl Fn(&str) -> Result<Option<Zeroizing<String>>, ()>) -> Result<Zeroizing<Vec<(String, String)>>, String> {
    let mut out: Zeroizing<Vec<(String, String)>> = Zeroizing::new(Vec::new());
    if c.registry.is_empty() {
        return Ok(out);
    }
    let Some(names) = declared.filter(|_| crate::acp_registry::id_ok(&c.registry)) else {
        return Err(changed_text(&c.label));
    };
    for name in names {
        if !name_ok(&name) {
            return Err(changed_text(&c.label));
        }
        match read(&account(&c.registry, &name)) {
            Err(()) => return Err(unread_text(&c.label)),
            Ok(Some(value)) if check_value(&value).is_ok() => out.push((name, value.as_str().to_owned())),
            Ok(_) => return Err(missing_text(&c.label, &name)),
        }
    }
    Ok(out)
}

/// [`env_in`] on this computer: the entry as the compiled-in registry declares it now, and the values from the keychain.
pub fn for_start(c: &CustomAgent) -> Result<Zeroizing<Vec<(String, String)>>, String> {
    if c.registry.is_empty() {
        return Ok(Zeroizing::new(Vec::new()));
    }
    let declared = crate::acp_registry::declared_here(&c.registry, c);
    // an entry that is gone or no longer matches is refused before the keychain is opened
    if declared.is_none() {
        return env_in(c, None, |_| Err(()));
    }
    #[cfg(target_os = "macos")]
    {
        let keychain = crate::api_link::mac::default_keychain().map_err(|_| unread_text(&c.label))?;
        env_in(c, declared, |acct| crate::api_link::mac::read_in(&keychain, SERVICE, acct).map_err(|_| ()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        env_in(c, declared, |_| Err(()))
    }
}

/// Keep `value` as `name` of entry `entry` in the keychain, replacing any kept before.
pub fn save(entry: &str, name: &str, value: &str) -> Result<(), String> {
    let declared = crate::acp_registry::names_here(entry);
    save_in(entry, declared.as_deref(), name, value, |acct, value| {
        #[cfg(target_os = "macos")]
        {
            let keychain = crate::api_link::mac::default_keychain()?;
            crate::api_link::mac::write_in(&keychain, SERVICE, acct, value).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (acct, value);
            Err("unavailable".into())
        }
    })
}

/// Remove `name` of entry `entry` from the keychain. A name the entry does not declare is refused, so this can only ever
/// remove an item this module wrote.
pub fn remove(entry: &str, name: &str) -> Result<(), String> {
    let declared = crate::acp_registry::names_here(entry);
    check_declared(entry, declared.as_deref(), name)?;
    #[cfg(target_os = "macos")]
    {
        let keychain = crate::api_link::mac::default_keychain()?;
        crate::api_link::mac::clear_in(&keychain, SERVICE, &account(entry, name)).map_err(String::from)
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("unavailable".into())
    }
}

/// Which of entry `entry`'s declared names are kept, from searches that never fetch a value (`kept_in` of `api_link`).
pub fn kept(entry: &str) -> Result<Vec<String>, String> {
    let declared = crate::acp_registry::names_here(entry);
    kept_in(entry, declared.as_deref(), |acct| keychain_has(acct))
}

/// Whether `name` of entry `entry` is kept: the registry card's gate before Add (`acp_registry::preview_here`).
pub fn kept_one(entry: &str, name: &str) -> Result<bool, String> {
    if !crate::acp_registry::id_ok(entry) || !name_ok(name) {
        return Ok(false);
    }
    keychain_has(&account(entry, name))
}

fn keychain_has(acct: &str) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let keychain = crate::api_link::mac::default_keychain()?;
        crate::api_link::mac::kept_in(&keychain, SERVICE, acct).map_err(String::from)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = acct;
        Err("unavailable".into())
    }
}

/// The one lock every change to these items goes under, so a Save and a Remove of the same name never interleave.
static CHANGES: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Runs `f` while no other change to these items runs. A poisoned lock is taken as is: the keychain holds the state.
pub fn exclusive<T>(f: impl FnOnce() -> T) -> T {
    let _held = CHANGES.lock().unwrap_or_else(|e| e.into_inner());
    f()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    fn agent(registry: &str) -> CustomAgent {
        CustomAgent { id: "auggie-cli".into(), label: "Auggie CLI".into(), program: "auggie".into(), args: vec!["--acp".into()], install: String::new(), registry: registry.into() }
    }

    fn names(n: &[&str]) -> Vec<String> {
        n.iter().map(|s| s.to_string()).collect()
    }

    /// A stand-in keychain: account -> value, or a reader that fails.
    fn store(items: &[(&str, &str)]) -> BTreeMap<String, String> {
        items.iter().map(|(a, v)| (a.to_string(), v.to_string())).collect()
    }

    #[test]
    fn an_account_is_the_entry_and_the_name() {
        assert_eq!(account("auggie", "ACME_KEY"), "auggie/ACME_KEY");
        assert_ne!(account("auggie", "ACME_KEY"), account("other", "ACME_KEY"));
    }

    /// Only a name the entry declares is kept or removed; anything else, and an entry the copy does not list, is refused
    /// before the keychain is reached.
    #[test]
    fn only_a_declared_name_is_kept() {
        let declared = names(&["ACME_KEY"]);
        let wrote = RefCell::new(Vec::new());
        let write = |a: &str, v: &str| {
            wrote.borrow_mut().push((a.to_string(), v.len()));
            Ok(())
        };
        assert_eq!(save_in("auggie", Some(&declared), "ACME_KEY", "made-up-value", write), Ok(()));
        assert_eq!(*wrote.borrow(), vec![("auggie/ACME_KEY".to_string(), 13)]);
        for (entry, decl, name, want) in [
            ("auggie", Some(&declared[..]), "OTHER_KEY", "bad_name"),
            ("auggie", Some(&declared[..]), "acme_key", "bad_name"),
            ("auggie", None, "ACME_KEY", "bad_entry"),
            ("../x", Some(&declared[..]), "ACME_KEY", "bad_entry"),
            ("Auggie", Some(&declared[..]), "ACME_KEY", "bad_entry"),
        ] {
            let res = save_in(entry, decl, name, "made-up-value", |_, _| panic!("the keychain was reached for {entry} {name}"));
            assert_eq!(res, Err(want.to_string()), "{entry} {name}");
        }
        // a name the entry declares that may never be filled is refused all the same
        for reserved in ["PATH", "HOME", "DYLD_INSERT_LIBRARIES", "LD_PRELOAD", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] {
            let decl = names(&[reserved]);
            assert_eq!(check_declared("auggie", Some(&decl), reserved), Err("bad_name".into()), "{reserved}");
        }
    }

    /// The limits, in bytes: a name of NAME_MAX bytes and a value of VALUE_MAX bytes are kept, one byte more is refused.
    #[test]
    fn the_limits_and_the_limit_plus_one() {
        let long = format!("A{}", "B".repeat(NAME_MAX - 1));
        let longer = format!("A{}", "B".repeat(NAME_MAX));
        let decl = vec![long.clone(), longer.clone()];
        assert_eq!(check_declared("auggie", Some(&decl), &long), Ok(()));
        assert_eq!(check_declared("auggie", Some(&decl), &longer), Err("bad_name".into()));
        assert_eq!(check_value(&"x".repeat(VALUE_MAX)), Ok(()));
        assert_eq!(check_value(&"x".repeat(VALUE_MAX + 1)), Err("bad_value".into()));
        // measured in bytes: a value of VALUE_MAX / 2 + 1 two-byte characters is over
        assert_eq!(check_value(&"é".repeat(VALUE_MAX / 2 + 1)), Err("bad_value".into()));
        for bad in ["", "   ", "a\0b"] {
            assert_eq!(check_value(bad), Err("bad_value".into()), "{bad:?}");
        }
    }

    /// The page learns which names are kept, never a value; a failed read is a failure, never "nothing kept".
    #[test]
    fn kept_says_names_only_and_a_failed_read_fails() {
        let decl = names(&["ACME_KEY", "ACME_REGION"]);
        let items = store(&[("auggie/ACME_REGION", "made-up")]);
        assert_eq!(kept_in("auggie", Some(&decl), |a| Ok(items.contains_key(a))), Ok(names(&["ACME_REGION"])));
        assert_eq!(kept_in("auggie", Some(&decl), |_| Err("keychain".into())), Err("keychain".into()));
        assert_eq!(kept_in("gone", None, |_| Ok(true)), Err("bad_entry".into()));
    }

    /// A start fills exactly the declared names, each with its kept value, and nothing for a hand-added agent.
    #[test]
    fn the_environment_an_agent_starts_with() {
        let items = store(&[("auggie/ACME_KEY", "made-up-1"), ("auggie/ACME_REGION", "made-up-2"), ("auggie/UNDECLARED", "made-up-3"), ("other/ACME_KEY", "made-up-4")]);
        let read = |a: &str| Ok(items.get(a).map(|v| Zeroizing::new(v.clone())));
        let env = env_in(&agent("auggie"), Some(names(&["ACME_KEY", "ACME_REGION"])), read).unwrap();
        assert_eq!(*env, vec![("ACME_KEY".to_string(), "made-up-1".to_string()), ("ACME_REGION".to_string(), "made-up-2".to_string())]);
        // a person's own agent: none, and the keychain is not read
        let none = env_in(&agent(""), Some(names(&["ACME_KEY"])), |_| panic!("read for a hand-added agent")).unwrap();
        assert!(none.is_empty());
    }

    /// A declared name with no value, or a value that may not be kept, refuses the start and names it; a failed read
    /// refuses it with a retry; an entry that is gone or no longer matches refuses it. None of them gives an empty value.
    #[test]
    fn a_missing_value_refuses_the_start() {
        let decl = || Some(names(&["ACME_KEY", "ACME_REGION"]));
        let items = store(&[("auggie/ACME_KEY", "made-up-1")]);
        let err = env_in(&agent("auggie"), decl(), |a| Ok(items.get(a).map(|v| Zeroizing::new(v.clone())))).unwrap_err();
        assert_eq!(err, missing_text("Auggie CLI", "ACME_REGION"));
        assert!(err.contains("ACME_REGION") && !err.contains("made-up"));
        let blank = env_in(&agent("auggie"), decl(), |_| Ok(Some(Zeroizing::new("  ".into())))).unwrap_err();
        assert_eq!(blank, missing_text("Auggie CLI", "ACME_KEY"));
        assert_eq!(env_in(&agent("auggie"), decl(), |_| Err(())).unwrap_err(), unread_text("Auggie CLI"));
        assert_eq!(env_in(&agent("auggie"), None, |_| panic!("read for a changed entry")).unwrap_err(), changed_text("Auggie CLI"));
        assert_eq!(env_in(&agent("../x"), decl(), |_| panic!("read for a bad id")).unwrap_err(), changed_text("Auggie CLI"));
        assert_eq!(env_in(&agent("auggie"), Some(names(&["PATH"])), |_| panic!("read for PATH")).unwrap_err(), changed_text("Auggie CLI"));
    }

    /// The values never reach the agent's saved entry: what is written to `custom-agents.json` holds the registry's id
    /// and no variable.
    #[test]
    fn the_saved_entry_holds_no_value() {
        let text = serde_json::to_string(&agent("auggie")).unwrap();
        assert!(text.contains("\"registry\":\"auggie\"") && !text.contains("made-up"));
        // and a hand-added one writes no registry field at all, as before
        assert!(!serde_json::to_string(&agent("")).unwrap().contains("registry"));
    }
}
