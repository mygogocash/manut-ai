//! Scoped single-use photo-read grant boundary (item #1161, UX I01).
//!
//! Enforces at the desktop filesystem boundary that a photo inspection grant:
//! - Is strictly bound to `(job_id, canonical_folder, directory_identity, operation="photo_read", expires_at_ms, revision)`.
//! - Never persists to disk and never creates standing or background access (max lifetime 15 minutes, in-memory only).
//! - Consumes atomically at most once across simultaneous clients or threads (`Active -> Consumed` inside the mutex
//!   BEFORE touching the filesystem, so racing callers can never trigger more than one read).
//! - Fails closed on second attempt, another job, revision mismatch, changed or swapped directory, symlinked folder,
//!   expired grant, closed job, or revoked access.
//! - Inspects ONLY immediate photo files (allowlisted extensions, non-recursive, skipping symlinks and non-files),
//!   returning minimal metadata only (folder basename, file basenames, count, total bytes) with ZERO raw image bytes,
//!   ZERO generated previews, and ZERO full filesystem paths in results, errors, or diagnostics.
use crate::folder_read;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Strict operation name accepted by this boundary. Any other operation is refused fail-closed.
pub const PHOTO_READ_OP: &str = "photo_read";
/// Maximum allowed single-use grant lifetime (15 minutes). Prevents persistent or standing grants.
pub const MAX_GRANT_DURATION_MS: u64 = 15 * 60 * 1_000;
/// Maximum number of grants retained in memory (bounded FIFO eviction).
pub const MAX_GRANTS: usize = 128;
/// Maximum number of closed jobs tracked in memory (bounded FIFO eviction).
pub const MAX_CLOSED_JOBS: usize = 256;
/// Maximum photo metadata entries returned in one scoped folder inspection.
pub const MAX_PHOTOS_PER_READ: usize = 64;

const PHOTO_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "heic", "heif", "gif"];

/// Platform capability reported to the desktop UI so unsupported runtimes keep Allow disabled.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoReadCapability {
    pub supported: bool,
    pub reason: String,
    pub max_duration_ms: u64,
}

/// Request to issue a single-use photo-read grant after `approval-core` settled an owner's Allow decision.
/// Wall time is always read authoritatively on the Rust side (`unix_now_ms()`); clients cannot supply `now_ms`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueGrantRequest {
    pub job_id: String,
    pub request_id: String,
    pub revision: u64,
    pub folder_path: String,
    pub operation: String,
    pub member: String,
    pub purpose: String,
    pub expires_at_ms: u64,
}

/// Minimal metadata returned when a grant is issued (never leaks full filesystem path).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IssuedGrant {
    pub grant_id: String,
    pub job_id: String,
    pub request_id: String,
    pub revision: u64,
    pub folder_label: String,
    pub operation: String,
    pub expires_at_ms: u64,
}

/// Request to consume a single-use photo-read grant once.
/// Wall time is always read authoritatively on the Rust side (`unix_now_ms()`); clients cannot supply `now_ms`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsumeGrantRequest {
    pub grant_id: String,
    pub job_id: String,
    pub revision: u64,
    pub folder_path: String,
    pub operation: String,
}

/// Minimal metadata returned from a single scoped photo-folder inspection.
/// Carries zero raw image bytes, zero thumbnails/previews, and zero absolute filesystem paths.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoReadOutcome {
    pub grant_id: String,
    pub job_id: String,
    pub folder_label: String,
    pub operation: String,
    pub files_inspected: usize,
    pub photo_names: Vec<String>,
    pub total_bytes: u64,
    pub skipped_symlinks: usize,
    pub read_at_ms: u64,
    pub single_use_consumed: bool,
}

/// Request to revoke a single grant, close a job, or revoke all active photo-read grants.
/// Wall time is always read authoritatively on the Rust side (`unix_now_ms()`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevokeGrantRequest {
    #[serde(default)]
    pub grant_id: Option<String>,
    #[serde(default)]
    pub job_id: Option<String>,
    #[serde(default)]
    pub close_job: bool,
    #[serde(default)]
    pub revoke_all: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RevokeGrantOutcome {
    pub revoked_count: usize,
    pub job_closed: bool,
}

/// Fail-closed refusal codes (never include filesystem paths or image data in Display text).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GrantError {
    InvalidRequest,
    WrongOperation,
    DurationTooLong,
    InvalidFolder,
    SymlinkNotAllowed,
    TargetMissing,
    TargetChanged,
    UnknownGrant,
    DuplicateRequest,
    AlreadyConsumed,
    WrongJob,
    RevisionMismatch,
    Expired,
    JobClosed,
    AccessRevoked,
    OsPermissionRefused,
    ReadFailed,
}

impl GrantError {
    pub fn code(self) -> &'static str {
        match self {
            GrantError::InvalidRequest => "invalid_request",
            GrantError::WrongOperation => "wrong_operation",
            GrantError::DurationTooLong => "duration_too_long",
            GrantError::InvalidFolder => "invalid_folder",
            GrantError::SymlinkNotAllowed => "symlink_not_allowed",
            GrantError::TargetMissing => "target_missing",
            GrantError::TargetChanged => "target_changed",
            GrantError::UnknownGrant => "unknown_grant",
            GrantError::DuplicateRequest => "duplicate_request",
            GrantError::AlreadyConsumed => "already_consumed",
            GrantError::WrongJob => "wrong_job",
            GrantError::RevisionMismatch => "revision_mismatch",
            GrantError::Expired => "expired",
            GrantError::JobClosed => "job_closed",
            GrantError::AccessRevoked => "access_revoked",
            GrantError::OsPermissionRefused => "os_permission_refused",
            GrantError::ReadFailed => "read_failed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RevokeReason {
    JobClosed,
    AccessRevoked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GrantState {
    Active,
    Consumed { at_ms: u64, files_inspected: usize },
    Revoked { at_ms: u64, reason: RevokeReason },
}

/// Platform directory identity to defeat directory swap TOCTOU at the same path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DirIdentity {
    #[cfg(unix)]
    dev: u64,
    #[cfg(unix)]
    ino: u64,
}

fn dir_identity(path: &Path) -> Result<DirIdentity, GrantError> {
    let meta = std::fs::metadata(path).map_err(map_fs_error)?;
    if !meta.is_dir() {
        return Err(GrantError::InvalidFolder);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(DirIdentity {
            dev: meta.dev(),
            ino: meta.ino(),
        })
    }
    #[cfg(not(unix))]
    {
        Ok(DirIdentity {})
    }
}

#[derive(Debug, Clone)]
struct StoredGrant {
    grant_id: String,
    job_id: String,
    revision: u64,
    operation: String,
    canonical_folder: PathBuf,
    folder_identity: DirIdentity,
    folder_label: String,
    expires_at_ms: u64,
    state: GrantState,
}

#[derive(Default)]
struct StoreInner {
    grants: HashMap<String, StoredGrant>,
    order: VecDeque<String>,
    used_requests: HashSet<String>,
    used_request_order: VecDeque<String>,
    closed_jobs: HashSet<String>,
    closed_job_order: VecDeque<String>,
}

/// Thread-safe, in-memory-only single-use grant store.
pub struct PhotoReadGrantStore {
    inner: Mutex<StoreInner>,
    seq: AtomicU64,
}

impl Default for PhotoReadGrantStore {
    fn default() -> Self {
        Self::new()
    }
}

impl PhotoReadGrantStore {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(StoreInner::default()),
            seq: AtomicU64::new(1),
        }
    }

    pub fn capability() -> PhotoReadCapability {
        PhotoReadCapability {
            supported: true,
            reason: "rust_atomic_single_use".to_string(),
            max_duration_ms: MAX_GRANT_DURATION_MS,
        }
    }

    /// Issues an active single-use grant using authoritative Rust wall time (`unix_now_ms()`).
    pub fn issue(&self, req: IssueGrantRequest) -> Result<IssuedGrant, GrantError> {
        self.issue_at(req, unix_now_ms())
    }

    /// Deterministic clock helper for internal tests; never exposed over Tauri IPC.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) fn issue_at(&self, req: IssueGrantRequest, now_ms: u64) -> Result<IssuedGrant, GrantError> {
        if req.job_id.trim().is_empty()
            || req.request_id.trim().is_empty()
            || req.revision == 0
            || req.member.trim().is_empty()
            || req.purpose.trim().is_empty()
        {
            return Err(GrantError::InvalidRequest);
        }
        if req.operation != PHOTO_READ_OP {
            return Err(GrantError::WrongOperation);
        }
        if req.expires_at_ms <= now_ms {
            return Err(GrantError::Expired);
        }
        if req.expires_at_ms.saturating_sub(now_ms) > MAX_GRANT_DURATION_MS {
            return Err(GrantError::DurationTooLong);
        }

        let (canonical_folder, folder_identity, folder_label) = validate_folder_path(&req.folder_path)?;

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.closed_jobs.contains(&req.job_id) {
            return Err(GrantError::JobClosed);
        }
        // Settle once per approval request_id: never mint two grants for the same approval request.
        if !guard.used_requests.insert(req.request_id.clone()) {
            return Err(GrantError::DuplicateRequest);
        }
        guard.used_request_order.push_back(req.request_id.clone());
        while guard.used_requests.len() > MAX_CLOSED_JOBS {
            if let Some(old) = guard.used_request_order.pop_front() {
                guard.used_requests.remove(&old);
            } else {
                break;
            }
        }

        let id_num = self.seq.fetch_add(1, Ordering::Relaxed);
        let grant_id = format!("prg-{id_num}");
        let stored = StoredGrant {
            grant_id: grant_id.clone(),
            job_id: req.job_id.clone(),
            revision: req.revision,
            operation: PHOTO_READ_OP.to_string(),
            canonical_folder,
            folder_identity,
            folder_label: folder_label.clone(),
            expires_at_ms: req.expires_at_ms,
            state: GrantState::Active,
        };

        guard.grants.insert(grant_id.clone(), stored);
        guard.order.push_back(grant_id.clone());
        evict_grants(&mut guard);

        Ok(IssuedGrant {
            grant_id,
            job_id: req.job_id,
            request_id: req.request_id,
            revision: req.revision,
            folder_label,
            operation: PHOTO_READ_OP.to_string(),
            expires_at_ms: req.expires_at_ms,
        })
    }

    /// Atomically consumes a grant at most once using authoritative Rust wall time (`unix_now_ms()`).
    pub fn consume(&self, req: ConsumeGrantRequest) -> Result<PhotoReadOutcome, GrantError> {
        self.consume_at(req, unix_now_ms())
    }

    /// Deterministic clock helper for internal tests; never exposed over Tauri IPC.
    /// The `Active -> Consumed` state transition happens inside the mutex BEFORE any filesystem read so racing
    /// threads or clients can trigger at most one read.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) fn consume_at(&self, req: ConsumeGrantRequest, now_ms: u64) -> Result<PhotoReadOutcome, GrantError> {
        if req.grant_id.trim().is_empty() || req.job_id.trim().is_empty() || req.revision == 0 {
            return Err(GrantError::InvalidRequest);
        }
        if req.operation != PHOTO_READ_OP {
            return Err(GrantError::WrongOperation);
        }

        // Validate and claim the single-use slot atomically before touching folder entries.
        let (canonical_folder, folder_label) = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if guard.closed_jobs.contains(&req.job_id) {
                return Err(GrantError::JobClosed);
            }
            let grant = guard.grants.get_mut(&req.grant_id).ok_or(GrantError::UnknownGrant)?;

            match grant.state {
                GrantState::Consumed { .. } => return Err(GrantError::AlreadyConsumed),
                GrantState::Revoked {
                    reason: RevokeReason::JobClosed,
                    ..
                } => return Err(GrantError::JobClosed),
                GrantState::Revoked {
                    reason: RevokeReason::AccessRevoked,
                    ..
                } => return Err(GrantError::AccessRevoked),
                GrantState::Active => {}
            }

            if grant.operation != PHOTO_READ_OP {
                return Err(GrantError::WrongOperation);
            }
            if grant.job_id != req.job_id {
                return Err(GrantError::WrongJob);
            }
            if grant.revision != req.revision {
                return Err(GrantError::RevisionMismatch);
            }
            if now_ms >= grant.expires_at_ms {
                grant.state = GrantState::Revoked {
                    at_ms: now_ms,
                    reason: RevokeReason::AccessRevoked,
                };
                return Err(GrantError::Expired);
            }

            let (req_canonical, req_identity, _) = validate_folder_path(&req.folder_path)?;
            if req_canonical != grant.canonical_folder || req_identity != grant.folder_identity {
                return Err(GrantError::TargetChanged);
            }

            // Atomic consume-once transition BEFORE releasing lock and BEFORE reading entries.
            grant.state = GrantState::Consumed {
                at_ms: now_ms,
                files_inspected: 0,
            };
            (grant.canonical_folder.clone(), grant.folder_label.clone())
        };

        let inspection = inspect_photos_in_folder(&canonical_folder)?;

        // Update consumed count best-effort (slot is already permanently consumed).
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(grant) = guard.grants.get_mut(&req.grant_id) {
                grant.state = GrantState::Consumed {
                    at_ms: now_ms,
                    files_inspected: inspection.files_inspected,
                };
            }
        }

        Ok(PhotoReadOutcome {
            grant_id: req.grant_id,
            job_id: req.job_id,
            folder_label,
            operation: PHOTO_READ_OP.to_string(),
            files_inspected: inspection.files_inspected,
            photo_names: inspection.photo_names,
            total_bytes: inspection.total_bytes,
            skipped_symlinks: inspection.skipped_symlinks,
            read_at_ms: now_ms,
            single_use_consumed: true,
        })
    }

    /// Revokes one grant, closes a job (ending all its active grants), or revokes all active grants on access loss.
    pub fn revoke(&self, req: RevokeGrantRequest) -> RevokeGrantOutcome {
        self.revoke_at(req, unix_now_ms())
    }

    /// Deterministic clock helper for internal tests; never exposed over Tauri IPC.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) fn revoke_at(&self, req: RevokeGrantRequest, now_ms: u64) -> RevokeGrantOutcome {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut revoked_count = 0usize;
        let mut job_closed = false;

        if req.close_job {
            if let Some(ref job_id) = req.job_id {
                if !job_id.trim().is_empty() {
                    if guard.closed_jobs.insert(job_id.clone()) {
                        guard.closed_job_order.push_back(job_id.clone());
                        while guard.closed_jobs.len() > MAX_CLOSED_JOBS {
                            if let Some(old) = guard.closed_job_order.pop_front() {
                                guard.closed_jobs.remove(&old);
                            } else {
                                break;
                            }
                        }
                    }
                    job_closed = true;
                }
            }
        }

        for grant in guard.grants.values_mut() {
            if !matches!(grant.state, GrantState::Active) {
                continue;
            }
            let matches_grant = req.grant_id.as_deref() == Some(grant.grant_id.as_str());
            let matches_job = req.job_id.as_deref() == Some(grant.job_id.as_str());
            if req.revoke_all || matches_grant || matches_job {
                let reason = if req.close_job && matches_job {
                    RevokeReason::JobClosed
                } else {
                    RevokeReason::AccessRevoked
                };
                grant.state = GrantState::Revoked { at_ms: now_ms, reason };
                revoked_count += 1;
            }
        }

        RevokeGrantOutcome {
            revoked_count,
            job_closed,
        }
    }
}

fn evict_grants(guard: &mut StoreInner) {
    while guard.grants.len() > MAX_GRANTS {
        // Prefer evicting non-active grants first before evicting oldest active entries.
        if let Some(pos) = guard
            .order
            .iter()
            .position(|id| guard.grants.get(id).is_some_and(|g| !matches!(g.state, GrantState::Active)))
        {
            if let Some(id) = guard.order.remove(pos) {
                guard.grants.remove(&id);
                continue;
            }
        }
        if let Some(oldest) = guard.order.pop_front() {
            guard.grants.remove(&oldest);
        } else {
            break;
        }
    }
}

fn validate_folder_path(raw: &str) -> Result<(PathBuf, DirIdentity, String), GrantError> {
    if raw.is_empty() || raw.contains('\0') {
        return Err(GrantError::InvalidFolder);
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(GrantError::InvalidFolder);
    }
    // Reject if the target folder itself is a symlink (prevents pointing the granted folder elsewhere).
    let link_meta = std::fs::symlink_metadata(path).map_err(map_fs_error)?;
    if link_meta.file_type().is_symlink() {
        return Err(GrantError::SymlinkNotAllowed);
    }
    if !link_meta.is_dir() {
        return Err(GrantError::InvalidFolder);
    }
    let canonical = std::fs::canonicalize(path).map_err(map_fs_error)?;
    let identity = dir_identity(&canonical)?;
    let label = canonical
        .file_name()
        .and_then(|s| s.to_str())
        .map(sanitize_label)
        .filter(|s| !s.is_empty())
        .ok_or(GrantError::InvalidFolder)?;
    Ok((canonical, identity, label))
}

struct FolderInspection {
    files_inspected: usize,
    photo_names: Vec<String>,
    total_bytes: u64,
    skipped_symlinks: usize,
}

fn inspect_photos_in_folder(canonical_folder: &Path) -> Result<FolderInspection, GrantError> {
    let entries = std::fs::read_dir(canonical_folder).map_err(map_fs_error)?;
    let mut photo_names: Vec<String> = Vec::new();
    let mut total_bytes: u64 = 0;
    let mut skipped_symlinks: usize = 0;

    for item in entries {
        let entry = match item {
            Ok(e) => e,
            Err(e) => return Err(map_fs_error(e)),
        };
        let ft = match entry.file_type() {
            Ok(ft) => ft,
            Err(e) => {
                if folder_read::is_permission_refused(&e) {
                    return Err(GrantError::OsPermissionRefused);
                }
                continue;
            }
        };
        if ft.is_symlink() {
            skipped_symlinks += 1;
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        let path = entry.path();
        if !is_photo_file(&path) {
            continue;
        }
        // Defense-in-depth: confirm canonicalized file remains a direct child of the granted canonical folder.
        let canonical_entry = match std::fs::canonicalize(&path) {
            Ok(c) => c,
            Err(_) => continue,
        };
        if canonical_entry.parent() != Some(canonical_folder) {
            skipped_symlinks += 1;
            continue;
        }
        let meta = match std::fs::symlink_metadata(&path) {
            Ok(m) if !m.file_type().is_symlink() && m.is_file() => m,
            _ => continue,
        };
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            let safe = sanitize_label(name);
            if !safe.is_empty() && photo_names.len() < MAX_PHOTOS_PER_READ {
                photo_names.push(safe);
                total_bytes = total_bytes.saturating_add(meta.len());
            }
        }
    }

    photo_names.sort();
    let files_inspected = photo_names.len();
    Ok(FolderInspection {
        files_inspected,
        photo_names,
        total_bytes,
        skipped_symlinks,
    })
}

fn is_photo_file(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    PHOTO_EXTENSIONS.contains(&lower.as_str())
}

fn sanitize_label(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_control() && !matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}'))
        .take(120)
        .collect::<String>()
        .trim()
        .to_string()
}

fn map_fs_error(e: std::io::Error) -> GrantError {
    if folder_read::is_permission_refused(&e) {
        GrantError::OsPermissionRefused
    } else if folder_read::is_missing(&e) {
        GrantError::TargetMissing
    } else {
        GrantError::ReadFailed
    }
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(u64::MAX as u128) as u64)
        .unwrap_or(0)
}

fn global_store() -> &'static PhotoReadGrantStore {
    static STORE: OnceLock<PhotoReadGrantStore> = OnceLock::new();
    STORE.get_or_init(PhotoReadGrantStore::new)
}

/// Reports whether this runtime enforces single-use atomic photo-read grants.
#[tauri::command]
pub fn photo_read_capability() -> PhotoReadCapability {
    PhotoReadGrantStore::capability()
}

/// Issues a scoped single-use grant bound to one job and canonical folder. Never includes paths in error strings.
#[tauri::command]
pub async fn photo_read_grant_issue(
    webview: tauri::Webview,
    req: IssueGrantRequest,
) -> Result<IssuedGrant, String> {
    crate::main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        global_store()
            .issue(req)
            .map_err(|e| e.code().to_string())
    })
    .await
    .map_err(|_| GrantError::ReadFailed.code().to_string())?
}

/// Atomically consumes a single-use grant once and returns minimal photo metadata only (never raw images or full paths).
#[tauri::command]
pub async fn photo_read_grant_consume(
    webview: tauri::Webview,
    req: ConsumeGrantRequest,
) -> Result<PhotoReadOutcome, String> {
    crate::main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        global_store()
            .consume(req)
            .map_err(|e| e.code().to_string())
    })
    .await
    .map_err(|_| GrantError::ReadFailed.code().to_string())?
}

/// Revokes a grant, closes a job, or revokes all active photo-read grants.
#[tauri::command]
pub async fn photo_read_grant_revoke(
    webview: tauri::Webview,
    req: RevokeGrantRequest,
) -> Result<RevokeGrantOutcome, String> {
    crate::main_window_only(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || global_store().revoke(req))
        .await
        .map_err(|_| GrantError::ReadFailed.code().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};
    use std::thread;

    const NOW: u64 = 1_760_000_000_000;

    fn make_fixture_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "manut-photo-grant-{}-{name}-{}",
            std::process::id(),
            unix_now_ms()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("pad-thai.jpg"), b"\xFF\xD8\xFFsynthetic-jpg").unwrap();
        std::fs::write(dir.join("mango-rice.png"), b"\x89PNGsynthetic-png").unwrap();
        std::fs::write(dir.join("notes.txt"), b"not a photo").unwrap();
        std::fs::write(dir.join(".env"), b"SECRET=should_never_be_listed").unwrap();
        std::fs::create_dir_all(dir.join("nested")).unwrap();
        std::fs::write(dir.join("nested").join("deep.jpg"), b"nested-ignored").unwrap();
        dir
    }

    fn issue_req(job_id: &str, folder: &Path, expires_at_ms: u64) -> IssueGrantRequest {
        IssueGrantRequest {
            job_id: job_id.to_string(),
            request_id: format!("req-{job_id}"),
            revision: 1,
            folder_path: folder.to_string_lossy().to_string(),
            operation: PHOTO_READ_OP.to_string(),
            member: "Pim".to_string(),
            purpose: "Inspect one photo folder for today's menu post".to_string(),
            expires_at_ms,
        }
    }

    #[test]
    fn unknown_or_ungranted_consume_performs_zero_reads_and_never_leaks_paths() {
        let store = PhotoReadGrantStore::new();
        let dir = make_fixture_dir("ungranted");
        let err = store
            .consume_at(
                ConsumeGrantRequest {
                    grant_id: "prg-missing".to_string(),
                    job_id: "job-1".to_string(),
                    revision: 1,
                    folder_path: dir.to_string_lossy().to_string(),
                    operation: PHOTO_READ_OP.to_string(),
                },
                NOW + 1_000,
            )
            .unwrap_err();
        assert_eq!(err, GrantError::UnknownGrant);
        assert!(!err.code().contains(&dir.to_string_lossy().to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn single_use_grant_reads_only_immediate_photos_once_and_refuses_second_attempt() {
        let store = PhotoReadGrantStore::new();
        let dir = make_fixture_dir("once");
        let issued = store.issue_at(issue_req("job-1", &dir, NOW + 300_000), NOW).unwrap();
        assert_eq!(issued.operation, PHOTO_READ_OP);
        assert!(!issued.folder_label.contains(std::path::MAIN_SEPARATOR));

        let res = store
            .consume_at(
                ConsumeGrantRequest {
                    grant_id: issued.grant_id.clone(),
                    job_id: "job-1".to_string(),
                    revision: 1,
                    folder_path: dir.to_string_lossy().to_string(),
                    operation: PHOTO_READ_OP.to_string(),
                },
                NOW + 1_000,
            )
            .unwrap();
        assert_eq!(res.files_inspected, 2);
        assert_eq!(res.photo_names, vec!["mango-rice.png", "pad-thai.jpg"]);
        assert!(res.single_use_consumed);
        assert!(res.total_bytes > 0);
        // Zero full paths in returned metadata.
        let serialized = serde_json::to_string(&res).unwrap();
        assert!(!serialized.contains(&dir.to_string_lossy().to_string()));
        assert!(!serialized.contains(".env"));
        assert!(!serialized.contains("deep.jpg"));

        // Second attempt on same grant MUST fail closed.
        let second = store
            .consume_at(
                ConsumeGrantRequest {
                    grant_id: issued.grant_id,
                    job_id: "job-1".to_string(),
                    revision: 1,
                    folder_path: dir.to_string_lossy().to_string(),
                    operation: PHOTO_READ_OP.to_string(),
                },
                NOW + 2_000,
            )
            .unwrap_err();
        assert_eq!(second, GrantError::AlreadyConsumed);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn simultaneous_threads_racing_same_grant_execute_at_most_one_read() {
        let store = Arc::new(PhotoReadGrantStore::new());
        let dir = make_fixture_dir("race");
        let issued = store.issue_at(issue_req("job-race", &dir, NOW + 300_000), NOW).unwrap();

        let workers = 12usize;
        let barrier = Arc::new(Barrier::new(workers));
        let mut handles = Vec::with_capacity(workers);
        for _ in 0..workers {
            let store = Arc::clone(&store);
            let barrier = Arc::clone(&barrier);
            let grant_id = issued.grant_id.clone();
            let folder_path = dir.to_string_lossy().to_string();
            handles.push(thread::spawn(move || {
                barrier.wait();
                store.consume_at(
                    ConsumeGrantRequest {
                        grant_id,
                        job_id: "job-race".to_string(),
                        revision: 1,
                        folder_path,
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 500,
                )
            }));
        }

        let mut ok_count = 0usize;
        let mut consumed_err_count = 0usize;
        for h in handles {
            match h.join().unwrap() {
                Ok(out) => {
                    assert_eq!(out.files_inspected, 2);
                    ok_count += 1;
                }
                Err(GrantError::AlreadyConsumed) => consumed_err_count += 1,
                Err(other) => panic!("unexpected error in race: {other:?}"),
            }
        }
        assert_eq!(ok_count, 1);
        assert_eq!(consumed_err_count, workers - 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn wrong_job_wrong_revision_wrong_operation_and_changed_folder_fail_closed() {
        let store = PhotoReadGrantStore::new();
        let dir_a = make_fixture_dir("scope-a");
        let dir_b = make_fixture_dir("scope-b");
        let issued = store.issue_at(issue_req("job-a", &dir_a, NOW + 300_000), NOW).unwrap();

        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: issued.grant_id.clone(),
                        job_id: "job-b".to_string(),
                        revision: 1,
                        folder_path: dir_a.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 1_000,
                )
                .unwrap_err(),
            GrantError::WrongJob
        );

        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: issued.grant_id.clone(),
                        job_id: "job-a".to_string(),
                        revision: 2,
                        folder_path: dir_a.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 1_000,
                )
                .unwrap_err(),
            GrantError::RevisionMismatch
        );

        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: issued.grant_id.clone(),
                        job_id: "job-a".to_string(),
                        revision: 1,
                        folder_path: dir_a.to_string_lossy().to_string(),
                        operation: "file_write".to_string(),
                    },
                    NOW + 1_000,
                )
                .unwrap_err(),
            GrantError::WrongOperation
        );

        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: issued.grant_id.clone(),
                        job_id: "job-a".to_string(),
                        revision: 1,
                        folder_path: dir_b.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 1_000,
                )
                .unwrap_err(),
            GrantError::TargetChanged
        );

        std::fs::remove_dir_all(&dir_a).unwrap();
        std::fs::remove_dir_all(&dir_b).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_target_folder_swapped_directory_and_escaped_file_symlinks_are_blocked() {
        use std::os::unix::fs::symlink;

        let store = PhotoReadGrantStore::new();
        let dir = make_fixture_dir("sym-dir");
        let outside = make_fixture_dir("sym-outside");
        let outside_photo = outside.join("secret.jpg");
        std::fs::write(&outside_photo, b"outside-secret").unwrap();

        // 1. Granting a symlinked folder itself is refused fail-closed.
        let link_folder = dir.parent().unwrap().join(format!("manut-photo-link-{}", std::process::id()));
        let _ = std::fs::remove_file(&link_folder);
        symlink(&outside, &link_folder).unwrap();
        assert_eq!(
            store.issue_at(issue_req("job-sym", &link_folder, NOW + 300_000), NOW).unwrap_err(),
            GrantError::SymlinkNotAllowed
        );
        let _ = std::fs::remove_file(&link_folder);

        // 2. Symlink file inside the granted folder pointing outside is skipped and never returned.
        symlink(&outside_photo, dir.join("escaped.jpg")).unwrap();
        let issued = store.issue_at(issue_req("job-sym-in", &dir, NOW + 300_000), NOW).unwrap();
        let out = store
            .consume_at(
                ConsumeGrantRequest {
                    grant_id: issued.grant_id,
                    job_id: "job-sym-in".to_string(),
                    revision: 1,
                    folder_path: dir.to_string_lossy().to_string(),
                    operation: PHOTO_READ_OP.to_string(),
                },
                NOW + 1_000,
            )
            .unwrap();
        assert_eq!(out.skipped_symlinks, 1);
        assert!(!out.photo_names.iter().any(|n| n == "escaped.jpg"));
        assert_eq!(out.files_inspected, 2);

        // 3. Swapping the granted directory with a fresh directory at the same path fails closed via inode check.
        let swap_dir = make_fixture_dir("swap-target");
        let swap_backup = swap_dir.parent().unwrap().join(format!("manut-swap-bak-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&swap_backup);
        let swap_grant = store.issue_at(issue_req("job-swap", &swap_dir, NOW + 300_000), NOW).unwrap();
        std::fs::rename(&swap_dir, &swap_backup).unwrap();
        std::fs::create_dir_all(&swap_dir).unwrap();
        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: swap_grant.grant_id,
                        job_id: "job-swap".to_string(),
                        revision: 1,
                        folder_path: swap_dir.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 1_000,
                )
                .unwrap_err(),
            GrantError::TargetChanged
        );

        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::remove_dir_all(&outside).unwrap();
        std::fs::remove_dir_all(&swap_dir).unwrap();
        std::fs::remove_dir_all(&swap_backup).unwrap();
    }

    #[test]
    fn expiry_excessive_duration_closed_job_and_revoked_access_fail_closed() {
        let store = PhotoReadGrantStore::new();
        let dir = make_fixture_dir("lifecycle");

        // Rejects persistent / overly long duration (> 15 min).
        assert_eq!(
            store
                .issue_at(issue_req("job-long", &dir, NOW + MAX_GRANT_DURATION_MS + 1), NOW)
                .unwrap_err(),
            GrantError::DurationTooLong
        );

        // Expired grant cannot be consumed.
        let exp_grant = store.issue_at(issue_req("job-exp", &dir, NOW + 60_000), NOW).unwrap();
        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: exp_grant.grant_id,
                        job_id: "job-exp".to_string(),
                        revision: 1,
                        folder_path: dir.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 60_000,
                )
                .unwrap_err(),
            GrantError::Expired
        );

        // Closing job ends active grant and blocks future grants for that job.
        let close_grant = store.issue_at(issue_req("job-close", &dir, NOW + 60_000), NOW).unwrap();
        let closed = store.revoke_at(
            RevokeGrantRequest {
                grant_id: None,
                job_id: Some("job-close".to_string()),
                close_job: true,
                revoke_all: false,
            },
            NOW + 5_000,
        );
        assert_eq!(closed.revoked_count, 1);
        assert!(closed.job_closed);
        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: close_grant.grant_id,
                        job_id: "job-close".to_string(),
                        revision: 1,
                        folder_path: dir.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 6_000,
                )
                .unwrap_err(),
            GrantError::JobClosed
        );
        assert_eq!(
            store.issue_at(issue_req("job-close", &dir, NOW + 60_000), NOW).unwrap_err(),
            GrantError::JobClosed
        );

        // Revoking access ends active grant immediately.
        let rev_grant = store.issue_at(issue_req("job-rev", &dir, NOW + 60_000), NOW).unwrap();
        let revoked = store.revoke_at(
            RevokeGrantRequest {
                grant_id: None,
                job_id: None,
                close_job: false,
                revoke_all: true,
            },
            NOW + 7_000,
        );
        assert_eq!(revoked.revoked_count, 1);
        assert_eq!(
            store
                .consume_at(
                    ConsumeGrantRequest {
                        grant_id: rev_grant.grant_id,
                        job_id: "job-rev".to_string(),
                        revision: 1,
                        folder_path: dir.to_string_lossy().to_string(),
                        operation: PHOTO_READ_OP.to_string(),
                    },
                    NOW + 8_000,
                )
                .unwrap_err(),
            GrantError::AccessRevoked
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn spoofed_client_now_ms_in_ipc_json_cannot_bypass_expiry_or_max_duration() {
        let store = PhotoReadGrantStore::new();
        let dir = make_fixture_dir("clock-spoof");
        let real_now = unix_now_ms();

        // 1. Far-future expiresAtMs with spoofed far-future nowMs MUST still fail DurationTooLong against real wall clock.
        let far_future = real_now.saturating_add(365 * 24 * 60 * 60 * 1_000);
        let spoof_issue_json = serde_json::json!({
            "jobId": "job-spoof-long",
            "requestId": "req-spoof-long",
            "revision": 1,
            "folderPath": dir.to_string_lossy(),
            "operation": PHOTO_READ_OP,
            "member": "Pim",
            "purpose": "Inspect",
            "expiresAtMs": far_future,
            "nowMs": far_future - 10_000,
        });
        let parsed_issue: IssueGrantRequest = serde_json::from_value(spoof_issue_json).unwrap();
        assert_eq!(store.issue(parsed_issue).unwrap_err(), GrantError::DurationTooLong);

        // 2. Grant issued in the past (already expired relative to real wall clock) CANNOT be consumed by spoofing nowMs: 0.
        let past_start = real_now.saturating_sub(120_000);
        let expired_grant = store
            .issue_at(issue_req("job-spoof-exp", &dir, past_start + 60_000), past_start)
            .unwrap();
        let spoof_consume_json = serde_json::json!({
            "grantId": expired_grant.grant_id,
            "jobId": "job-spoof-exp",
            "revision": 1,
            "folderPath": dir.to_string_lossy(),
            "operation": PHOTO_READ_OP,
            "nowMs": 0,
        });
        let parsed_consume: ConsumeGrantRequest = serde_json::from_value(spoof_consume_json).unwrap();
        assert_eq!(store.consume(parsed_consume).unwrap_err(), GrantError::Expired);

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_the_main_window_can_issue_consume_or_revoke_photo_read_grants() {
        assert_eq!(crate::main_window_only("main"), Ok(()));
        for label in ["secondary", "outpost", "preview", "main-forged", "Main", ""] {
            assert_eq!(crate::main_window_only(label), Err("main_only".into()), "{label}");
        }
        let src = include_str!("photo_read_grant.rs");
        for command in [
            "pub async fn photo_read_grant_issue(",
            "pub async fn photo_read_grant_consume(",
            "pub async fn photo_read_grant_revoke(",
        ] {
            let body = &src[src.find(command).unwrap()..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let guard = body
                .find("crate::main_window_only(webview.label())?;")
                .unwrap_or_else(|| panic!("{command} does not guard against non-main webviews"));
            assert!(
                guard < body.find("spawn_blocking").unwrap(),
                "{command} guards after spawn_blocking"
            );
        }
    }
}
