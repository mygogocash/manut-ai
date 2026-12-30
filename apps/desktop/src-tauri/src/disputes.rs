//! Local storage and shell boundary for seller dispute cases (item 390, S4).
//!
//! Each workspace's cases live on this computer only, under `~/.manut/seller/<workspace>/disputes/<case_id>/case.json`.
//! Every directory created or touched under `~/.manut/seller/` is set to mode `0700` on Unix, every file is written
//! atomically through a same-directory temporary file with mode `0600` (`O_CREAT | O_EXCL`), and symlinks anywhere on
//! the path are refused fail-closed.
//!
//! Security boundaries enforced here:
//! - Every Tauri command checks `main_window_only` first so the secondary window and framed previews cannot reach it.
//! - Owner-only: a helper's session (either passed as `role != "owner"` or recorded in the in-shell `WorkspaceRoleGate`)
//!   is refused fail-closed with `"owner_only"`.
//! - The page can never name a filesystem path: every request struct uses `#[serde(deny_unknown_fields)]`, accepts only
//!   validated workspace and case identifiers (no separators, no `..`, no `~`, no NUL), and no response or error ever
//!   includes a filesystem path.
//! - A damaged or unreadable `case.json` is reported in `damaged` with a short code and is never silently dropped or
//!   overwritten by `save` or `list`. Only an explicit confirmed `delete` removes a case folder and everything inside it.

use crate::dispute_evidence::{
    clean_ticked_facts, validate_evidence_list, validate_fact_values, EvidenceFile, FactValues,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Current schema version written to every `case.json`. Files with any other version are treated as damaged and never
/// overwritten.
pub const CASE_VERSION: u32 = 1;
/// Hard cap on cases stored per workspace so directory scans stay bounded.
pub const MAX_CASES_PER_WORKSPACE: usize = 500;
/// Hard cap on total directory entries inspected in a single scan of `<workspace>/disputes` (including hidden and
/// skipped entries) so listing and creation never perform unbounded work under `io_lock()`.
pub const MAX_SCAN_ENTRIES: usize = 1000;
/// Maximum byte size accepted for a single `case.json` file (256 KiB).
pub const MAX_CASE_BYTES: u64 = 256 * 1024;
/// Maximum UTF-8 byte length of a workspace identifier.
pub const MAX_WORKSPACE_LEN: usize = 128;
/// Maximum ASCII length of a case identifier.
pub const MAX_CASE_ID_LEN: usize = 64;
/// Maximum Unicode character length of an order number (matching the form's `maxLength`).
pub const MAX_ORDER_NUMBER_CHARS: usize = 120;
/// Maximum UTF-8 byte length of an order number (4 bytes per scalar ceiling).
pub const MAX_ORDER_NUMBER_BYTES: usize = MAX_ORDER_NUMBER_CHARS * 4;
/// Maximum Unicode character length of case notes (matching the form's `maxLength`).
pub const MAX_NOTES_CHARS: usize = 1000;
/// Maximum UTF-8 byte length of case notes (4 bytes per scalar ceiling so 1,000 Thai chars save cleanly).
pub const MAX_NOTES_BYTES: usize = MAX_NOTES_CHARS * 4;
/// Maximum UTF-8 byte length of any timestamp or date field.
pub const MAX_TIMESTAMP_LEN: usize = 40;
/// Maximum integer satang value accepted for a dispute amount (1 billion THB = 1e11 satang, safely inside JS integers).
pub const MAX_AMOUNT_SATANG: u64 = 100_000_000_000;
/// Maximum number of workspace roles retained in the in-shell role gate.
pub const MAX_TRACKED_WORKSPACES: usize = 256;

/// Closed list of supported marketplaces.
pub const MARKETPLACES: [&str; 3] = ["shopee", "lazada", "tiktok_shop"];

/// Closed list of dispute reasons (the six return reasons plus carrier pickup no-show).
pub const REASONS: [&str; 7] = [
    "wrong_item",
    "empty_or_incomplete",
    "used_or_damaged",
    "missing_item",
    "counterfeit_claim",
    "never_arrived",
    "carrier_no_pickup",
];

/// Closed list of marketplace deadline steps (the rows of the S4 deadline table).
pub const STEPS: [&str; 10] = [
    "shopee_answer_request",
    "shopee_return_decision",
    "shopee_return_other_carrier",
    "shopee_return_never_came",
    "tiktok_answer_request",
    "tiktok_return_decision",
    "tiktok_appeal_early_refund",
    "lazada_answer_request",
    "lazada_return_decision",
    "lazada_add_evidence",
];

/// Closed list of case outcomes.
pub const OUTCOMES: [&str; 6] = ["open", "sent_waiting", "won", "lost", "partly", "not_sent"];

/// Closed list of reminder threshold buckets per case and deadline.
pub const REMINDER_BUCKETS: [&str; 3] = ["now", "24h", "6h"];

/// Reminder delivery state persisted inside `case.json` so reminders fire at most once per `(case, deadline)` without
/// storing anything in page storage.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemindedState {
    #[serde(default)]
    pub deadline_iso: Option<String>,
    #[serde(default)]
    pub buckets: Vec<String>,
}

/// One dispute case persisted as `~/.manut/seller/<workspace>/disputes/<id>/case.json`.
/// Deliberately carries no field for a buyer's name, phone number, or address.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DisputeCase {
    pub version: u32,
    pub id: String,
    pub marketplace: String,
    pub step: String,
    pub order_number: String,
    pub reason: String,
    #[serde(default)]
    pub request_at: Option<String>,
    #[serde(default)]
    pub notice_at: Option<String>,
    #[serde(default)]
    pub refund_at: Option<String>,
    #[serde(default)]
    pub return_sent_at: Option<String>,
    #[serde(default)]
    pub return_arrived_at: Option<String>,
    #[serde(default)]
    pub staff_asked_at: Option<String>,
    #[serde(default)]
    pub manual_deadline: Option<String>,
    pub outcome: String,
    #[serde(default)]
    pub outcome_at: Option<String>,
    /// Amount in integer satang (never a float).
    #[serde(default)]
    pub amount_satang: Option<u64>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub reminded: RemindedState,
    #[serde(default)]
    pub evidence: Vec<EvidenceFile>,
    #[serde(default)]
    pub ticked_facts: Vec<String>,
    #[serde(default)]
    pub fact_values: FactValues,
    #[serde(default)]
    pub retention_dismissed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Input payload from the page when creating or updating a case. No path, evidence-file, or buyer-PII fields exist and
/// unknown fields are rejected fail-closed by `deny_unknown_fields`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DisputeCaseInput {
    #[serde(default)]
    pub id: Option<String>,
    pub marketplace: String,
    pub step: String,
    pub order_number: String,
    pub reason: String,
    #[serde(default)]
    pub request_at: Option<String>,
    #[serde(default)]
    pub notice_at: Option<String>,
    #[serde(default)]
    pub refund_at: Option<String>,
    #[serde(default)]
    pub return_sent_at: Option<String>,
    #[serde(default)]
    pub return_arrived_at: Option<String>,
    #[serde(default)]
    pub staff_asked_at: Option<String>,
    #[serde(default)]
    pub manual_deadline: Option<String>,
    pub outcome: String,
    #[serde(default)]
    pub outcome_at: Option<String>,
    #[serde(default)]
    pub amount_satang: Option<u64>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub ticked_facts: Option<Vec<String>>,
    #[serde(default)]
    pub fact_values: Option<FactValues>,
    #[serde(default)]
    pub retention_dismissed_at: Option<String>,
}

/// Summary of an unreadable or damaged case folder reported by `list` without leaking any path or file content.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DamagedCase {
    pub id: String,
    pub code: String,
    /// True only when this entry is a real non-symlink case directory with a valid case id that `delete` can remove.
    pub deletable: bool,
}

/// Result of listing all dispute cases for one workspace.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DisputeListResult {
    pub cases: Vec<DisputeCase>,
    pub damaged: Vec<DamagedCase>,
    /// True when the disputes folder holds more than `MAX_CASES_PER_WORKSPACE` entries or hit `MAX_SCAN_ENTRIES`.
    #[serde(default)]
    pub truncated: bool,
    /// True when directory scanning stopped early after inspecting `MAX_SCAN_ENTRIES` entries.
    #[serde(default)]
    pub scan_limited: bool,
}

/// Request to list cases for one workspace.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListRequest {
    pub workspace: String,
    pub role: String,
}

/// Request to read a single case by validated workspace and case id (used for targeted reminder freshness checks).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GetRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
}

/// Request to create or update one case.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveRequest {
    pub workspace: String,
    pub role: String,
    pub item: DisputeCaseInput,
}

/// Request to delete one case and everything inside its folder.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
}

/// Request to record sent reminder buckets for one `(case, deadline)` pair.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarkRemindedRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
    pub deadline_iso: String,
    pub buckets: Vec<String>,
}

/// One workspace's role synchronized from the session into the shell gate.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceRoleEntry {
    pub workspace: String,
    pub role: String,
}

/// Request to synchronize known workspace roles (or clear them on sign-out).
/// `seq` must be strictly increasing across calls so an older async sync arriving late can never reopen a revoked gate.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncRolesRequest {
    #[serde(default)]
    pub entries: Vec<WorkspaceRoleEntry>,
    #[serde(default)]
    pub clear: bool,
    pub seq: u64,
}

#[derive(Default)]
struct RoleGateState {
    last_seq: u64,
    roles: HashMap<String, String>,
}

/// In-shell gate recording every known workspace's role and the highest accepted sync sequence number.
/// Fail-closed: any workspace not explicitly synchronized as `"owner"` (including helper workspaces and unknown
/// workspaces after sign-out) is refused with `"owner_only"`.
///
/// Lock order invariant (strictly acyclic across `disputes.rs` and `dispute_evidence.rs`):
///   `io_lock()` -> `WorkspaceRoleGate::state`.
/// No code path ever acquires `io_lock()` while holding `WorkspaceRoleGate::state`.
/// `sync` applies and releases `state` first, then acquires and releases `io_lock()` as a drain barrier (holding no
/// other lock) so that once a revoke returns, no earlier locked call can still read or write files and every queued
/// call waiting on `io_lock()` observes the revocation when it re-checks `check_owner` under `io_lock()`.
/// Streaming evidence copies (`dispute_evidence::pick_evidence_with`) run outside `io_lock()` to avoid blocking other
/// commands, and re-check `check_owner` on every 64 KiB chunk (as well as under `io_lock()` before rename), aborting
/// and removing the temp file on revocation.
#[derive(Default)]
pub struct WorkspaceRoleGate {
    state: Mutex<RoleGateState>,
}

impl WorkspaceRoleGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn sync(&self, req: SyncRolesRequest) -> Result<(), &'static str> {
        if req.seq == 0 || req.entries.len() > MAX_TRACKED_WORKSPACES {
            return Err("bad_input");
        }
        // Validate every entry BEFORE touching the stored map so a malformed call never wipes valid roles.
        let mut validated: Vec<(String, String)> = Vec::with_capacity(req.entries.len());
        for entry in req.entries {
            let ws = validate_workspace(&entry.workspace)?;
            if entry.role != "owner" && entry.role != "helper" {
                return Err("bad_input");
            }
            validated.push((ws, entry.role));
        }
        {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if req.seq <= guard.last_seq {
                return Err("stale_sync");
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
        }
        #[cfg(test)]
        fire_test_hook_after_role_sync();
        // Drain barrier: wait for any in-flight filesystem operation that checked ownership before the role update to
        // finish and release `io_lock()`, guaranteeing no earlier call can still read or write once `sync` returns.
        let _drain = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        Ok(())
    }

    pub fn check_owner(&self, workspace: &str, claimed_role: &str) -> Result<(), &'static str> {
        if claimed_role != "owner" {
            return Err("owner_only");
        }
        let ws = validate_workspace(workspace)?;
        let guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.roles.get(&ws).map(String::as_str) != Some("owner") {
            return Err("owner_only");
        }
        Ok(())
    }
}

pub(crate) fn global_role_gate() -> &'static WorkspaceRoleGate {
    static GATE: OnceLock<WorkspaceRoleGate> = OnceLock::new();
    GATE.get_or_init(WorkspaceRoleGate::new)
}

/// Process-wide lock serializing every dispute filesystem read/write/delete so overlapping reminder marks, saves, and
/// deletes can never overwrite each other or resurrect a deleted case (mirrors `shop_cache.rs`).
///
/// Lock order invariant: always acquire `io_lock()` before `WorkspaceRoleGate::state`, never the reverse.
pub(crate) fn io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

#[cfg(test)]
thread_local! {
    static TEST_BEFORE_IO_LOCK: std::cell::RefCell<Option<std::sync::mpsc::Sender<()>>> = const { std::cell::RefCell::new(None) };
    static TEST_AFTER_ROLE_SYNC: std::cell::RefCell<Option<std::sync::mpsc::Sender<()>>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) fn set_test_before_io_lock(tx: std::sync::mpsc::Sender<()>) {
    TEST_BEFORE_IO_LOCK.with(|slot| *slot.borrow_mut() = Some(tx));
}

#[cfg(test)]
pub(crate) fn set_test_after_role_sync(tx: std::sync::mpsc::Sender<()>) {
    TEST_AFTER_ROLE_SYNC.with(|slot| *slot.borrow_mut() = Some(tx));
}

#[cfg(test)]
fn fire_test_hook_before_io_lock() {
    TEST_BEFORE_IO_LOCK.with(|slot| {
        if let Some(tx) = slot.borrow_mut().take() {
            let _ = tx.send(());
        }
    });
}

#[cfg(test)]
fn fire_test_hook_after_role_sync() {
    TEST_AFTER_ROLE_SYNC.with(|slot| {
        if let Some(tx) = slot.borrow_mut().take() {
            let _ = tx.send(());
        }
    });
}

pub(crate) fn acquire_io_lock() -> std::sync::MutexGuard<'static, ()> {
    #[cfg(test)]
    fire_test_hook_before_io_lock();
    io_lock().lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(unix)]
fn my_uid() -> u32 {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() }
}

/// Validate a workspace identifier and refuse any path-like value (separators, `..`, `~`, NUL, control characters,
/// Windows drive prefixes, or leading dots).
pub fn validate_workspace(raw: &str) -> Result<String, &'static str> {
    if raw.is_empty() || raw.len() > MAX_WORKSPACE_LEN || raw.trim() != raw {
        return Err("bad_workspace");
    }
    if raw.starts_with('.')
        || raw.contains("..")
        || raw.contains('/')
        || raw.contains('\\')
        || raw.contains('~')
        || raw.contains('\0')
    {
        return Err("bad_workspace");
    }
    // Reject Windows drive-letter shapes such as `C:` or `c:foo`.
    let bytes = raw.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err("bad_workspace");
    }
    if !raw
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b':'))
    {
        return Err("bad_workspace");
    }
    Ok(raw.to_string())
}

/// Map a validated workspace identifier to a collision-free, cross-platform directory segment under `~/.manut/seller/`.
/// Plain safe identifiers (`local`, `shop-a`) keep their readable name; anything containing `:` or `.` or longer than
/// 64 bytes or starting with `ws-` is mapped injectively to `ws-<first 32 hex chars of SHA-256>`.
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

/// Validate a case identifier (`dc-...`, lowercase ASCII alphanumeric and hyphens only, no separators or dots).
pub fn validate_case_id(id: &str) -> Result<(), &'static str> {
    if id.is_empty() || id.len() > MAX_CASE_ID_LEN {
        return Err("bad_case_id");
    }
    let bytes = id.as_bytes();
    if !bytes[0].is_ascii_lowercase() && !bytes[0].is_ascii_digit() {
        return Err("bad_case_id");
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
    {
        return Err("bad_case_id");
    }
    Ok(())
}

fn step_matches_marketplace(marketplace: &str, step: &str) -> bool {
    match marketplace {
        "shopee" => step.starts_with("shopee_"),
        "tiktok_shop" => step.starts_with("tiktok_"),
        "lazada" => step.starts_with("lazada_"),
        _ => false,
    }
}

fn clean_single_line(s: &str, max_chars: usize, max_bytes: usize) -> Result<String, &'static str> {
    let cleaned: String = s
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .to_string();
    if cleaned.chars().count() > max_chars || cleaned.len() > max_bytes {
        return Err("bad_input");
    }
    Ok(cleaned)
}

fn clean_multiline(s: &str, max_chars: usize, max_bytes: usize) -> Result<String, &'static str> {
    let cleaned: String = s
        .chars()
        .filter(|&c| c == '\n' || !c.is_control())
        .collect::<String>()
        .trim()
        .to_string();
    if cleaned.chars().count() > max_chars || cleaned.len() > max_bytes {
        return Err("bad_input");
    }
    Ok(cleaned)
}

fn is_leap_year(year: u32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(year) { 29 } else { 28 },
        _ => 0,
    }
}

fn parse_digits(b: &[u8]) -> Option<u32> {
    if b.is_empty() || !b.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    std::str::from_utf8(b).ok()?.parse::<u32>().ok()
}

/// Validate a normalized timestamp (`YYYY-MM-DD`, `YYYY-MM-DDTHH:MM[:SS]`, or full ISO with `Z`/`±HH:MM`) with
/// real calendar bounds so invalid dates like `2026-02-30` are refused identically to the page's Bangkok parser.
fn valid_ts_shape(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let (Some(y), Some(m), Some(d)) = (parse_digits(&b[0..4]), parse_digits(&b[5..7]), parse_digits(&b[8..10])) else {
        return false;
    };
    if !(1970..=2100).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return false;
    }
    if b.len() == 10 {
        return true;
    }
    if b.len() < 16 || b[10] != b'T' || b[13] != b':' {
        return false;
    }
    let (Some(hh), Some(mm)) = (parse_digits(&b[11..13]), parse_digits(&b[14..16])) else {
        return false;
    };
    if hh > 23 || mm > 59 {
        return false;
    }
    let mut i = 16;
    if i < b.len() && b[i] == b':' {
        if i + 3 > b.len() {
            return false;
        }
        let Some(ss) = parse_digits(&b[i + 1..i + 3]) else {
            return false;
        };
        if ss > 59 {
            return false;
        }
        i += 3;
        if i < b.len() && b[i] == b'.' {
            i += 1;
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            let frac_len = i - start;
            if frac_len == 0 || frac_len > 3 {
                return false;
            }
        }
    }
    if i == b.len() {
        return true;
    }
    if b[i] == b'Z' {
        return i + 1 == b.len();
    }
    if (b[i] == b'+' || b[i] == b'-') && i + 6 == b.len() && b[i + 3] == b':' {
        let (Some(oh), Some(om)) = (parse_digits(&b[i + 1..i + 3]), parse_digits(&b[i + 4..i + 6])) else {
            return false;
        };
        return oh <= 23 && om <= 59;
    }
    false
}

pub(crate) fn clean_optional_ts(v: &Option<String>) -> Result<Option<String>, &'static str> {
    match v {
        None => Ok(None),
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                return Ok(None);
            }
            if t.len() > MAX_TIMESTAMP_LEN || t.chars().any(|c| c.is_control()) {
                return Err("bad_input");
            }
            // Normalize a single space between date and time (`YYYY-MM-DD HH:mm...`) to ISO `T`.
            let normalized = if t.len() >= 16 && t.as_bytes()[10] == b' ' {
                let mut s = t.to_string();
                s.replace_range(10..11, "T");
                s
            } else {
                t.to_string()
            };
            if !valid_ts_shape(&normalized) {
                return Err("bad_input");
            }
            Ok(Some(normalized))
        }
    }
}

fn validate_reminded(r: &RemindedState) -> Result<RemindedState, &'static str> {
    let deadline_iso = clean_optional_ts(&r.deadline_iso)?;
    if r.buckets.len() > REMINDER_BUCKETS.len() {
        return Err("bad_input");
    }
    let mut out = Vec::new();
    for b in &r.buckets {
        if !REMINDER_BUCKETS.contains(&b.as_str()) {
            return Err("bad_input");
        }
        if !out.contains(b) {
            out.push(b.clone());
        }
    }
    Ok(RemindedState {
        deadline_iso,
        buckets: out,
    })
}

fn validate_case_fields(c: &DisputeCase) -> Result<(), &'static str> {
    if c.version != CASE_VERSION {
        return Err("unsupported_version");
    }
    validate_case_id(&c.id)?;
    if !MARKETPLACES.contains(&c.marketplace.as_str()) {
        return Err("bad_input");
    }
    if !STEPS.contains(&c.step.as_str()) || !step_matches_marketplace(&c.marketplace, &c.step) {
        return Err("bad_input");
    }
    if !REASONS.contains(&c.reason.as_str()) {
        return Err("bad_input");
    }
    if !OUTCOMES.contains(&c.outcome.as_str()) {
        return Err("bad_input");
    }
    if c.order_number.trim().is_empty()
        || c.order_number.chars().count() > MAX_ORDER_NUMBER_CHARS
        || c.order_number.len() > MAX_ORDER_NUMBER_BYTES
        || c.order_number.chars().any(|ch| ch.is_control())
    {
        return Err("bad_input");
    }
    if c.notes.chars().count() > MAX_NOTES_CHARS
        || c.notes.len() > MAX_NOTES_BYTES
        || c.notes.chars().any(|ch| ch != '\n' && ch.is_control())
    {
        return Err("bad_input");
    }
    if c.amount_satang.is_some_and(|a| a > MAX_AMOUNT_SATANG) {
        return Err("bad_input");
    }
    clean_optional_ts(&c.request_at)?;
    clean_optional_ts(&c.notice_at)?;
    clean_optional_ts(&c.refund_at)?;
    clean_optional_ts(&c.return_sent_at)?;
    clean_optional_ts(&c.return_arrived_at)?;
    clean_optional_ts(&c.staff_asked_at)?;
    clean_optional_ts(&c.manual_deadline)?;
    clean_optional_ts(&c.outcome_at)?;
    if clean_optional_ts(&Some(c.created_at.clone()))?.is_none()
        || clean_optional_ts(&Some(c.updated_at.clone()))?.is_none()
    {
        return Err("bad_input");
    }
    validate_reminded(&c.reminded)?;
    validate_evidence_list(&c.evidence)?;
    clean_ticked_facts(&c.ticked_facts)?;
    validate_fact_values(&c.fact_values)?;
    clean_optional_ts(&c.retention_dismissed_at)?;
    Ok(())
}

pub(crate) fn now_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format_unix_secs_utc(secs)
}

/// Format Unix epoch seconds as `YYYY-MM-DDTHH:MM:SSZ` using Howard Hinnant's civil-from-days algorithm (zero crate
/// dependency, timezone-independent).
pub fn format_unix_secs_utc(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hh = rem / 3_600;
    let mm = (rem % 3_600) / 60;
    let ss = rem % 60;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

fn generate_case_id() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    format!("dc-{ms:x}-{pid:x}-{seq:x}")
}

/// Return `~/.manut/seller/<workspace_dir>/disputes`.
pub fn disputes_root(home: &Path, workspace: &str) -> Result<PathBuf, &'static str> {
    let ws = workspace_dir_name(workspace)?;
    Ok(home.join(".manut").join("seller").join(ws).join("disputes"))
}

/// Check that no component from `<home>/.manut` down to `<disputes_root>` (plus `extra`) is a symlink, and on Unix
/// verify any existing component is owned by the current user.
pub(crate) fn check_chain_no_links(home: &Path, workspace: &str, extra: &[&Path]) -> Result<Vec<PathBuf>, &'static str> {
    let ws = workspace_dir_name(workspace)?;
    let dot_manut = home.join(".manut");
    let seller = dot_manut.join("seller");
    let ws_dir = seller.join(&ws);
    let disputes = ws_dir.join("disputes");
    let chain = vec![dot_manut, seller, ws_dir, disputes];
    for p in chain.iter().map(PathBuf::as_path).chain(extra.iter().copied()) {
        match fs::symlink_metadata(p) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("symlink_refused");
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if meta.uid() != my_uid() {
                        return Err("not_owner");
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("io_failed"),
        }
    }
    Ok(chain)
}

#[cfg(unix)]
fn set_dir_0700(p: &Path) -> Result<(), &'static str> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(p, fs::Permissions::from_mode(0o700)).map_err(|_| "io_failed")
}

#[cfg(not(unix))]
fn set_dir_0700(_p: &Path) -> Result<(), &'static str> {
    Ok(())
}

/// Ensure a directory exists as a non-symlink real directory owned by the user, and enforce mode `0700` on Unix even
/// when the directory already existed.
fn ensure_private_dir(p: &Path, enforce_mode: bool) -> Result<(), &'static str> {
    match fs::symlink_metadata(p) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("symlink_refused");
            }
            if !meta.is_dir() {
                return Err("io_failed");
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if meta.uid() != my_uid() {
                    return Err("not_owner");
                }
            }
            if enforce_mode {
                set_dir_0700(p)?;
            }
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(p).map_err(|_| "io_failed")?;
            if enforce_mode {
                set_dir_0700(p)?;
            }
            Ok(())
        }
        Err(_) => Err("io_failed"),
    }
}

pub(crate) fn tighten_existing_dir_0700(p: &Path) -> Result<(), &'static str> {
    match fs::symlink_metadata(p) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("symlink_refused");
            }
            if !meta.is_dir() {
                return Err("io_failed");
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if meta.uid() != my_uid() {
                    return Err("not_owner");
                }
            }
            set_dir_0700(p)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("io_failed"),
    }
}

/// Create the `~/.manut/seller/<ws>/disputes` directory chain safely, setting mode `0700` on `seller`, `<ws>`, and
/// `disputes` (and creating `~/.manut` with `0700` if absent, while leaving an existing `~/.manut`'s mode untouched).
fn ensure_disputes_root(home: &Path, workspace: &str) -> Result<PathBuf, &'static str> {
    let chain = check_chain_no_links(home, workspace, &[])?;
    let dot_manut_existed = fs::symlink_metadata(&chain[0]).is_ok();
    ensure_private_dir(&chain[0], !dot_manut_existed)?;
    for dir in &chain[1..] {
        ensure_private_dir(dir, true)?;
    }
    Ok(chain[3].clone())
}

/// Read and validate one `case.json` without following symlinks, enforcing ownership and byte size limits.
pub(crate) fn read_case_file(case_file: &Path) -> Result<DisputeCase, &'static str> {
    let meta = fs::symlink_metadata(case_file).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "missing_case_file"
        } else {
            "unreadable_file"
        }
    })?;
    if meta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if !meta.is_file() {
        return Err("unreadable_file");
    }
    let mut o = fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut o, libc::O_NOFOLLOW);
    let f = o.open(case_file).map_err(|_| "unreadable_file")?;
    let fmeta = f.metadata().map_err(|_| "unreadable_file")?;
    if !fmeta.is_file() {
        return Err("unreadable_file");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if fmeta.uid() != my_uid() {
            return Err("not_owner");
        }
    }
    if fmeta.len() > MAX_CASE_BYTES {
        return Err("too_large");
    }
    let mut buf = Vec::new();
    f.take(MAX_CASE_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|_| "unreadable_file")?;
    if buf.len() as u64 > MAX_CASE_BYTES {
        return Err("too_large");
    }
    let parsed: DisputeCase = serde_json::from_slice(&buf).map_err(|_| "damaged_json")?;
    validate_case_fields(&parsed)?;
    Ok(parsed)
}

/// Atomically write `case_data` to `<case_dir>/case.json` using a `0600` temporary file and `rename`.
pub(crate) fn write_case_atomic(case_dir: &Path, case_data: &DisputeCase) -> Result<(), &'static str> {
    static TMP_SEQ: AtomicU64 = AtomicU64::new(1);
    let target = case_dir.join("case.json");
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if meta.file_type().is_symlink() {
            return Err("symlink_refused");
        }
    }
    let body = serde_json::to_vec_pretty(case_data).map_err(|_| "io_failed")?;
    if body.len() as u64 > MAX_CASE_BYTES {
        return Err("too_large");
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = case_dir.join(format!(".case.{}.{seq}.tmp", std::process::id()));
    if fs::symlink_metadata(&tmp).is_ok() {
        let _ = fs::remove_file(&tmp);
    }
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(&tmp).map_err(|_| "io_failed")?;
    if f.write_all(&body).is_err() || f.sync_all().is_err() {
        drop(f);
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    drop(f);
    // Re-check target is still not a symlink right before rename.
    if let Ok(meta) = fs::symlink_metadata(&target) {
        if meta.file_type().is_symlink() {
            let _ = fs::remove_file(&tmp);
            return Err("symlink_refused");
        }
    }
    if fs::rename(&tmp, &target).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Create `case_dir` if needed and write `case_data` via `writer`. If a brand-new `case_dir` was created and the
/// write fails, remove the empty folder so no damaged ghost entry is left behind.
fn write_case_in_dir(
    case_dir: &Path,
    case_data: &DisputeCase,
    writer: impl FnOnce(&Path, &DisputeCase) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    let existed = fs::symlink_metadata(case_dir).is_ok();
    ensure_private_dir(case_dir, true)?;
    match writer(case_dir, case_data) {
        Ok(()) => Ok(()),
        Err(e) => {
            if !existed {
                let _ = fs::remove_dir(case_dir);
            }
            Err(e)
        }
    }
}

/// List all dispute cases and any damaged case folders in `workspace` under `home`.
pub fn list_cases_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: ListRequest,
) -> Result<DisputeListResult, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    let _io = acquire_io_lock();
    // Re-check ownership under `io_lock()` right before touching files so a queued call cannot run after revoke.
    gate.check_owner(&req.workspace, &req.role)?;
    let chain = check_chain_no_links(home, &req.workspace, &[])?;
    let root = &chain[3];
    if !root.exists() {
        return Ok(DisputeListResult {
            cases: Vec::new(),
            damaged: Vec::new(),
            truncated: false,
            scan_limited: false,
        });
    }
    for dir in &chain[1..] {
        tighten_existing_dir_0700(dir)?;
    }
    let meta = fs::symlink_metadata(root).map_err(|_| "io_failed")?;
    if meta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if !meta.is_dir() {
        return Err("io_failed");
    }
    let mut inspected: usize = 0;
    let mut scan_limited = false;
    let mut names: Vec<String> = Vec::new();
    for entry in fs::read_dir(root).map_err(|_| "io_failed")? {
        if inspected >= MAX_SCAN_ENTRIES {
            scan_limited = true;
            break;
        }
        inspected += 1;
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        names.push(name);
    }
    names.sort();
    let truncated = scan_limited || names.len() > MAX_CASES_PER_WORKSPACE;

    let mut cases = Vec::new();
    let mut damaged = Vec::new();
    for name in names.into_iter().take(MAX_CASES_PER_WORKSPACE) {
        if validate_case_id(&name).is_err() {
            damaged.push(DamagedCase {
                id: name.chars().filter(|c| !c.is_control()).take(MAX_CASE_ID_LEN).collect(),
                code: "bad_case_id".into(),
                deletable: false,
            });
            continue;
        }
        let dir = root.join(&name);
        let dmeta = match fs::symlink_metadata(&dir) {
            Ok(m) => m,
            Err(_) => {
                damaged.push(DamagedCase {
                    id: name,
                    code: "unreadable_file".into(),
                    deletable: false,
                });
                continue;
            }
        };
        if dmeta.file_type().is_symlink() {
            damaged.push(DamagedCase {
                id: name,
                code: "symlink_refused".into(),
                deletable: false,
            });
            continue;
        }
        if !dmeta.is_dir() {
            damaged.push(DamagedCase {
                id: name,
                code: "unreadable_file".into(),
                deletable: false,
            });
            continue;
        }
        // Tighten existing real case directories owned by the user to 0700 on list too.
        if tighten_existing_dir_0700(&dir).is_err() {
            damaged.push(DamagedCase {
                id: name,
                code: "not_owner".into(),
                deletable: false,
            });
            continue;
        }
        // Sweep any leftover `.ev.*.tmp` crash leftovers inside the case folder (never touching active copies).
        crate::dispute_evidence::sweep_stale_temp_files(&dir);
        let case_file = dir.join("case.json");
        match read_case_file(&case_file) {
            Ok(c) if c.id == name => cases.push(c),
            Ok(_) => damaged.push(DamagedCase {
                id: name,
                code: "id_mismatch".into(),
                deletable: true,
            }),
            Err(code) => damaged.push(DamagedCase {
                id: name,
                code: code.into(),
                deletable: true,
            }),
        }
    }

    Ok(DisputeListResult {
        cases,
        damaged,
        truncated,
        scan_limited,
    })
}

/// Read one dispute case by validated workspace and case id without scanning the whole workspace folder.
/// Returns `Ok(None)` when the case folder or `case.json` does not exist; refuses symlinks and reports damaged files.
pub fn get_case_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: GetRequest,
) -> Result<Option<DisputeCase>, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;
    let _io = acquire_io_lock();
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    let meta = match fs::symlink_metadata(&case_dir) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("io_failed"),
    };
    if meta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if !meta.is_dir() {
        return Err("damaged_case");
    }
    match read_case_file(&case_dir.join("case.json")) {
        Ok(c) if c.id == req.case_id => Ok(Some(c)),
        Ok(_) => Err("damaged_case"),
        Err("missing_case_file") => Ok(None),
        Err("symlink_refused") => Err("symlink_refused"),
        Err("not_owner") => Err("not_owner"),
        Err(_) => Err("damaged_case"),
    }
}

/// Create or update one dispute case in `workspace` under `home`.
/// Never overwrites an existing damaged/unreadable `case.json`, and refuses updating a non-existent `id` with
/// `"not_found"` so edits can never resurrect a deleted case or bypass the per-workspace cap.
pub fn save_case_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: SaveRequest,
) -> Result<DisputeCase, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    let input = req.item;
    if !MARKETPLACES.contains(&input.marketplace.as_str()) {
        return Err("bad_input");
    }
    if !STEPS.contains(&input.step.as_str()) || !step_matches_marketplace(&input.marketplace, &input.step) {
        return Err("bad_input");
    }
    if !REASONS.contains(&input.reason.as_str()) {
        return Err("bad_input");
    }
    if !OUTCOMES.contains(&input.outcome.as_str()) {
        return Err("bad_input");
    }
    let order_number = clean_single_line(&input.order_number, MAX_ORDER_NUMBER_CHARS, MAX_ORDER_NUMBER_BYTES)?;
    if order_number.is_empty() {
        return Err("bad_input");
    }
    let notes = clean_multiline(&input.notes, MAX_NOTES_CHARS, MAX_NOTES_BYTES)?;
    if input.amount_satang.is_some_and(|a| a > MAX_AMOUNT_SATANG) {
        return Err("bad_input");
    }
    let request_at = clean_optional_ts(&input.request_at)?;
    let notice_at = clean_optional_ts(&input.notice_at)?;
    let refund_at = clean_optional_ts(&input.refund_at)?;
    let return_sent_at = clean_optional_ts(&input.return_sent_at)?;
    let return_arrived_at = clean_optional_ts(&input.return_arrived_at)?;
    let staff_asked_at = clean_optional_ts(&input.staff_asked_at)?;
    let manual_deadline = clean_optional_ts(&input.manual_deadline)?;
    let now = now_iso_utc();

    let _io = acquire_io_lock();
    // Re-check ownership under `io_lock()` right before touching files so a queued save cannot run after revoke.
    gate.check_owner(&req.workspace, &req.role)?;
    let root = ensure_disputes_root(home, &req.workspace)?;

    let (case_id, existing) = match input.id {
        Some(ref id) if !id.trim().is_empty() => {
            validate_case_id(id)?;
            let dir = root.join(id);
            check_chain_no_links(home, &req.workspace, &[&dir])?;
            let case_file = dir.join("case.json");
            if fs::symlink_metadata(&dir).is_err() && fs::symlink_metadata(&case_file).is_err() {
                return Err("not_found");
            }
            match read_case_file(&case_file) {
                Ok(prev) if prev.id == *id => (id.clone(), Some(prev)),
                // Never overwrite a damaged or unreadable file with fresh data.
                Ok(_) | Err(_) => return Err("damaged_case"),
            }
        }
        _ => {
            // Enforce both total entry scan cap and visible case cap while iterating so a crowded folder never does
            // unbounded work under `io_lock()`.
            let mut inspected: usize = 0;
            let mut visible: usize = 0;
            for entry in fs::read_dir(&root).map_err(|_| "io_failed")? {
                if inspected >= MAX_SCAN_ENTRIES {
                    return Err("too_many_entries");
                }
                inspected += 1;
                let Ok(entry) = entry else { continue };
                if entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                visible += 1;
                if visible >= MAX_CASES_PER_WORKSPACE {
                    return Err("too_many_cases");
                }
            }
            (generate_case_id(), None)
        }
    };

    // Preserve outcome_at when already closed, set it when transitioning to closed, clear it while open or waiting.
    let is_active = matches!(input.outcome.as_str(), "open" | "sent_waiting");
    let outcome_at = if is_active {
        None
    } else if let Some(explicit) = clean_optional_ts(&input.outcome_at)? {
        Some(explicit)
    } else if let Some(prev_at) = existing.as_ref().and_then(|e| e.outcome_at.clone()) {
        Some(prev_at)
    } else {
        Some(now.clone())
    };

    // Preserve existing evidence files (only shell pick/remove commands mutate evidence), reminder state, and
    // optionally ticked facts / fact values when omitted by an S4-only save.
    let evidence = existing
        .as_ref()
        .map(|e| e.evidence.clone())
        .unwrap_or_default();
    let ticked_facts = match input.ticked_facts {
        Some(ref list) => clean_ticked_facts(list)?,
        None => existing
            .as_ref()
            .map(|e| e.ticked_facts.clone())
            .unwrap_or_default(),
    };
    let fact_values = match input.fact_values {
        Some(v) => {
            validate_fact_values(&v)?;
            v
        }
        None => existing
            .as_ref()
            .map(|e| e.fact_values.clone())
            .unwrap_or_default(),
    };
    // Clear retention_dismissed_at when a case is open, waiting, or reopened so a later close still prompts after 90 days.
    let retention_dismissed_at = if is_active {
        None
    } else {
        match input.retention_dismissed_at {
            Some(ref ts) => clean_optional_ts(&Some(ts.clone()))?,
            None => existing
                .as_ref()
                .and_then(|e| e.retention_dismissed_at.clone()),
        }
    };
    let reminded = existing
        .as_ref()
        .map(|e| e.reminded.clone())
        .unwrap_or_default();
    let created_at = existing
        .as_ref()
        .map(|e| e.created_at.clone())
        .unwrap_or_else(|| now.clone());

    let record = DisputeCase {
        version: CASE_VERSION,
        id: case_id.clone(),
        marketplace: input.marketplace,
        step: input.step,
        order_number,
        reason: input.reason,
        request_at,
        notice_at,
        refund_at,
        return_sent_at,
        return_arrived_at,
        staff_asked_at,
        manual_deadline,
        outcome: input.outcome,
        outcome_at,
        amount_satang: input.amount_satang,
        notes,
        reminded,
        evidence,
        ticked_facts,
        fact_values,
        retention_dismissed_at,
        created_at,
        updated_at: now,
    };
    validate_case_fields(&record)?;

    let case_dir = root.join(&case_id);
    write_case_in_dir(&case_dir, &record, write_case_atomic)?;
    Ok(record)
}

/// Record sent reminder buckets for one `(case, deadline_iso)` pair atomically inside `case.json`.
pub fn mark_reminded_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: MarkRemindedRequest,
) -> Result<DisputeCase, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;
    let deadline_iso = clean_optional_ts(&Some(req.deadline_iso))?.ok_or("bad_input")?;
    if req.buckets.is_empty() || req.buckets.len() > REMINDER_BUCKETS.len() {
        return Err("bad_input");
    }
    for b in &req.buckets {
        if !REMINDER_BUCKETS.contains(&b.as_str()) {
            return Err("bad_input");
        }
    }
    let _io = acquire_io_lock();
    // Re-check ownership under `io_lock()` right before reading or writing the case file.
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    let chain = check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    if !case_dir.is_dir() {
        return Err("not_found");
    }
    for dir in &chain[1..] {
        tighten_existing_dir_0700(dir)?;
    }
    tighten_existing_dir_0700(&case_dir)?;
    let mut existing = read_case_file(&case_dir.join("case.json")).map_err(|e| {
        if e == "missing_case_file" {
            "not_found"
        } else {
            "damaged_case"
        }
    })?;
    if existing.id != req.case_id {
        return Err("damaged_case");
    }
    let mut next_buckets = if existing.reminded.deadline_iso.as_deref() == Some(deadline_iso.as_str()) {
        existing.reminded.buckets.clone()
    } else {
        Vec::new()
    };
    for b in req.buckets {
        if !next_buckets.contains(&b) {
            next_buckets.push(b);
        }
    }
    existing.reminded = RemindedState {
        deadline_iso: Some(deadline_iso),
        buckets: next_buckets,
    };
    validate_case_fields(&existing)?;
    write_case_atomic(&case_dir, &existing)?;
    Ok(existing)
}

/// Delete one case and everything inside its folder (`~/.manut/seller/<ws>/disputes/<case_id>/`), leaving nothing
/// behind. Refuses symlinks on the parent chain or the case folder itself.
pub fn delete_case_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: DeleteRequest,
) -> Result<(), &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;
    let _io = acquire_io_lock();
    // Re-check ownership under `io_lock()` right before touching files so a queued delete cannot run after revoke.
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    let meta = match fs::symlink_metadata(&case_dir) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("not_found"),
        Err(_) => return Err("io_failed"),
    };
    if meta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if !meta.is_dir() {
        return Err("io_failed");
    }
    fs::remove_dir_all(&case_dir).map_err(|_| "io_failed")?;
    Ok(())
}

// ---- Tauri commands (all strictly main-window-only and owner-only) -------------------------------------------------

#[tauri::command]
pub async fn dispute_sync_roles(
    webview: tauri::Webview,
    req: SyncRolesRequest,
) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || global_role_gate().sync(req).map_err(String::from))
        .await
        .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_list(
    webview: tauri::Webview,
    req: ListRequest,
) -> Result<DisputeListResult, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        list_cases_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_get(
    webview: tauri::Webview,
    req: GetRequest,
) -> Result<Option<DisputeCase>, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        get_case_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_save(
    webview: tauri::Webview,
    req: SaveRequest,
) -> Result<DisputeCase, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        save_case_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_mark_reminded(
    webview: tauri::Webview,
    req: MarkRemindedRequest,
) -> Result<DisputeCase, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        mark_reminded_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_delete(
    webview: tauri::Webview,
    req: DeleteRequest,
) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        delete_case_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_home(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "manut-disputes-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn sample_input(order: &str) -> DisputeCaseInput {
        DisputeCaseInput {
            id: None,
            marketplace: "shopee".into(),
            step: "shopee_return_decision".into(),
            order_number: order.into(),
            reason: "wrong_item".into(),
            request_at: Some("2026-12-26T09:00".into()),
            notice_at: None,
            refund_at: None,
            return_sent_at: None,
            return_arrived_at: Some("2026-12-26T14:30".into()),
            staff_asked_at: None,
            manual_deadline: None,
            outcome: "open".into(),
            outcome_at: None,
            amount_satang: Some(129_050),
            notes: "Box arrived open".into(),
            ticked_facts: None,
            fact_values: None,
            retention_dismissed_at: None,
        }
    }

    fn owner_gate(workspaces: &[&str]) -> WorkspaceRoleGate {
        let gate = WorkspaceRoleGate::new();
        gate.sync(SyncRolesRequest {
            entries: workspaces
                .iter()
                .map(|ws| WorkspaceRoleEntry {
                    workspace: (*ws).into(),
                    role: "owner".into(),
                })
                .collect(),
            clear: true,
            seq: 1,
        })
        .unwrap();
        gate
    }

    #[test]
    fn saves_lists_and_deletes_case_with_private_modes_and_leaves_nothing_behind() {
        let home = scratch_home("crud");
        let gate = owner_gate(&["shop-a"]);

        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "shop-a".into(),
                role: "owner".into(),
                item: sample_input("SHP-2026-0001"),
            },
        )
        .unwrap();
        assert_eq!(saved.version, CASE_VERSION);
        assert_eq!(saved.amount_satang, Some(129_050));
        assert_eq!(saved.outcome, "open");
        assert_eq!(saved.outcome_at, None);

        let root = disputes_root(&home, "shop-a").unwrap();
        let case_dir = root.join(&saved.id);
        let case_file = case_dir.join("case.json");
        assert!(case_file.is_file());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(home.join(".manut/seller")).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(home.join(".manut/seller/shop-a")).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(&root).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(&case_dir).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(&case_file).unwrap().permissions().mode() & 0o777, 0o600);
        }

        // Put an extra file inside the case folder (as S5 evidence files will live there) and verify delete removes all.
        fs::write(case_dir.join("evidence-01.jpg"), b"synthetic").unwrap();
        let listed = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "shop-a".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert_eq!(listed.cases, vec![saved.clone()]);
        assert!(listed.damaged.is_empty());
        assert!(!listed.truncated);

        delete_case_in(
            &home,
            &gate,
            DeleteRequest {
                workspace: "shop-a".into(),
                role: "owner".into(),
                case_id: saved.id.clone(),
            },
        )
        .unwrap();
        assert!(!case_dir.exists(), "case folder and all contents must be removed");
        let after = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "shop-a".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert!(after.cases.is_empty() && after.damaged.is_empty());

        // Attempting to save an id that was deleted must return not_found instead of recreating it.
        let mut stale = sample_input("ORD-STALE");
        stale.id = Some(saved.id);
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "shop-a".into(),
                    role: "owner".into(),
                    item: stale,
                },
            ),
            Err("not_found")
        );
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn accepts_1000_thai_chars_in_notes_and_normalizes_space_separated_dates() {
        let home = scratch_home("unicode-date");
        let gate = owner_gate(&["local"]);
        let thai_1000: String = "ก".repeat(1000);
        assert_eq!(thai_1000.chars().count(), 1000);
        assert_eq!(thai_1000.len(), 3000);

        let mut input = sample_input("SHP-TH-1");
        input.notes = thai_1000.clone();
        input.manual_deadline = Some("2026-12-28 18:00".into());
        input.notice_at = Some("2026-12-20 09:30".into());
        input.refund_at = Some("2026-12-24 12:15".into());

        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "local".into(),
                role: "owner".into(),
                item: input,
            },
        )
        .unwrap();
        assert_eq!(saved.notes, thai_1000);
        assert_eq!(saved.manual_deadline.as_deref(), Some("2026-12-28T18:00"));
        assert_eq!(saved.notice_at.as_deref(), Some("2026-12-20T09:30"));
        assert_eq!(saved.refund_at.as_deref(), Some("2026-12-24T12:15"));

        // 1,001 Thai chars and invalid calendar dates are refused.
        let mut too_long = sample_input("SHP-TH-2");
        too_long.notes = "ก".repeat(1001);
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    item: too_long,
                },
            ),
            Err("bad_input")
        );
        let mut bad_date = sample_input("SHP-TH-3");
        bad_date.manual_deadline = Some("2026-02-30 18:00".into());
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    item: bad_date,
                },
            ),
            Err("bad_input")
        );
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn two_workspaces_never_see_each_others_cases_and_colon_ids_never_collide() {
        let home = scratch_home("workspaces");
        let gate = owner_gate(&["pilot:alpha", "pilot_alpha"]);

        let a = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "pilot:alpha".into(),
                role: "owner".into(),
                item: sample_input("ORD-ALPHA"),
            },
        )
        .unwrap();
        let b = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "pilot_alpha".into(),
                role: "owner".into(),
                item: sample_input("ORD-BETA"),
            },
        )
        .unwrap();
        assert_ne!(
            disputes_root(&home, "pilot:alpha").unwrap(),
            disputes_root(&home, "pilot_alpha").unwrap()
        );

        let list_a = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "pilot:alpha".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        let list_b = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "pilot_alpha".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert_eq!(list_a.cases.len(), 1);
        assert_eq!(list_a.cases[0].id, a.id);
        assert_eq!(list_b.cases.len(), 1);
        assert_eq!(list_b.cases[0].id, b.id);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn helper_and_unknown_workspaces_are_refused_and_bad_sync_leaves_roles_intact() {
        let home = scratch_home("helper");
        let gate = WorkspaceRoleGate::new();

        // Unknown workspace is refused fail-closed even when claiming owner.
        assert_eq!(
            list_cases_in(
                &home,
                &gate,
                ListRequest {
                    workspace: "shop-unknown".into(),
                    role: "owner".into(),
                },
            ),
            Err("owner_only")
        );

        // Direct helper claim is refused on every operation.
        assert_eq!(
            list_cases_in(
                &home,
                &gate,
                ListRequest {
                    workspace: "shop-h".into(),
                    role: "helper".into(),
                },
            ),
            Err("owner_only")
        );
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "shop-h".into(),
                    role: "helper".into(),
                    item: sample_input("ORD-H"),
                },
            ),
            Err("owner_only")
        );
        assert_eq!(
            delete_case_in(
                &home,
                &gate,
                DeleteRequest {
                    workspace: "shop-h".into(),
                    role: "".into(),
                    case_id: "dc-1".into(),
                },
            ),
            Err("owner_only")
        );

        // Sync valid roles: shop-o as owner, shop-h as helper.
        gate.sync(SyncRolesRequest {
            entries: vec![
                WorkspaceRoleEntry {
                    workspace: "shop-o".into(),
                    role: "owner".into(),
                },
                WorkspaceRoleEntry {
                    workspace: "shop-h".into(),
                    role: "helper".into(),
                },
            ],
            clear: true,
            seq: 1,
        })
        .unwrap();

        // A failed sync (invalid role or seq == 0) must NOT wipe existing valid roles or advance last_seq.
        assert_eq!(
            gate.sync(SyncRolesRequest {
                entries: vec![WorkspaceRoleEntry {
                    workspace: "shop-o".into(),
                    role: "admin".into(),
                }],
                clear: true,
                seq: 2,
            }),
            Err("bad_input")
        );
        assert_eq!(
            gate.sync(SyncRolesRequest {
                entries: vec![],
                clear: true,
                seq: 0,
            }),
            Err("bad_input")
        );
        assert!(gate.check_owner("shop-o", "owner").is_ok());

        // Helper workspace is still refused even when claiming role "owner".
        assert_eq!(
            list_cases_in(
                &home,
                &gate,
                ListRequest {
                    workspace: "shop-h".into(),
                    role: "owner".into(),
                },
            ),
            Err("owner_only")
        );
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "shop-h".into(),
                    role: "owner".into(),
                    item: sample_input("ORD-FORGED"),
                },
            ),
            Err("owner_only")
        );

        // Sign-out clear with seq 2 revokes previously owned workspaces immediately.
        gate.sync(SyncRolesRequest {
            entries: vec![],
            clear: true,
            seq: 2,
        })
        .unwrap();
        assert_eq!(gate.check_owner("shop-o", "owner"), Err("owner_only"));

        // A late older owner sync (seq 1 <= last_seq 2) is refused with stale_sync and cannot reopen the gate.
        assert_eq!(
            gate.sync(SyncRolesRequest {
                entries: vec![WorkspaceRoleEntry {
                    workspace: "shop-o".into(),
                    role: "owner".into(),
                }],
                clear: true,
                seq: 1,
            }),
            Err("stale_sync")
        );
        assert_eq!(
            gate.sync(SyncRolesRequest {
                entries: vec![WorkspaceRoleEntry {
                    workspace: "shop-o".into(),
                    role: "owner".into(),
                }],
                clear: true,
                seq: 2,
            }),
            Err("stale_sync")
        );
        assert_eq!(gate.check_owner("shop-o", "owner"), Err("owner_only"));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn damaged_file_reports_error_and_is_never_overwritten_with_empty_or_new_data() {
        let home = scratch_home("damaged");
        let gate = owner_gate(&["shop-d"]);
        let root = ensure_disputes_root(&home, "shop-d").unwrap();
        let broken_dir = root.join("dc-broken");
        fs::create_dir(&broken_dir).unwrap();
        fs::write(broken_dir.join("case.json"), b"{not valid json").unwrap();

        let wrong_ver_dir = root.join("dc-future");
        fs::create_dir(&wrong_ver_dir).unwrap();
        fs::write(
            wrong_ver_dir.join("case.json"),
            br#"{"version":99,"id":"dc-future","marketplace":"shopee","step":"shopee_return_decision","orderNumber":"X","reason":"wrong_item","outcome":"open","notes":"","reminded":{},"createdAt":"2026-12-26T00:00:00Z","updatedAt":"2026-12-26T00:00:00Z"}"#,
        )
        .unwrap();

        // A stray file and a badly named folder are reported as non-deletable so UI never shows a broken Delete button.
        fs::write(root.join("stray-file"), b"junk").unwrap();
        fs::create_dir(root.join("BAD_NAME")).unwrap();

        let listed = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "shop-d".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert!(listed.cases.is_empty());
        assert_eq!(listed.damaged.len(), 4);
        assert!(listed.damaged.iter().any(|d| d.id == "dc-broken" && d.code == "damaged_json" && d.deletable));
        assert!(listed.damaged.iter().any(|d| d.id == "dc-future" && d.code == "unsupported_version" && d.deletable));
        assert!(listed.damaged.iter().any(|d| d.id == "stray-file" && d.code == "unreadable_file" && !d.deletable));
        assert!(listed.damaged.iter().any(|d| d.id == "BAD_NAME" && d.code == "bad_case_id" && !d.deletable));
        // File bytes remain untouched (never overwritten with empty JSON).
        assert_eq!(fs::read(broken_dir.join("case.json")).unwrap(), b"{not valid json");

        // Attempting to save over a damaged case ID must fail closed and leave the file intact.
        let mut overwrite = sample_input("ORD-OVERWRITE");
        overwrite.id = Some("dc-broken".into());
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "shop-d".into(),
                    role: "owner".into(),
                    item: overwrite,
                },
            ),
            Err("damaged_case")
        );
        assert_eq!(fs::read(broken_dir.join("case.json")).unwrap(), b"{not valid json");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn failed_first_write_removes_newly_created_empty_folder() {
        let home = scratch_home("fail-first");
        let root = ensure_disputes_root(&home, "local").unwrap();
        let fresh_dir = root.join("dc-fresh-fail");
        let dummy = DisputeCase {
            version: CASE_VERSION,
            id: "dc-fresh-fail".into(),
            marketplace: "shopee".into(),
            step: "shopee_return_decision".into(),
            order_number: "ORD-1".into(),
            reason: "wrong_item".into(),
            request_at: None,
            notice_at: None,
            refund_at: None,
            return_sent_at: None,
            return_arrived_at: None,
            staff_asked_at: None,
            manual_deadline: None,
            outcome: "open".into(),
            outcome_at: None,
            amount_satang: None,
            notes: String::new(),
            reminded: RemindedState::default(),
            evidence: Vec::new(),
            ticked_facts: Vec::new(),
            fact_values: FactValues::default(),
            retention_dismissed_at: None,
            created_at: "2026-12-26T00:00:00Z".into(),
            updated_at: "2026-12-26T00:00:00Z".into(),
        };
        assert_eq!(write_case_in_dir(&fresh_dir, &dummy, |_, _| Err("io_failed")), Err("io_failed"));
        assert!(!fresh_dir.exists(), "empty folder must be cleaned up when first write fails");
        let _ = fs::remove_dir_all(&home);
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_refused_and_existing_wide_dir_modes_are_tightened_on_list_and_save() {
        use std::os::unix::fs::PermissionsExt;
        let home = scratch_home("symlink");
        let gate = owner_gate(&["shop-w", "shop-link"]);

        // Pre-existing 0755 directories must be tightened to 0700 even on list_cases_in.
        let seller = home.join(".manut/seller/shop-w/disputes");
        fs::create_dir_all(&seller).unwrap();
        fs::set_permissions(home.join(".manut/seller"), fs::Permissions::from_mode(0o755)).unwrap();
        fs::set_permissions(&seller, fs::Permissions::from_mode(0o755)).unwrap();
        list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "shop-w".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert_eq!(fs::metadata(home.join(".manut/seller")).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&seller).unwrap().permissions().mode() & 0o777, 0o700);

        save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "shop-w".into(),
                role: "owner".into(),
                item: sample_input("ORD-TIGHT"),
            },
        )
        .unwrap();

        // A symlinked disputes directory is refused without touching its target.
        let elsewhere = home.join("elsewhere");
        fs::create_dir(&elsewhere).unwrap();
        let ws_link = home.join(".manut/seller/shop-link");
        fs::create_dir_all(&ws_link).unwrap();
        std::os::unix::fs::symlink(&elsewhere, ws_link.join("disputes")).unwrap();
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "shop-link".into(),
                    role: "owner".into(),
                    item: sample_input("ORD-LINK"),
                },
            ),
            Err("symlink_refused")
        );
        assert_eq!(fs::read_dir(&elsewhere).unwrap().count(), 0);

        // A symlinked case folder inside disputes is reported as non-deletable symlink_refused and never deleted.
        let root_ok = disputes_root(&home, "shop-w").unwrap();
        std::os::unix::fs::symlink(&elsewhere, root_ok.join("dc-evil")).unwrap();
        let listed = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "shop-w".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert!(listed.damaged.iter().any(|d| d.id == "dc-evil" && d.code == "symlink_refused" && !d.deletable));
        assert_eq!(
            delete_case_in(
                &home,
                &gate,
                DeleteRequest {
                    workspace: "shop-w".into(),
                    role: "owner".into(),
                    case_id: "dc-evil".into(),
                },
            ),
            Err("symlink_refused")
        );
        assert!(elsewhere.exists());
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn page_cannot_name_a_path_or_pass_unknown_fields_and_errors_never_leak_paths() {
        let home = scratch_home("nopath");
        let gate = owner_gate(&["local"]);

        // Serde deny_unknown_fields rejects any payload trying to pass a path or buyer PII field.
        assert!(serde_json::from_str::<ListRequest>(r#"{"workspace":"local","role":"owner","path":"/etc/passwd"}"#).is_err());
        assert!(serde_json::from_str::<DeleteRequest>(r#"{"workspace":"local","role":"owner","caseId":"dc-1","dir":"/tmp"}"#).is_err());
        assert!(serde_json::from_str::<DisputeCaseInput>(
            r#"{"marketplace":"shopee","step":"shopee_return_decision","orderNumber":"A","reason":"wrong_item","outcome":"open","buyerName":"Somchai"}"#
        ).is_err());

        for bad_ws in ["", "../etc", "a/b", "a\\b", "~/x", ".hidden", "C:drive", "ws\0x", "a b"] {
            let err = list_cases_in(
                &home,
                &gate,
                ListRequest {
                    workspace: bad_ws.into(),
                    role: "owner".into(),
                },
            )
            .unwrap_err();
            assert_eq!(err, "bad_workspace", "{bad_ws:?}");
            assert!(!err.contains(home.to_str().unwrap()));
        }

        for bad_id in ["", "../x", "a/b", "DC-UPPER", ".dot", "dc_under", "a\\b"] {
            let err = delete_case_in(
                &home,
                &gate,
                DeleteRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    case_id: bad_id.into(),
                },
            )
            .unwrap_err();
            assert_eq!(err, "bad_case_id", "{bad_id:?}");
        }
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn mark_reminded_is_idempotent_resets_when_deadline_changes_and_serializes_with_save() {
        let home = scratch_home("remind");
        let gate = std::sync::Arc::new(owner_gate(&["local"]));
        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "local".into(),
                role: "owner".into(),
                item: sample_input("ORD-REM"),
            },
        )
        .unwrap();

        let r1 = mark_reminded_in(
            &home,
            &gate,
            MarkRemindedRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: saved.id.clone(),
                deadline_iso: "2026-12-28T07:30:00Z".into(),
                buckets: vec!["now".into()],
            },
        )
        .unwrap();
        assert_eq!(r1.reminded.buckets, vec!["now"]);

        // Second delivery of the same bucket does not duplicate.
        let r2 = mark_reminded_in(
            &home,
            &gate,
            MarkRemindedRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: saved.id.clone(),
                deadline_iso: "2026-12-28T07:30:00Z".into(),
                buckets: vec!["now".into(), "24h".into()],
            },
        )
        .unwrap();
        assert_eq!(r2.reminded.buckets, vec!["now", "24h"]);

        // Concurrent save and mark_reminded serialize through io_lock without losing updates.
        let h1 = home.clone();
        let g1 = gate.clone();
        let id1 = saved.id.clone();
        let t_save = std::thread::spawn(move || {
            let mut upd = sample_input("ORD-REM-UPDATED");
            upd.id = Some(id1);
            upd.outcome = "won".into();
            save_case_in(
                &h1,
                &g1,
                SaveRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    item: upd,
                },
            )
            .unwrap();
        });
        let h2 = home.clone();
        let g2 = gate.clone();
        let id2 = saved.id.clone();
        let t_mark = std::thread::spawn(move || {
            mark_reminded_in(
                &h2,
                &g2,
                MarkRemindedRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    case_id: id2,
                    deadline_iso: "2026-12-28T07:30:00Z".into(),
                    buckets: vec!["6h".into()],
                },
            )
            .unwrap();
        });
        t_save.join().unwrap();
        t_mark.join().unwrap();
        let after = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "local".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert_eq!(after.cases.len(), 1);
        assert_eq!(after.cases[0].outcome, "won");
        assert!(after.cases[0].reminded.buckets.contains(&"6h".to_string()));

        // A changed deadline resets the buckets for the new deadline.
        let r3 = mark_reminded_in(
            &home,
            &gate,
            MarkRemindedRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: saved.id.clone(),
                deadline_iso: "2026-12-30T07:30:00Z".into(),
                buckets: vec!["now".into()],
            },
        )
        .unwrap();
        assert_eq!(r3.reminded.deadline_iso.as_deref(), Some("2026-12-30T07:30:00Z"));
        assert_eq!(r3.reminded.buckets, vec!["now"]);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn enforces_case_limit_plus_one_and_flags_truncated_list() {
        let home = scratch_home("cap");
        let gate = owner_gate(&["local"]);
        let root = ensure_disputes_root(&home, "local").unwrap();
        // Seed MAX_CASES_PER_WORKSPACE empty case directories quickly, then confirm one more is refused.
        for i in 0..MAX_CASES_PER_WORKSPACE {
            fs::create_dir(root.join(format!("dc-seed-{i}"))).unwrap();
        }
        assert_eq!(
            save_case_in(
                &home,
                &gate,
                SaveRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    item: sample_input("ORD-OVER-CAP"),
                },
            ),
            Err("too_many_cases")
        );
        // Adding one extra directory directly on disk sets `truncated: true` on list instead of silently dropping it.
        fs::create_dir(root.join("dc-seed-extra")).unwrap();
        let listed = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "local".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert!(listed.truncated);
        assert!(!listed.scan_limited);
        assert_eq!(listed.damaged.len(), MAX_CASES_PER_WORKSPACE);

        // Exceeding MAX_SCAN_ENTRIES with hidden/stray entries triggers `scan_limited: true` on list and refuses
        // creating new cases with `too_many_entries` without scanning unboundedly.
        let home_scan = scratch_home("scan-cap");
        let root_scan = ensure_disputes_root(&home_scan, "local").unwrap();
        for i in 0..=MAX_SCAN_ENTRIES {
            fs::write(root_scan.join(format!(".stray-{i}")), b"x").unwrap();
        }
        let scanned = list_cases_in(
            &home_scan,
            &gate,
            ListRequest {
                workspace: "local".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert!(scanned.scan_limited);
        assert!(scanned.truncated);
        assert_eq!(
            save_case_in(
                &home_scan,
                &gate,
                SaveRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    item: sample_input("ORD-OVER-SCAN"),
                },
            ),
            Err("too_many_entries")
        );
        let _ = fs::remove_dir_all(&home_scan);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn get_case_reads_single_case_and_refuses_unknown_fields_and_missing_returns_none() {
        let home = scratch_home("get-one");
        let gate = owner_gate(&["local"]);
        assert!(serde_json::from_str::<GetRequest>(
            r#"{"workspace":"local","role":"owner","caseId":"dc-1","path":"/tmp"}"#
        )
        .is_err());

        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "local".into(),
                role: "owner".into(),
                item: sample_input("ORD-ONE"),
            },
        )
        .unwrap();
        let fetched = get_case_in(
            &home,
            &gate,
            GetRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: saved.id.clone(),
            },
        )
        .unwrap();
        assert_eq!(fetched, Some(saved));
        let missing = get_case_in(
            &home,
            &gate,
            GetRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: "dc-does-not-exist".into(),
            },
        )
        .unwrap();
        assert_eq!(missing, None);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn queued_ops_see_revocation_under_io_lock_and_leave_files_unchanged() {
        use std::sync::{mpsc, Arc};

        let home = scratch_home("revoke-queued");
        let gate = Arc::new(owner_gate(&["local"]));
        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "local".into(),
                role: "owner".into(),
                item: sample_input("ORD-LOCK-ORIG"),
            },
        )
        .unwrap();
        let case_file = disputes_root(&home, "local").unwrap().join(&saved.id).join("case.json");
        let orig_bytes = fs::read(&case_file).unwrap();

        let mut seq = 1u64;
        for op_name in ["list", "get", "save", "mark", "delete"] {
            seq += 1;
            gate.sync(SyncRolesRequest {
                entries: vec![WorkspaceRoleEntry {
                    workspace: "local".into(),
                    role: "owner".into(),
                }],
                clear: true,
                seq,
            })
            .unwrap();

            // Hold io_lock() so the queued operation passes its pre-check and blocks waiting for io_lock().
            let hold = io_lock().lock().unwrap_or_else(|e| e.into_inner());
            let (before_tx, before_rx) = mpsc::channel();
            let h_op = home.clone();
            let g_op = gate.clone();
            let cid = saved.id.clone();
            let op_thread = std::thread::spawn(move || {
                TEST_BEFORE_IO_LOCK.with(|slot| *slot.borrow_mut() = Some(before_tx));
                match op_name {
                    "list" => list_cases_in(
                        &h_op,
                        &g_op,
                        ListRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                        },
                    )
                    .map(|_| ()),
                    "get" => get_case_in(
                        &h_op,
                        &g_op,
                        GetRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                        },
                    )
                    .map(|_| ()),
                    "save" => {
                        let mut upd = sample_input("ORD-SHOULD-NOT-SAVE");
                        upd.id = Some(cid);
                        save_case_in(
                            &h_op,
                            &g_op,
                            SaveRequest {
                                workspace: "local".into(),
                                role: "owner".into(),
                                item: upd,
                            },
                        )
                        .map(|_| ())
                    }
                    "mark" => mark_reminded_in(
                        &h_op,
                        &g_op,
                        MarkRemindedRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                            deadline_iso: "2026-12-28T07:30:00Z".into(),
                            buckets: vec!["now".into()],
                        },
                    )
                    .map(|_| ()),
                    "delete" => delete_case_in(
                        &h_op,
                        &g_op,
                        DeleteRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                        },
                    ),
                    _ => unreachable!(),
                }
            });

            // Wait deterministically until the queued op has passed its pre-check and is about to block on io_lock().
            before_rx.recv().unwrap();

            // Revoke ownership concurrently: role state clears immediately while sync waits on the io_lock() barrier.
            seq += 1;
            let revoke_seq = seq;
            let (revoked_tx, revoked_rx) = mpsc::channel();
            let g_rev = gate.clone();
            let rev_thread = std::thread::spawn(move || {
                TEST_AFTER_ROLE_SYNC.with(|slot| *slot.borrow_mut() = Some(revoked_tx));
                g_rev.sync(SyncRolesRequest {
                    entries: vec![],
                    clear: true,
                    seq: revoke_seq,
                })
            });
            revoked_rx.recv().unwrap();
            assert_eq!(gate.check_owner("local", "owner"), Err("owner_only"));

            // Release io_lock(): queued op must wake up, re-check under lock, return owner_only, and change nothing.
            drop(hold);
            assert_eq!(op_thread.join().unwrap(), Err("owner_only"), "queued {op_name} must fail after revoke");
            assert_eq!(rev_thread.join().unwrap(), Ok(()));
            assert_eq!(fs::read(&case_file).unwrap(), orig_bytes, "queued {op_name} must not modify files");
        }
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn every_dispute_command_enforces_main_window_only_first() {
        let src = include_str!("disputes.rs");
        for command in [
            "pub async fn dispute_sync_roles(",
            "pub async fn dispute_list(",
            "pub async fn dispute_get(",
            "pub async fn dispute_save(",
            "pub async fn dispute_mark_reminded(",
            "pub async fn dispute_delete(",
        ] {
            let start = src.find(command).unwrap_or_else(|| panic!("missing {command}"));
            let body = &src[start..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let guard = body
                .find("crate::main_window_only(webview.label())?;")
                .unwrap_or_else(|| panic!("{command} missing main_window_only guard"));
            if let Some(work) = body.find("spawn_blocking").or_else(|| body.find("global_role_gate")) {
                assert!(guard < work, "{command} checks main_window_only too late");
            }
        }
    }

    #[test]
    fn sent_waiting_outcome_round_trips_without_closing_case_and_can_reopen() {
        let home = scratch_home("sent-waiting");
        let gate = owner_gate(&["shop-sw"]);

        let mut input = sample_input("SHP-WAIT-1");
        input.outcome = "sent_waiting".into();
        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "shop-sw".into(),
                role: "owner".into(),
                item: input,
            },
        )
        .unwrap();
        assert_eq!(saved.outcome, "sent_waiting");
        assert_eq!(saved.outcome_at, None);
        assert_eq!(saved.retention_dismissed_at, None);

        // Transitioning to a closed outcome stamps outcome_at; moving back to sent_waiting or open clears it.
        let mut close_in = sample_input("SHP-WAIT-1");
        close_in.id = Some(saved.id.clone());
        close_in.outcome = "won".into();
        let closed = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "shop-sw".into(),
                role: "owner".into(),
                item: close_in,
            },
        )
        .unwrap();
        assert_eq!(closed.outcome, "won");
        assert!(closed.outcome_at.is_some());

        let mut reopen_in = sample_input("SHP-WAIT-1");
        reopen_in.id = Some(saved.id.clone());
        reopen_in.outcome = "open".into();
        let reopened = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "shop-sw".into(),
                role: "owner".into(),
                item: reopen_in,
            },
        )
        .unwrap();
        assert_eq!(reopened.outcome, "open");
        assert_eq!(reopened.outcome_at, None);

        let _ = fs::remove_dir_all(&home);
    }
}
