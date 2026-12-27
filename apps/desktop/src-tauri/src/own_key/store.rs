//! Per-connection metadata store (`~/.manut/ai-connections.json`, item 394).
//!
//! A connection is the unit (`{id, provider, label, freeTier, addedAt, limit, tryout}`), never a provider. The file
//! never holds a key: keys live strictly in the OS keychain under service `xyz.manut.desktop.ai`, account = connection
//! id, sealed with the provider id (`manut-key:v1:<provider>:<raw_key>`) so tampering with `ai-connections.json` cannot
//! redirect a key to another company (S2). Legacy `openai` and `anthropic` raw keychain items stay valid only when the
//! connection id equals that legacy provider id, and upgrade automatically on read using presence checks only.

use super::catalog::{Catalog, ModelLevel};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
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
/// Prefix sealing each written keychain item to its exact provider id (S2).
const KEY_SEAL_PREFIX: &str = "manut-key:v1:";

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

/// Result of one individual check in the 5-check try-out smoke test (item 398).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TryoutCheckResult {
    pub id: String,
    pub passed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TryoutSummary {
    /// `"ready"`, `"draft_only"`, or `"not_ready"`.
    pub status: String,
    pub checked_at: String,
    #[serde(default)]
    pub checks: Vec<TryoutCheckResult>,
    #[serde(default)]
    pub total_output_tokens: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

/// Per-company data-handling consent accepted by the person before first use (S9, item 396).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompanyConsent {
    pub provider: String,
    pub accepted_at: String,
    pub note_id: String,
    pub words: String,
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
    /// True when the key was saved offline and has not yet passed a live provider check (item 396).
    #[serde(default)]
    pub untested: bool,
    /// Selected model id for local connections (Ollama / LM Studio) or level overrides (item 397).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Chosen tier level (`save_money`, `recommended`, `strongest`) for cloud connections (item 398).
    #[serde(default)]
    pub level: ModelLevel,
    /// Discovered context window in tokens for local models, used to set `num_ctx` and refuse oversized prompts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_tokens: Option<u64>,
    /// True when an Ollama model runs in Ollama's cloud (`remote_host`/`remote_model`) rather than on this computer.
    #[serde(default)]
    pub cloud_backed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectionsFile {
    pub version: u32,
    pub connections: Vec<ConnectionRecord>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub consents: Vec<CompanyConsent>,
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
    pub untested: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub level: ModelLevel,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_tokens: Option<u64>,
    pub cloud_backed: bool,
    pub kept: bool,
}

/// Keychain abstraction so tests exercise upgrade, save, remove, rollback and failure paths without touching the real
/// macOS keychain or triggering a keychain password dialog.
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

/// Seals `raw_key` to `provider` inside a `Zeroizing<String>` before writing to the keychain so a tampered
/// `ai-connections.json` can never redirect a saved key to a different company (S2).
pub fn seal_key(provider: &str, raw_key: &str) -> Zeroizing<String> {
    let mut out = Zeroizing::new(String::with_capacity(KEY_SEAL_PREFIX.len() + provider.len() + 1 + raw_key.len()));
    out.push_str(KEY_SEAL_PREFIX);
    out.push_str(provider);
    out.push(':');
    out.push_str(raw_key);
    out
}

/// Verifies a keychain item against the connection's `id` and `provider`, returning the unwrapped raw key in a
/// `Zeroizing<String>`. Sealed items (`manut-key:v1:<provider>:<key>`) must match `conn.provider` exactly. Legacy raw
/// items written before item 394 are accepted ONLY for `conn.id == conn.provider` when that id is `"openai"` or
/// `"anthropic"`, so a legacy key can never be re-bound to another provider via `ai-connections.json`.
pub fn unseal_key(conn_id: &str, expected_provider: &str, stored: Zeroizing<String>) -> Result<Zeroizing<String>, String> {
    if let Some(rest) = stored.strip_prefix(KEY_SEAL_PREFIX) {
        let Some((bound_provider, raw_key)) = rest.split_once(':') else {
            return Err("refused".into());
        };
        if bound_provider != expected_provider || raw_key.is_empty() {
            return Err("provider_mismatch".into());
        }
        let mut out = Zeroizing::new(String::with_capacity(raw_key.len()));
        out.push_str(raw_key);
        return Ok(out);
    }
    // Legacy unsealed keychain item: valid only for the two legacy provider accounts under their own provider.
    if conn_id == expected_provider && matches!(conn_id, "openai" | "anthropic") {
        return Ok(stored);
    }
    Err("provider_mismatch".into())
}

/// Validates a connection id: ASCII lowercase letter first, then lowercase letters, digits, `-` and `_`, 1 to 64 bytes.
/// Safe as a keychain account name and never collides with path traversal or `api_link`'s items.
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

/// Reads `~/.manut/ai-connections.json` if it exists, opening with `O_NOFOLLOW` on Unix to avoid symlink TOCTOU,
/// bounding file size on the opened descriptor, and rejecting duplicate ids, unknown fields or unknown versions.
pub fn read_store(home: &Path) -> Result<Option<ConnectionsFile>, String> {
    let dir = home.join(".manut");
    let path = store_path(home);
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("store path refused".into());
        }
    }
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    let f = match opts.open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) if e.raw_os_error() == Some(libc::ELOOP) => return Err("store path refused".into()),
        Err(_) => return Err("store read failed".into()),
    };
    let meta = f.metadata().map_err(|_| "store read failed".to_string())?;
    if !meta.is_file() {
        return Err("store path refused".into());
    }
    if meta.len() > MAX_STORE_BYTES {
        return Err("store too large".into());
    }
    let mut bytes = Vec::new();
    f.take(MAX_STORE_BYTES + 1).read_to_end(&mut bytes).map_err(|_| "store read failed".to_string())?;
    if (bytes.len() as u64) > MAX_STORE_BYTES {
        return Err("store too large".into());
    }
    let file: ConnectionsFile = serde_json::from_slice(&bytes).map_err(|_| "store_corrupt".to_string())?;
    if file.version != STORE_VERSION {
        return Err("store_version".into());
    }
    if file.connections.len() > MAX_CONNECTIONS {
        return Err("store_invalid".into());
    }
    let mut seen = HashSet::with_capacity(file.connections.len());
    for conn in &file.connections {
        if !valid_connection_id(&conn.id) || !seen.insert(conn.id.as_str()) {
            return Err("store_invalid".into());
        }
    }
    Ok(Some(file))
}

/// Writes `~/.manut/ai-connections.json` atomically with mode 0600, refusing symlinks on the folder or target file,
/// tightening directory permissions and syncing both the temp file and its parent folder.
pub fn write_store(home: &Path, file: &ConnectionsFile) -> Result<(), String> {
    if file.version != STORE_VERSION || file.connections.len() > MAX_CONNECTIONS {
        return Err("store_invalid".into());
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
    // Sync the parent directory so the atomic rename survives a sudden power loss.
    if let Ok(d) = File::open(&dir) {
        let _ = d.sync_all();
    }
    Ok(())
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    match fs::symlink_metadata(dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("store path refused".into());
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = meta.permissions().mode() & 0o777;
                if mode & 0o077 != 0 {
                    let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
                }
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

/// Loads connections and discovers any legacy `openai`/`anthropic` keychain items not yet recorded in
/// `ai-connections.json` (using presence checks only, never decrypting passwords).
pub fn load_or_upgrade(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<ConnectionsFile, String> {
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    load_or_upgrade_locked(home, catalog, keys)
}

fn load_or_upgrade_locked(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<ConnectionsFile, String> {
    let existing = read_store(home)?;
    let mut file = existing.unwrap_or_else(|| ConnectionsFile {
        version: STORE_VERSION,
        connections: Vec::new(),
        consents: Vec::new(),
    });
    let mut added = false;
    let now = now_iso_utc();
    for legacy_id in ["openai", "anthropic"] {
        if file.connections.iter().any(|c| c.id == legacy_id) {
            continue;
        }
        let Some(spec) = catalog.provider(legacy_id) else { continue };
        if keys.kept(legacy_id)? {
            if file.connections.len() < MAX_CONNECTIONS {
                file.connections.push(ConnectionRecord {
                    id: legacy_id.to_owned(),
                    provider: spec.id.clone(),
                    label: spec.name.clone(),
                    free_tier: false,
                    added_at: now.clone(),
                    limit: LimitConfig::default(),
                    tryout: None,
                    untested: false,
                    model: None,
                    level: ModelLevel::Recommended,
                    context_tokens: None,
                    cloud_backed: false,
                });
                added = true;
            }
        }
    }
    if added {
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
            untested: conn.untested,
            model: conn.model,
            level: conn.level,
            context_tokens: conn.context_tokens,
            cloud_backed: conn.cloud_backed,
            kept,
        });
    }
    Ok(out)
}

/// Inserts or updates a connection record and writes its provider-sealed key to the keychain under account = `id`.
/// When updating an existing connection without explicit overrides, preserves its existing `label`, `free_tier`,
/// `limit`, `tryout` and `added_at` so replacing a key never wipes custom limits or settings.
/// If writing `ai-connections.json` fails after writing the keychain item, rolls back the keychain item to its exact
/// prior state (restoring the previous sealed key for existing connections, or clearing for new connections).
#[allow(clippy::too_many_arguments)]
pub fn upsert_connection(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id: &str,
    provider_id: &str,
    label: Option<&str>,
    free_tier: Option<bool>,
    limit: Option<LimitConfig>,
    key: Option<&str>,
) -> Result<(), String> {
    upsert_connection_with_untested(home, catalog, keys, id, provider_id, label, free_tier, limit, None, key)
}

/// Inserts or updates a connection record and its `untested` flag atomically in one `ai-connections.json` write,
/// rolling back the keychain item on write failure.
#[allow(clippy::too_many_arguments)]
pub fn upsert_connection_with_untested(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id: &str,
    provider_id: &str,
    label: Option<&str>,
    free_tier: Option<bool>,
    limit: Option<LimitConfig>,
    untested: Option<bool>,
    key: Option<&str>,
) -> Result<(), String> {
    let spec = catalog.provider(provider_id).ok_or_else(|| "refused".to_string())?;
    if !valid_connection_id(id) {
        return Err("connection".into());
    }
    if spec.auth.kind != "none" {
        let k = key.ok_or_else(|| "refused".to_string())?;
        catalog.checked_key(provider_id, k).map_err(|_| "refused".to_string())?;
    }

    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let existed_idx = file.connections.iter().position(|c| c.id == id);
    if existed_idx.is_none() && file.connections.len() >= MAX_CONNECTIONS {
        return Err("too many connections".into());
    }
    // Never allow silently re-binding an existing connection id to a different provider without removing it first.
    if let Some(idx) = existed_idx {
        if file.connections[idx].provider != spec.id {
            return Err("provider_mismatch".into());
        }
    }

    let prev_secret: Option<Zeroizing<String>> = if spec.auth.kind != "none" && existed_idx.is_some() {
        keys.read(id)?
    } else {
        None
    };

    if spec.auth.kind != "none" {
        if let Some(k) = key {
            let sealed = seal_key(&spec.id, k);
            keys.write(id, &sealed)?;
        }
    }

    match existed_idx {
        Some(idx) => {
            let cur = &mut file.connections[idx];
            if let Some(l) = label.filter(|s| !s.trim().is_empty()) {
                cur.label = l.to_owned();
            }
            if let Some(ft) = free_tier {
                cur.free_tier = ft;
            }
            if let Some(lim) = limit {
                cur.limit = lim;
            }
            if let Some(u) = untested {
                cur.untested = u;
            }
        }
        None => file.connections.push(ConnectionRecord {
            id: id.to_owned(),
            provider: spec.id.clone(),
            label: label.filter(|s| !s.trim().is_empty()).unwrap_or(&spec.name).to_owned(),
            free_tier: free_tier.unwrap_or(false),
            added_at: now_iso_utc(),
            limit: limit.unwrap_or_default(),
            tryout: None,
            untested: untested.unwrap_or(false),
            model: None,
            level: ModelLevel::Recommended,
            context_tokens: None,
            cloud_backed: false,
        }),
    }

    if let Err(e) = write_store(home, &file) {
        if spec.auth.kind != "none" {
            match prev_secret {
                Some(prev) => {
                    let _ = keys.write(id, &prev);
                }
                None => {
                    let _ = keys.clear(id);
                }
            }
        }
        return Err(e);
    }
    Ok(())
}

/// Removes connection `id` (or all connections for provider `id` when no exact connection id matches) from both
/// `ai-connections.json` and the keychain.
pub fn remove_connection(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, id_or_provider: &str) -> Result<(), String> {
    if !valid_connection_id(id_or_provider) {
        return Err("connection".into());
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let exact = file.connections.iter().any(|c| c.id == id_or_provider);
    if exact {
        let is_keyless = file
            .connections
            .iter()
            .find(|c| c.id == id_or_provider)
            .and_then(|c| catalog.provider(&c.provider))
            .is_some_and(|p| p.auth.kind == "none");
        if !is_keyless {
            keys.clear(id_or_provider)?;
        }
        file.connections.retain(|c| c.id != id_or_provider);
        write_store(home, &file)?;
        return Ok(());
    }
    let matching_ids: Vec<(String, bool)> = file
        .connections
        .iter()
        .filter(|c| c.provider == id_or_provider)
        .map(|c| {
            let keyless = catalog.provider(&c.provider).is_some_and(|p| p.auth.kind == "none");
            (c.id.clone(), keyless)
        })
        .collect();
    if !matching_ids.is_empty() {
        for (cid, keyless) in &matching_ids {
            if !keyless {
                keys.clear(cid)?;
            }
        }
        file.connections.retain(|c| c.provider != id_or_provider);
        write_store(home, &file)?;
        return Ok(());
    }
    let Some(spec) = catalog.provider(id_or_provider) else {
        return Err("provider".into());
    };
    if spec.auth.kind != "none" {
        keys.clear(id_or_provider)?;
    }
    Ok(())
}

/// Inserts or updates a keyless local model connection (`ollama` or `lmstudio`) without touching the OS keychain.
#[allow(clippy::too_many_arguments)]
pub fn upsert_local_connection(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id: &str,
    provider_id: &str,
    label: &str,
    model_id: &str,
    context_tokens: Option<u64>,
    cloud_backed: bool,
    limit: LimitConfig,
) -> Result<(), String> {
    let spec = catalog.provider(provider_id).ok_or_else(|| "refused".to_string())?;
    if !spec.local || spec.auth.kind != "none" || !valid_connection_id(id) {
        return Err("refused".into());
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let existed_idx = file.connections.iter().position(|c| c.id == id);
    if existed_idx.is_none() && file.connections.len() >= MAX_CONNECTIONS {
        return Err("too many connections".into());
    }
    match existed_idx {
        Some(idx) => {
            if file.connections[idx].provider != spec.id {
                return Err("provider_mismatch".into());
            }
            let cur = &mut file.connections[idx];
            cur.label = label.to_owned();
            cur.model = Some(model_id.to_owned());
            cur.context_tokens = context_tokens;
            cur.cloud_backed = cloud_backed;
            cur.limit = limit;
            cur.untested = false;
        }
        None => file.connections.push(ConnectionRecord {
            id: id.to_owned(),
            provider: spec.id.clone(),
            label: label.to_owned(),
            free_tier: false,
            added_at: now_iso_utc(),
            limit,
            tryout: None,
            untested: false,
            model: Some(model_id.to_owned()),
            level: ModelLevel::Recommended,
            context_tokens,
            cloud_backed,
        }),
    }
    write_store(home, &file)
}

/// Finds a connection by exact id, or falls back to the first connection for that provider whose key is actually kept
/// in the keychain (so `status` and `chat`/`test` always agree).
pub fn find_connection(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
) -> Result<Option<ConnectionRecord>, String> {
    let file = load_or_upgrade(home, catalog, keys)?;
    if let Some(exact) = file.connections.iter().find(|c| c.id == id_or_provider) {
        return Ok(Some(exact.clone()));
    }
    for conn in file.connections.iter().filter(|c| c.provider == id_or_provider) {
        let has = match catalog.provider(&conn.provider) {
            Some(p) if p.auth.kind == "none" => true,
            _ => keys.kept(&conn.id)?,
        };
        if has {
            return Ok(Some(conn.clone()));
        }
    }
    Ok(None)
}

/// Updates the `LimitConfig` on an existing connection in `~/.manut/ai-connections.json` without touching its key.
pub fn update_connection_limit(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    limit: LimitConfig,
) -> Result<(), String> {
    super::limits::validate_limit_config(&limit).map_err(String::from)?;
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let idx = file
        .connections
        .iter()
        .position(|c| c.id == id_or_provider)
        .or_else(|| file.connections.iter().position(|c| c.provider == id_or_provider))
        .ok_or_else(|| "none".to_string())?;
    file.connections[idx].limit = limit;
    write_store(home, &file)
}

/// Updates the tier level (`save_money`, `recommended`, `strongest`) on an existing connection (item 398).
pub fn update_connection_level(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    level: ModelLevel,
) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let idx = file
        .connections
        .iter()
        .position(|c| c.id == id_or_provider)
        .or_else(|| file.connections.iter().position(|c| c.provider == id_or_provider))
        .ok_or_else(|| "none".to_string())?;
    file.connections[idx].level = level;
    write_store(home, &file)
}

/// Persists the latest try-out smoke-test summary on an existing connection (item 398).
pub fn update_connection_tryout(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    summary: TryoutSummary,
) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let idx = file
        .connections
        .iter()
        .position(|c| c.id == id_or_provider)
        .or_else(|| file.connections.iter().position(|c| c.provider == id_or_provider))
        .ok_or_else(|| "none".to_string())?;
    file.connections[idx].tryout = Some(summary);
    write_store(home, &file)
}

/// Marks whether a saved connection is still waiting for its first successful network test (offline save, item 396).
pub fn set_connection_untested(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    id_or_provider: &str,
    untested: bool,
) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let Some(idx) = file
        .connections
        .iter()
        .position(|c| c.id == id_or_provider)
        .or_else(|| file.connections.iter().position(|c| c.provider == id_or_provider))
    else {
        return Ok(());
    };
    if file.connections[idx].untested != untested {
        file.connections[idx].untested = untested;
        write_store(home, &file)?;
    }
    Ok(())
}

/// Lists all recorded per-company data-handling consents (S9, item 396).
pub fn list_consents(home: &Path, catalog: &Catalog, keys: &dyn KeyStore) -> Result<Vec<CompanyConsent>, String> {
    Ok(load_or_upgrade(home, catalog, keys)?.consents)
}

/// True when the person has previously consented to sending words to `provider` (S9).
pub fn has_consent(home: &Path, catalog: &Catalog, keys: &dyn KeyStore, provider: &str) -> Result<bool, String> {
    Ok(load_or_upgrade(home, catalog, keys)?.consents.iter().any(|c| c.provider == provider))
}

/// Records per-company data-handling consent with its UTC date and exact words shown (S9, item 396).
pub fn record_consent(
    home: &Path,
    catalog: &Catalog,
    keys: &dyn KeyStore,
    provider: &str,
    note_id: &str,
    words: &str,
) -> Result<CompanyConsent, String> {
    if catalog.provider(provider).is_none() || note_id.trim().is_empty() || words.trim().is_empty() || words.len() > 2048 {
        return Err("refused".into());
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| "lock".to_string())?;
    let mut file = load_or_upgrade_locked(home, catalog, keys)?;
    let entry = CompanyConsent {
        provider: provider.to_owned(),
        accepted_at: now_iso_utc(),
        note_id: note_id.to_owned(),
        words: words.trim().to_owned(),
    };
    if let Some(pos) = file.consents.iter().position(|c| c.provider == provider) {
        file.consents[pos] = entry.clone();
    } else {
        file.consents.push(entry.clone());
    }
    write_store(home, &file)?;
    Ok(entry)
}
