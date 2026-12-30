//! Local-only owner storage for reconciled seller payout files and product costs (item 405, S3).
//!
//! Storage layout mirrors `disputes.rs` under `~/.manut/seller/<workspace>/payouts/state.json`:
//! - Workspace directory names use the exact same `workspace_dir_name` encoding as `disputes.rs`
//!   so plain `[A-Za-z0-9_-]` workspaces stay readable while names with `:` or `.` (such as
//!   `pilot:shop-a`) map cleanly to `ws-<sha256-32-hex>`.
//! - Directories are created/tightened to `0700`, files are written atomically to a `0600` temp
//!   file and renamed over `state.json`, symlinks anywhere along the path are refused fail-closed,
//!   and `version: 1` is required on load so damaged or incompatible files are never overwritten.
//! - Keeps at most `RETENTION_MONTHS` (13) calendar months of files/orders, pruned on save.
//! - Main-window-only (`crate::main_window_only`) and owner-only via the process-wide fail-closed
//!   `SellerRoleGate` (synchronized from the session with monotonic `seq`, cleared on sign-out).
//! - Deliberately carries NO buyer PII fields (`deny_unknown_fields` everywhere).
//! - Delete removes `state.json`, any stale temp files, and the `payouts/` directory cleanly.

use crate::seller_files::{Marketplace, ParsedOrderLine, ParsedPaidOrder};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Current schema version written to `state.json`.
pub const STORE_VERSION: u32 = 1;
/// Number of months kept locally on this computer (one shared constant).
pub const RETENTION_MONTHS: u32 = 13;
/// Maximum byte size accepted for a single workspace `state.json` (32 MiB).
pub const MAX_STORE_BYTES: u64 = 32 * 1024 * 1024;
/// Maximum UTF-8 byte length of a workspace identifier.
pub const MAX_WORKSPACE_LEN: usize = 128;
/// Maximum tracked workspace roles retained in the in-shell role gate.
pub const MAX_TRACKED_WORKSPACES: usize = 256;
/// Maximum imported income or order files retained in one workspace state.
pub const MAX_STORED_FILES: usize = 64;
/// Maximum SKU cost entries retained in one workspace state.
pub const MAX_COST_ENTRIES: usize = 10_000;

/// One workspace's role synchronized from the session into the shell gate.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SellerWorkspaceRoleEntry {
    pub workspace: String,
    pub role: String,
}

/// Request to synchronize known workspace roles (or clear them on sign-out).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SellerSyncRolesRequest {
    #[serde(default)]
    pub entries: Vec<SellerWorkspaceRoleEntry>,
    #[serde(default)]
    pub clear: bool,
    pub seq: u64,
}

/// Fail-closed in-shell workspace role gate. Any workspace not explicitly synced as `"owner"`
/// (including helper sessions and unknown workspaces after sign-out) is refused with `"owner_only"`.
#[derive(Default)]
pub struct SellerRoleGate {
    inner: Mutex<RoleGateInner>,
}

#[derive(Default)]
struct RoleGateInner {
    last_seq: u64,
    roles: HashMap<String, String>,
}

impl SellerRoleGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn sync(&self, req: SellerSyncRolesRequest) -> Result<(), &'static str> {
        if req.entries.len() > MAX_TRACKED_WORKSPACES {
            return Err("bad_input");
        }
        let mut validated: Vec<(String, String)> = Vec::with_capacity(req.entries.len());
        for entry in req.entries {
            let ws = validate_workspace(&entry.workspace)?;
            if entry.role != "owner" && entry.role != "helper" {
                return Err("bad_input");
            }
            validated.push((ws, entry.role));
        }

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if req.seq < guard.last_seq {
            return Ok(());
        }
        guard.last_seq = req.seq;
        if req.clear {
            guard.roles.clear();
        }
        for (ws, role) in validated {
            if guard.roles.len() >= MAX_TRACKED_WORKSPACES && !guard.roles.contains_key(&ws) {
                continue;
            }
            guard.roles.insert(ws, role);
        }
        Ok(())
    }

    pub fn check_owner(&self, workspace: &str, claimed_role: &str) -> Result<(), &'static str> {
        if claimed_role != "owner" {
            return Err("owner_only");
        }
        let ws = validate_workspace(workspace)?;
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.roles.get(&ws).map(String::as_str) != Some("owner") {
            return Err("owner_only");
        }
        Ok(())
    }
}

pub(crate) fn global_seller_role_gate() -> &'static SellerRoleGate {
    static GATE: OnceLock<SellerRoleGate> = OnceLock::new();
    GATE.get_or_init(SellerRoleGate::new)
}

pub(crate) fn io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StoredIncomeFile {
    pub file_id: String,
    pub file_name: String,
    pub imported_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub statement_at: Option<i64>,
    pub map_id: String,
    pub marketplace: Marketplace,
    pub checked: bool,
    pub source: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub present_columns: Vec<String>,
    #[serde(default)]
    pub unmapped_headers: Vec<String>,
    pub has_explicit_payout_total: bool,
    pub orders: Vec<ParsedPaidOrder>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StoredOrderFile {
    pub file_id: String,
    pub file_name: String,
    pub imported_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exported_at: Option<i64>,
    pub map_id: String,
    pub marketplace: Marketplace,
    pub checked: bool,
    pub source: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub present_columns: Vec<String>,
    #[serde(default)]
    pub unmapped_headers: Vec<String>,
    pub lines: Vec<ParsedOrderLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StoredProductCost {
    pub product_cost_satang: Option<i64>,
    pub packing_cost_satang: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SellerPayoutStoreState {
    pub version: u32,
    pub retention_months: u32,
    pub updated_at_ms: i64,
    pub income_files: Vec<StoredIncomeFile>,
    pub order_files: Vec<StoredOrderFile>,
    pub costs: HashMap<String, StoredProductCost>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parcel_sent_days: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parcel_unpaid_days: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoadPayoutRequest {
    pub workspace: String,
    pub role: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavePayoutRequest {
    pub workspace: String,
    pub role: String,
    pub income_files: Vec<StoredIncomeFile>,
    pub order_files: Vec<StoredOrderFile>,
    pub costs: HashMap<String, StoredProductCost>,
    #[serde(default)]
    pub parcel_sent_days: Option<u32>,
    #[serde(default)]
    pub parcel_unpaid_days: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeletePayoutRequest {
    pub workspace: String,
    pub role: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum LoadPayoutOutcome {
    Empty {
        #[serde(rename = "retentionMonths")]
        retention_months: u32,
    },
    Loaded {
        state: SellerPayoutStoreState,
    },
    Damaged {
        code: String,
    },
}

/// Validate a workspace identifier and refuse any path-like value (matches `disputes.rs`).
pub fn validate_workspace(raw: &str) -> Result<String, &'static str> {
    if raw.is_empty() || raw.len() > MAX_WORKSPACE_LEN || raw.trim() != raw {
        return Err("bad_workspace");
    }
    if raw.starts_with('.')
        || raw.contains("..")
        || raw.contains('/')
        || raw.contains('\\')
        || raw.contains('\0')
        || raw.contains('~')
        || raw.chars().any(char::is_control)
    {
        return Err("bad_workspace");
    }
    Ok(raw.to_string())
}

/// Encode workspace directory name under `~/.manut/seller/<workspace>/` identically to `disputes.rs`.
pub fn workspace_dir_name(raw: &str) -> Result<String, &'static str> {
    let ws = validate_workspace(raw)?;
    let direct = ws.len() <= 64
        && !ws.starts_with("ws-")
        && ws
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'));
    if direct {
        return Ok(ws);
    }
    let digest = Sha256::digest(ws.as_bytes());
    let mut hex = String::with_capacity(35);
    hex.push_str("ws-");
    for b in &digest[..16] {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

fn payouts_dir(home: &Path, workspace: &str) -> Result<PathBuf, &'static str> {
    let ws_dir = workspace_dir_name(workspace)?;
    Ok(home.join(".manut").join("seller").join(ws_dir).join("payouts"))
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

/// Compute the retention cutoff `RETENTION_MONTHS` (13) months before `now_ms`.
/// Uses 31 days per month as a conservative upper bound? No: compute exact civil calendar
/// subtraction (13 months ago on the same UTC calendar day) so 13 months is exact.
pub fn retention_cutoff_ms(now_ms: i64, months: u32) -> i64 {
    let secs = now_ms.div_euclid(1_000);
    let days = secs.div_euclid(86_400);
    let rem_secs = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let total_months = year * 12 + (month as i64 - 1) - i64::from(months);
    let target_year = total_months.div_euclid(12);
    let target_month = (total_months.rem_euclid(12) + 1) as u32;
    let max_day = days_in_month(target_year, target_month);
    let target_day = day.min(max_day);
    let target_days = days_from_civil(target_year, target_month, target_day);
    (target_days * 86_400 + rem_secs) * 1_000
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u32, d as u32)
}

fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = month as i64;
    let d = day as i64;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn days_in_month(year: i64, month: u32) -> u32 {
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if leap { 29 } else { 28 },
        _ => 30,
    }
}

#[cfg(unix)]
fn my_uid() -> u32 {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() }
}

fn check_no_symlink_chain(home: &Path, target: &Path) -> Result<(), &'static str> {
    let rel = target.strip_prefix(home).map_err(|_| "bad_path")?;
    let mut cur = home.to_path_buf();
    for comp in rel.components() {
        cur.push(comp);
        match fs::symlink_metadata(&cur) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("symlink_refused");
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if meta.uid() != my_uid() {
                        return Err("wrong_owner");
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(_) => return Err("io_failed"),
        }
    }
    Ok(())
}

fn ensure_private_dir_0700(home: &Path, dir: &Path) -> Result<(), &'static str> {
    check_no_symlink_chain(home, dir)?;
    let rel = dir.strip_prefix(home).map_err(|_| "bad_path")?;
    let mut cur = home.to_path_buf();
    for comp in rel.components() {
        cur.push(comp);
        if !cur.exists() {
            fs::create_dir(&cur).map_err(|_| "io_failed")?;
        }
        let meta = fs::symlink_metadata(&cur).map_err(|_| "io_failed")?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("symlink_refused");
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            if meta.uid() != my_uid() {
                return Err("wrong_owner");
            }
            fs::set_permissions(&cur, fs::Permissions::from_mode(0o700)).map_err(|_| "io_failed")?;
        }
    }
    Ok(())
}

fn sanitize_basename_str(raw: &str) -> String {
    let clean: String = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("file")
        .chars()
        .filter(|c| !c.is_control())
        .take(180)
        .collect();
    if clean.trim().is_empty() {
        "file".to_string()
    } else {
        clean
    }
}

#[derive(Deserialize)]
struct VersionHeader {
    version: u32,
}

fn parse_state_checked(raw: &[u8]) -> Result<SellerPayoutStoreState, &'static str> {
    if let Ok(hdr) = serde_json::from_slice::<VersionHeader>(raw) {
        if hdr.version != STORE_VERSION {
            return Err("unsupported_version");
        }
    }
    let state: SellerPayoutStoreState = serde_json::from_slice(raw).map_err(|_| "corrupt_json")?;
    if state.version != STORE_VERSION {
        return Err("unsupported_version");
    }
    Ok(state)
}

fn prune_for_retention(
    mut income_files: Vec<StoredIncomeFile>,
    mut order_files: Vec<StoredOrderFile>,
    now_ms: i64,
) -> (Vec<StoredIncomeFile>, Vec<StoredOrderFile>) {
    let cutoff = retention_cutoff_ms(now_ms, RETENTION_MONTHS);
    income_files.retain(|f| {
        let ts = f.statement_at.unwrap_or(f.imported_at);
        ts >= cutoff
    });
    for f in &mut income_files {
        f.file_name = sanitize_basename_str(&f.file_name);
        let had_orders = !f.orders.is_empty();
        f.orders.retain(|o| o.paid_at.map_or(true, |t| t >= cutoff));
        if had_orders && f.orders.is_empty() {
            f.imported_at = i64::MIN;
        }
    }
    income_files.retain(|f| f.imported_at != i64::MIN);
    order_files.retain(|f| {
        let ts = f.exported_at.unwrap_or(f.imported_at);
        ts >= cutoff
    });
    for f in &mut order_files {
        f.file_name = sanitize_basename_str(&f.file_name);
    }
    (income_files, order_files)
}

fn write_atomic_0600(dir: &Path, target: &Path, bytes: &[u8]) -> Result<(), &'static str> {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(".state.{}.{seq}.tmp", std::process::id()));

    #[cfg(unix)]
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|_| "io_failed")?
    };
    #[cfg(not(unix))]
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|_| "io_failed")?;

    if file.write_all(bytes).is_err() || file.sync_all().is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    drop(file);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)).is_err() {
            let _ = fs::remove_file(&tmp);
            return Err("io_failed");
        }
    }

    if fs::rename(&tmp, target).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    Ok(())
}

/// Load the kept payout state for one workspace (owner-only, fail-closed), pruning any expired data on load.
pub fn load_with(
    home: &Path,
    gate: &SellerRoleGate,
    req: LoadPayoutRequest,
) -> Result<LoadPayoutOutcome, &'static str> {
    load_with_now(home, gate, req, now_epoch_ms())
}

/// Testable load entrypoint taking an explicit current timestamp for 13-month retention enforcement on restart.
pub fn load_with_now(
    home: &Path,
    gate: &SellerRoleGate,
    req: LoadPayoutRequest,
    now_ms: i64,
) -> Result<LoadPayoutOutcome, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let dir = payouts_dir(home, &req.workspace)?;
    check_no_symlink_chain(home, &dir)?;
    let state_path = dir.join("state.json");
    if !state_path.exists() {
        return Ok(LoadPayoutOutcome::Empty {
            retention_months: RETENTION_MONTHS,
        });
    }
    check_no_symlink_chain(home, &state_path)?;
    let meta = fs::symlink_metadata(&state_path).map_err(|_| "io_failed")?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("symlink_refused");
    }
    if meta.len() > MAX_STORE_BYTES {
        return Ok(LoadPayoutOutcome::Damaged {
            code: "too_large".to_string(),
        });
    }

    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&state_path)
            .map_err(|_| "io_failed")?
    };
    #[cfg(not(unix))]
    let file = fs::File::open(&state_path).map_err(|_| "io_failed")?;

    let mut raw = Vec::new();
    if file.take(MAX_STORE_BYTES + 1).read_to_end(&mut raw).is_err() {
        return Err("io_failed");
    }
    if raw.len() as u64 > MAX_STORE_BYTES {
        return Ok(LoadPayoutOutcome::Damaged {
            code: "too_large".to_string(),
        });
    }

    let mut state = match parse_state_checked(&raw) {
        Ok(s) => s,
        Err(code) => {
            return Ok(LoadPayoutOutcome::Damaged {
                code: code.to_string(),
            });
        }
    };

    let before_income = state.income_files.clone();
    let before_orders = state.order_files.clone();
    let (pruned_income, pruned_orders) = prune_for_retention(state.income_files, state.order_files, now_ms);
    let changed = pruned_income != before_income || pruned_orders != before_orders;
    state.income_files = pruned_income;
    state.order_files = pruned_orders;

    if changed {
        if state.income_files.is_empty()
            && state.order_files.is_empty()
            && state.costs.is_empty()
            && state.parcel_sent_days.is_none()
            && state.parcel_unpaid_days.is_none()
        {
            fs::remove_file(&state_path).map_err(|_| "io_failed")?;
            let _ = fs::remove_dir(&dir);
            return Ok(LoadPayoutOutcome::Empty {
                retention_months: RETENTION_MONTHS,
            });
        }
        state.updated_at_ms = now_ms;
        let bytes = serde_json::to_vec(&state).map_err(|_| "io_failed")?;
        if bytes.len() as u64 > MAX_STORE_BYTES {
            return Err("cap_exceeded");
        }
        write_atomic_0600(&dir, &state_path, &bytes)?;
    }

    Ok(LoadPayoutOutcome::Loaded { state })
}

/// Save one workspace's payout state atomically at mode `0600` after pruning entries older than `RETENTION_MONTHS`.
/// Refuses to overwrite an existing damaged or newer-version `state.json` until explicitly deleted.
pub fn save_with(
    home: &Path,
    gate: &SellerRoleGate,
    req: SavePayoutRequest,
    now_ms: i64,
) -> Result<SellerPayoutStoreState, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    if req.income_files.len() > MAX_STORED_FILES
        || req.order_files.len() > MAX_STORED_FILES
        || req.costs.len() > MAX_COST_ENTRIES
    {
        return Err("cap_exceeded");
    }
    for (sku, cost) in &req.costs {
        if sku.trim().is_empty() || sku.len() > 256 {
            return Err("bad_input");
        }
        if let Some(p) = cost.product_cost_satang {
            if p < 0 {
                return Err("bad_input");
            }
        }
        if let Some(pk) = cost.packing_cost_satang {
            if pk < 0 {
                return Err("bad_input");
            }
        }
    }
    for d in [req.parcel_sent_days, req.parcel_unpaid_days].into_iter().flatten() {
        if !(1..=365).contains(&d) {
            return Err("bad_input");
        }
    }

    let (income_files, order_files) = prune_for_retention(req.income_files, req.order_files, now_ms);

    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let dir = payouts_dir(home, &req.workspace)?;
    ensure_private_dir_0700(home, &dir)?;
    let target = dir.join("state.json");
    check_no_symlink_chain(home, &target)?;

    // Never silently overwrite an existing damaged or newer-version store file; require explicit delete first.
    let mut existing_sent_days: Option<u32> = None;
    let mut existing_unpaid_days: Option<u32> = None;
    if target.exists() {
        let meta = fs::symlink_metadata(&target).map_err(|_| "io_failed")?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err("symlink_refused");
        }
        if meta.len() > MAX_STORE_BYTES {
            return Err("damaged_store");
        }
        #[cfg(unix)]
        let existing_file = {
            use std::os::unix::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&target)
                .map_err(|_| "io_failed")?
        };
        #[cfg(not(unix))]
        let existing_file = fs::File::open(&target).map_err(|_| "io_failed")?;
        let mut existing_raw = Vec::new();
        if existing_file.take(MAX_STORE_BYTES + 1).read_to_end(&mut existing_raw).is_err() {
            return Err("damaged_store");
        }
        if existing_raw.len() as u64 > MAX_STORE_BYTES {
            return Err("damaged_store");
        }
        let existing = parse_state_checked(&existing_raw).map_err(|_| "damaged_store")?;
        existing_sent_days = existing.parcel_sent_days;
        existing_unpaid_days = existing.parcel_unpaid_days;
    }

    let state = SellerPayoutStoreState {
        version: STORE_VERSION,
        retention_months: RETENTION_MONTHS,
        updated_at_ms: now_ms,
        income_files,
        order_files,
        costs: req.costs,
        parcel_sent_days: req.parcel_sent_days.or(existing_sent_days),
        parcel_unpaid_days: req.parcel_unpaid_days.or(existing_unpaid_days),
    };
    let bytes = serde_json::to_vec(&state).map_err(|_| "io_failed")?;
    if bytes.len() as u64 > MAX_STORE_BYTES {
        return Err("cap_exceeded");
    }

    write_atomic_0600(&dir, &target, &bytes)?;
    Ok(state)
}

/// Delete all kept payout data for one workspace, leaving no `state.json`, temp files, or `payouts/` directory behind.
pub fn delete_with(
    home: &Path,
    gate: &SellerRoleGate,
    req: DeletePayoutRequest,
) -> Result<(), &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let dir = payouts_dir(home, &req.workspace)?;
    check_no_symlink_chain(home, &dir)?;
    if !dir.exists() {
        return Ok(());
    }
    let meta = fs::symlink_metadata(&dir).map_err(|_| "io_failed")?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("symlink_refused");
    }
    let entries = fs::read_dir(&dir).map_err(|_| "io_failed")?;
    for entry in entries {
        let entry = entry.map_err(|_| "io_failed")?;
        let p = entry.path();
        let em = fs::symlink_metadata(&p).map_err(|_| "io_failed")?;
        if em.file_type().is_symlink() {
            return Err("symlink_refused");
        }
        if em.is_file() {
            fs::remove_file(&p).map_err(|_| "io_failed")?;
        }
    }
    let _ = fs::remove_dir(&dir);
    Ok(())
}

#[tauri::command]
pub async fn seller_sync_roles(
    webview: tauri::Webview,
    req: SellerSyncRolesRequest,
) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    global_seller_role_gate().sync(req).map_err(String::from)
}

#[tauri::command]
pub async fn seller_payout_load(
    webview: tauri::Webview,
    req: LoadPayoutRequest,
) -> Result<LoadPayoutOutcome, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        load_with(&home, global_seller_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn seller_payout_save(
    webview: tauri::Webview,
    req: SavePayoutRequest,
) -> Result<SellerPayoutStoreState, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        save_with(&home, global_seller_role_gate(), req, now_epoch_ms()).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn seller_payout_delete(
    webview: tauri::Webview,
    req: DeletePayoutRequest,
) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        delete_with(&home, global_seller_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seller_files::{read_picked_path, ReaderCaps, SellerFileKind, SellerReadFileRequest, SellerReadOutcome};

    fn scratch_home(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("manut-seller-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn owner_gate(ws: &str) -> SellerRoleGate {
        let g = SellerRoleGate::new();
        g.sync(SellerSyncRolesRequest {
            entries: vec![SellerWorkspaceRoleEntry {
                workspace: ws.to_string(),
                role: "owner".to_string(),
            }],
            clear: true,
            seq: 1,
        })
        .unwrap();
        g
    }

    #[test]
    fn saves_at_mode_0600_prunes_older_than_13_months_and_delete_leaves_nothing() {
        let home = scratch_home("perm-delete");
        let gate = owner_gate("pilot:shop-a");
        // Dec 27, 2026 UTC -> 13 months cutoff is Nov 27, 2025 UTC.
        let now_ms = days_from_civil(2026, 12, 27) * 86_400_000;
        let old_ms = days_from_civil(2025, 11, 1) * 86_400_000;
        let fresh_ms = days_from_civil(2026, 12, 20) * 86_400_000;

        let saved = save_with(
            &home,
            &gate,
            SavePayoutRequest {
                workspace: "pilot:shop-a".to_string(),
                role: "owner".to_string(),
                income_files: vec![
                    StoredIncomeFile {
                        file_id: "old".to_string(),
                        file_name: "/Users/fake/old.xlsx".to_string(),
                        imported_at: old_ms,
                        statement_at: Some(old_ms),
                        map_id: "shopee-income-v1".to_string(),
                        marketplace: Marketplace::Shopee,
                        checked: false,
                        source: "https://example.invalid".to_string(),
                        present_columns: vec![],
                        unmapped_headers: vec![],
                        has_explicit_payout_total: true,
                        orders: vec![],
                    },
                    StoredIncomeFile {
                        file_id: "fresh".to_string(),
                        file_name: "/Users/fake/dec.xlsx".to_string(),
                        imported_at: fresh_ms,
                        statement_at: Some(fresh_ms),
                        map_id: "shopee-income-v1".to_string(),
                        marketplace: Marketplace::Shopee,
                        checked: false,
                        source: "https://example.invalid".to_string(),
                        present_columns: vec![],
                        unmapped_headers: vec![],
                        has_explicit_payout_total: true,
                        orders: vec![],
                    },
                ],
                order_files: vec![],
                costs: HashMap::from([(
                    "SKU-1".to_string(),
                    StoredProductCost {
                        product_cost_satang: Some(15_000),
                        packing_cost_satang: Some(800),
                    },
                )]),
                parcel_sent_days: Some(7),
                parcel_unpaid_days: Some(21),
            },
            now_ms,
        )
        .unwrap();

        assert_eq!(saved.version, STORE_VERSION);
        assert_eq!(saved.retention_months, RETENTION_MONTHS);
        assert_eq!(saved.parcel_sent_days, Some(7));
        assert_eq!(saved.parcel_unpaid_days, Some(21));
        assert_eq!(saved.income_files.len(), 1);
        assert_eq!(saved.income_files[0].file_id, "fresh");
        assert_eq!(saved.income_files[0].file_name, "dec.xlsx");

        let dir = payouts_dir(&home, "pilot:shop-a").unwrap();
        let file = dir.join("state.json");
        assert!(file.exists());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file_mode = fs::metadata(&file).unwrap().permissions().mode() & 0o777;
            let dir_mode = fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
            assert_eq!(file_mode, 0o600, "state.json must be mode 0600");
            assert_eq!(dir_mode, 0o700, "payouts dir must be mode 0700");
        }

        let loaded = load_with_now(
            &home,
            &gate,
            LoadPayoutRequest {
                workspace: "pilot:shop-a".to_string(),
                role: "owner".to_string(),
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(loaded, LoadPayoutOutcome::Loaded { state: saved });

        // Restart 15 months later prunes expired files on load automatically.
        let future_ms = days_from_civil(2028, 3, 27) * 86_400_000;
        let pruned_on_load = load_with_now(
            &home,
            &gate,
            LoadPayoutRequest {
                workspace: "pilot:shop-a".to_string(),
                role: "owner".to_string(),
            },
            future_ms,
        )
        .unwrap();
        match pruned_on_load {
            LoadPayoutOutcome::Loaded { state } => {
                assert!(state.income_files.is_empty());
                assert!(state.costs.contains_key("SKU-1"));
            }
            other => panic!("expected Loaded with pruned income_files, got {other:?}"),
        }

        // Delete must leave nothing behind.
        delete_with(
            &home,
            &gate,
            DeletePayoutRequest {
                workspace: "pilot:shop-a".to_string(),
                role: "owner".to_string(),
            },
        )
        .unwrap();
        assert!(!file.exists(), "state.json must be deleted");
        assert!(!dir.exists(), "payouts directory must be deleted");

        let after = load_with(
            &home,
            &gate,
            LoadPayoutRequest {
                workspace: "pilot:shop-a".to_string(),
                role: "owner".to_string(),
            },
        )
        .unwrap();
        assert_eq!(
            after,
            LoadPayoutOutcome::Empty {
                retention_months: RETENTION_MONTHS
            }
        );

        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn refuses_helper_sessions_unsynced_workspaces_stale_role_sync_and_damaged_versions() {
        let home = scratch_home("auth");
        let gate = SellerRoleGate::new();

        // Unsynced workspace is refused fail-closed even if caller claims owner.
        assert_eq!(
            load_with(
                &home,
                &gate,
                LoadPayoutRequest {
                    workspace: "ws-1".to_string(),
                    role: "owner".to_string(),
                }
            ),
            Err("owner_only")
        );

        // Sync helper -> refused even if caller lies and sends role="owner".
        gate.sync(SellerSyncRolesRequest {
            entries: vec![SellerWorkspaceRoleEntry {
                workspace: "ws-1".to_string(),
                role: "helper".to_string(),
            }],
            clear: true,
            seq: 2,
        })
        .unwrap();
        assert_eq!(
            load_with(
                &home,
                &gate,
                LoadPayoutRequest {
                    workspace: "ws-1".to_string(),
                    role: "owner".to_string(),
                }
            ),
            Err("owner_only")
        );

        // Stale seq=1 sync claiming owner cannot reopen revoked gate.
        gate.sync(SellerSyncRolesRequest {
            entries: vec![SellerWorkspaceRoleEntry {
                workspace: "ws-1".to_string(),
                role: "owner".to_string(),
            }],
            clear: true,
            seq: 1,
        })
        .unwrap();
        assert_eq!(
            load_with(
                &home,
                &gate,
                LoadPayoutRequest {
                    workspace: "ws-1".to_string(),
                    role: "owner".to_string(),
                }
            ),
            Err("owner_only")
        );

        // Newer seq=3 grants owner, then unknown version file with extra future fields returns
        // Damaged(unsupported_version) AND save_with refuses to overwrite it (`damaged_store`).
        gate.sync(SellerSyncRolesRequest {
            entries: vec![SellerWorkspaceRoleEntry {
                workspace: "ws-1".to_string(),
                role: "owner".to_string(),
            }],
            clear: true,
            seq: 3,
        })
        .unwrap();
        let dir = payouts_dir(&home, "ws-1").unwrap();
        fs::create_dir_all(&dir).unwrap();
        let v2_json = r#"{"version":99,"futureField":true,"currency":"THB","retentionMonths":13,"updatedAtMs":0,"incomeFiles":[],"orderFiles":[],"costs":{}}"#;
        fs::write(dir.join("state.json"), v2_json).unwrap();
        assert_eq!(
            load_with(
                &home,
                &gate,
                LoadPayoutRequest {
                    workspace: "ws-1".to_string(),
                    role: "owner".to_string(),
                }
            ),
            Ok(LoadPayoutOutcome::Damaged {
                code: "unsupported_version".to_string()
            })
        );
        assert_eq!(
            save_with(
                &home,
                &gate,
                SavePayoutRequest {
                    workspace: "ws-1".to_string(),
                    role: "owner".to_string(),
                    income_files: vec![],
                    order_files: vec![],
                    costs: HashMap::new(),
                    parcel_sent_days: None,
                    parcel_unpaid_days: None,
                },
                days_from_civil(2026, 12, 27) * 86_400_000,
            ),
            Err("damaged_store")
        );
        assert_eq!(fs::read_to_string(dir.join("state.json")).unwrap(), v2_json);

        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn canary_buyer_details_never_reach_manut_folder_after_read_save_reload() {
        let home = scratch_home("canary-store");
        let gate = owner_gate("ws-canary");
        let csv_path = home.join("orders.csv");
        fs::write(
            &csv_path,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee,SKU Reference No.,Product Name,Buyer Name,Phone Number,Delivery Address,Tax ID\r\n\
             SHP-C1,1,290.00,0,20.00,0,SKU-1,Mug,CANARY-BUYER-NIDA,081-555-0142,42 Canary Road Chiang Mai,1100800987654\r\n",
        )
        .unwrap();

        let outcome = read_picked_path(
            &csv_path,
            &SellerReadFileRequest {
                workspace: "ws-canary".to_string(),
                role: "owner".to_string(),
                expected_kind: SellerFileKind::Orders,
                expected_marketplace: None,
            },
            ReaderCaps::default(),
        );
        let ipc_json = serde_json::to_string(&outcome).unwrap();
        for canary in ["CANARY-BUYER-NIDA", "081-555-0142", "42 Canary Road", "1100800987654"] {
            assert!(!ipc_json.contains(canary), "canary `{canary}` leaked in IPC outcome");
        }
        let (order_lines, present_columns, unmapped_headers, map_id, marketplace, checked, source) = match outcome {
            SellerReadOutcome::Ok {
                order_lines,
                present_columns,
                unmapped_headers,
                map_id,
                marketplace,
                checked,
                source,
                ..
            } => (order_lines, present_columns, unmapped_headers, map_id, marketplace, checked, source),
            other => panic!("expected Ok, got {other:?}"),
        };

        let now_ms = days_from_civil(2026, 12, 27) * 86_400_000;
        save_with(
            &home,
            &gate,
            SavePayoutRequest {
                workspace: "ws-canary".to_string(),
                role: "owner".to_string(),
                income_files: vec![],
                order_files: vec![StoredOrderFile {
                    file_id: "ord-1".to_string(),
                    file_name: "orders.csv".to_string(),
                    imported_at: now_ms,
                    exported_at: None,
                    map_id,
                    marketplace,
                    checked,
                    source,
                    present_columns,
                    unmapped_headers,
                    lines: order_lines,
                }],
                costs: HashMap::new(),
                parcel_sent_days: None,
                parcel_unpaid_days: None,
            },
            now_ms,
        )
        .unwrap();

        let disk_bytes = fs::read_to_string(payouts_dir(&home, "ws-canary").unwrap().join("state.json")).unwrap();
        for canary in ["CANARY-BUYER-NIDA", "081-555-0142", "42 Canary Road", "1100800987654"] {
            assert!(!disk_bytes.contains(canary), "canary `{canary}` leaked to disk");
        }
        assert!(disk_bytes.contains("Buyer Name"));

        // Sign-out clears the role gate and blocks subsequent loads.
        gate.sync(SellerSyncRolesRequest { entries: vec![], clear: true, seq: 2 }).unwrap();
        assert_eq!(
            load_with_now(
                &home,
                &gate,
                LoadPayoutRequest { workspace: "ws-canary".to_string(), role: "owner".to_string() },
                now_ms,
            ),
            Err("owner_only")
        );

        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn refuses_mid_dialog_role_revocation_before_reading_picked_file() {
        let home = scratch_home("mid-dialog-revoke");
        let csv_path = home.join("income.csv");
        fs::write(
            &csv_path,
            "Order ID,Original Price,Seller Discount,Refund Amount,Shopee Discount,Seller Voucher,Coin Cashback,Buyer Paid Shipping Fee,Shipping Fee,Commission Fee,Service Fee,Escrow Amount\r\n\
             SHP-1,290.00,20.00,0,0,0,0,0,0,21.60,22.17,226.23\r\n",
        )
        .unwrap();

        let gate = owner_gate("ws-revoke");
        let res = crate::seller_files::read_seller_file_gated(
            &gate,
            SellerReadFileRequest {
                workspace: "ws-revoke".to_string(),
                role: "owner".to_string(),
                expected_kind: SellerFileKind::Income,
                expected_marketplace: None,
            },
            ReaderCaps::default(),
            || {
                // Simulate deliberate sign-out revoking the role gate while OS picker is open.
                gate.sync(SellerSyncRolesRequest {
                    entries: vec![],
                    clear: true,
                    seq: 2,
                })
                .unwrap();
                Some(csv_path.clone())
            },
        );
        assert_eq!(res, Err("owner_only".to_string()));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn every_command_checks_main_window_only_before_work() {
        let src = include_str!("seller_payout_store.rs");
        for cmd in [
            "pub async fn seller_sync_roles(",
            "pub async fn seller_payout_load(",
            "pub async fn seller_payout_save(",
            "pub async fn seller_payout_delete(",
        ] {
            let start = src.find(cmd).unwrap_or_else(|| panic!("missing {cmd}"));
            let body = &src[start..];
            let body = &body[..body.find("\n}\n").unwrap()];
            assert!(
                body.contains("crate::main_window_only(webview.label())?;"),
                "{cmd} missing main_window_only"
            );
        }
        let files_src = include_str!("seller_files.rs");
        let start = files_src
            .find("pub async fn seller_read_file(")
            .expect("missing seller_read_file");
        let body = &files_src[start..];
        let body = &body[..body.find("\n}\n").unwrap()];
        assert!(
            body.contains("crate::main_window_only(webview.label())?;")
        );
    }

    #[cfg(unix)]
    #[test]
    fn surfaces_retention_pruning_persistence_failure_instead_of_ignoring_it() {
        use std::os::unix::fs::PermissionsExt;

        // Root bypasses directory write permission bits on Unix.
        if my_uid() == 0 {
            return;
        }

        let now_ms = days_from_civil(2026, 12, 27) * 86_400_000;
        let fresh_ms = days_from_civil(2026, 12, 20) * 86_400_000;
        let future_ms = days_from_civil(2028, 3, 27) * 86_400_000;

        let make_income = || StoredIncomeFile {
            file_id: "f1".to_string(),
            file_name: "dec.xlsx".to_string(),
            imported_at: fresh_ms,
            statement_at: Some(fresh_ms),
            map_id: "shopee-income-v1".to_string(),
            marketplace: Marketplace::Shopee,
            checked: false,
            source: "https://example.invalid".to_string(),
            present_columns: vec![],
            unmapped_headers: vec![],
            has_explicit_payout_total: true,
            orders: vec![],
        };

        // Case 1: pruning empties the store -> remove_file failure must surface Err("io_failed")
        // rather than reporting Empty while expired records stay on disk.
        let home_empty = scratch_home("prune-fail-empty");
        let gate_empty = owner_gate("ws-prune-empty");
        save_with(
            &home_empty,
            &gate_empty,
            SavePayoutRequest {
                workspace: "ws-prune-empty".to_string(),
                role: "owner".to_string(),
                income_files: vec![make_income()],
                order_files: vec![],
                costs: HashMap::new(),
                parcel_sent_days: None,
                parcel_unpaid_days: None,
            },
            now_ms,
        )
        .unwrap();
        let dir_empty = payouts_dir(&home_empty, "ws-prune-empty").unwrap();
        fs::set_permissions(&dir_empty, fs::Permissions::from_mode(0o500)).unwrap();
        let res_empty = load_with_now(
            &home_empty,
            &gate_empty,
            LoadPayoutRequest {
                workspace: "ws-prune-empty".to_string(),
                role: "owner".to_string(),
            },
            future_ms,
        );
        fs::set_permissions(&dir_empty, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(res_empty, Err("io_failed"));
        assert!(dir_empty.join("state.json").exists());
        let _ = fs::remove_dir_all(&home_empty);

        // Case 2: pruning leaves costs on disk -> atomic rewrite failure must surface Err("io_failed")
        // rather than returning a pruned view while expired records stay on disk.
        let home_rewrite = scratch_home("prune-fail-rewrite");
        let gate_rewrite = owner_gate("ws-prune-rewrite");
        save_with(
            &home_rewrite,
            &gate_rewrite,
            SavePayoutRequest {
                workspace: "ws-prune-rewrite".to_string(),
                role: "owner".to_string(),
                income_files: vec![make_income()],
                order_files: vec![],
                costs: HashMap::from([(
                    "SKU-1".to_string(),
                    StoredProductCost {
                        product_cost_satang: Some(15_000),
                        packing_cost_satang: Some(800),
                    },
                )]),
                parcel_sent_days: None,
                parcel_unpaid_days: None,
            },
            now_ms,
        )
        .unwrap();
        let dir_rewrite = payouts_dir(&home_rewrite, "ws-prune-rewrite").unwrap();
        fs::set_permissions(&dir_rewrite, fs::Permissions::from_mode(0o500)).unwrap();
        let res_rewrite = load_with_now(
            &home_rewrite,
            &gate_rewrite,
            LoadPayoutRequest {
                workspace: "ws-prune-rewrite".to_string(),
                role: "owner".to_string(),
            },
            future_ms,
        );
        fs::set_permissions(&dir_rewrite, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(res_rewrite, Err("io_failed"));
        let _ = fs::remove_dir_all(&home_rewrite);
    }
}
