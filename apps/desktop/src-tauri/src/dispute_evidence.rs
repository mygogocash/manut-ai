//! Evidence pack storage, atomic SHA-256 copy, video clip duration inspection, and pathless folder reveal (item 391, S5).
//!
//! Security boundaries enforced here:
//! - Every Tauri command checks `main_window_only` first, then checks the fail-closed `WorkspaceRoleGate` (`role == "owner"`),
//!   and serializes filesystem mutations through `disputes::io_lock()`.
//! - `pick_evidence_with` checks `WorkspaceRoleGate` both BEFORE opening the OS file dialog AND AGAIN under `io_lock()`
//!   after the dialog and copy complete, so a sign-out or role change while the dialog is open cannot write anything.
//! - The page can NEVER name a filesystem path: `PickEvidenceRequest` accepts only `{ workspace, role, caseId, slot }`
//!   with `#[serde(deny_unknown_fields)]`, and files are chosen strictly through the OS file dialog in the shell.
//! - Original files are opened read-only (`O_NOFOLLOW` on Unix) and are NEVER modified, moved, cropped, retouched,
//!   re-dated, or converted. The copy preserves the original's modified timestamp (`set_modified`). Symlinks and folders
//!   are refused fail-closed.
//! - Stream-copy and SHA-256 run into a `0600` temp file outside `io_lock()` so large clips never block list/saves or
//!   reminders; clip duration is measured on the temp file before rename; any failure removes temp/partial files.
//! - The original source filename and full filesystem path are NEVER stored in `case.json`, returned to the page,
//!   logged, or included in any error message.

use crate::disputes::{
    acquire_io_lock, check_chain_no_links, clean_optional_ts, disputes_root, global_role_gate,
    now_iso_utc, read_case_file, tighten_existing_dir_0700, validate_case_id, write_case_atomic,
    DisputeCase, WorkspaceRoleGate,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Per-file size ceiling (100 MiB, generous for phone unboxing clips while bounding disk/IO).
pub const MAX_EVIDENCE_FILE_BYTES: u64 = 100 * 1024 * 1024;
/// Total evidence size ceiling per case (250 MiB).
pub const MAX_EVIDENCE_CASE_BYTES: u64 = 250 * 1024 * 1024;
/// Maximum evidence files per case.
pub const MAX_EVIDENCE_FILES_PER_CASE: usize = 30;
/// Maximum byte length of the sanitized order slug embedded in copied evidence file names.
pub const MAX_ORDER_SLUG_LEN: usize = 32;
/// Maximum length of a stored evidence file name (`<order_slug>-<slot>-<seq>.<ext>`).
pub const MAX_STORED_NAME_LEN: usize = 96;
/// Maximum length of an evidence file id (`ev-...`).
pub const MAX_EVIDENCE_ID_LEN: usize = 64;
/// Sanity cap for video clip duration reporting (12 hours); corrupt/all-ones headers return `None`.
pub const MAX_CLIP_DURATION_SEC: u64 = 12 * 3600;

/// Closed allowlist of evidence checklist slots covering all dispute reasons.
pub const EVIDENCE_SLOTS: [&str; 13] = [
    "packing_item_label",
    "return_parcel_outside_label",
    "returned_item",
    "unboxing_clip",
    "parcel_weight",
    "packing_evidence",
    "damage_photos",
    "return_parcel_outside",
    "packing_clip",
    "sent_weight",
    "invoice_or_dealer",
    "tracking_status",
    "pickup_wait_photo",
];

/// Closed allowlist of factual, non-accusatory statement checkbox identifiers across all dispute reasons.
pub const FACT_IDS: [&str; 20] = [
    // wrong_item
    "packed_correct_item_before_ship",
    "label_matches_order_on_pack",
    "returned_parcel_label_checked",
    "returned_item_differs_from_sent",
    // empty_or_incomplete
    "parcel_outer_checked_before_open",
    "recorded_unbroken_unboxing",
    "parcel_empty_or_missing_parts",
    "weight_differs_from_sent",
    "packed_complete_before_ship",
    // used_or_damaged
    "item_intact_new_before_ship",
    "parcel_outer_checked_on_return",
    "returned_item_shows_use_or_damage",
    // missing_item
    "packed_all_items_on_clip",
    "sent_weight_matches_full_order",
    // counterfeit_claim
    "item_sourced_from_authorized_supplier",
    "purchase_docs_attached",
    // never_arrived
    "return_parcel_not_delivered",
    "tracking_status_captured",
    // carrier_no_pickup (item 406)
    "parcels_ready_at_pickup_time",
    "carrier_did_not_arrive_pickup",
];

/// Allowed file extensions (lowercase ASCII) for original evidence files.
pub const ALLOWED_EVIDENCE_EXTS: [&str; 11] = [
    "jpg", "jpeg", "png", "webp", "heic", "heif", "mp4", "mov", "webm", "m4v", "pdf",
];

/// Subset of `ALLOWED_EVIDENCE_EXTS` inspected for video clip duration.
const VIDEO_EXTS: [&str; 4] = ["mp4", "mov", "webm", "m4v"];

/// One original evidence file copied into `~/.manut/seller/<ws>/disputes/<case_id>/<stored_name>`.
/// Deliberately carries NO original source filename, NO full path, and NO thumbnail data.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EvidenceFile {
    pub id: String,
    pub slot: String,
    pub stored_name: String,
    pub size_bytes: u64,
    pub sha256: String,
    #[serde(default)]
    pub duration_sec: Option<u64>,
    pub added_at: String,
}

/// Optional numeric measurements tied to specific ticked facts (strictly bounded non-negative integers).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FactValues {
    #[serde(default)]
    pub sent_weight_grams: Option<u32>,
    #[serde(default)]
    pub received_weight_grams: Option<u32>,
    #[serde(default)]
    pub expected_qty: Option<u32>,
    #[serde(default)]
    pub received_qty: Option<u32>,
}

/// Request from the page to open the OS file picker and copy one original file into a case folder.
/// Contains NO path field; unknown fields are refused fail-closed.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PickEvidenceRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
    pub slot: String,
}

/// Outcome of `dispute_pick_evidence`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum PickEvidenceResult {
    Cancelled,
    Added {
        case: DisputeCase,
        file: EvidenceFile,
    },
}

/// Request to remove one evidence file from a case folder.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoveEvidenceRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
    pub file_id: String,
}

/// Request to remove all evidence files inside a case folder (used by the explicit 90-day retention prompt).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteEvidenceFilesRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
}

/// Request to dismiss the 90-day retention prompt without deleting files.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DismissRetentionRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
}

/// Request to reveal a case folder in the system file manager (no path from the page, no path returned).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenCaseFolderRequest {
    pub workspace: String,
    pub role: String,
    pub case_id: String,
}

/// Validate an evidence file id (`ev-...`, lowercase ASCII alphanumeric and hyphens).
pub fn validate_evidence_id(id: &str) -> Result<(), &'static str> {
    if id.is_empty() || id.len() > MAX_EVIDENCE_ID_LEN {
        return Err("bad_input");
    }
    let bytes = id.as_bytes();
    if !bytes[0].is_ascii_lowercase() && !bytes[0].is_ascii_digit() {
        return Err("bad_input");
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
    {
        return Err("bad_input");
    }
    Ok(())
}

/// Validate a stored evidence filename: plain file name only, no separators, no `..`, no leading `.`, allowed ext.
pub fn validate_stored_name(name: &str) -> Result<(), &'static str> {
    if name.is_empty()
        || name.len() > MAX_STORED_NAME_LEN
        || name.starts_with('.')
        || name.contains("..")
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
    {
        return Err("bad_input");
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("bad_input");
    }
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .ok_or("bad_input")?;
    if !ALLOWED_EVIDENCE_EXTS.contains(&ext.as_str()) {
        return Err("bad_input");
    }
    Ok(())
}

/// Validate a 64-char lowercase hex SHA-256 digest.
fn valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Validate persisted evidence entries inside `case.json`.
pub fn validate_evidence_list(list: &[EvidenceFile]) -> Result<(), &'static str> {
    if list.len() > MAX_EVIDENCE_FILES_PER_CASE {
        return Err("bad_input");
    }
    let mut total: u64 = 0;
    for ev in list {
        validate_evidence_id(&ev.id)?;
        if !EVIDENCE_SLOTS.contains(&ev.slot.as_str()) {
            return Err("bad_input");
        }
        validate_stored_name(&ev.stored_name)?;
        if ev.size_bytes == 0 || ev.size_bytes > MAX_EVIDENCE_FILE_BYTES {
            return Err("bad_input");
        }
        total = total.saturating_add(ev.size_bytes);
        if total > MAX_EVIDENCE_CASE_BYTES {
            return Err("bad_input");
        }
        if !valid_sha256_hex(&ev.sha256) {
            return Err("bad_input");
        }
        if clean_optional_ts(&Some(ev.added_at.clone()))?.is_none() {
            return Err("bad_input");
        }
    }
    Ok(())
}

/// Validate and deduplicate ticked fact identifiers against the closed allowlist `FACT_IDS`.
pub fn clean_ticked_facts(facts: &[String]) -> Result<Vec<String>, &'static str> {
    if facts.len() > FACT_IDS.len() {
        return Err("bad_input");
    }
    let mut out = Vec::with_capacity(facts.len());
    for f in facts {
        if !FACT_IDS.contains(&f.as_str()) {
            return Err("bad_input");
        }
        if !out.contains(f) {
            out.push(f.clone());
        }
    }
    Ok(out)
}

/// Validate optional numeric measurements attached to ticked facts.
pub fn validate_fact_values(v: &FactValues) -> Result<(), &'static str> {
    if v.sent_weight_grams.is_some_and(|w| w == 0 || w > 100_000) {
        return Err("bad_input");
    }
    if v.received_weight_grams.is_some_and(|w| w > 100_000) {
        return Err("bad_input");
    }
    if v.expected_qty.is_some_and(|q| q == 0 || q > 10_000) {
        return Err("bad_input");
    }
    if v.received_qty.is_some_and(|q| q > 10_000) {
        return Err("bad_input");
    }
    Ok(())
}

/// Sanitize a marketplace order number before embedding it in a copied evidence file name.
/// Removes path separators, `..`, leading dots, control characters, and non-ASCII characters; collapses separators
/// into single hyphens; bounds length to `MAX_ORDER_SLUG_LEN`; falls back to `"order"` if nothing remains.
/// For example, `"../../x"` becomes `"x"`, guaranteeing the file stays strictly inside the case folder.
pub fn sanitize_order_slug(order_number: &str) -> String {
    let mut out = String::with_capacity(MAX_ORDER_SLUG_LEN);
    let mut prev_sep = true;
    for ch in order_number.chars() {
        if ch.is_ascii_alphanumeric() {
            if out.len() >= MAX_ORDER_SLUG_LEN {
                break;
            }
            out.push(ch);
            prev_sep = false;
        } else if ch == '_' {
            if !out.is_empty() && !prev_sep && out.len() < MAX_ORDER_SLUG_LEN {
                out.push('_');
                prev_sep = true;
            }
        } else if !prev_sep && !out.is_empty() && out.len() < MAX_ORDER_SLUG_LEN {
            out.push('-');
            prev_sep = true;
        }
    }
    while out.ends_with('-') || out.ends_with('_') {
        out.pop();
    }
    if out.is_empty() {
        "order".to_string()
    } else {
        out
    }
}

fn generate_evidence_id() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    format!("ev-{ms:x}-{pid:x}-{seq:x}")
}

fn pick_next_stored_name(
    case_dir: &Path,
    existing: &[EvidenceFile],
    order_number: &str,
    slot: &str,
    ext: &str,
) -> Result<String, &'static str> {
    let slug = sanitize_order_slug(order_number);
    for seq in 1u32..=999 {
        let candidate = format!("{slug}-{slot}-{seq:02}.{ext}");
        validate_stored_name(&candidate)?;
        let taken_in_meta = existing.iter().any(|e| e.stored_name == candidate);
        let target = case_dir.join(&candidate);
        if !taken_in_meta && fs::symlink_metadata(&target).is_err() {
            return Ok(candidate);
        }
    }
    Err("too_many_files")
}

fn active_tmp_files() -> &'static Mutex<HashSet<PathBuf>> {
    static ACTIVE: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashSet::new()))
}

struct ActiveTempGuard {
    path: PathBuf,
}

impl ActiveTempGuard {
    fn register(path: PathBuf) -> Self {
        active_tmp_files()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path.clone());
        Self { path }
    }
}

impl Drop for ActiveTempGuard {
    fn drop(&mut self) {
        active_tmp_files()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.path);
    }
}

fn is_active_temp_file(path: &Path) -> bool {
    active_tmp_files()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .contains(path)
}

/// Remove any leftover hidden `.ev.*.tmp` temporary files from an earlier crashed or interrupted copy.
/// Skips any temp file currently being streamed by an active `pick_evidence_with` call in this process.
pub(crate) fn sweep_stale_temp_files(case_dir: &Path) {
    let Ok(entries) = fs::read_dir(case_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(s) = name.to_str() else { continue };
        if s.starts_with(".ev.") && s.ends_with(".tmp") {
            let p = entry.path();
            if is_active_temp_file(&p) {
                continue;
            }
            if let Ok(meta) = fs::symlink_metadata(&p) {
                if !meta.file_type().is_symlink() && meta.is_file() {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }
}

/// Stream-copy from `reader` to `writer` while computing SHA-256, enforcing file/case byte limits, and re-checking
/// ownership on every 64 KiB chunk so a concurrent revocation aborts the copy immediately and removes the temp file.
fn copy_and_hash_stream<R: Read, W: Write>(
    reader: &mut R,
    writer: &mut W,
    max_file_bytes: u64,
    remaining_case_bytes: u64,
    check_owner: &mut dyn FnMut() -> Result<(), &'static str>,
) -> Result<(u64, String), &'static str> {
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total: u64 = 0;
    loop {
        check_owner()?;
        let n = reader.read(&mut buf).map_err(|_| "unreadable_file")?;
        if n == 0 {
            break;
        }
        check_owner()?;
        total = total.saturating_add(n as u64);
        if total > max_file_bytes {
            return Err("file_too_large");
        }
        if total > remaining_case_bytes {
            return Err("case_too_large");
        }
        hasher.update(&buf[..n]);
        writer.write_all(&buf[..n]).map_err(|_| "io_failed")?;
    }
    if total == 0 {
        return Err("empty_file");
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok((total, hex))
}

/// Inspect the duration in seconds of a video clip (read-only, pure Rust, zero external commands).
/// Supports ISO BMFF (`mp4`, `mov`, `m4v`) via `moov/mvhd` and WebM (`webm`) via EBML `Segment/Info`. Returns `None`
/// for non-videos, fragmented/unknown zero/all-ones headers, durations above `MAX_CLIP_DURATION_SEC`, or corrupt bytes.
pub fn probe_video_duration_sec(path: &Path, ext: &str) -> Option<u64> {
    if !VIDEO_EXTS.contains(&ext) {
        return None;
    }
    let mut f = fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if ext == "webm" {
        probe_webm_duration(&mut f, len)
    } else {
        probe_mp4_duration(&mut f, len)
    }
}

fn read_be_u32(f: &mut fs::File) -> Option<u32> {
    let mut b = [0u8; 4];
    f.read_exact(&mut b).ok()?;
    Some(u32::from_be_bytes(b))
}

fn read_be_u64(f: &mut fs::File) -> Option<u64> {
    let mut b = [0u8; 8];
    f.read_exact(&mut b).ok()?;
    Some(u64::from_be_bytes(b))
}

fn probe_mp4_duration(f: &mut fs::File, file_len: u64) -> Option<u64> {
    let mut pos: u64 = 0;
    for _ in 0..512 {
        if pos + 8 > file_len {
            break;
        }
        f.seek(SeekFrom::Start(pos)).ok()?;
        let size32 = read_be_u32(f)?;
        let mut kind = [0u8; 4];
        f.read_exact(&mut kind).ok()?;
        let (box_size, header_len) = if size32 == 1 {
            if pos + 16 > file_len {
                return None;
            }
            (read_be_u64(f)?, 16u64)
        } else if size32 == 0 {
            (file_len.saturating_sub(pos), 8u64)
        } else {
            (size32 as u64, 8u64)
        };
        if box_size < header_len || pos.saturating_add(box_size) > file_len {
            return None;
        }
        if &kind == b"moov" {
            return probe_moov_mvhd(f, pos + header_len, pos + box_size);
        }
        pos = pos.saturating_add(box_size);
    }
    None
}

fn probe_moov_mvhd(f: &mut fs::File, start: u64, end: u64) -> Option<u64> {
    let mut pos = start;
    for _ in 0..256 {
        if pos + 8 > end {
            break;
        }
        f.seek(SeekFrom::Start(pos)).ok()?;
        let size32 = read_be_u32(f)?;
        let mut kind = [0u8; 4];
        f.read_exact(&mut kind).ok()?;
        let (box_size, header_len) = if size32 == 1 {
            if pos + 16 > end {
                return None;
            }
            (read_be_u64(f)?, 16u64)
        } else if size32 == 0 {
            (end.saturating_sub(pos), 8u64)
        } else {
            (size32 as u64, 8u64)
        };
        if box_size < header_len || pos.saturating_add(box_size) > end {
            return None;
        }
        if &kind == b"mvhd" {
            let payload_len = box_size - header_len;
            if payload_len < 20 {
                return None;
            }
            let mut ver_flags = [0u8; 4];
            f.read_exact(&mut ver_flags).ok()?;
            let version = ver_flags[0];
            let (timescale, duration) = if version == 0 {
                let mut skip = [0u8; 8];
                f.read_exact(&mut skip).ok()?;
                let ts = read_be_u32(f)? as u64;
                let dur32 = read_be_u32(f)?;
                // Zero (fragmented MP4) or all-ones (unknown length) must return None rather than a bogus number.
                if dur32 == 0 || dur32 == u32::MAX {
                    return None;
                }
                (ts, dur32 as u64)
            } else if version == 1 && payload_len >= 32 {
                let mut skip = [0u8; 16];
                f.read_exact(&mut skip).ok()?;
                let ts = read_be_u32(f)? as u64;
                let dur64 = read_be_u64(f)?;
                if dur64 == 0 || dur64 == u64::MAX {
                    return None;
                }
                (ts, dur64)
            } else {
                return None;
            };
            if timescale == 0 {
                return None;
            }
            let secs = (duration.saturating_add(timescale / 2)) / timescale;
            let rounded = if secs == 0 { 1 } else { secs };
            if rounded > MAX_CLIP_DURATION_SEC {
                return None;
            }
            return Some(rounded);
        }
        pos = pos.saturating_add(box_size);
    }
    None
}

fn read_ebml_vint(bytes: &[u8], pos: usize, keep_marker: bool) -> Option<(u64, usize)> {
    let first = *bytes.get(pos)?;
    if first == 0 {
        return None;
    }
    let width = first.leading_zeros() as usize + 1;
    if width > 8 || pos + width > bytes.len() {
        return None;
    }
    let mut val = if keep_marker {
        first as u64
    } else {
        (first & ((0xFFu16 >> width) as u8)) as u64
    };
    for i in 1..width {
        val = (val << 8) | (bytes[pos + i] as u64);
    }
    Some((val, width))
}

/// Parse WebM EBML `Segment` -> `Info` (`TimestampScale` + `Duration`) from the first 512 KiB of a WebM file.
fn probe_webm_duration(f: &mut fs::File, file_len: u64) -> Option<u64> {
    let cap = file_len.min(512 * 1024) as usize;
    let mut data = vec![0u8; cap];
    f.seek(SeekFrom::Start(0)).ok()?;
    f.read_exact(&mut data).ok()?;
    // Verify EBML header magic 0x1A45DFA3.
    if data.len() < 12 || data[0..4] != [0x1A, 0x45, 0xDF, 0xA3] {
        return None;
    }
    let mut pos = 0usize;
    let mut seg_start = None;
    let mut seg_end = data.len();
    for _ in 0..32 {
        let (id, id_len) = read_ebml_vint(&data, pos, true)?;
        let (size, sz_len) = read_ebml_vint(&data, pos + id_len, false)?;
        let body = pos.checked_add(id_len)?.checked_add(sz_len)?;
        if body > data.len() {
            return None;
        }
        if id == 0x1853_8067 {
            seg_start = Some(body);
            let end = body.saturating_add(size.min(data.len() as u64) as usize);
            seg_end = end.min(data.len());
            break;
        }
        let next = body.checked_add(usize::try_from(size).ok()?)?;
        if next > data.len() {
            return None;
        }
        pos = next;
    }
    let mut cur = seg_start?;
    for _ in 0..64 {
        if cur >= seg_end {
            break;
        }
        let (id, id_len) = read_ebml_vint(&data, cur, true)?;
        let (size, sz_len) = read_ebml_vint(&data, cur + id_len, false)?;
        let body = cur.checked_add(id_len)?.checked_add(sz_len)?;
        if body > seg_end {
            break;
        }
        let child_len = usize::try_from(size).ok()?;
        let child_end = body.saturating_add(child_len).min(seg_end);
        if id == 0x1549_A966 {
            let slice = data.get(body..child_end)?;
            return parse_webm_info(slice);
        }
        if child_end <= cur {
            break;
        }
        cur = child_end;
    }
    None
}

fn parse_webm_info(info: &[u8]) -> Option<u64> {
    let mut pos = 0usize;
    let mut scale_ns: u64 = 1_000_000;
    let mut duration_ticks: Option<f64> = None;
    for _ in 0..64 {
        if pos >= info.len() {
            break;
        }
        let (id, id_len) = read_ebml_vint(info, pos, true)?;
        let (size, sz_len) = read_ebml_vint(info, pos + id_len, false)?;
        let body = pos.checked_add(id_len)?.checked_add(sz_len)?;
        let len = usize::try_from(size).ok()?;
        let end = body.checked_add(len)?;
        let Some(slice) = info.get(body..end) else {
            break;
        };
        if id == 0x2AD7B1 && !slice.is_empty() && slice.len() <= 8 {
            let mut v = 0u64;
            for &b in slice {
                v = (v << 8) | b as u64;
            }
            if v > 0 {
                scale_ns = v;
            }
        } else if id == 0x4489 {
            if slice.len() == 4 {
                duration_ticks = Some(f32::from_be_bytes(slice.try_into().ok()?) as f64);
            } else if slice.len() == 8 {
                duration_ticks = Some(f64::from_be_bytes(slice.try_into().ok()?));
            }
        }
        pos = end;
    }
    let ticks = duration_ticks?;
    if !ticks.is_finite() || ticks <= 0.0 {
        return None;
    }
    let secs = (ticks * (scale_ns as f64)) / 1_000_000_000.0;
    if !secs.is_finite() || secs <= 0.0 || secs > (MAX_CLIP_DURATION_SEC as f64) {
        return None;
    }
    Some((secs.round() as u64).max(1))
}

/// Core testable implementation of `dispute_pick_evidence`.
/// Checks owner gate before the dialog, runs the dialog and stream-copy outside `io_lock()` so large files never
/// stall reminders or saves (while re-checking the owner gate on every 64 KiB chunk so a concurrent revoke aborts
/// the copy and removes the temp file immediately), preserves the original's modified timestamp, probes clip length
/// on the temp file before rename, then re-checks the owner gate under `io_lock()` before atomically renaming and
/// persisting `case.json`.
pub fn pick_evidence_with<P, C, M>(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: PickEvidenceRequest,
    max_file_bytes: u64,
    max_case_bytes: u64,
    pick: P,
    copy_fn: C,
    meta_writer: M,
) -> Result<PickEvidenceResult, &'static str>
where
    P: FnOnce() -> Option<PathBuf>,
    C: FnOnce(
        &mut fs::File,
        &mut fs::File,
        u64,
        u64,
        &mut dyn FnMut() -> Result<(), &'static str>,
    ) -> Result<(u64, String), &'static str>,
    M: FnOnce(&Path, &DisputeCase) -> Result<(), &'static str>,
{
    static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

    validate_case_id(&req.case_id)?;
    if !EVIDENCE_SLOTS.contains(&req.slot.as_str()) {
        return Err("bad_input");
    }

    // Fast-fail before waiting on `io_lock()`, then re-verify under `io_lock()` right before reading/mutating files.
    gate.check_owner(&req.workspace, &req.role)?;

    // Lock 1 (brief): verify owner gate, case presence, file count, remaining budget, and sweep stale temp files.
    let (case_dir, initial_remaining_bytes) = {
        let _io = acquire_io_lock();
        gate.check_owner(&req.workspace, &req.role)?;
        let root = disputes_root(home, &req.workspace)?;
        let dir = root.join(&req.case_id);
        check_chain_no_links(home, &req.workspace, &[&dir])?;
        if !dir.is_dir() {
            return Err("not_found");
        }
        let existing = read_case_file(&dir.join("case.json")).map_err(|e| {
            if e == "missing_case_file" {
                "not_found"
            } else {
                "damaged_case"
            }
        })?;
        if existing.id != req.case_id {
            return Err("damaged_case");
        }
        if existing.evidence.len() >= MAX_EVIDENCE_FILES_PER_CASE {
            return Err("too_many_files");
        }
        sweep_stale_temp_files(&dir);
        let used: u64 = existing.evidence.iter().fold(0u64, |acc, e| acc.saturating_add(e.size_bytes));
        (dir, max_case_bytes.saturating_sub(used))
    };

    // Run OS file picker WITHOUT holding io_lock so background reads/reminders never block on dialog time.
    let Some(picked) = pick() else {
        return Ok(PickEvidenceResult::Cancelled);
    };

    // Re-check owner gate immediately after dialog returns before touching the filesystem or copying bytes.
    gate.check_owner(&req.workspace, &req.role)?;

    // Inspect picked source fail-closed: refuse symlinks, folders, missing files, disallowed extensions, empty files.
    let src_lmeta = fs::symlink_metadata(&picked).map_err(|_| "unreadable_file")?;
    if src_lmeta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if src_lmeta.is_dir() || !src_lmeta.is_file() {
        return Err("not_a_file");
    }
    let ext = picked
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .ok_or("bad_file_kind")?;
    if !ALLOWED_EVIDENCE_EXTS.contains(&ext.as_str()) {
        return Err("bad_file_kind");
    }
    let mut open_src = fs::OpenOptions::new();
    open_src.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut open_src, libc::O_NOFOLLOW);
    let mut src_file = open_src.open(&picked).map_err(|_| "unreadable_file")?;
    let src_fmeta = src_file.metadata().map_err(|_| "unreadable_file")?;
    if !src_fmeta.is_file() {
        return Err("not_a_file");
    }
    if src_fmeta.len() == 0 {
        return Err("empty_file");
    }
    if src_fmeta.len() > max_file_bytes {
        return Err("file_too_large");
    }
    if src_fmeta.len() > initial_remaining_bytes {
        return Err("case_too_large");
    }
    let orig_mtime = src_fmeta.modified().ok();

    // Stream-copy and compute SHA-256 into a 0600 temp file OUTSIDE io_lock so slow network/iCloud drives do not stall
    // other dispute operations. Verify chain has no symlinks right before creating the temp file.
    check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = case_dir.join(format!(".ev.{}.{seq}.tmp", std::process::id()));
    let _tmp_guard = ActiveTempGuard::register(tmp.clone());
    if fs::symlink_metadata(&tmp).is_ok() {
        let _ = fs::remove_file(&tmp);
    }
    let mut open_tmp = fs::OpenOptions::new();
    open_tmp.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open_tmp, 0o600);
    let mut tmp_file = open_tmp.open(&tmp).map_err(|_| "io_failed")?;

    let mut check_chunk_owner = || gate.check_owner(&req.workspace, &req.role);
    let (copied_bytes, sha256) = match copy_fn(
        &mut src_file,
        &mut tmp_file,
        max_file_bytes,
        initial_remaining_bytes,
        &mut check_chunk_owner,
    ) {
        Ok(res) => res,
        Err(e) => {
            drop(tmp_file);
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    };
    if tmp_file.sync_all().is_err() {
        drop(tmp_file);
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    // Preserve the original file's modified timestamp so the copy is never re-dated.
    if let Some(mt) = orig_mtime {
        let _ = tmp_file.set_modified(mt);
    }
    drop(tmp_file);

    // Probe video clip length on the temp file BEFORE acquiring io_lock and BEFORE renaming into place.
    let duration_sec = probe_video_duration_sec(&tmp, &ext);

    // Lock 2: re-check owner gate and live case.json under io_lock, then commit rename + metadata atomically.
    let _io = acquire_io_lock();
    if let Err(e) = gate.check_owner(&req.workspace, &req.role) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    let chain = match check_chain_no_links(home, &req.workspace, &[&case_dir]) {
        Ok(c) => c,
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    };
    if !case_dir.is_dir() {
        let _ = fs::remove_file(&tmp);
        return Err("not_found");
    }
    for dir in &chain[1..] {
        if let Err(e) = tighten_existing_dir_0700(dir) {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    }
    if let Err(e) = tighten_existing_dir_0700(&case_dir) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }

    let mut case = match read_case_file(&case_dir.join("case.json")) {
        Ok(c) => c,
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            return Err(if e == "missing_case_file" {
                "not_found"
            } else {
                "damaged_case"
            });
        }
    };
    if case.id != req.case_id {
        let _ = fs::remove_file(&tmp);
        return Err("damaged_case");
    }
    if case.evidence.len() >= MAX_EVIDENCE_FILES_PER_CASE {
        let _ = fs::remove_file(&tmp);
        return Err("too_many_files");
    }
    let used_bytes: u64 = case.evidence.iter().fold(0u64, |acc, e| acc.saturating_add(e.size_bytes));
    if used_bytes.saturating_add(copied_bytes) > max_case_bytes {
        let _ = fs::remove_file(&tmp);
        return Err("case_too_large");
    }

    let stored_name = match pick_next_stored_name(&case_dir, &case.evidence, &case.order_number, &req.slot, &ext) {
        Ok(n) => n,
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    };
    let dest = case_dir.join(&stored_name);
    if dest.parent() != Some(case_dir.as_path()) {
        let _ = fs::remove_file(&tmp);
        return Err("bad_input");
    }
    if fs::symlink_metadata(&dest).is_ok() {
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    if fs::rename(&tmp, &dest).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("io_failed");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::set_permissions(&dest, fs::Permissions::from_mode(0o600)).is_err() {
            let _ = fs::remove_file(&dest);
            return Err("io_failed");
        }
    }

    let now = now_iso_utc();
    let ev = EvidenceFile {
        id: generate_evidence_id(),
        slot: req.slot,
        stored_name,
        size_bytes: copied_bytes,
        sha256,
        duration_sec,
        added_at: now.clone(),
    };
    case.evidence.push(ev.clone());
    case.updated_at = now;
    if let Err(e) = meta_writer(&case_dir, &case) {
        // Roll back copied file so a metadata write failure never leaves an orphan file behind.
        let _ = fs::remove_file(&dest);
        return Err(e);
    }

    Ok(PickEvidenceResult::Added { case, file: ev })
}

/// Core testable implementation of `remove_evidence_in`.
/// Attempts to remove the target file on disk BEFORE dropping it from `case.json`, and checks that the file is
/// genuinely gone. If removal fails or the file remains on disk, keeps the entry listed in `case.json` and returns
/// `Err("io_failed")` so the UI never reports removal while the file is still present.
pub fn remove_evidence_with<F>(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: RemoveEvidenceRequest,
    mut remove_file_fn: F,
) -> Result<DisputeCase, &'static str>
where
    F: FnMut(&Path) -> std::io::Result<()>,
{
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;
    validate_evidence_id(&req.file_id)?;

    let _io = acquire_io_lock();
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    if !case_dir.is_dir() {
        return Err("not_found");
    }
    let mut case = read_case_file(&case_dir.join("case.json")).map_err(|e| {
        if e == "missing_case_file" {
            "not_found"
        } else {
            "damaged_case"
        }
    })?;
    if case.id != req.case_id {
        return Err("damaged_case");
    }
    let Some(pos) = case.evidence.iter().position(|e| e.id == req.file_id) else {
        return Err("not_found");
    };
    validate_stored_name(&case.evidence[pos].stored_name)?;
    let target = case_dir.join(&case.evidence[pos].stored_name);
    if target.parent() != Some(case_dir.as_path()) {
        return Err("bad_input");
    }
    match fs::symlink_metadata(&target) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("symlink_refused");
            }
            if !meta.is_file() {
                return Err("io_failed");
            }
            match remove_file_fn(&target) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err("io_failed"),
            }
            // Verify the file is genuinely gone before removing it from case.json.
            match fs::symlink_metadata(&target) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err("io_failed"),
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("io_failed"),
    }
    case.evidence.remove(pos);
    case.updated_at = now_iso_utc();
    write_case_atomic(&case_dir, &case)?;
    Ok(case)
}

/// Remove one attached evidence file from `<case_dir>` and update `case.json` atomically.
pub fn remove_evidence_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: RemoveEvidenceRequest,
) -> Result<DisputeCase, &'static str> {
    remove_evidence_with(home, gate, req, |p| fs::remove_file(p))
}

/// Core testable implementation of `delete_evidence_files_in`.
/// Attempts to delete every tracked evidence file and any leftover non-symlink regular file in `<case_dir>` (except
/// `case.json`) BEFORE clearing `case.evidence`. Any tracked file that could not be removed or still exists on disk
/// stays in `case.evidence` (with `case.json` updated for any files that were removed, keeping retention state
/// intact) and the call returns `Err("io_failed")`.
pub fn delete_evidence_files_with<F>(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: DeleteEvidenceFilesRequest,
    mut remove_file_fn: F,
) -> Result<DisputeCase, &'static str>
where
    F: FnMut(&Path) -> std::io::Result<()>,
{
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;

    let _io = acquire_io_lock();
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    if !case_dir.is_dir() {
        return Err("not_found");
    }
    let mut case = read_case_file(&case_dir.join("case.json")).map_err(|e| {
        if e == "missing_case_file" {
            "not_found"
        } else {
            "damaged_case"
        }
    })?;
    if case.id != req.case_id {
        return Err("damaged_case");
    }
    // Validate every tracked file and refuse symlinks BEFORE changing anything.
    for ev in &case.evidence {
        validate_stored_name(&ev.stored_name)?;
        let target = case_dir.join(&ev.stored_name);
        if target.parent() != Some(case_dir.as_path()) {
            return Err("bad_input");
        }
        if let Ok(meta) = fs::symlink_metadata(&target) {
            if meta.file_type().is_symlink() {
                return Err("symlink_refused");
            }
        }
    }

    let mut kept_evidence: Vec<EvidenceFile> = Vec::new();
    let mut kept_names: HashSet<String> = HashSet::new();
    let mut any_failed = false;

    for ev in &case.evidence {
        let target = case_dir.join(&ev.stored_name);
        let removed = match fs::symlink_metadata(&target) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_file() {
                    false
                } else {
                    let unlink_ok = match remove_file_fn(&target) {
                        Ok(()) => true,
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
                        Err(_) => false,
                    };
                    unlink_ok
                        && matches!(
                            fs::symlink_metadata(&target),
                            Err(e) if e.kind() == std::io::ErrorKind::NotFound
                        )
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
            Err(_) => false,
        };
        if !removed {
            any_failed = true;
            kept_names.insert(ev.stored_name.clone());
            kept_evidence.push(ev.clone());
        }
    }

    // Sweep every remaining non-symlink regular file inside case_dir except case.json (and any failed tracked file)
    // so no temp or orphan evidence copy lingers.
    match fs::read_dir(&case_dir) {
        Ok(entries) => {
            for entry in entries {
                let Ok(entry) = entry else {
                    any_failed = true;
                    continue;
                };
                let fname = entry.file_name();
                if fname == "case.json" {
                    continue;
                }
                if let Some(s) = fname.to_str() {
                    if kept_names.contains(s) {
                        continue;
                    }
                }
                let p = entry.path();
                if is_active_temp_file(&p) {
                    continue;
                }
                match fs::symlink_metadata(&p) {
                    Ok(meta) => {
                        if !meta.file_type().is_symlink() && meta.is_file() {
                            let unlink_ok = match remove_file_fn(&p) {
                                Ok(()) => true,
                                Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
                                Err(_) => false,
                            };
                            if !unlink_ok
                                || !matches!(
                                    fs::symlink_metadata(&p),
                                    Err(e) if e.kind() == std::io::ErrorKind::NotFound
                                )
                            {
                                any_failed = true;
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => {
                        any_failed = true;
                    }
                }
            }
        }
        Err(_) => {
            any_failed = true;
        }
    }

    if any_failed {
        // Persist partial removals so case.json matches disk while retaining any unremoved files and keeping
        // retention_dismissed_at untouched so the 90-day ask stays active.
        if kept_evidence.len() != case.evidence.len() {
            case.evidence = kept_evidence;
            case.updated_at = now_iso_utc();
            let _ = write_case_atomic(&case_dir, &case);
        }
        return Err("io_failed");
    }

    case.evidence.clear();
    case.retention_dismissed_at = None;
    case.updated_at = now_iso_utc();
    write_case_atomic(&case_dir, &case)?;
    Ok(case)
}

/// Delete all evidence files inside `<case_dir>` after explicit owner confirmation (90-day retention ask), keeping
/// `case.json` intact with `evidence: []`.
pub fn delete_evidence_files_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: DeleteEvidenceFilesRequest,
) -> Result<DisputeCase, &'static str> {
    delete_evidence_files_with(home, gate, req, |p| fs::remove_file(p))
}

/// Record that the owner chose to keep evidence files when prompted at 90 days (never deletes anything).
pub fn dismiss_retention_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: DismissRetentionRequest,
) -> Result<DisputeCase, &'static str> {
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;

    let _io = acquire_io_lock();
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    if !case_dir.is_dir() {
        return Err("not_found");
    }
    let mut case = read_case_file(&case_dir.join("case.json")).map_err(|e| {
        if e == "missing_case_file" {
            "not_found"
        } else {
            "damaged_case"
        }
    })?;
    if case.id != req.case_id {
        return Err("damaged_case");
    }
    let now = now_iso_utc();
    case.retention_dismissed_at = Some(now.clone());
    case.updated_at = now;
    write_case_atomic(&case_dir, &case)?;
    Ok(case)
}

/// Validate, verify ownership under `io_lock()`, and reveal the case folder through `reveal_fn` while holding
/// `io_lock()` so a concurrent revocation cannot race between path resolution and opening the folder.
pub fn open_case_folder_with<R>(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: OpenCaseFolderRequest,
    reveal_fn: R,
) -> Result<(), &'static str>
where
    R: FnOnce(&str) -> Result<(), &'static str>,
{
    gate.check_owner(&req.workspace, &req.role)?;
    validate_case_id(&req.case_id)?;

    let _io = acquire_io_lock();
    gate.check_owner(&req.workspace, &req.role)?;
    let root = disputes_root(home, &req.workspace)?;
    let case_dir = root.join(&req.case_id);
    let chain = check_chain_no_links(home, &req.workspace, &[&case_dir])?;
    let meta = match fs::symlink_metadata(&case_dir) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("not_found"),
        Err(_) => return Err("io_failed"),
    };
    if meta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if !meta.is_dir() {
        return Err("not_found");
    }
    for dir in &chain[1..] {
        tighten_existing_dir_0700(dir)?;
    }
    tighten_existing_dir_0700(&case_dir)?;
    let dir_str = case_dir.to_str().ok_or("io_failed")?;
    reveal_fn(dir_str)
}

/// Validate and resolve a case folder for tests without returning any path to the page.
#[cfg(test)]
pub fn resolve_case_folder_in(
    home: &Path,
    gate: &WorkspaceRoleGate,
    req: OpenCaseFolderRequest,
) -> Result<PathBuf, &'static str> {
    let mut out = PathBuf::new();
    open_case_folder_with(home, gate, req, |s| {
        out = PathBuf::from(s);
        Ok(())
    })?;
    Ok(out)
}

// ---- Tauri commands (all strictly main-window-only, owner-only, pathless) ------------------------------------------

#[tauri::command]
pub async fn dispute_pick_evidence(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    req: PickEvidenceRequest,
) -> Result<PickEvidenceResult, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        pick_evidence_with(
            &home,
            global_role_gate(),
            req,
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || {
                app.dialog()
                    .file()
                    .add_filter("Evidence", &ALLOWED_EVIDENCE_EXTS)
                    .blocking_pick_file()
                    .and_then(|p| p.into_path().ok())
            },
            copy_and_hash_stream,
            write_case_atomic,
        )
        .map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_remove_evidence(
    webview: tauri::Webview,
    req: RemoveEvidenceRequest,
) -> Result<DisputeCase, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        remove_evidence_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_delete_evidence_files(
    webview: tauri::Webview,
    req: DeleteEvidenceFilesRequest,
) -> Result<DisputeCase, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        delete_evidence_files_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_dismiss_retention(
    webview: tauri::Webview,
    req: DismissRetentionRequest,
) -> Result<DisputeCase, String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        dismiss_retention_in(&home, global_role_gate(), req).map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[tauri::command]
pub async fn dispute_open_case_folder(
    webview: tauri::Webview,
    req: OpenCaseFolderRequest,
) -> Result<(), String> {
    crate::main_window_only(webview.label())?;
    let home = crate::user_home()?;
    tauri::async_runtime::spawn_blocking(move || {
        // Never leak the filesystem path in an error returned to the page.
        open_case_folder_with(&home, global_role_gate(), req, |dir_str| {
            crate::folder_open::reveal(dir_str).map_err(|_| "io_failed")
        })
        .map_err(String::from)
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disputes::{save_case_in, DisputeCaseInput, SaveRequest, SyncRolesRequest, WorkspaceRoleEntry};
    use std::time::Duration;

    fn scratch_home(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "manut-dispute-ev-{tag}-{}-{}",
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

    fn create_case(home: &Path, gate: &WorkspaceRoleGate, ws: &str, order: &str, reason: &str) -> DisputeCase {
        save_case_in(
            home,
            gate,
            SaveRequest {
                workspace: ws.into(),
                role: "owner".into(),
                item: DisputeCaseInput {
                    id: None,
                    marketplace: "shopee".into(),
                    step: "shopee_return_decision".into(),
                    order_number: order.into(),
                    reason: reason.into(),
                    request_at: Some("2026-12-26T09:00".into()),
                    notice_at: None,
                    refund_at: None,
                    return_sent_at: None,
                    return_arrived_at: Some("2026-12-26T10:00".into()),
                    staff_asked_at: None,
                    manual_deadline: None,
                    outcome: "open".into(),
                    outcome_at: None,
                    amount_satang: Some(50_000),
                    notes: String::new(),
                    ticked_facts: None,
                    fact_values: None,
                    retention_dismissed_at: None,
                },
            },
        )
        .unwrap()
    }

    fn synthetic_mp4(timescale: u32, duration: u32) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&16u32.to_be_bytes());
        out.extend_from_slice(b"ftyp");
        out.extend_from_slice(b"isom\0\0\0\0");
        let mut mvhd = Vec::new();
        mvhd.extend_from_slice(&28u32.to_be_bytes());
        mvhd.extend_from_slice(b"mvhd");
        mvhd.extend_from_slice(&[0u8; 12]);
        mvhd.extend_from_slice(&timescale.to_be_bytes());
        mvhd.extend_from_slice(&duration.to_be_bytes());
        out.extend_from_slice(&((8 + mvhd.len()) as u32).to_be_bytes());
        out.extend_from_slice(b"moov");
        out.extend_from_slice(&mvhd);
        out
    }

    fn synthetic_webm(scale_ns: u32, duration_ticks: f64) -> Vec<u8> {
        let mut info = Vec::new();
        info.extend_from_slice(&[0x2A, 0xD7, 0xB1, 0x84]);
        info.extend_from_slice(&scale_ns.to_be_bytes());
        info.extend_from_slice(&[0x44, 0x89, 0x88]);
        info.extend_from_slice(&duration_ticks.to_be_bytes());

        let mut seg = Vec::new();
        seg.extend_from_slice(&[0x15, 0x49, 0xA9, 0x66, 0x80 | (info.len() as u8)]);
        seg.extend_from_slice(&info);

        let mut out = Vec::new();
        out.extend_from_slice(&[0x1A, 0x45, 0xDF, 0xA3, 0x80]);
        out.extend_from_slice(&[0x18, 0x53, 0x80, 0x67, 0x80 | (seg.len() as u8)]);
        out.extend_from_slice(&seg);
        out
    }

    #[test]
    fn copies_original_with_matching_sha256_preserves_mtime_and_never_leaks_source_name_or_path() {
        let home = scratch_home("copy");
        let gate = owner_gate(&["local"]);
        let case = create_case(&home, &gate, "local", "SHP-2026-0042", "wrong_item");

        let src_dir = home.join("Somchai-0895550199-Nonthaburi");
        fs::create_dir_all(&src_dir).unwrap();
        let original = src_dir.join("Somchai_089-555-0199_99-4_label.jpg");
        let payload = b"\xFF\xD8\xFF\xE0synthetic-original-jpeg-bytes-unchanged";
        fs::write(&original, payload).unwrap();
        let past_mtime = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        fs::OpenOptions::new().write(true).open(&original).unwrap().set_modified(past_mtime).unwrap();
        let expected_hash: String = Sha256::digest(payload).iter().map(|b| format!("{b:02x}")).collect();

        let res = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "packing_item_label".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(original.clone()),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap();

        let PickEvidenceResult::Added { case: updated, file } = res else {
            panic!("expected Added");
        };
        assert_eq!(file.stored_name, "SHP-2026-0042-packing_item_label-01.jpg");
        assert_eq!(file.size_bytes, payload.len() as u64);
        assert_eq!(file.sha256, expected_hash);
        assert_eq!(file.duration_sec, None);
        assert_eq!(updated.evidence.len(), 1);

        let case_dir = disputes_root(&home, "local").unwrap().join(&case.id);
        let copied = case_dir.join(&file.stored_name);
        assert_eq!(fs::read(&copied).unwrap(), payload);
        assert_eq!(fs::read(&original).unwrap(), payload, "original must remain intact and unmoved");
        // Modified timestamp must be preserved so the copy is not re-dated to today.
        assert_eq!(
            fs::metadata(&copied).unwrap().modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_secs(),
            1_700_000_000
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&copied).unwrap().permissions().mode() & 0o777, 0o600);
        }

        let resp_json = serde_json::to_string(&updated).unwrap();
        let disk_json = fs::read_to_string(case_dir.join("case.json")).unwrap();
        for dump in [&resp_json, &disk_json] {
            assert!(!dump.contains("Somchai"));
            assert!(!dump.contains("089-555-0199"));
            assert!(!dump.contains("0895550199"));
            assert!(!dump.contains("Nonthaburi"));
            assert!(!dump.contains(src_dir.to_str().unwrap()));
        }
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn order_number_with_path_traversal_stays_inside_case_folder_and_bad_video_headers_never_panic() {
        let home = scratch_home("traversal");
        let gate = owner_gate(&["local"]);
        assert_eq!(sanitize_order_slug("../../x"), "x");
        assert_eq!(sanitize_order_slug("../../../etc/passwd"), "etc-passwd");
        assert_eq!(sanitize_order_slug("...///\\\\"), "order");
        assert_eq!(sanitize_order_slug(&"A".repeat(80)).len(), MAX_ORDER_SLUG_LEN);

        let case = create_case(&home, &gate, "local", "../../x", "empty_or_incomplete");
        let src = home.join("clip.mp4");
        fs::write(&src, synthetic_mp4(1000, 18_400)).unwrap();

        let PickEvidenceResult::Added { file, .. } = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "unboxing_clip".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src.clone()),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap()
        else {
            panic!("expected Added");
        };

        let case_dir = disputes_root(&home, "local").unwrap().join(&case.id);
        assert_eq!(file.stored_name, "x-unboxing_clip-01.mp4");
        assert_eq!(file.duration_sec, Some(18));
        assert!(case_dir.join(&file.stored_name).is_file());
        assert!(!home.join("x-unboxing_clip-01.mp4").exists());
        assert!(!disputes_root(&home, "local").unwrap().join("x-unboxing_clip-01.mp4").exists());

        // Valid WebM returns accurate duration.
        let webm_ok = home.join("open.webm");
        fs::write(&webm_ok, synthetic_webm(1_000_000, 42_000.0)).unwrap();
        assert_eq!(probe_video_duration_sec(&webm_ok, "webm"), Some(42));

        // Malformed WebM where child header extends past segment end must return None without panicking.
        let webm_bad = home.join("bad.webm");
        fs::write(&webm_bad, [0x1A, 0x45, 0xDF, 0xA3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x84, 0x15, 0x49, 0xA9, 0x66, 0x88]).unwrap();
        assert_eq!(probe_video_duration_sec(&webm_bad, "webm"), None);

        // Fragmented MP4 (duration=0) and unknown-length MP4 (u32::MAX) must return None instead of bogus numbers.
        let mp4_frag = home.join("frag.mp4");
        fs::write(&mp4_frag, synthetic_mp4(1000, 0)).unwrap();
        assert_eq!(probe_video_duration_sec(&mp4_frag, "mp4"), None);
        let mp4_unk = home.join("unk.mp4");
        fs::write(&mp4_unk, synthetic_mp4(1000, u32::MAX)).unwrap();
        assert_eq!(probe_video_duration_sec(&mp4_unk, "mp4"), None);

        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn cancelled_dialog_failed_copy_failed_metadata_and_role_revocation_during_dialog_leave_nothing_behind() {
        let home = scratch_home("cancel-fail");
        let gate = owner_gate(&["local"]);
        let case = create_case(&home, &gate, "local", "ORD-SAFE", "used_or_damaged");
        let case_dir = disputes_root(&home, "local").unwrap().join(&case.id);
        let before_json = fs::read(case_dir.join("case.json")).unwrap();

        // Plant a stale .ev.*.tmp file and verify a pick sweeps it.
        fs::write(case_dir.join(".ev.999.1.tmp"), b"stale").unwrap();

        // Cancelled dialog changes nothing (and pre-check swept the stale temp file).
        let cancelled = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "damage_photos".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || None,
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap();
        assert_eq!(cancelled, PickEvidenceResult::Cancelled);
        assert_eq!(fs::read(case_dir.join("case.json")).unwrap(), before_json);
        assert!(!case_dir.join(".ev.999.1.tmp").exists());

        // Copy that fails halfway leaves zero temp or partial files behind.
        let src = home.join("photo.png");
        fs::write(&src, b"synthetic-png-bytes").unwrap();
        let err = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "damage_photos".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src.clone()),
            |_r, w, _, _, _chk| {
                let _ = w.write_all(b"halfway");
                Err("io_failed")
            },
            write_case_atomic,
        )
        .unwrap_err();
        assert_eq!(err, "io_failed");

        // case.json write failure AFTER rename must remove the copied destination file too.
        let meta_err = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "damage_photos".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src.clone()),
            copy_and_hash_stream,
            |_, _| Err("io_failed"),
        )
        .unwrap_err();
        assert_eq!(meta_err, "io_failed");

        // Role revocation while the OS dialog is open must refuse with owner_only, never invoke copy_fn, and write zero files.
        let mut copy_called = false;
        let revoked_err = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "damage_photos".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || {
                gate.sync(SyncRolesRequest {
                    entries: vec![],
                    clear: true,
                    seq: 2,
                })
                .unwrap();
                Some(src.clone())
            },
            |r, w, mf, mc, chk| {
                copy_called = true;
                copy_and_hash_stream(r, w, mf, mc, chk)
            },
            write_case_atomic,
        )
        .unwrap_err();
        assert_eq!(revoked_err, "owner_only");
        assert!(!copy_called, "picked file must NOT be copied when sign-out revoked ownership during dialog");

        let entries: Vec<String> = fs::read_dir(&case_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["case.json"]);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn refuses_symlinks_folders_bad_extensions_empty_files_and_file_or_case_size_limits() {
        let home = scratch_home("limits");
        let gate = owner_gate(&["local"]);
        let case = create_case(&home, &gate, "local", "ORD-LIM", "missing_item");

        let real_file = home.join("ok.jpg");
        fs::write(&real_file, vec![b'x'; 100]).unwrap();
        let empty_file = home.join("empty.jpg");
        fs::write(&empty_file, b"").unwrap();
        let exe_file = home.join("bad.exe");
        fs::write(&exe_file, b"nope").unwrap();
        let folder = home.join("sub.jpg");
        fs::create_dir(&folder).unwrap();

        let pick = |p: PathBuf, max_f: u64, max_c: u64| {
            pick_evidence_with(
                &home,
                &gate,
                PickEvidenceRequest {
                    workspace: "local".into(),
                    role: "owner".into(),
                    case_id: case.id.clone(),
                    slot: "packing_clip".into(),
                },
                max_f,
                max_c,
                || Some(p),
                copy_and_hash_stream,
                write_case_atomic,
            )
        };

        assert_eq!(pick(folder, 1000, 1000), Err("not_a_file"));
        assert_eq!(pick(exe_file, 1000, 1000), Err("bad_file_kind"));
        assert_eq!(pick(empty_file, 1000, 1000), Err("empty_file"));
        assert_eq!(pick(real_file.clone(), 99, 1000), Err("file_too_large"));
        assert!(pick(real_file.clone(), 100, 150).is_ok());
        assert_eq!(pick(real_file.clone(), 100, 150), Err("case_too_large"));

        #[cfg(unix)]
        {
            let link = home.join("link.jpg");
            std::os::unix::fs::symlink(&real_file, &link).unwrap();
            assert_eq!(pick(link, 1000, 1000), Err("symlink_refused"));
        }
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn page_cannot_name_a_path_helper_is_refused_on_all_five_commands_and_retention_delete_sweeps_orphans() {
        let home = scratch_home("ret");
        let gate = owner_gate(&["local"]);
        let case = create_case(&home, &gate, "local", "ORD-RET", "counterfeit_claim");

        assert!(serde_json::from_str::<PickEvidenceRequest>(
            r#"{"workspace":"local","role":"owner","caseId":"dc-1","slot":"invoice_or_dealer","path":"/etc/passwd"}"#
        ).is_err());
        assert!(serde_json::from_str::<OpenCaseFolderRequest>(
            r#"{"workspace":"local","role":"owner","caseId":"dc-1","folder":"/tmp"}"#
        ).is_err());

        // Helper is refused on ALL FIVE evidence commands.
        assert_eq!(
            pick_evidence_with(
                &home,
                &gate,
                PickEvidenceRequest {
                    workspace: "local".into(),
                    role: "helper".into(),
                    case_id: case.id.clone(),
                    slot: "invoice_or_dealer".into(),
                },
                MAX_EVIDENCE_FILE_BYTES,
                MAX_EVIDENCE_CASE_BYTES,
                || panic!("dialog must not open for helper"),
                copy_and_hash_stream,
                write_case_atomic,
            ),
            Err("owner_only")
        );
        assert_eq!(
            remove_evidence_in(
                &home,
                &gate,
                RemoveEvidenceRequest {
                    workspace: "local".into(),
                    role: "helper".into(),
                    case_id: case.id.clone(),
                    file_id: "ev-1".into(),
                },
            ),
            Err("owner_only")
        );
        assert_eq!(
            delete_evidence_files_in(
                &home,
                &gate,
                DeleteEvidenceFilesRequest {
                    workspace: "local".into(),
                    role: "helper".into(),
                    case_id: case.id.clone(),
                },
            ),
            Err("owner_only")
        );
        assert_eq!(
            dismiss_retention_in(
                &home,
                &gate,
                DismissRetentionRequest {
                    workspace: "local".into(),
                    role: "helper".into(),
                    case_id: case.id.clone(),
                },
            ),
            Err("owner_only")
        );
        assert_eq!(
            resolve_case_folder_in(
                &home,
                &gate,
                OpenCaseFolderRequest {
                    workspace: "local".into(),
                    role: "helper".into(),
                    case_id: case.id.clone(),
                },
            ),
            Err("owner_only")
        );

        let invoice = home.join("invoice.pdf");
        fs::write(&invoice, b"%PDF-1.4 synthetic invoice").unwrap();
        let PickEvidenceResult::Added { file, .. } = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "invoice_or_dealer".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(invoice),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap()
        else {
            panic!("expected Added");
        };
        let case_dir = resolve_case_folder_in(
            &home,
            &gate,
            OpenCaseFolderRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
            },
        )
        .unwrap();
        // Plant an orphan file and leftover temp file to verify retention delete removes everything except case.json.
        fs::write(case_dir.join(".ev.orphan.tmp"), b"temp").unwrap();
        fs::write(case_dir.join("untracked-copy.jpg"), b"orphan").unwrap();

        let dismissed = dismiss_retention_in(
            &home,
            &gate,
            DismissRetentionRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
            },
        )
        .unwrap();
        assert!(dismissed.retention_dismissed_at.is_some());
        assert!(case_dir.join(&file.stored_name).is_file(), "dismiss must never delete files");

        let cleared = delete_evidence_files_in(
            &home,
            &gate,
            DeleteEvidenceFilesRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
            },
        )
        .unwrap();
        assert!(cleared.evidence.is_empty());
        let remaining: Vec<String> = fs::read_dir(&case_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(remaining, vec!["case.json"]);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn queued_evidence_ops_see_revocation_under_io_lock_and_leave_files_unchanged() {
        use crate::disputes::{io_lock, set_test_after_role_sync, set_test_before_io_lock};
        use std::sync::atomic::AtomicBool;
        use std::sync::{mpsc, Arc};

        let home = scratch_home("ev-revoke-queued");
        let gate = Arc::new(owner_gate(&["local"]));
        let case = create_case(&home, &gate, "local", "ORD-EV-LOCK", "used_or_damaged");
        let src = home.join("orig.png");
        fs::write(&src, b"synthetic-png-payload").unwrap();

        // Seed one attached evidence file so remove/delete/dismiss/open all operate on a real populated case.
        let PickEvidenceResult::Added { file: seeded_ev, .. } = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "damage_photos".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src.clone()),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap()
        else {
            panic!("expected Added");
        };

        let case_dir = disputes_root(&home, "local").unwrap().join(&case.id);
        let orig_case_bytes = fs::read(case_dir.join("case.json")).unwrap();
        let orig_ev_bytes = fs::read(case_dir.join(&seeded_ev.stored_name)).unwrap();
        let mut seq = 1u64;

        for op_name in ["pick", "remove", "delete_files", "dismiss", "open_folder"] {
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

            let hold = io_lock().lock().unwrap_or_else(|e| e.into_inner());
            let (before_tx, before_rx) = mpsc::channel();
            let h_op = home.clone();
            let g_op = gate.clone();
            let cid = case.id.clone();
            let ev_id = seeded_ev.id.clone();
            let src_clone = src.clone();
            let revealed = Arc::new(AtomicBool::new(false));
            let revealed_clone = revealed.clone();

            let op_thread = std::thread::spawn(move || {
                set_test_before_io_lock(before_tx);
                match op_name {
                    "pick" => pick_evidence_with(
                        &h_op,
                        &g_op,
                        PickEvidenceRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                            slot: "packing_evidence".into(),
                        },
                        MAX_EVIDENCE_FILE_BYTES,
                        MAX_EVIDENCE_CASE_BYTES,
                        || Some(src_clone),
                        copy_and_hash_stream,
                        write_case_atomic,
                    )
                    .map(|_| ()),
                    "remove" => remove_evidence_in(
                        &h_op,
                        &g_op,
                        RemoveEvidenceRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                            file_id: ev_id,
                        },
                    )
                    .map(|_| ()),
                    "delete_files" => delete_evidence_files_in(
                        &h_op,
                        &g_op,
                        DeleteEvidenceFilesRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                        },
                    )
                    .map(|_| ()),
                    "dismiss" => dismiss_retention_in(
                        &h_op,
                        &g_op,
                        DismissRetentionRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                        },
                    )
                    .map(|_| ()),
                    "open_folder" => open_case_folder_with(
                        &h_op,
                        &g_op,
                        OpenCaseFolderRequest {
                            workspace: "local".into(),
                            role: "owner".into(),
                            case_id: cid,
                        },
                        |_| {
                            revealed_clone.store(true, Ordering::SeqCst);
                            Ok(())
                        },
                    ),
                    _ => unreachable!(),
                }
            });

            before_rx.recv().unwrap();

            seq += 1;
            let revoke_seq = seq;
            let (revoked_tx, revoked_rx) = mpsc::channel();
            let g_rev = gate.clone();
            let rev_thread = std::thread::spawn(move || {
                set_test_after_role_sync(revoked_tx);
                g_rev.sync(SyncRolesRequest {
                    entries: vec![],
                    clear: true,
                    seq: revoke_seq,
                })
            });
            revoked_rx.recv().unwrap();

            drop(hold);
            assert_eq!(op_thread.join().unwrap(), Err("owner_only"), "queued S5 {op_name} must fail after revoke");
            assert_eq!(rev_thread.join().unwrap(), Ok(()));
            assert!(!revealed.load(Ordering::SeqCst), "open_folder must not invoke reveal after revoke");
            assert_eq!(fs::read(case_dir.join("case.json")).unwrap(), orig_case_bytes);
            assert_eq!(fs::read(case_dir.join(&seeded_ev.stored_name)).unwrap(), orig_ev_bytes);
        }

        // Also verify Lock 2 revocation in pick_evidence_with (revoked AFTER stream copy, BEFORE rename/metadata commit)
        // removes the temp file and leaves the case folder untouched.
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
        let copy_revoke_seq = seq + 1;
        let g_copy = gate.clone();
        let err_lock2 = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "packing_evidence".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src.clone()),
            move |r, w, mf, mc, chk| {
                let res = copy_and_hash_stream(r, w, mf, mc, chk);
                g_copy
                    .sync(SyncRolesRequest {
                        entries: vec![],
                        clear: true,
                        seq: copy_revoke_seq,
                    })
                    .unwrap();
                res
            },
            write_case_atomic,
        )
        .unwrap_err();
        assert_eq!(err_lock2, "owner_only");

        // Also verify mid-copy revocation aborts on the very next 64 KiB chunk inside copy_and_hash_stream and
        // removes the partial temp file immediately.
        seq += 2;
        gate.sync(SyncRolesRequest {
            entries: vec![WorkspaceRoleEntry {
                workspace: "local".into(),
                role: "owner".into(),
            }],
            clear: true,
            seq,
        })
        .unwrap();
        let big_src = home.join("large_clip.mp4");
        fs::write(&big_src, vec![0x42u8; 200 * 1024]).unwrap();
        let mid_revoke_seq = seq + 1;
        let g_mid = gate.clone();
        let mut chunk_checks = 0usize;
        let err_mid = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "packing_evidence".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(big_src.clone()),
            move |r, w, mf, mc, chk| {
                let mut wrapped = || {
                    chunk_checks += 1;
                    // After the first chunk is read and written, revoke ownership mid-stream!
                    if chunk_checks == 3 {
                        g_mid
                            .sync(SyncRolesRequest {
                                entries: vec![],
                                clear: true,
                                seq: mid_revoke_seq,
                            })
                            .unwrap();
                    }
                    chk()
                };
                copy_and_hash_stream(r, w, mf, mc, &mut wrapped)
            },
            write_case_atomic,
        )
        .unwrap_err();
        assert_eq!(err_mid, "owner_only");
        let mut names: Vec<String> = fs::read_dir(&case_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        let mut expected_names = vec!["case.json".to_string(), seeded_ev.stored_name];
        expected_names.sort();
        assert_eq!(names, expected_names, "Lock 2 revocation must clean up temp file and commit nothing");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn every_evidence_command_enforces_main_window_only_first() {
        let src = include_str!("dispute_evidence.rs");
        for command in [
            "pub async fn dispute_pick_evidence(",
            "pub async fn dispute_remove_evidence(",
            "pub async fn dispute_delete_evidence_files(",
            "pub async fn dispute_dismiss_retention(",
            "pub async fn dispute_open_case_folder(",
        ] {
            let start = src.find(command).unwrap_or_else(|| panic!("missing {command}"));
            let body = &src[start..];
            let body = &body[..body.find("\n}\n").unwrap()];
            let guard = body
                .find("crate::main_window_only(webview.label())?;")
                .unwrap_or_else(|| panic!("{command} missing main_window_only guard"));
            let work = body
                .find("spawn_blocking")
                .unwrap_or_else(|| panic!("{command} missing spawn_blocking"));
            assert!(guard < work, "{command} checks main_window_only too late");
        }
    }

    #[test]
    fn failed_single_and_bulk_evidence_removal_keeps_unremoved_files_listed_and_returns_error() {
        let home = scratch_home("failed-delete");
        let gate = owner_gate(&["local"]);
        let case = create_case(&home, &gate, "local", "ORD-LOCKED", "wrong_item");
        let src1 = home.join("one.jpg");
        let src2 = home.join("two.jpg");
        fs::write(&src1, b"photo-one").unwrap();
        fs::write(&src2, b"photo-two").unwrap();

        let PickEvidenceResult::Added { file: ev1, .. } = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "packing_item_label".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src1),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap()
        else {
            panic!("expected Added");
        };
        let PickEvidenceResult::Added { file: ev2, .. } = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                slot: "returned_item".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src2),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap()
        else {
            panic!("expected Added");
        };

        let case_dir = disputes_root(&home, "local").unwrap().join(&case.id);
        let p1 = case_dir.join(&ev1.stored_name);
        let p2 = case_dir.join(&ev2.stored_name);

        // Single-file removal error: file stays on disk AND stays in case.json.
        let single_err = remove_evidence_with(
            &home,
            &gate,
            RemoveEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
                file_id: ev1.id.clone(),
            },
            |_| Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "busy")),
        )
        .unwrap_err();
        assert_eq!(single_err, "io_failed");
        assert!(p1.is_file());
        let after_single = read_case_file(&case_dir.join("case.json")).unwrap();
        assert_eq!(after_single.evidence.len(), 2);

        // Bulk delete-all where file 1 removes cleanly and file 2 fails: returns io_failed, drops file 1 from
        // case.json, and keeps file 2 on disk and listed in case.json.
        let locked_name = ev2.stored_name.clone();
        let bulk_err = delete_evidence_files_with(
            &home,
            &gate,
            DeleteEvidenceFilesRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
            },
            |path| {
                if path.file_name().and_then(|n| n.to_str()) == Some(locked_name.as_str()) {
                    Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "open in player"))
                } else {
                    fs::remove_file(path)
                }
            },
        )
        .unwrap_err();
        assert_eq!(bulk_err, "io_failed");
        assert!(!p1.exists(), "removable file should be gone from disk");
        assert!(p2.is_file(), "locked file must remain on disk");
        let after_bulk = read_case_file(&case_dir.join("case.json")).unwrap();
        assert_eq!(after_bulk.evidence.len(), 1);
        assert_eq!(after_bulk.evidence[0].id, ev2.id);

        // Once the file can be removed, retrying delete-all succeeds and clears evidence cleanly.
        let cleared = delete_evidence_files_in(
            &home,
            &gate,
            DeleteEvidenceFilesRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: case.id.clone(),
            },
        )
        .unwrap();
        assert!(cleared.evidence.is_empty());
        assert!(!p2.exists());
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn webm_eight_byte_vint_size_field_parses_duration_without_overflow() {
        let home = scratch_home("webm-vint8");
        let mut info = Vec::new();
        info.extend_from_slice(&[0x2A, 0xD7, 0xB1, 0x84]);
        info.extend_from_slice(&1_000_000u32.to_be_bytes());
        info.extend_from_slice(&[0x44, 0x89, 0x88]);
        info.extend_from_slice(&42_000.0f64.to_be_bytes());

        // Encode both Info and Segment sizes as 8-byte EBML VINTs (leading byte 0x01, width = 8).
        let encode_vint8 = |len: usize| -> [u8; 8] {
            let mut b = (len as u64).to_be_bytes();
            b[0] = 0x01;
            b
        };
        let mut seg = Vec::new();
        seg.extend_from_slice(&[0x15, 0x49, 0xA9, 0x66]);
        seg.extend_from_slice(&encode_vint8(info.len()));
        seg.extend_from_slice(&info);

        let mut out = Vec::new();
        out.extend_from_slice(&[0x1A, 0x45, 0xDF, 0xA3, 0x80]);
        out.extend_from_slice(&[0x18, 0x53, 0x80, 0x67]);
        out.extend_from_slice(&encode_vint8(seg.len()));
        out.extend_from_slice(&seg);

        let webm8 = home.join("vint8.webm");
        fs::write(&webm8, &out).unwrap();
        assert_eq!(probe_video_duration_sec(&webm8, "webm"), Some(42));
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn list_cases_sweeps_leftover_evidence_temp_files_without_touching_active_copy() {
        use crate::disputes::{list_cases_in, ListRequest};

        let home = scratch_home("list-sweep");
        let gate = owner_gate(&["local"]);
        let case = create_case(&home, &gate, "local", "ORD-SWEEP", "missing_item");
        let case_dir = disputes_root(&home, "local").unwrap().join(&case.id);

        let stale_tmp = case_dir.join(".ev.99999.1.tmp");
        let active_tmp = case_dir.join(".ev.99999.2.tmp");
        fs::write(&stale_tmp, b"crashed-copy").unwrap();
        fs::write(&active_tmp, b"in-flight-copy").unwrap();
        let _active_guard = ActiveTempGuard::register(active_tmp.clone());

        let listed = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "local".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert_eq!(listed.cases.len(), 1);
        assert!(!stale_tmp.exists(), "stale crash-leftover temp file must be swept on list");
        assert!(active_tmp.is_file(), "active in-flight temp file must not be unlinked by list");

        drop(_active_guard);
        let listed2 = list_cases_in(
            &home,
            &gate,
            ListRequest {
                workspace: "local".into(),
                role: "owner".into(),
            },
        )
        .unwrap();
        assert_eq!(listed2.cases.len(), 1);
        assert!(!active_tmp.exists(), "once no longer active, leftover temp file is swept on next list");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn accepts_carrier_no_pickup_reason_pickup_wait_photo_slot_and_facts() {
        let home = scratch_home("carrier-no-pickup");
        let gate = owner_gate(&["local"]);
        let saved = save_case_in(
            &home,
            &gate,
            SaveRequest {
                workspace: "local".into(),
                role: "owner".into(),
                item: DisputeCaseInput {
                    id: None,
                    marketplace: "shopee".into(),
                    step: "shopee_answer_request".into(),
                    order_number: "SHP-PICKUP-01".into(),
                    reason: "carrier_no_pickup".into(),
                    request_at: None,
                    notice_at: None,
                    refund_at: None,
                    return_sent_at: None,
                    return_arrived_at: None,
                    staff_asked_at: None,
                    manual_deadline: Some("2026-12-28T17:00".into()),
                    outcome: "open".into(),
                    outcome_at: None,
                    amount_satang: None,
                    notes: "Pickup no-show at 2026-12-27 16:30".into(),
                    ticked_facts: Some(vec![
                        "parcels_ready_at_pickup_time".into(),
                        "carrier_did_not_arrive_pickup".into(),
                    ]),
                    fact_values: None,
                    retention_dismissed_at: None,
                },
            },
        )
        .unwrap();
        assert_eq!(saved.reason, "carrier_no_pickup");
        assert_eq!(
            saved.ticked_facts,
            vec!["parcels_ready_at_pickup_time", "carrier_did_not_arrive_pickup"]
        );

        let src = home.join("waiting-parcels.jpg");
        fs::write(&src, b"\xFF\xD8\xFF\xE0synthetic-pickup-photo").unwrap();
        let PickEvidenceResult::Added { case: updated, file } = pick_evidence_with(
            &home,
            &gate,
            PickEvidenceRequest {
                workspace: "local".into(),
                role: "owner".into(),
                case_id: saved.id.clone(),
                slot: "pickup_wait_photo".into(),
            },
            MAX_EVIDENCE_FILE_BYTES,
            MAX_EVIDENCE_CASE_BYTES,
            || Some(src.clone()),
            copy_and_hash_stream,
            write_case_atomic,
        )
        .unwrap()
        else {
            panic!("expected Added");
        };
        assert_eq!(file.slot, "pickup_wait_photo");
        assert_eq!(file.stored_name, "SHP-PICKUP-01-pickup_wait_photo-01.jpg");
        assert_eq!(updated.evidence.len(), 1);
        let _ = fs::remove_dir_all(&home);
    }
}
