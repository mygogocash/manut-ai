//! Per-connection metadata store (`~/.manut/ai-connections.json`, item 394).
//!
//! A connection is the unit (`{id, provider, label, freeTier, addedAt, limit, tryout}`), never a provider. The file
//! never holds a key (keys live strictly in the OS keychain under service `xyz.manut.desktop.ai`, account = connection
//! id). Written atomically with mode 0600, refusing symlinks. Legacy `openai` and `anthropic` keychain items upgrade
//! automatically on first load so nobody pastes an existing key again.

use super::catalog::Catalog;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use zeroize::Zeroizing;

pub const STORE_VERSION: u32 = 1;
pub const STORE_FILE: &str = "ai-connections.json";
/// Upper bound on stored connections so a corrupt or hostile file cannot exhaust memory.
pub const MAX_CONNECTIONS: usize = 64;
/// Upper bound on the metadata file size in bytes.
pub const MAX_STORE_BYTES: u64 = 256 * 1024;

static WRITE_LOCK: Mutex<()> = Mutex::new(());
static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitMode {
    FollowKey,
    Custom,
    Unlimited,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitConfig {
    pub mode: LimitMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily_satang: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monthly_satang: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily_messages: Option<u32>,
}

impl Default for LimitConfig {
    fn default() -> Self {
        Self {
            mode: LimitMode::FollowKey,
            daily_satang: None,
            monthly_satang: None,
            daily_messages: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TryoutSummary {
    pub status: String,
    pub checked_at: String,
}

/// One saved AI connection record in `~/.manut/ai-connections.json`. Never holds an API key.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectionRecord {
    pub id: String,
    pub provider: String,
    pub label: String,
    #[serde(default)]
    pub free_tier: bool,
    pub added_at: String,
    #[serde(default)]
    pub limit: LimitConfig,
    #[serde(default)]
    pub tryout: Option<TryoutSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectionsFile {
    pub version: u32,
    pub connections: Vec<ConnectionRecord>,
}

/// Connection metadata handed to the page: includes only whether the keychain item is present, never the key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionView {
    pub id: String,
    pub provider: String,
    pub label: String,
    pub free_tier: bool,
    pub added_at: String,
    pub limit: LimitConfig,
    pub tryout: Option<TryoutSummary>,
    pub kept: bool,
}

/// Keychain abstraction so tests exercise upgrade, save, remove and failure paths without touching the real macOS
/// keychain or triggering a keychain password dialog.
pub trait KeyStore {
    fn kept(&self, account: &str) -> Result<bool, String>;
    fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String>;
    fn write(&self, account: &str, value: &str) -> Result<(), String>;
    fn clear(&self, account: &str) -> Result<(), String>;
}

/// The real OS keychain (macOS login keychain under service `xyz.manut.desktop.ai`).
pub struct OsKeyStore;

impl KeyStore for OsKeyStore {
    fn kept(&self, account: &str) -> Result<bool, String> {
        #[cfg(target_os = "macos")]
        {
            let k = crate::api_link::mac::default_keychain()?;
            crate::api_link::mac::kept_in(&k, super::SERVICE, account).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = account;
            Err("unavailable".into())
        }
    }

    fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        #[cfg(target_os = "macos")]
        {
            let k = crate::api_link::mac::default_keychain()?;
            crate::api_link::mac::read_in(&k, super::SERVICE, account).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = account;
            Err("unavailable".into())
        }
    }

    fn write(&self, account: &str, value: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            let k = crate::api_link::mac::default_keychain()?;
            crate::api_link::mac::write_in(&k, super::SERVICE, account, value).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (account, value);
            Err("unavailable".into())
        }
    }

    fn clear(&self, account: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            let k = crate::api_link::mac::default_keychain()?;
            crate::api_link::mac::clear_in(&k, super::SERVICE, account).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = account;
            Err("unavailable".into())
        }
    }
}

/// Validates a connection id: ASCII lowercase letters, digits, `-` and `_`, 1 to 64 bytes, starting with a letter or
/// digit. Safe as a keychain account name and never collides with path traversal or `api_link`'s items.
pub fn valid_connection_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.as_bytes()[0].is_ascii_lowercase()
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

pub fn store_path(home: &Path) -> PathBuf {
    home.join(".manut").join(STORE_FILE)
}

/// ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:MM:SSZ`) from wall-clock seconds, with no external crate.
pub fn now_iso_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format_utc_secs(secs)
}

pub fn format_utc_secs(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let h = rem / 3600;
    let m = (rem % 3600) / 60;
    let s = rem % 60;
    // Howard Hinnant's civil-from-days algorithm (exact proleptic Gregorian calendar).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if mo <= 2 { y + 1 } else { y };
    format!("{yr:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

/// Reads `~/.manut/ai-connections.json` if it exists, refusing symlinks, oversize files or unknown versions.
pub fn read_store(home: &Path) -> Result<Option<ConnectionsFile>, String> {
    let dir = home.join(".manut");
    let path = store_path(home);
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("store path refused".into());
        }
    }
    let meta = match fs::symlink_metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("store read failed".into()),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("store path refused".into());
    }
    if meta.len() > MAX_STORE_BYTES {
        return Err("store too large".into());
    }
    let bytes = fs::read(&path).map_err(|_| "store read failed".to_string())?;
    let file: ConnectionsFile = serde_json::from_slice(&bytes).map_err(|_| "store corrupt".to_string())?;
    if file.version != STORE_VERSION || file.connections.len() > MAX_CONNECTIONS {
        return Err("store invalid".into());
    }
    for conn in &file.connections {
        if !valid_connection_id(&conn.id) {
            return Err("store invalid".into());
        }
    }
    Ok(Some(file))
}

/// Writes `~/.manut/ai-connections.json` atomically with mode 0600, refusing symlinks on the folder or target file.
pub fn write_store(home: &Path, file: &ConnectionsFile) -> Result<(), String> {
    if file.version != STORE_VERSION || file.connections.len() > MAX_CONNECTIONS {
        return Err("store invalid".into());
    }
    let dir = home.join(".manut");
    ensure_private_dir(&dir)?;
    let target = store_path(home);
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err("store path refused".into());
        }
    }
    let json = serde_json::to_vec_pretty(file).map_err(|_| "store serialize failed".to_string())?;
    if (json.len() as u64) > MAX_STORE_BYTES {
        return Err("store too large".into());
    }

    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(".{STORE_FILE}.{}.{seq}.tmp", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut f = opts.open(&tmp).map_err(|_| "store write failed".to_string())?;
    let write_res = f.write_all(&json).and_then(|()| f.write_all(b"\n")).and_then(|()| f.sync_all());
    drop(f);
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("store write failed".into());
    }
    if fs::rename(&tmp, &target).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("store write failed".into());
    }
    Ok(())
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    match fs::symlink_metadata(dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("store path refused".into());
            }
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let mut builder = fs::DirBuilder::new();
            builder.recursive(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder.create(dir).map_err(|_| "store dir failed".to_string())
        }
        Err(_) => Err("store dir failed".into()),
    }
}

/// Loads connections, upgrading legacy `openai` and `anthropic` keychain items into `ai-connections.json` on first
/// run so an existing person never has to paste their keys again. Opening a chat never reads password data: upgrade
/// uses `kept` (presence check) only.
pub fn load_or_upgrade(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<ConnectionsFile, String> {
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    load_or_upgrade_locked(home, catalog, keys)
}

fn load_or_upgrade_locked(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<ConnectionsFile, String> {
    if let Some(existing) = read_store(home)? {
        return Ok(existing);
    }
    let mut connections = Vec::new();
    let now = now_iso_utc();
    for legacy_id in ["openai", "anthropic"] {
        let Some(spec) = catalog.provider(legacy_id) else { continue };
        if keys.kept(legacy_id)? {
            connections.push(ConnectionRecord {
                id: legacy_id.to_owned(),
                provider: spec.id.clone(),
                label: spec.name.clone(),
                free_tier: false,
                added_at: now.clone(),
                limit: LimitConfig::default(),
                tryout: None,
            });
        }
    }
    let file = ConnectionsFile { version: STORE_VERSION, connections };
    if !file.connections.is_empty() {
        write_store(home, &file)?;
    }
    Ok(file)
}

/// Lists all connections alongside whether their keychain item is present (never returning any key).
pub fn list_views(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<Vec<ConnectionView>, String> {
    let file = load_or_upgrade(home, catalog, keys)?;
    let mut out = Vec::with_capacity(file.connections.len());
    for conn in file.connections {
        let kept = match catalog.provider(&conn.provider) {
            Some(p) if p.auth.kind == "none" => true,
            _ => keys.kept(&conn.id)?,
        };
        out.push(ConnectionView {
            id: conn.id,
            provider: conn.provider,
            label: conn.label,
            free_tier: conn.free_tier,
            added_at: conn.added_at,
            limit: conn.limit,
            tryout: conn.tryout,
            kept,
        });
    }
    Ok(out)
}

/// Inserts or updates a connection record and writes its key to the keychain under account = `record.id`.
/// If saving the metadata file fails after writing the keychain item, the new keychain item is removed so no orphan
/// secret stays behind.
pub fn upsert_connection(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    record: ConnectionRecord,
    key: Option<&str>,
) -> Result<(), String> {
    let spec = catalog.provider(&record.provider).ok_or_else(|| "provider".to_string())?;
    if !valid_connection_id(&record.id) {
        return Err("connection".into());
    }
    if spec.auth.kind != "none" {
        let k = key.ok_or_else(|| "refused".to_string())?;
        catalog.checked_key(&record.provider, k).map_err(|_| "refused".to_string())?;
    }

    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let existed_idx = file.connections.iter().position(|c| c.id == record.id);
    if existed_idx.is_none() && file.connections.len() >= MAX_CONNECTIONS {
        return Err("too many connections".into());
    }

    if spec.auth.kind != "none" {
        if let Some(k) = key {
            keys.write(&record.id, k)?;
        }
    }

    let id_for_rollback = record.id.clone();
    match existed_idx {
        Some(idx) => {
            let prev_added = file.connections[idx].added_at.clone();
            let mut updated = record;
            updated.added_at = prev_added;
            file.connections[idx] = updated;
        }
        None => file.connections.push(record),
    }

    if let Err(e) = write_store(home, &file) {
        if existed_idx.is_none() && spec.auth.kind != "none" {
            let _ = keys.clear(&id_for_rollback);
        }
        return Err(e);
    }
    Ok(())
}

/// Removes connection `id` from `ai-connections.json` and clears its keychain item.
pub fn remove_connection(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id: &str) -> Result<(), String> {
    if !valid_connection_id(id) {
        return Err("connection".into());
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let had_record = file.connections.iter().any(|c| c.id == id);
    if !had_record && catalog.provider(id).is_none() {
        return Err("provider".into());
    }
    keys.clear(id)?;
    if had_record {
        file.connections.retain(|c| c.id != id);
        write_store(home, &file)?;
    }
    Ok(())
}

/// Finds a connection by id, or falls back to an existing connection for that provider id (matching legacy `openai`
/// and `anthropic` callers).
pub fn find_connection(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id_or_provider: &str) -> Result<Option<ConnectionRecord>, String> {
    let file = load_or_upgrade(home, catalog, keys)?;
    if let Some(exact) = file.connections.iter().find(|c| c.id == id_or_provider) {
        return Ok(Some(exact.clone()));
    }
    Ok(file.connections.iter().find(|c| c.provider == id_or_provider).cloned())
}
