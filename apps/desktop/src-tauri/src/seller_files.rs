//! Local seller spreadsheet reader (item 404).
//!
//! Security boundaries enforced here:
//! - One Tauri command (`seller_read_file`) opens the system file dialog itself in the shell, reads the
//!   picked `.xlsx` or `.csv` file once, and returns typed rows. No filesystem path crosses to or from
//!   the page (`#[serde(deny_unknown_fields)]` rejects any request carrying a `path` field, and no path
//!   ever appears in outcomes or errors).
//! - Main-window-only (`crate::main_window_only`) and owner-only (`role == "owner"`), checked before
//!   opening the dialog.
//! - Hard caps enforced fail-closed (never returning partial rows): 25 MB compressed file, 200 MB
//!   unpacked archive total (counted from actual decompressed bytes, never trusting zip headers alone),
//!   100 archive entries, 100,000 rows, and 200 columns.
//! - Refuses `.xlsm` (and `.xlsx` containing `vbaProject.bin`), `.xls` (and OLE2 binary workbooks),
//!   password-protected files (OLE2 `EncryptedPackage`/`EncryptionInfo` and encrypted ZIP entries),
//!   XML DTDs / custom entities (`<!DOCTYPE`, `<!ENTITY`, custom `&ref;`), and external links
//!   (`xl/externalLinks/`, `TargetMode="External"`). Never evaluates spreadsheet formulas (`<f>`).
//! - Columns are matched strictly by header text from the shared JSON column maps in
//!   `packages/seller-payout/src/maps/*.json` (read by both Rust and TypeScript). Only mapped columns
//!   leave the reader; unmapped columns (including buyer name, username, phone, address, tax ID, and
//!   notes) return only their header text and never their cell values.

use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;
use zip::ZipArchive;

/// Maximum picked file size on disk (25 MB).
pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
/// Maximum total unpacked bytes read from a `.xlsx` ZIP archive (200 MB).
pub const MAX_UNPACKED_BYTES: u64 = 200 * 1024 * 1024;
/// Maximum number of entries allowed inside a `.xlsx` ZIP archive.
pub const MAX_ARCHIVE_ENTRIES: usize = 100;
/// Maximum number of rows allowed in a sheet or CSV (including header row).
pub const MAX_ROWS: usize = 100_000;
/// Maximum number of columns allowed in any row.
pub const MAX_COLS: usize = 200;
/// Maximum leading non-empty rows scanned when searching for the table header row.
pub const MAX_HEADER_SCAN_ROWS: usize = 15;
/// Maximum UTF-8 byte length of a workspace identifier.
pub const MAX_WORKSPACE_LEN: usize = 128;
/// Maximum cell string length retained from a mapped text column (prevents memory blowup).
pub const MAX_CELL_BYTES: usize = 4 * 1024;
/// Maximum absolute satang value matching JavaScript `Number.MAX_SAFE_INTEGER` (prevents `i64::MIN.abs()` overflow and JSON precision loss).
pub const MAX_SAFE_SATANG: i128 = 9_007_199_254_740_991;

static DIALOG_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct DialogFlightGuard;

impl DialogFlightGuard {
    fn acquire() -> Result<Self, &'static str> {
        if DIALOG_IN_FLIGHT
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Err("dialog_already_open");
        }
        Ok(Self)
    }
}

impl Drop for DialogFlightGuard {
    fn drop(&mut self) {
        DIALOG_IN_FLIGHT.store(false, Ordering::Release);
    }
}

/// Result of opening the OS file picker dialog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PickDialogOutcome {
    Picked(PathBuf),
    Cancelled,
    NotAFile,
}

const OLE2_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
const UTF16LE_ENCRYPTED_PACKAGE: &[u8] = b"E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e";
const UTF16LE_ENCRYPTION_INFO: &[u8] = b"E\0n\0c\0r\0y\0p\0t\0i\0o\0n\0I\0n\0f\0o";

// Shared column maps read at compile time from the exact JSON files TypeScript imports.
const MAP_SHOPEE_INCOME_V1: &str =
    include_str!("../../../../packages/seller-payout/src/maps/shopee-income-v1.json");
const MAP_SHOPEE_ORDERS_V1: &str =
    include_str!("../../../../packages/seller-payout/src/maps/shopee-orders-v1.json");
const MAP_LAZADA_INCOME_V1: &str =
    include_str!("../../../../packages/seller-payout/src/maps/lazada-income-v1.json");
const MAP_LAZADA_ORDERS_V1: &str =
    include_str!("../../../../packages/seller-payout/src/maps/lazada-orders-v1.json");
const MAP_TIKTOK_INCOME_V1: &str =
    include_str!("../../../../packages/seller-payout/src/maps/tiktok-income-v1.json");
const MAP_TIKTOK_ORDERS_V1: &str =
    include_str!("../../../../packages/seller-payout/src/maps/tiktok-orders-v1.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Marketplace {
    Shopee,
    Lazada,
    Tiktok,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SellerFileKind {
    Income,
    Orders,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RowModel {
    OneRowPerOrder,
    OneRowPerFee,
    OrderLines,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ColumnSpec {
    field: String,
    required: bool,
    headers: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeeColumnSpec {
    kind: String,
    required: bool,
    headers: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SellerColumnMap {
    id: String,
    marketplace: Marketplace,
    file_kind: SellerFileKind,
    version: u32,
    checked: bool,
    source: String,
    row_model: RowModel,
    sheet_names: Vec<String>,
    columns: Vec<ColumnSpec>,
    fee_columns: Vec<FeeColumnSpec>,
    #[serde(default)]
    fee_row_kind_map: HashMap<String, String>,
}

fn column_maps() -> &'static [SellerColumnMap] {
    static MAPS: OnceLock<Vec<SellerColumnMap>> = OnceLock::new();
    MAPS.get_or_init(|| {
        [
            MAP_SHOPEE_INCOME_V1,
            MAP_SHOPEE_ORDERS_V1,
            MAP_LAZADA_INCOME_V1,
            MAP_LAZADA_ORDERS_V1,
            MAP_TIKTOK_INCOME_V1,
            MAP_TIKTOK_ORDERS_V1,
        ]
        .iter()
        .map(|raw| serde_json::from_str::<SellerColumnMap>(raw).expect("valid embedded seller column map"))
        .collect()
    })
}

/// Request from the page to open the OS picker and read one seller spreadsheet.
/// Deliberately has NO path field; unknown fields (such as a forged `path`) are rejected fail-closed.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SellerReadFileRequest {
    pub workspace: String,
    pub role: String,
    pub expected_kind: SellerFileKind,
    #[serde(default)]
    pub expected_marketplace: Option<Marketplace>,
}

/// One fee entry matching `@manut/seller-payout`'s `FeeLine` shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedFeeLine {
    pub kind: String,
    pub label: String,
    pub satang: i64,
    pub credit: bool,
}

/// One parsed income row matching `@manut/seller-payout`'s `PaidOrder` shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedPaidOrder {
    pub marketplace: Marketplace,
    pub order_id: String,
    pub paid_at: Option<i64>,
    pub gross_satang: i64,
    pub seller_discount_satang: i64,
    pub refund_satang: i64,
    pub platform_support_satang: i64,
    pub buyer_shipping_satang: i64,
    pub fees: Vec<ParsedFeeLine>,
    pub paid_out_satang: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_explicit_payout_total: Option<bool>,
}

/// One parsed order line matching `@manut/seller-payout`'s `OrderLine` shape plus optional parcel
/// tracking columns when the order file includes them (never any buyer personal detail).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedOrderLine {
    pub marketplace: Marketplace,
    pub order_id: String,
    pub sku: String,
    pub product_name: String,
    pub quantity: i64,
    pub gross_satang: i64,
    pub seller_discount_satang: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform_discount_satang: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub buyer_shipping_satang: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ship_by_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shipped_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delivered_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub carrier: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tracking_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub return_status: Option<String>,
}

/// Structured refusal details (never includes filesystem paths or unmapped cell values).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefusalDetail {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_kind: Option<SellerFileKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_kind: Option<SellerFileKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_marketplace: Option<Marketplace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_marketplace: Option<Marketplace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detected_map_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub missing_headers: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unmapped_headers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub observed: Option<u64>,
}

impl RefusalDetail {
    fn simple(code: &str, file_name: Option<String>) -> Self {
        Self {
            code: code.to_string(),
            file_name,
            expected_kind: None,
            detected_kind: None,
            expected_marketplace: None,
            detected_marketplace: None,
            detected_map_id: None,
            missing_headers: Vec::new(),
            unmapped_headers: Vec::new(),
            cap: None,
            observed: None,
        }
    }

    fn cap_hit(code: &str, file_name: Option<String>, cap: u64, observed: u64) -> Self {
        let mut d = Self::simple(code, file_name);
        d.cap = Some(cap);
        d.observed = Some(observed);
        d
    }
}

/// Typed result of `seller_read_file`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum SellerReadOutcome {
    Cancelled,
    #[serde(rename_all = "camelCase")]
    Ok {
        file_name: String,
        file_modified_at_ms: Option<i64>,
        map_id: String,
        map_version: u32,
        marketplace: Marketplace,
        file_kind: SellerFileKind,
        checked: bool,
        source: String,
        sheet_name: Option<String>,
        other_sheets: Vec<String>,
        row_count: usize,
        #[serde(default)]
        present_columns: Vec<String>,
        unmapped_headers: Vec<String>,
        has_explicit_payout_total: bool,
        paid_orders: Vec<ParsedPaidOrder>,
        order_lines: Vec<ParsedOrderLine>,
    },
    #[serde(rename_all = "camelCase")]
    Refused {
        reason: RefusalDetail,
    },
}

/// Configurable reader caps so unit tests can exercise cap+1 limits without allocating 200 MB.
#[derive(Debug, Clone, Copy)]
pub struct ReaderCaps {
    pub max_file_bytes: u64,
    pub max_unpacked_bytes: u64,
    pub max_archive_entries: usize,
    pub max_rows: usize,
    pub max_cols: usize,
}

impl Default for ReaderCaps {
    fn default() -> Self {
        Self {
            max_file_bytes: MAX_FILE_BYTES,
            max_unpacked_bytes: MAX_UNPACKED_BYTES,
            max_archive_entries: MAX_ARCHIVE_ENTRIES,
            max_rows: MAX_ROWS,
            max_cols: MAX_COLS,
        }
    }
}

/// Validate a workspace identifier (matching `disputes.rs` rules: non-empty, no path characters).
fn validate_workspace(raw: &str) -> Result<(), &'static str> {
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
    Ok(())
}

/// Return a sanitized file basename with all directory separators and control characters stripped.
fn safe_basename(path: &Path) -> String {
    let raw = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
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

/// Open a regular file read-only without following a final symlink (`O_NOFOLLOW` on Unix).
fn open_no_follow(path: &Path) -> Result<File, &'static str> {
    let meta = std::fs::symlink_metadata(path).map_err(|_| "read_failed")?;
    if meta.file_type().is_symlink() {
        return Err("symlink_refused");
    }
    if !meta.is_file() {
        return Err("not_a_file");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
            .map_err(|e| {
                if e.raw_os_error() == Some(libc::ELOOP) {
                    "symlink_refused"
                } else {
                    "read_failed"
                }
            })
    }
    #[cfg(not(unix))]
    {
        File::open(path).map_err(|_| "read_failed")
    }
}

/// One Tauri command: opens the OS file picker itself, reads the chosen spreadsheet once, and returns typed rows.
#[tauri::command]
pub async fn seller_read_file(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    req: SellerReadFileRequest,
) -> Result<SellerReadOutcome, String> {
    crate::main_window_only(webview.label())?;
    let gate = crate::seller_payout_store::global_seller_role_gate();
    gate.check_owner(&req.workspace, &req.role)
        .map_err(String::from)?;
    validate_workspace(&req.workspace).map_err(String::from)?;
    let flight_guard = DialogFlightGuard::acquire().map_err(String::from)?;

    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = flight_guard;
        read_seller_file_gated_dialog(gate, req, ReaderCaps::default(), || {
            match app
                .dialog()
                .file()
                .add_filter("Spreadsheets", &["xlsx", "csv"])
                .blocking_pick_file()
            {
                None => PickDialogOutcome::Cancelled,
                Some(fp) => match fp.into_path() {
                    Ok(p) => PickDialogOutcome::Picked(p),
                    Err(_) => PickDialogOutcome::NotAFile,
                },
            }
        })
    })
    .await
    .map_err(|_| "io_failed".to_string())?
}

/// Gate-checked core entrypoint that verifies owner access both BEFORE opening the picker and
/// AGAIN AFTER the picker returns (closing mid-dialog sign-out or role-revocation races).
pub fn read_seller_file_gated_dialog(
    gate: &crate::seller_payout_store::SellerRoleGate,
    req: SellerReadFileRequest,
    caps: ReaderCaps,
    pick: impl FnOnce() -> PickDialogOutcome,
) -> Result<SellerReadOutcome, String> {
    gate.check_owner(&req.workspace, &req.role)
        .map_err(String::from)?;
    validate_workspace(&req.workspace).map_err(String::from)?;

    let picked_path = match pick() {
        PickDialogOutcome::Cancelled => return Ok(SellerReadOutcome::Cancelled),
        PickDialogOutcome::NotAFile => {
            return Ok(SellerReadOutcome::Refused {
                reason: RefusalDetail::simple("not_a_file", None),
            });
        }
        PickDialogOutcome::Picked(p) => p,
    };

    gate.check_owner(&req.workspace, &req.role)
        .map_err(String::from)?;
    Ok(read_picked_path(&picked_path, &req, caps))
}

#[cfg(test)]
pub fn read_seller_file_gated(
    gate: &crate::seller_payout_store::SellerRoleGate,
    req: SellerReadFileRequest,
    caps: ReaderCaps,
    pick: impl FnOnce() -> Option<PathBuf>,
) -> Result<SellerReadOutcome, String> {
    read_seller_file_gated_dialog(gate, req, caps, || match pick() {
        Some(p) => PickDialogOutcome::Picked(p),
        None => PickDialogOutcome::Cancelled,
    })
}

/// Testable core entrypoint taking an injected dialog outcome closure and explicit caps.
#[cfg(test)]
pub fn read_seller_file_with_dialog(
    req: SellerReadFileRequest,
    caps: ReaderCaps,
    pick: impl FnOnce() -> PickDialogOutcome,
) -> Result<SellerReadOutcome, String> {
    if req.role != "owner" {
        return Err("owner_only".to_string());
    }
    validate_workspace(&req.workspace).map_err(String::from)?;

    match pick() {
        PickDialogOutcome::Cancelled => Ok(SellerReadOutcome::Cancelled),
        PickDialogOutcome::NotAFile => Ok(SellerReadOutcome::Refused {
            reason: RefusalDetail::simple("not_a_file", None),
        }),
        PickDialogOutcome::Picked(picked_path) => Ok(read_picked_path(&picked_path, &req, caps)),
    }
}

/// Testable core entrypoint taking an injected picker closure and explicit caps.
#[cfg(test)]
pub fn read_seller_file_with(
    req: SellerReadFileRequest,
    caps: ReaderCaps,
    pick: impl FnOnce() -> Option<PathBuf>,
) -> Result<SellerReadOutcome, String> {
    read_seller_file_with_dialog(req, caps, || match pick() {
        Some(p) => PickDialogOutcome::Picked(p),
        None => PickDialogOutcome::Cancelled,
    })
}

/// Read and parse a single picked path, returning `SellerReadOutcome::Ok` or `SellerReadOutcome::Refused`.
pub fn read_picked_path(path: &Path, req: &SellerReadFileRequest, caps: ReaderCaps) -> SellerReadOutcome {
    let file_name = safe_basename(path);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if ext == "xlsm" {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::simple("macro_workbook_refused", Some(file_name)),
        };
    }
    if ext == "xls" {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::simple("legacy_xls_refused", Some(file_name)),
        };
    }
    if ext != "xlsx" && ext != "csv" {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::simple("unsupported_extension", Some(file_name)),
        };
    }

    let file = match open_no_follow(path) {
        Ok(f) => f,
        Err(code) => {
            return SellerReadOutcome::Refused {
                reason: RefusalDetail::simple(code, Some(file_name)),
            };
        }
    };

    let meta = match file.metadata() {
        Ok(m) => m,
        Err(_) => {
            return SellerReadOutcome::Refused {
                reason: RefusalDetail::simple("read_failed", Some(file_name)),
            };
        }
    };
    if !meta.is_file() {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::simple("not_a_file", Some(file_name)),
        };
    }
    if meta.len() > caps.max_file_bytes {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::cap_hit("file_too_large", Some(file_name), caps.max_file_bytes, meta.len()),
        };
    }

    let file_modified_at_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .and_then(|d| i64::try_from(d.as_millis()).ok());

    let mut bytes = Vec::with_capacity(meta.len().min(caps.max_file_bytes) as usize);
    let read_limit = caps.max_file_bytes.saturating_add(1);
    if file.take(read_limit).read_to_end(&mut bytes).is_err() {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::simple("read_failed", Some(file_name)),
        };
    }
    if bytes.len() as u64 > caps.max_file_bytes {
        return SellerReadOutcome::Refused {
            reason: RefusalDetail::cap_hit(
                "file_too_large",
                Some(file_name),
                caps.max_file_bytes,
                bytes.len() as u64,
            ),
        };
    }

    let sheets = if ext == "xlsx" {
        match parse_xlsx_bytes(&bytes, &file_name, caps) {
            Ok(s) => s,
            Err(reason) => return SellerReadOutcome::Refused { reason },
        }
    } else {
        match parse_csv_bytes(&bytes, &file_name, caps) {
            Ok(rows) => vec![RawSheet {
                name: None,
                rows,
            }],
            Err(reason) => return SellerReadOutcome::Refused { reason },
        }
    };

    interpret_sheets(&sheets, &file_name, file_modified_at_ms, req)
}

#[derive(Debug)]
struct RawSheet {
    name: Option<String>,
    rows: Vec<Vec<String>>,
}

/// Inspect raw bytes for ASCII case-insensitive substring (used for `<!DOCTYPE` / `<!ENTITY`).
fn contains_ascii_ci(haystack: &[u8], needle_upper: &[u8]) -> bool {
    if needle_upper.is_empty() || haystack.len() < needle_upper.len() {
        return false;
    }
    haystack
        .windows(needle_upper.len())
        .any(|w| w.iter().zip(needle_upper).all(|(a, b)| a.to_ascii_uppercase() == *b))
}

fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    haystack.windows(needle.len()).any(|w| w == needle)
}

fn is_safe_zip_entry_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('/') || name.starts_with('\\') || name.contains('\0') {
        return false;
    }
    if name.len() >= 2 && name.as_bytes()[1] == b':' {
        return false;
    }
    for segment in name.split(['/', '\\']) {
        if segment == ".." {
            return false;
        }
    }
    true
}

/// Normalize an OOXML target path relative to a base folder (e.g. `xl/` + `worksheets/sheet1.xml`).
fn resolve_ooxml_target(base_dir: &str, target: &str) -> Option<String> {
    let trimmed = target.trim();
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains('\0') {
        return None;
    }
    if trimmed.contains("://") {
        return None;
    }
    let combined = if let Some(stripped) = trimmed.strip_prefix('/') {
        stripped.to_string()
    } else if base_dir.is_empty() {
        trimmed.to_string()
    } else {
        format!("{base_dir}/{trimmed}")
    };
    let mut parts: Vec<&str> = Vec::new();
    for seg in combined.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

/// Read one entry from a ZIP archive while enforcing the cumulative unpacked-byte cap on ACTUAL bytes.
fn read_zip_entry_capped(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    index: usize,
    total_unpacked: &mut u64,
    caps: ReaderCaps,
    file_name: &str,
) -> Result<Vec<u8>, RefusalDetail> {
    let file = match archive.by_index(index) {
        Ok(f) => f,
        Err(zip::result::ZipError::UnsupportedArchive(msg)) if msg.to_ascii_lowercase().contains("password") => {
            return Err(RefusalDetail::simple("password_protected", Some(file_name.to_string())));
        }
        Err(_) => {
            return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
        }
    };
    if file.encrypted() {
        return Err(RefusalDetail::simple("password_protected", Some(file_name.to_string())));
    }
    let remaining = caps.max_unpacked_bytes.saturating_sub(*total_unpacked);
    let mut buf = Vec::new();
    let take_limit = remaining.saturating_add(1);
    if let Err(err) = file.take(take_limit).read_to_end(&mut buf) {
        // `zip` refuses entries whose decompressed stream exceeds a forged/smaller declared header size.
        if err.kind() == std::io::ErrorKind::InvalidData
            && err.to_string().contains("larger than its declared uncompressed size")
        {
            return Err(RefusalDetail::cap_hit(
                "unpacked_too_large",
                Some(file_name.to_string()),
                caps.max_unpacked_bytes,
                caps.max_unpacked_bytes.saturating_add(1),
            ));
        }
        return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
    }
    *total_unpacked = total_unpacked.saturating_add(buf.len() as u64);
    if *total_unpacked > caps.max_unpacked_bytes {
        return Err(RefusalDetail::cap_hit(
            "unpacked_too_large",
            Some(file_name.to_string()),
            caps.max_unpacked_bytes,
            *total_unpacked,
        ));
    }
    Ok(buf)
}

/// Reject any XML containing DTD declarations or entity definitions before/during parsing.
fn guard_xml_raw(xml: &[u8], file_name: &str) -> Result<(), RefusalDetail> {
    if contains_ascii_ci(xml, b"<!DOCTYPE") || contains_ascii_ci(xml, b"<!ENTITY") {
        return Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())));
    }
    Ok(())
}

/// Resolve a `GeneralRef` event strictly to the 5 built-in XML entities or numeric character refs.
/// Any custom entity (`&xxe;`, `&lol;`, etc.) is refused fail-closed.
fn resolve_safe_general_ref(
    e: &quick_xml::events::BytesRef<'_>,
    file_name: &str,
) -> Result<String, RefusalDetail> {
    if let Ok(Some(ch)) = e.resolve_char_ref() {
        return Ok(ch.to_string());
    }
    let raw: &str = e.as_ref();
    match raw {
        "amp" => Ok("&".to_string()),
        "lt" => Ok("<".to_string()),
        "gt" => Ok(">".to_string()),
        "quot" => Ok("\"".to_string()),
        "apos" => Ok("'".to_string()),
        _ => Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string()))),
    }
}

fn unescape_attr_safe(
    attr: &quick_xml::events::attributes::Attribute<'_>,
    file_name: &str,
) -> Result<String, RefusalDetail> {
    attr.normalized_value(XmlVersion::Explicit1_0)
        .map(|cow| cow.into_owned())
        .map_err(|_| RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())))
}

/// Validate every attribute on an XML element so custom entities in ignored attributes are always refused.
fn check_all_attrs_safe(e: &BytesStart<'_>, file_name: &str) -> Result<(), RefusalDetail> {
    for attr_res in e.attributes() {
        let attr = attr_res.map_err(|_| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?;
        let _ = unescape_attr_safe(&attr, file_name)?;
    }
    Ok(())
}

/// Parse an auxiliary XML file (such as `[Content_Types].xml`) strictly to reject DTDs, custom entities, and malformed XML.
fn validate_xml_entities_only(xml: &[u8], file_name: &str) -> Result<(), RefusalDetail> {
    guard_xml_raw(xml, file_name)?;
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::DocType(_)) => {
                return Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())));
            }
            Ok(Event::GeneralRef(ref e)) => {
                let _ = resolve_safe_general_ref(e, file_name)?;
            }
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
            }
            Ok(Event::Eof) => break,
            Err(_) => {
                return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(())
}

/// Charge allocated memory (string bytes + `Vec<String>` slot overhead) against the unpacked budget.
fn charge_cell_mem(
    cell_mem_bytes: &mut u64,
    add_bytes: usize,
    caps: ReaderCaps,
    file_name: &str,
) -> Result<(), RefusalDetail> {
    *cell_mem_bytes = cell_mem_bytes.saturating_add(add_bytes as u64);
    if *cell_mem_bytes > caps.max_unpacked_bytes {
        return Err(RefusalDetail::cap_hit(
            "unpacked_too_large",
            Some(file_name.to_string()),
            caps.max_unpacked_bytes,
            *cell_mem_bytes,
        ));
    }
    Ok(())
}

fn push_cell_str_bounded(dest: &mut String, src: &str, file_name: &str) -> Result<(), RefusalDetail> {
    if dest.len().saturating_add(src.len()) > MAX_CELL_BYTES {
        return Err(RefusalDetail::cap_hit(
            "cell_too_large",
            Some(file_name.to_string()),
            MAX_CELL_BYTES as u64,
            dest.len().saturating_add(src.len()) as u64,
        ));
    }
    dest.push_str(src);
    Ok(())
}

fn local_name(s: &str) -> &str {
    match s.rfind(':') {
        Some(pos) => &s[pos + 1..],
        None => s,
    }
}

/// Scan every `.rels` XML file in the archive for external links or DTDs and parse relationships.
fn parse_rels_xml(xml: &[u8], file_name: &str) -> Result<HashMap<String, String>, RefusalDetail> {
    guard_xml_raw(xml, file_name)?;
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut map = HashMap::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::DocType(_)) => {
                return Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())));
            }
            Ok(Event::GeneralRef(ref e)) => {
                let _ = resolve_safe_general_ref(e, file_name)?;
            }
            Ok(Event::Empty(ref e)) | Ok(Event::Start(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
                if local_name(e.name().as_ref()) == "Relationship" {
                    let mut id = String::new();
                    let mut target = String::new();
                    let mut target_mode = String::new();
                    let mut rel_type = String::new();
                    for attr_res in e.attributes() {
                        let attr = attr_res.map_err(|_| {
                            RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                        })?;
                        let key = local_name(attr.key.as_ref());
                        let val = unescape_attr_safe(&attr, file_name)?;
                        match key {
                            "Id" => id = val,
                            "Target" => target = val,
                            "TargetMode" => target_mode = val,
                            "Type" => rel_type = val,
                            _ => {}
                        }
                    }
                    let rel_lower = rel_type.to_ascii_lowercase();
                    if rel_lower.contains("macrosheet") || rel_lower.contains("vbaproject") {
                        return Err(RefusalDetail::simple(
                            "macro_workbook_refused",
                            Some(file_name.to_string()),
                        ));
                    }
                    if target_mode.eq_ignore_ascii_case("External")
                        || target.contains("://")
                        || target.contains('\\')
                        || rel_lower.contains("externallink")
                        || rel_lower.contains("oleobject")
                        || rel_lower.contains("connections")
                        || rel_lower.contains("querytable")
                    {
                        return Err(RefusalDetail::simple(
                            "external_link_refused",
                            Some(file_name.to_string()),
                        ));
                    }
                    if !id.is_empty() && !target.is_empty() {
                        map.insert(id, target);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => {
                return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(map)
}

/// Parse `xl/workbook.xml` to get ordered `(sheet_name, rel_id)` pairs while rejecting DTDs/entities.
fn parse_workbook_xml(xml: &[u8], file_name: &str) -> Result<Vec<(String, String)>, RefusalDetail> {
    guard_xml_raw(xml, file_name)?;
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut sheets = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::DocType(_)) => {
                return Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())));
            }
            Ok(Event::GeneralRef(ref e)) => {
                let _ = resolve_safe_general_ref(e, file_name)?;
            }
            Ok(Event::Empty(ref e)) | Ok(Event::Start(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if name == "externalReference" || name == "externalReferences" {
                    return Err(RefusalDetail::simple(
                        "external_link_refused",
                        Some(file_name.to_string()),
                    ));
                }
                if name == "sheet" {
                    let mut sheet_name = String::new();
                    let mut rel_id = String::new();
                    for attr_res in e.attributes() {
                        let attr = attr_res.map_err(|_| {
                            RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                        })?;
                        let key = local_name(attr.key.as_ref());
                        let val = unescape_attr_safe(&attr, file_name)?;
                        match key {
                            "name" => sheet_name = val,
                            "id" => rel_id = val,
                            _ => {}
                        }
                    }
                    if !sheet_name.is_empty() && !rel_id.is_empty() {
                        sheets.push((sheet_name, rel_id));
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => {
                return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(sheets)
}

/// Parse `xl/sharedStrings.xml`, enforcing XML entity safety, cell bounds, and memory budget.
fn parse_shared_strings_xml(
    xml: &[u8],
    file_name: &str,
    caps: ReaderCaps,
    cell_mem_bytes: &mut u64,
) -> Result<Vec<String>, RefusalDetail> {
    guard_xml_raw(xml, file_name)?;
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut strings = Vec::new();
    let mut in_si = false;
    let mut in_t = false;
    let mut in_rph = false;
    let mut current = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::DocType(_)) => {
                return Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())));
            }
            Ok(Event::Start(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if name == "si" {
                    in_si = true;
                    current.clear();
                } else if in_si && name == "rPh" {
                    in_rph = true;
                } else if in_si && !in_rph && name == "t" {
                    in_t = true;
                }
            }
            Ok(Event::Empty(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if name == "si" {
                    charge_cell_mem(cell_mem_bytes, std::mem::size_of::<String>(), caps, file_name)?;
                    strings.push(String::new());
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if name == "t" {
                    in_t = false;
                } else if name == "rPh" {
                    in_rph = false;
                } else if name == "si" && in_si {
                    in_si = false;
                    let s = std::mem::take(&mut current);
                    charge_cell_mem(
                        cell_mem_bytes,
                        std::mem::size_of::<String>().saturating_add(s.len()),
                        caps,
                        file_name,
                    )?;
                    strings.push(s);
                }
            }
            Ok(Event::Text(ref e)) => {
                if in_si && in_t && !in_rph {
                    push_cell_str_bounded(&mut current, e.as_ref(), file_name)?;
                }
            }
            Ok(Event::CData(ref e)) => {
                if in_si && in_t && !in_rph {
                    push_cell_str_bounded(&mut current, e.as_ref(), file_name)?;
                }
            }
            Ok(Event::GeneralRef(ref e)) => {
                let resolved = resolve_safe_general_ref(e, file_name)?;
                if in_si && in_t && !in_rph {
                    push_cell_str_bounded(&mut current, &resolved, file_name)?;
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => {
                return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
            }
            _ => {}
        }
        buf.clear();
    }
    Ok(strings)
}

/// Parse an Excel cell reference like `AB12` into 0-based `(col_idx, row_idx)` safely.
fn parse_cell_ref(cell_ref: &str) -> Option<(usize, usize)> {
    let bytes = cell_ref.as_bytes();
    let mut i = 0;
    let mut col: usize = 0;
    while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
        let d = (bytes[i].to_ascii_uppercase() - b'A') as usize + 1;
        col = col.checked_mul(26)?.checked_add(d)?;
        i += 1;
    }
    if i == 0 || i >= bytes.len() {
        return None;
    }
    let row_str = &cell_ref[i..];
    if !row_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let row: usize = row_str.parse().ok()?;
    if row == 0 {
        return None;
    }
    Some((col - 1, row - 1))
}

/// Parse one worksheet XML while enforcing cumulative row/col/memory caps, refusing uncached `<f>` formulas, and rejecting XML entities.
fn parse_worksheet_xml_with_budget(
    xml: &[u8],
    shared_strings: &[String],
    file_name: &str,
    caps: ReaderCaps,
    total_rows: &mut usize,
    cell_mem_bytes: &mut u64,
) -> Result<Vec<Vec<String>>, RefusalDetail> {
    guard_xml_raw(xml, file_name)?;
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut rows: Vec<Vec<String>> = Vec::new();

    let mut in_row = false;
    let mut current_row: Vec<String> = Vec::new();
    let mut next_col_idx: usize = 0;

    let mut in_cell = false;
    let mut cell_col_idx: usize = 0;
    let mut cell_type = String::new();
    let mut in_v = false;
    let mut in_is = false;
    let mut in_is_t = false;
    let mut in_formula = false;
    let mut has_formula = false;
    let mut has_cached_value = false;
    let mut cell_buf = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::DocType(_)) => {
                return Err(RefusalDetail::simple("xml_entity_refused", Some(file_name.to_string())));
            }
            Ok(Event::Start(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if in_formula {
                    // Ignore everything inside <f> (formulas are never evaluated).
                    buf.clear();
                    continue;
                }
                match name {
                    "row" => {
                        in_row = true;
                        current_row.clear();
                        next_col_idx = 0;
                        // Check optional explicit `r` attribute for row cap without allocating sparse gaps.
                        for attr_res in e.attributes() {
                            let attr = attr_res.map_err(|_| {
                                RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                            })?;
                            if local_name(attr.key.as_ref()) == "r" {
                                let val = unescape_attr_safe(&attr, file_name)?;
                                if let Ok(r_num) = val.trim().parse::<usize>() {
                                    if r_num > caps.max_rows {
                                        return Err(RefusalDetail::cap_hit(
                                            "too_many_rows",
                                            Some(file_name.to_string()),
                                            caps.max_rows as u64,
                                            r_num as u64,
                                        ));
                                    }
                                }
                            }
                        }
                    }
                    "c" if in_row => {
                        in_cell = true;
                        cell_type.clear();
                        cell_buf.clear();
                        in_v = false;
                        in_is = false;
                        in_is_t = false;
                        has_formula = false;
                        has_cached_value = false;
                        cell_col_idx = next_col_idx;
                        for attr_res in e.attributes() {
                            let attr = attr_res.map_err(|_| {
                                RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                            })?;
                            let key = local_name(attr.key.as_ref());
                            let val = unescape_attr_safe(&attr, file_name)?;
                            if key == "t" {
                                cell_type = val;
                            } else if key == "r" {
                                let (col, row) = parse_cell_ref(&val).ok_or_else(|| {
                                    RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                                })?;
                                if row >= caps.max_rows {
                                    return Err(RefusalDetail::cap_hit(
                                        "too_many_rows",
                                        Some(file_name.to_string()),
                                        caps.max_rows as u64,
                                        (row + 1) as u64,
                                    ));
                                }
                                cell_col_idx = col;
                            }
                        }
                        if cell_col_idx >= caps.max_cols {
                            return Err(RefusalDetail::cap_hit(
                                "too_many_columns",
                                Some(file_name.to_string()),
                                caps.max_cols as u64,
                                (cell_col_idx + 1) as u64,
                            ));
                        }
                        if cell_type == "e" {
                            return Err(RefusalDetail::simple(
                                "formula_value_refused",
                                Some(file_name.to_string()),
                            ));
                        }
                        next_col_idx = cell_col_idx + 1;
                    }
                    "f" if in_cell => {
                        in_formula = true;
                        has_formula = true;
                    }
                    "v" if in_cell => {
                        in_v = true;
                        has_cached_value = true;
                    }
                    "is" if in_cell => {
                        in_is = true;
                    }
                    "t" if in_cell && in_is => {
                        in_is_t = true;
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                check_all_attrs_safe(e, file_name)?;
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if name == "f" && in_cell {
                    has_formula = true;
                } else if name == "v" && in_cell {
                    has_cached_value = true;
                } else if name == "c" && in_row && !in_formula {
                    let mut col_idx = next_col_idx;
                    for attr_res in e.attributes() {
                        let attr = attr_res.map_err(|_| {
                            RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                        })?;
                        let key = local_name(attr.key.as_ref());
                        let val = unescape_attr_safe(&attr, file_name)?;
                        if key == "t" && val == "e" {
                            return Err(RefusalDetail::simple(
                                "formula_value_refused",
                                Some(file_name.to_string()),
                            ));
                        }
                        if key == "r" {
                            let (col, row) = parse_cell_ref(&val).ok_or_else(|| {
                                RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                            })?;
                            if row >= caps.max_rows {
                                return Err(RefusalDetail::cap_hit(
                                    "too_many_rows",
                                    Some(file_name.to_string()),
                                    caps.max_rows as u64,
                                    (row + 1) as u64,
                                ));
                            }
                            col_idx = col;
                        }
                    }
                    if col_idx >= caps.max_cols {
                        return Err(RefusalDetail::cap_hit(
                            "too_many_columns",
                            Some(file_name.to_string()),
                            caps.max_cols as u64,
                            (col_idx + 1) as u64,
                        ));
                    }
                    next_col_idx = col_idx + 1;
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let name = local_name(qname.as_ref());
                if name == "f" {
                    in_formula = false;
                } else if in_formula {
                    buf.clear();
                    continue;
                } else if name == "v" {
                    in_v = false;
                } else if name == "t" {
                    in_is_t = false;
                } else if name == "is" {
                    in_is = false;
                } else if name == "c" && in_cell {
                    in_cell = false;
                    if has_formula && !has_cached_value {
                        return Err(RefusalDetail::simple(
                            "formula_value_refused",
                            Some(file_name.to_string()),
                        ));
                    }
                    let value = if cell_type == "s" {
                        let idx: usize = cell_buf.trim().parse().map_err(|_| {
                            RefusalDetail::simple("broken_archive", Some(file_name.to_string()))
                        })?;
                        shared_strings
                            .get(idx)
                            .cloned()
                            .ok_or_else(|| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?
                    } else {
                        std::mem::take(&mut cell_buf)
                    };
                    if current_row.len() <= cell_col_idx {
                        let added_slots = (cell_col_idx + 1) - current_row.len();
                        charge_cell_mem(
                            cell_mem_bytes,
                            added_slots.saturating_mul(std::mem::size_of::<String>()),
                            caps,
                            file_name,
                        )?;
                        current_row.resize(cell_col_idx + 1, String::new());
                    }
                    charge_cell_mem(cell_mem_bytes, value.len(), caps, file_name)?;
                    current_row[cell_col_idx] = value;
                } else if name == "row" && in_row {
                    in_row = false;
                    if *total_rows >= caps.max_rows {
                        return Err(RefusalDetail::cap_hit(
                            "too_many_rows",
                            Some(file_name.to_string()),
                            caps.max_rows as u64,
                            (*total_rows + 1) as u64,
                        ));
                    }
                    *total_rows += 1;
                    charge_cell_mem(cell_mem_bytes, std::mem::size_of::<Vec<String>>(), caps, file_name)?;
                    rows.push(std::mem::take(&mut current_row));
                }
            }
            Ok(Event::Text(ref e)) => {
                if !in_formula && (in_v || (in_is && in_is_t)) {
                    push_cell_str_bounded(&mut cell_buf, e.as_ref(), file_name)?;
                }
            }
            Ok(Event::CData(ref e)) => {
                if !in_formula && (in_v || (in_is && in_is_t)) {
                    push_cell_str_bounded(&mut cell_buf, e.as_ref(), file_name)?;
                }
            }
            Ok(Event::GeneralRef(ref e)) => {
                let resolved = resolve_safe_general_ref(e, file_name)?;
                if !in_formula && (in_v || (in_is && in_is_t)) {
                    push_cell_str_bounded(&mut cell_buf, &resolved, file_name)?;
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => {
                return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(rows)
}

#[cfg(test)]
fn parse_worksheet_xml(
    xml: &[u8],
    shared_strings: &[String],
    file_name: &str,
    caps: ReaderCaps,
) -> Result<Vec<Vec<String>>, RefusalDetail> {
    let mut total_rows = 0usize;
    let mut cell_mem_bytes = 0u64;
    parse_worksheet_xml_with_budget(xml, shared_strings, file_name, caps, &mut total_rows, &mut cell_mem_bytes)
}

/// Inspect and unpack a `.xlsx` ZIP archive under all security caps.
fn parse_xlsx_bytes(bytes: &[u8], file_name: &str, caps: ReaderCaps) -> Result<Vec<RawSheet>, RefusalDetail> {
    // Password-protected `.xlsx` files are stored in an OLE2 Compound Binary container.
    if bytes.len() >= OLE2_MAGIC.len() && bytes[..OLE2_MAGIC.len()] == OLE2_MAGIC {
        if contains_subslice(bytes, UTF16LE_ENCRYPTED_PACKAGE)
            || contains_subslice(bytes, UTF16LE_ENCRYPTION_INFO)
        {
            return Err(RefusalDetail::simple("password_protected", Some(file_name.to_string())));
        }
        return Err(RefusalDetail::simple("legacy_xls_refused", Some(file_name.to_string())));
    }

    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?;

    if archive.len() > caps.max_archive_entries {
        return Err(RefusalDetail::cap_hit(
            "too_many_archive_entries",
            Some(file_name.to_string()),
            caps.max_archive_entries as u64,
            archive.len() as u64,
        ));
    }

    // Pre-scan all central directory entries before decompressing anything.
    let mut name_to_index: HashMap<String, usize> = HashMap::new();
    let mut rels_indices: Vec<usize> = Vec::new();
    let mut declared_unpacked: u64 = 0;

    for i in 0..archive.len() {
        let raw = archive
            .by_index_raw(i)
            .map_err(|_| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?;
        if raw.encrypted() {
            return Err(RefusalDetail::simple("password_protected", Some(file_name.to_string())));
        }
        let entry_name = raw
            .name()
            .map_err(|_| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?
            .into_owned();
        if !is_safe_zip_entry_name(&entry_name) {
            return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
        }
        let lower = entry_name.to_ascii_lowercase();
        if lower.contains("vbaproject")
            || (lower.ends_with(".bin") && lower.contains("vba"))
            || lower.starts_with("xl/macrosheets/")
            || lower.contains("/macrosheets/")
        {
            return Err(RefusalDetail::simple("macro_workbook_refused", Some(file_name.to_string())));
        }
        if lower.starts_with("xl/externallinks/")
            || lower.contains("/externallinks/")
            || lower == "xl/connections.xml"
            || lower.starts_with("xl/querytables/")
            || lower.contains("/querytables/")
        {
            return Err(RefusalDetail::simple("external_link_refused", Some(file_name.to_string())));
        }
        declared_unpacked = declared_unpacked.saturating_add(raw.size());
        if declared_unpacked > caps.max_unpacked_bytes {
            return Err(RefusalDetail::cap_hit(
                "unpacked_too_large",
                Some(file_name.to_string()),
                caps.max_unpacked_bytes,
                declared_unpacked,
            ));
        }
        if lower.ends_with(".rels") {
            rels_indices.push(i);
        }
        name_to_index.insert(lower, i);
    }

    let mut total_unpacked: u64 = 0;

    // Inspect EVERY `.rels` entry for external links or DTDs before trusting any sheet.
    let mut workbook_rels: HashMap<String, String> = HashMap::new();
    for idx in rels_indices {
        let entry_name = archive
            .by_index_raw(idx)
            .ok()
            .and_then(|f| f.name().ok().map(|c| c.into_owned()))
            .unwrap_or_default();
        let data = read_zip_entry_capped(&mut archive, idx, &mut total_unpacked, caps, file_name)?;
        let parsed = parse_rels_xml(&data, file_name)?;
        if entry_name.eq_ignore_ascii_case("xl/_rels/workbook.xml.rels") {
            workbook_rels = parsed;
        }
    }

    // Check `[Content_Types].xml` if present for DTD/entities in both text and attributes.
    if let Some(&ct_idx) = name_to_index.get("[content_types].xml") {
        let ct = read_zip_entry_capped(&mut archive, ct_idx, &mut total_unpacked, caps, file_name)?;
        validate_xml_entities_only(&ct, file_name)?;
    }

    let wb_idx = *name_to_index
        .get("xl/workbook.xml")
        .ok_or_else(|| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?;
    let wb_bytes = read_zip_entry_capped(&mut archive, wb_idx, &mut total_unpacked, caps, file_name)?;
    let sheet_defs = parse_workbook_xml(&wb_bytes, file_name)?;
    if sheet_defs.is_empty() {
        return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
    }

    let mut cell_mem_bytes: u64 = 0;
    let shared_strings = if let Some(&ss_idx) = name_to_index.get("xl/sharedstrings.xml") {
        let ss_bytes = read_zip_entry_capped(&mut archive, ss_idx, &mut total_unpacked, caps, file_name)?;
        parse_shared_strings_xml(&ss_bytes, file_name, caps, &mut cell_mem_bytes)?
    } else {
        Vec::new()
    };

    let mut sheets = Vec::with_capacity(sheet_defs.len());
    let mut seen_sheet_indices: HashSet<usize> = HashSet::new();
    let mut total_rows: usize = 0;
    for (sheet_name, rel_id) in sheet_defs {
        let target = workbook_rels
            .get(&rel_id)
            .ok_or_else(|| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?;
        let sheet_path = resolve_ooxml_target("xl", target)
            .ok_or_else(|| RefusalDetail::simple("external_link_refused", Some(file_name.to_string())))?;
        let sheet_idx = *name_to_index
            .get(&sheet_path.to_ascii_lowercase())
            .ok_or_else(|| RefusalDetail::simple("broken_archive", Some(file_name.to_string())))?;
        if !seen_sheet_indices.insert(sheet_idx) {
            return Err(RefusalDetail::simple("broken_archive", Some(file_name.to_string())));
        }
        let sheet_bytes =
            read_zip_entry_capped(&mut archive, sheet_idx, &mut total_unpacked, caps, file_name)?;
        let rows = parse_worksheet_xml_with_budget(
            &sheet_bytes,
            &shared_strings,
            file_name,
            caps,
            &mut total_rows,
            &mut cell_mem_bytes,
        )?;
        sheets.push(RawSheet {
            name: Some(sheet_name),
            rows,
        });
    }

    Ok(sheets)
}

/// Windows-874 / TIS-620 (0x80..=0xFF) decode table for legacy Thai CSV exports (0x0000 = undefined).
const WIN874_HIGH: [u16; 128] = [
    0x20AC, 0x0000, 0x0000, 0x0000, 0x0000, 0x2026, 0x0000, 0x0000,
    0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000,
    0x0000, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000,
    0x00A0, 0x0E01, 0x0E02, 0x0E03, 0x0E04, 0x0E05, 0x0E06, 0x0E07,
    0x0E08, 0x0E09, 0x0E0A, 0x0E0B, 0x0E0C, 0x0E0D, 0x0E0E, 0x0E0F,
    0x0E10, 0x0E11, 0x0E12, 0x0E13, 0x0E14, 0x0E15, 0x0E16, 0x0E17,
    0x0E18, 0x0E19, 0x0E1A, 0x0E1B, 0x0E1C, 0x0E1D, 0x0E1E, 0x0E1F,
    0x0E20, 0x0E21, 0x0E22, 0x0E23, 0x0E24, 0x0E25, 0x0E26, 0x0E27,
    0x0E28, 0x0E29, 0x0E2A, 0x0E2B, 0x0E2C, 0x0E2D, 0x0E2E, 0x0E2F,
    0x0E30, 0x0E31, 0x0E32, 0x0E33, 0x0E34, 0x0E35, 0x0E36, 0x0E37,
    0x0E38, 0x0E39, 0x0E3A, 0x0000, 0x0000, 0x0000, 0x0000, 0x0E3F,
    0x0E40, 0x0E41, 0x0E42, 0x0E43, 0x0E44, 0x0E45, 0x0E46, 0x0E47,
    0x0E48, 0x0E49, 0x0E4A, 0x0E4B, 0x0E4C, 0x0E4D, 0x0E4E, 0x0E4F,
    0x0E50, 0x0E51, 0x0E52, 0x0E53, 0x0E54, 0x0E55, 0x0E56, 0x0E57,
    0x0E58, 0x0E59, 0x0E5A, 0x0E5B, 0x0000, 0x0000, 0x0000, 0x0000,
];

/// Decode CSV bytes supporting UTF-8 (optional BOM), UTF-16LE/BE with BOM, and Windows-874 / TIS-620.
fn decode_csv_text(bytes: &[u8], file_name: &str) -> Result<String, RefusalDetail> {
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        let is_le = bytes[0] == 0xFF;
        let body = &bytes[2..];
        if body.len() % 2 != 0 {
            return Err(RefusalDetail::simple("broken_csv", Some(file_name.to_string())));
        }
        let units: Vec<u16> = body
            .chunks_exact(2)
            .map(|c| if is_le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
            .collect();
        let mut out = String::with_capacity(units.len());
        for res in char::decode_utf16(units) {
            let ch = res.map_err(|_| RefusalDetail::simple("broken_csv", Some(file_name.to_string())))?;
            if ch == '\0' {
                return Err(RefusalDetail::simple("broken_csv", Some(file_name.to_string())));
            }
            out.push(ch);
        }
        return Ok(out);
    }

    if bytes.contains(&0) {
        return Err(RefusalDetail::simple("broken_csv", Some(file_name.to_string())));
    }
    if let Ok(raw) = std::str::from_utf8(bytes) {
        return Ok(raw.strip_prefix('\u{FEFF}').unwrap_or(raw).to_string());
    }

    // Fallback for Thai Excel Windows-874 / TIS-620 CSV exports.
    let mut out = String::with_capacity(bytes.len());
    for &b in bytes {
        if b < 0x80 {
            out.push(b as char);
        } else {
            let cp = WIN874_HIGH[(b - 0x80) as usize];
            if cp == 0 {
                return Err(RefusalDetail::simple("broken_csv", Some(file_name.to_string())));
            }
            let ch = char::from_u32(cp as u32)
                .ok_or_else(|| RefusalDetail::simple("broken_csv", Some(file_name.to_string())))?;
            out.push(ch);
        }
    }
    Ok(out)
}

/// Detect `,` vs `;` delimiter from the first non-empty line outside quotes (defaults to `,`).
fn detect_csv_delimiter(text: &str) -> char {
    let mut in_quotes = false;
    let mut commas = 0usize;
    let mut semis = 0usize;
    let mut saw_non_ws = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                } else {
                    in_quotes = false;
                }
            }
            continue;
        }
        match c {
            '"' => {
                in_quotes = true;
                saw_non_ws = true;
            }
            ',' => {
                commas += 1;
                saw_non_ws = true;
            }
            ';' => {
                semis += 1;
                saw_non_ws = true;
            }
            '\r' | '\n' => {
                if saw_non_ws {
                    break;
                }
            }
            other if !other.is_whitespace() => {
                saw_non_ws = true;
            }
            _ => {}
        }
    }
    if semis > commas { ';' } else { ',' }
}

/// Pure RFC 4180 CSV parser enforcing `MAX_ROWS`, `MAX_COLS`, `MAX_CELL_BYTES`, and memory budget without ever returning partial files.
fn parse_csv_bytes(bytes: &[u8], file_name: &str, caps: ReaderCaps) -> Result<Vec<Vec<String>>, RefusalDetail> {
    let decoded = decode_csv_text(bytes, file_name)?;
    let delimiter = detect_csv_delimiter(&decoded);

    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = decoded.chars().peekable();
    let mut any_field_started = false;
    let mut cell_mem_bytes: u64 = 0;

    let push_char_checked = |buf: &mut String, ch: char| -> Result<(), RefusalDetail> {
        let next_len = buf.len().saturating_add(ch.len_utf8());
        if next_len > MAX_CELL_BYTES {
            return Err(RefusalDetail::cap_hit(
                "cell_too_large",
                Some(file_name.to_string()),
                MAX_CELL_BYTES as u64,
                next_len as u64,
            ));
        }
        buf.push(ch);
        Ok(())
    };

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    push_char_checked(&mut field, '"')?;
                } else {
                    in_quotes = false;
                }
            } else {
                push_char_checked(&mut field, c)?;
            }
            continue;
        }

        if c == '"' && field.is_empty() && !any_field_started {
            in_quotes = true;
            any_field_started = true;
        } else if c == delimiter {
            if row.len() + 1 >= caps.max_cols {
                return Err(RefusalDetail::cap_hit(
                    "too_many_columns",
                    Some(file_name.to_string()),
                    caps.max_cols as u64,
                    (row.len() + 2) as u64,
                ));
            }
            let val = std::mem::take(&mut field);
            charge_cell_mem(
                &mut cell_mem_bytes,
                std::mem::size_of::<String>().saturating_add(val.len()),
                caps,
                file_name,
            )?;
            row.push(val);
            any_field_started = false;
        } else if c == '\r' || c == '\n' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            let val = std::mem::take(&mut field);
            charge_cell_mem(
                &mut cell_mem_bytes,
                std::mem::size_of::<String>().saturating_add(val.len()),
                caps,
                file_name,
            )?;
            row.push(val);
            any_field_started = false;
            if row.len() > caps.max_cols {
                return Err(RefusalDetail::cap_hit(
                    "too_many_columns",
                    Some(file_name.to_string()),
                    caps.max_cols as u64,
                    row.len() as u64,
                ));
            }
            let is_trailing_empty = row.len() == 1 && row[0].is_empty() && chars.peek().is_none();
            if !is_trailing_empty {
                if rows.len() >= caps.max_rows {
                    return Err(RefusalDetail::cap_hit(
                        "too_many_rows",
                        Some(file_name.to_string()),
                        caps.max_rows as u64,
                        (rows.len() + 1) as u64,
                    ));
                }
                charge_cell_mem(&mut cell_mem_bytes, std::mem::size_of::<Vec<String>>(), caps, file_name)?;
                rows.push(std::mem::take(&mut row));
            } else {
                row.clear();
            }
        } else {
            any_field_started = true;
            push_char_checked(&mut field, c)?;
        }
    }

    if in_quotes {
        return Err(RefusalDetail::simple("broken_csv", Some(file_name.to_string())));
    }
    if any_field_started || !row.is_empty() {
        charge_cell_mem(
            &mut cell_mem_bytes,
            std::mem::size_of::<String>().saturating_add(field.len()),
            caps,
            file_name,
        )?;
        row.push(field);
        if row.len() > caps.max_cols {
            return Err(RefusalDetail::cap_hit(
                "too_many_columns",
                Some(file_name.to_string()),
                caps.max_cols as u64,
                row.len() as u64,
            ));
        }
        if rows.len() >= caps.max_rows {
            return Err(RefusalDetail::cap_hit(
                "too_many_rows",
                Some(file_name.to_string()),
                caps.max_rows as u64,
                (rows.len() + 1) as u64,
            ));
        }
        rows.push(row);
    }

    Ok(rows)
}

fn normalize_header(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_space = false;
    for ch in raw.trim().chars() {
        if ch.is_whitespace() {
            if !prev_space && !out.is_empty() {
                out.push(' ');
                prev_space = true;
            }
        } else {
            prev_space = false;
            out.push(ch.to_ascii_lowercase());
        }
    }
    out
}

#[derive(Debug)]
struct HeaderMatch {
    map: &'static SellerColumnMap,
    sheet_index: usize,
    header_row_index: usize,
    /// `field_name -> col_idx`
    col_indices: HashMap<String, usize>,
    /// `(fee_kind, col_idx, raw_header_text)`
    fee_col_indices: Vec<(String, usize, String)>,
    missing_required: Vec<String>,
    duplicate_headers: Vec<String>,
    matched_count: usize,
    matched_required: usize,
    total_required: usize,
    has_order_id: bool,
    sheet_name_matched: bool,
}

fn match_row_against_map(
    map: &'static SellerColumnMap,
    sheet_index: usize,
    sheet_name: Option<&str>,
    header_row_index: usize,
    header_row: &[String],
) -> HeaderMatch {
    let normalized_cols: Vec<String> = header_row.iter().map(|h| normalize_header(h)).collect();
    let mut col_indices: HashMap<String, usize> = HashMap::new();
    let mut fee_col_indices: Vec<(String, usize, String)> = Vec::new();
    let mut missing_required: Vec<String> = Vec::new();
    let mut duplicate_headers: Vec<String> = Vec::new();
    let mut matched_count = 0usize;
    let mut matched_required = 0usize;
    let mut total_required = 0usize;

    for spec in &map.columns {
        if spec.required {
            total_required += 1;
        }
        let mut matched_indices: Vec<usize> = Vec::new();
        for alias in &spec.headers {
            let norm_alias = normalize_header(alias);
            if norm_alias.is_empty() {
                continue;
            }
            for (idx, cell) in normalized_cols.iter().enumerate() {
                if *cell == norm_alias && !matched_indices.contains(&idx) {
                    matched_indices.push(idx);
                }
            }
        }
        if let Some(&first_idx) = matched_indices.first() {
            if matched_indices.len() > 1 {
                duplicate_headers.push(header_row[first_idx].trim().to_string());
            }
            col_indices.insert(spec.field.clone(), first_idx);
            matched_count += 1;
            if spec.required {
                matched_required += 1;
            }
        } else if spec.required {
            missing_required.push(spec.headers.first().cloned().unwrap_or_else(|| spec.field.clone()));
        }
    }

    let mut claimed_fee_cols: HashSet<usize> = HashSet::new();
    for fee in &map.fee_columns {
        if fee.required {
            total_required += 1;
        }
        let mut matched_indices: Vec<usize> = Vec::new();
        for alias in &fee.headers {
            let norm_alias = normalize_header(alias);
            if norm_alias.is_empty() {
                continue;
            }
            for (idx, cell) in normalized_cols.iter().enumerate() {
                if *cell == norm_alias && !matched_indices.contains(&idx) && !claimed_fee_cols.contains(&idx) {
                    matched_indices.push(idx);
                }
            }
        }
        if !matched_indices.is_empty() {
            for idx in matched_indices {
                claimed_fee_cols.insert(idx);
                fee_col_indices.push((fee.kind.clone(), idx, header_row[idx].trim().to_string()));
                matched_count += 1;
            }
            if fee.required {
                matched_required += 1;
            }
        } else if fee.required {
            missing_required.push(fee.headers.first().cloned().unwrap_or_else(|| fee.kind.clone()));
        }
    }

    let sheet_name_matched = sheet_name
        .map(|sn| {
            let norm_sn = normalize_header(sn);
            map.sheet_names.iter().any(|cand| normalize_header(cand) == norm_sn)
        })
        .unwrap_or(false);
    let has_order_id = col_indices.contains_key("orderId");

    HeaderMatch {
        map,
        sheet_index,
        header_row_index,
        col_indices,
        fee_col_indices,
        missing_required,
        duplicate_headers,
        matched_count,
        matched_required,
        total_required,
        has_order_id,
        sheet_name_matched,
    }
}

fn unmapped_headers_from_row(header_row: &[String], m: &HeaderMatch) -> Vec<String> {
    let mut mapped: HashSet<usize> = m.col_indices.values().copied().collect();
    for (_, idx, _) in &m.fee_col_indices {
        mapped.insert(*idx);
    }
    header_row
        .iter()
        .enumerate()
        .filter(|(idx, h)| !mapped.contains(idx) && !h.trim().is_empty())
        .map(|(_, h)| h.trim().to_string())
        .collect()
}

fn interpret_sheets(
    sheets: &[RawSheet],
    file_name: &str,
    file_modified_at_ms: Option<i64>,
    req: &SellerReadFileRequest,
) -> SellerReadOutcome {
    let maps = column_maps();
    let mut full_matches: Vec<HeaderMatch> = Vec::new();
    let mut partial_matches: Vec<HeaderMatch> = Vec::new();

    for (sheet_idx, sheet) in sheets.iter().enumerate() {
        let mut scanned = 0usize;
        for (row_idx, row) in sheet.rows.iter().enumerate() {
            if row.iter().all(|c| c.trim().is_empty()) {
                continue;
            }
            scanned += 1;
            if scanned > MAX_HEADER_SCAN_ROWS {
                break;
            }
            for map in maps {
                let m = match_row_against_map(map, sheet_idx, sheet.name.as_deref(), row_idx, row);
                if m.missing_required.is_empty() && m.matched_count > 0 {
                    full_matches.push(m);
                } else if m.has_order_id
                    && m.matched_required >= 2
                    && m.matched_required * 2 >= m.total_required
                {
                    // Require orderId plus at least half of required headers so data rows containing
                    // coincidental words like "SKU" and "status" are never misread as headers.
                    partial_matches.push(m);
                }
            }
        }
    }

    if !full_matches.is_empty() {
        // Rank full matches by actual shape specificity first (named sheet, then matched column count),
        // using expected_kind / expected_marketplace only to break ties.
        full_matches.sort_by(|a, b| {
            let a_exact = (a.map.file_kind == req.expected_kind)
                && req.expected_marketplace.map_or(true, |em| a.map.marketplace == em);
            let b_exact = (b.map.file_kind == req.expected_kind)
                && req.expected_marketplace.map_or(true, |em| b.map.marketplace == em);
            b.sheet_name_matched
                .cmp(&a.sheet_name_matched)
                .then_with(|| b.matched_count.cmp(&a.matched_count))
                .then_with(|| b_exact.cmp(&a_exact))
        });

        let best = &full_matches[0];
        if best.map.file_kind != req.expected_kind {
            let mut detail = RefusalDetail::simple("wrong_file_kind", Some(file_name.to_string()));
            detail.expected_kind = Some(req.expected_kind);
            detail.detected_kind = Some(best.map.file_kind);
            detail.detected_marketplace = Some(best.map.marketplace);
            detail.detected_map_id = Some(best.map.id.clone());
            return SellerReadOutcome::Refused { reason: detail };
        }
        if let Some(expected_mkt) = req.expected_marketplace {
            if best.map.marketplace != expected_mkt {
                let mut detail = RefusalDetail::simple("wrong_marketplace", Some(file_name.to_string()));
                detail.expected_kind = Some(req.expected_kind);
                detail.detected_kind = Some(best.map.file_kind);
                detail.expected_marketplace = Some(expected_mkt);
                detail.detected_marketplace = Some(best.map.marketplace);
                detail.detected_map_id = Some(best.map.id.clone());
                return SellerReadOutcome::Refused { reason: detail };
            }
        }
        if !best.duplicate_headers.is_empty() {
            let mut detail = RefusalDetail::simple("duplicate_header", Some(file_name.to_string()));
            detail.expected_kind = Some(req.expected_kind);
            detail.detected_kind = Some(best.map.file_kind);
            detail.detected_marketplace = Some(best.map.marketplace);
            detail.detected_map_id = Some(best.map.id.clone());
            detail.missing_headers = best.duplicate_headers.clone();
            return SellerReadOutcome::Refused { reason: detail };
        }

        return extract_matched_sheet(sheets, best, file_name, file_modified_at_ms);
    }

    // No full match: if a partial match clearly looks like a known header row with missing/renamed headers,
    // refuse plainly naming the missing headers instead of guessing.
    if !partial_matches.is_empty() {
        partial_matches.sort_by(|a, b| {
            let a_pref = (a.map.file_kind == req.expected_kind)
                && req.expected_marketplace.map_or(true, |em| a.map.marketplace == em);
            let b_pref = (b.map.file_kind == req.expected_kind)
                && req.expected_marketplace.map_or(true, |em| b.map.marketplace == em);
            a.missing_required
                .len()
                .cmp(&b.missing_required.len())
                .then_with(|| b.matched_count.cmp(&a.matched_count))
                .then_with(|| b_pref.cmp(&a_pref))
        });
        let best = &partial_matches[0];
        let header_row = &sheets[best.sheet_index].rows[best.header_row_index];
        let mut detail = RefusalDetail::simple("missing_required_headers", Some(file_name.to_string()));
        detail.expected_kind = Some(req.expected_kind);
        detail.detected_kind = Some(best.map.file_kind);
        detail.detected_marketplace = Some(best.map.marketplace);
        detail.detected_map_id = Some(best.map.id.clone());
        detail.missing_headers = best.missing_required.clone();
        detail.unmapped_headers = unmapped_headers_from_row(header_row, best);
        return SellerReadOutcome::Refused { reason: detail };
    }

    // Never copy row 1 cells into `unmapped_headers` when unrecognized: headerless files may hold buyer PII on row 1.
    let mut detail = RefusalDetail::simple("unrecognized_file", Some(file_name.to_string()));
    detail.expected_kind = Some(req.expected_kind);
    SellerReadOutcome::Refused { reason: detail }
}

fn abs_satang(v: i64) -> Result<i64, &'static str> {
    v.checked_abs().ok_or("invalid_money_value")
}

/// Validate strict thousands grouping (`1,234` / `12,345,678` or plain ASCII digits with no commas)
/// and return the digit-only integer string. Refuses decimal commas (`1,25`), malformed groups
/// (`12,34`, `1234,567`, `1,,000`), and leading/trailing commas (`,100`, `100,`).
fn strip_valid_thousands_commas(raw_int: &str, err: &'static str) -> Result<String, &'static str> {
    if !raw_int.contains(',') {
        if !raw_int.bytes().all(|b| b.is_ascii_digit()) {
            return Err(err);
        }
        return Ok(raw_int.to_string());
    }
    let groups: Vec<&str> = raw_int.split(',').collect();
    if groups.len() < 2 {
        return Err(err);
    }
    let first = groups[0];
    if first.is_empty()
        || first.len() > 3
        || first.starts_with('0')
        || !first.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(err);
    }
    let mut out = String::with_capacity(raw_int.len());
    out.push_str(first);
    for g in &groups[1..] {
        if g.len() != 3 || !g.bytes().all(|b| b.is_ascii_digit()) {
            return Err(err);
        }
        out.push_str(g);
    }
    Ok(out)
}

/// Parse a baht decimal string into integer satang using exact integer arithmetic (zero floats).
/// Accepts optional `฿` / `THB`, strict thousands commas, `+`/`-`, accounting parentheses `(21.60)`,
/// and exact scientific notation (such as Excel's `5.5511151231257827E-17`).
/// Refuses malformed/decimal commas (`1,25`, `12,34`), genuine sub-satang values (`10.125`),
/// formulas (`=SUM(...)`), and values outside JS safe integer range.
fn parse_baht_to_satang_inner(raw: &str, allow_blank: bool) -> Result<i64, &'static str> {
    let mut s = raw.trim();
    if s.is_empty() || s == "-" || s == "—" {
        return if allow_blank { Ok(0) } else { Err("invalid_money_value") };
    }
    if s.starts_with('=') {
        return Err("formula_value_refused");
    }
    let mut negative = false;
    if s.starts_with('(') && s.ends_with(')') && s.len() >= 2 {
        negative = true;
        s = s[1..s.len() - 1].trim();
    }
    if let Some(rest) = s.strip_prefix('-') {
        negative = !negative;
        s = rest.trim();
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest.trim();
    }
    for prefix in ["฿", "THB", "thb"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim();
        }
    }
    if let Some(rest) = s.strip_prefix('-') {
        negative = !negative;
        s = rest.trim();
    }
    if s.is_empty() {
        return Err("invalid_money_value");
    }

    // Split optional exponent (`e`/`E`) before comma stripping so malformed grouping or commas in exponent are rejected.
    let (raw_mantissa, exp10): (&str, i32) = if let Some(pos) = s.find(['e', 'E']) {
        let m = &s[..pos];
        let e_raw = &s[pos + 1..];
        if e_raw.is_empty() || m.contains(',') || e_raw.contains(',') {
            return Err("invalid_money_value");
        }
        let e_val: i32 = e_raw.parse().map_err(|_| "invalid_money_value")?;
        if !(-308..=308).contains(&e_val) {
            return Err("invalid_money_value");
        }
        (m, e_val)
    } else {
        (s, 0)
    };

    let mut parts = raw_mantissa.split('.');
    let raw_int = parts.next().unwrap_or("");
    let frac_part = parts.next();
    if parts.next().is_some() {
        return Err("invalid_money_value");
    }
    if raw_int.is_empty() && frac_part.map_or(true, str::is_empty) {
        return Err("invalid_money_value");
    }
    if frac_part.map_or(false, |f| !f.bytes().all(|b| b.is_ascii_digit())) {
        return Err("invalid_money_value");
    }
    let int_part = strip_valid_thousands_commas(raw_int, "invalid_money_value")?;

    // Build normalized digit string with decimal exponent shifted into satang units (+2).
    let mut digits = String::with_capacity(int_part.len() + frac_part.map_or(0, str::len));
    digits.push_str(&int_part);
    let frac_len = frac_part.map_or(0, str::len);
    if let Some(f) = frac_part {
        digits.push_str(f);
    }
    let trimmed = digits.trim_start_matches('0');
    if trimmed.is_empty() {
        return Ok(0);
    }
    let frac_len_i32 = i32::try_from(frac_len).map_err(|_| "invalid_money_value")?;
    // Value in satang = trimmed * 10^(exp10 + 2 - frac_len).
    // Position of decimal point in `trimmed` (number of whole-satang digits from left):
    let len_i32 = i32::try_from(trimmed.len()).map_err(|_| "invalid_money_value")?;
    let whole_digits = len_i32
        .checked_add(exp10)
        .and_then(|v| v.checked_add(2))
        .and_then(|v| v.checked_sub(frac_len_i32))
        .ok_or("invalid_money_value")?;

    let mut satang: i128 = if whole_digits <= 0 {
        // Magnitude is `< 1` satang (`10^whole_digits * 0.trimmed`).
        // Accept IEEE-754 subtraction dust near zero (`<= 1e-7` satang, e.g. `5.55E-17` baht -> whole_digits = -14).
        let leading_zeros = (-whole_digits) as usize;
        if leading_zeros >= 7 {
            0
        } else {
            return Err("invalid_money_value");
        }
    } else {
        let wd = whole_digits as usize;
        if wd > 20 {
            return Err("invalid_money_value");
        }
        if wd >= trimmed.len() {
            let mut val: i128 = trimmed.parse().map_err(|_| "invalid_money_value")?;
            let zeros = wd - trimmed.len();
            for _ in 0..zeros {
                val = val.checked_mul(10).ok_or("invalid_money_value")?;
            }
            val
        } else {
            let mut val: i128 = trimmed[..wd].parse().map_err(|_| "invalid_money_value")?;
            let tail = &trimmed[wd..];
            // Accept exact zeros (`10.5000`) or IEEE-754 `<v>` noise (`>= 7` zeros or `>= 7` nines).
            if tail.bytes().all(|c| c == b'0') {
                // Exact satang.
            } else if tail.len() >= 7 && tail[..7].bytes().all(|c| c == b'0') {
                // Truncate IEEE-754 dust like `1000000.2200000001`.
            } else if tail.len() >= 7 && tail[..7].bytes().all(|c| c == b'9') {
                // Round up IEEE-754 dust like `226.22999999999999`.
                val = val.checked_add(1).ok_or("invalid_money_value")?;
            } else {
                return Err("invalid_money_value");
            }
            val
        }
    };

    if satang > MAX_SAFE_SATANG {
        return Err("invalid_money_value");
    }
    if negative && satang != 0 {
        satang = -satang;
    }
    i64::try_from(satang).map_err(|_| "invalid_money_value")
}

pub fn parse_baht_to_satang(raw: &str) -> Result<i64, &'static str> {
    parse_baht_to_satang_inner(raw, true)
}

fn parse_required_baht_to_satang(raw: &str) -> Result<i64, &'static str> {
    parse_baht_to_satang_inner(raw, false)
}

/// Parse an exact positive integer quantity (allowing Excel whole-number decimals like `"1.0"` or `"2.00"`).
fn parse_quantity_exact(raw: &str) -> Result<i64, &'static str> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("invalid_quantity");
    }
    if s.starts_with('=') {
        return Err("formula_value_refused");
    }
    let mut parts = s.split('.');
    let raw_int = parts.next().unwrap_or("");
    let frac_part = parts.next();
    if parts.next().is_some() || raw_int.is_empty() {
        return Err("invalid_quantity");
    }
    if let Some(frac) = frac_part {
        if frac.is_empty() || !frac.bytes().all(|b| b == b'0') {
            return Err("invalid_quantity");
        }
    }
    let int_part = strip_valid_thousands_commas(raw_int, "invalid_quantity")?;
    let parsed: i64 = int_part.parse().map_err(|_| "invalid_quantity")?;
    if parsed <= 0 || parsed > 1_000_000 {
        return Err("invalid_quantity");
    }
    Ok(parsed)
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: u32) -> Option<u32> {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => Some(31),
        4 | 6 | 9 | 11 => Some(30),
        2 => Some(if is_leap_year(year) { 29 } else { 28 }),
        _ => None,
    }
}

/// Convert civil date `(year, month 1..=12, day)` to days since 1970-01-01 (Howard Hinnant), validating exact month lengths.
fn days_from_civil(year: i64, month: u32, day: u32) -> Option<i64> {
    if !(1970..=2200).contains(&year) {
        return None;
    }
    let max_day = days_in_month(year, month)?;
    if day == 0 || day > max_day {
        return None;
    }
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = month as i64;
    let d = day as i64;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

/// Normalize Thai Unicode digits (`๐`..=`๙`) into ASCII digits (`0`..=`9`).
fn normalize_thai_digits(raw: &str) -> String {
    raw.chars()
        .map(|c| match c {
            '๐'..='๙' => char::from_u32(('0' as u32) + ((c as u32) - ('๐' as u32))).unwrap_or(c),
            other => other,
        })
        .collect()
}

fn parse_thai_month(token: &str) -> Option<u32> {
    match token.trim() {
        "ม.ค." | "ม.ค" | "มกราคม" => Some(1),
        "ก.พ." | "ก.พ" | "กุมภาพันธ์" => Some(2),
        "มี.ค." | "มี.ค" | "มีนาคม" => Some(3),
        "เม.ย." | "เม.ย" | "เมษายน" => Some(4),
        "พ.ค." | "พ.ค" | "พฤษภาคม" => Some(5),
        "มิ.ย." | "มิ.ย" | "มิถุนายน" => Some(6),
        "ก.ค." | "ก.ค" | "กรกฎาคม" => Some(7),
        "ส.ค." | "ส.ค" | "สิงหาคม" => Some(8),
        "ก.ย." | "ก.ย" | "กันยายน" => Some(9),
        "ต.ค." | "ต.ค" | "ตุลาคม" => Some(10),
        "พ.ย." | "พ.ย" | "พฤศจิกายน" => Some(11),
        "ธ.ค." | "ธ.ค" | "ธันวาคม" => Some(12),
        _ => None,
    }
}

/// Parse a timestamp cell (ISO-8601, `YYYY-MM-DD[ HH:MM[:SS]]`, `DD/MM/YYYY[ HH:MM]`,
/// Thai Buddhist Era `2400..=2700`, Thai digits/months like `27 ธ.ค. 2569`, or Excel serial)
/// into UTC epoch milliseconds, defaulting timezone-less values to Asia/Bangkok (`UTC+07:00`).
pub fn parse_timestamp_ms(raw: &str) -> Option<i64> {
    let normalized = normalize_thai_digits(raw.trim());
    let s = normalized.trim();
    if s.is_empty() || s == "-" {
        return None;
    }
    // Excel serial date (days since 1899-12-30, e.g. 46017 or 46017.5).
    if s.bytes().all(|b| b.is_ascii_digit() || b == b'.') && s.len() <= 16 {
        if let Ok(serial) = s.parse::<f64>() {
            if serial.is_finite() && (25_569.0..=80_000.0).contains(&serial) {
                let bangkok_offset_ms: i64 = 7 * 3600 * 1000;
                let days_since_epoch = serial - 25_569.0;
                let ms = (days_since_epoch * 86_400_000.0).round() as i64;
                return ms.checked_sub(bangkok_offset_ms);
            }
        }
    }

    // Check Thai month form: `DD <Thai month> YYYY[ HH:MM[:SS][ AM|PM]]` (e.g. `27 ธ.ค. 2569 14:30:00`).
    let tokens: Vec<&str> = s.split_whitespace().collect();
    let (mut year, month, day, time_part): (i64, u32, u32, Option<String>) =
        if tokens.len() >= 3 && parse_thai_month(tokens[1]).is_some() {
            let d = tokens[0].parse::<u32>().ok()?;
            let m = parse_thai_month(tokens[1])?;
            let y = tokens[2].parse::<i64>().ok()?;
            let tp = if tokens.len() >= 4 {
                Some(tokens[3..].join(" "))
            } else {
                None
            };
            (y, m, d, tp)
        } else {
            // Split date and optional time.
            let (date_part, tp) = if let Some(idx) = s.find(['T', ' ']) {
                (&s[..idx], Some(s[idx + 1..].trim().to_string()))
            } else {
                (s, None)
            };

            let (y, m, d) = if date_part.contains('-') {
                let p: Vec<&str> = date_part.split('-').collect();
                if p.len() != 3 {
                    return None;
                }
                if p[0].len() == 4 {
                    (p[0].parse::<i64>().ok()?, p[1].parse::<u32>().ok()?, p[2].parse::<u32>().ok()?)
                } else if p[2].len() == 4 {
                    (p[2].parse::<i64>().ok()?, p[1].parse::<u32>().ok()?, p[0].parse::<u32>().ok()?)
                } else {
                    return None;
                }
            } else if date_part.contains('/') {
                let p: Vec<&str> = date_part.split('/').collect();
                if p.len() != 3 {
                    return None;
                }
                if p[0].len() == 4 {
                    (p[0].parse::<i64>().ok()?, p[1].parse::<u32>().ok()?, p[2].parse::<u32>().ok()?)
                } else if p[2].len() == 4 {
                    (p[2].parse::<i64>().ok()?, p[1].parse::<u32>().ok()?, p[0].parse::<u32>().ok()?)
                } else {
                    return None;
                }
            } else {
                return None;
            };
            (y, m, d, tp)
        };

    // Convert Thai Buddhist Era years (พ.ศ., e.g. 2569 -> 2026) before calendar/leap-year checks.
    if (2400..=2700).contains(&year) {
        year -= 543;
    }

    let days = days_from_civil(year, month, day)?;
    let mut hour: i64 = 0;
    let mut min: i64 = 0;
    let mut sec: i64 = 0;
    // Default to Asia/Bangkok (+07:00 = +420 min) when no explicit offset is written.
    let mut tz_offset_min: i64 = 7 * 60;

    if let Some(tp_owned) = time_part {
        let mut core = tp_owned.trim();
        // Strip optional Thai time suffix (`น.` / `น`) safely on UTF-8 char boundaries.
        core = core
            .strip_suffix("น.")
            .or_else(|| core.strip_suffix("น"))
            .unwrap_or(core)
            .trim_end();
        let mut am_pm: Option<bool> = None; // Some(true) = PM, Some(false) = AM
        let core_bytes = core.as_bytes();
        if core_bytes.len() >= 2 {
            let tail2 = &core_bytes[core_bytes.len() - 2..];
            if tail2.eq_ignore_ascii_case(b"AM") {
                am_pm = Some(false);
                core = core[..core.len() - 2].trim_end();
            } else if tail2.eq_ignore_ascii_case(b"PM") {
                am_pm = Some(true);
                core = core[..core.len() - 2].trim_end();
            }
        }
        if let Some(stripped) = core.strip_suffix('Z').or_else(|| core.strip_suffix('z')) {
            tz_offset_min = 0;
            core = stripped;
        } else if let Some(sign_pos) = core.rfind(['+', '-']) {
            if sign_pos >= 5 {
                let sign: i64 = if &core[sign_pos..sign_pos + 1] == "+" { 1 } else { -1 };
                let off = &core[sign_pos + 1..];
                let op: Vec<&str> = off.split(':').collect();
                if op.len() != 2 {
                    return None;
                }
                let oh = op[0].parse::<i64>().ok()?;
                let om = op[1].parse::<i64>().ok()?;
                if !(0..=14).contains(&oh) || !(0..=59).contains(&om) || (oh == 14 && om > 0) {
                    return None;
                }
                tz_offset_min = sign.checked_mul(oh.checked_mul(60)?.checked_add(om)?)?;
                core = &core[..sign_pos];
            }
        }
        let core_no_ms = core.split('.').next().unwrap_or(core);
        let tparts: Vec<&str> = core_no_ms.split(':').collect();
        if tparts.len() >= 2 {
            hour = tparts[0].parse::<i64>().ok()?;
            min = tparts[1].parse::<i64>().ok()?;
            if tparts.len() >= 3 {
                sec = tparts[2].parse::<i64>().ok()?;
            }
            if let Some(is_pm) = am_pm {
                if !(1..=12).contains(&hour) {
                    return None;
                }
                hour = match (hour, is_pm) {
                    (12, false) => 0,
                    (12, true) => 12,
                    (h, true) => h + 12,
                    (h, false) => h,
                };
            }
        } else if !core_no_ms.is_empty() {
            return None;
        }
    }

    if !(0..=23).contains(&hour) || !(0..=59).contains(&min) || !(0..=59).contains(&sec) {
        return None;
    }
    let total_secs = days
        .checked_mul(86_400)?
        .checked_add(hour.checked_mul(3_600)?)?
        .checked_add(min.checked_mul(60)?)?
        .checked_add(sec)?
        .checked_sub(tz_offset_min.checked_mul(60)?)?;
    total_secs.checked_mul(1_000)
}

fn is_summary_order_id(raw: &str) -> bool {
    matches!(
        normalize_header(raw).as_str(),
        "total" | "subtotal" | "grand total" | "summary" | "รวม" | "ยอดรวม" | "รวมทั้งหมด"
    )
}

fn row_has_any_mapped_value(row: &[String], matched: &HeaderMatch) -> bool {
    for &idx in matched.col_indices.values() {
        if row.get(idx).map(|s| !s.trim().is_empty()).unwrap_or(false) {
            return true;
        }
    }
    for (_, idx, _) in &matched.fee_col_indices {
        if row.get(*idx).map(|s| !s.trim().is_empty()).unwrap_or(false) {
            return true;
        }
    }
    false
}

fn cell_at<'a>(row: &'a [String], col_indices: &HashMap<String, usize>, field: &str) -> &'a str {
    col_indices
        .get(field)
        .and_then(|&idx| row.get(idx))
        .map(String::as_str)
        .unwrap_or("")
        .trim()
}

fn opt_text(row: &[String], col_indices: &HashMap<String, usize>, field: &str) -> Option<String> {
    let val = cell_at(row, col_indices, field);
    if val.is_empty() { None } else { Some(val.to_string()) }
}

fn extract_matched_sheet(
    sheets: &[RawSheet],
    matched: &HeaderMatch,
    file_name: &str,
    file_modified_at_ms: Option<i64>,
) -> SellerReadOutcome {
    let sheet = &sheets[matched.sheet_index];
    let header_row = &sheet.rows[matched.header_row_index];
    let unmapped_headers = unmapped_headers_from_row(header_row, matched);
    let other_sheets: Vec<String> = sheets
        .iter()
        .enumerate()
        .filter(|(idx, _)| *idx != matched.sheet_index)
        .filter_map(|(_, s)| s.name.clone())
        .collect();

    let data_rows = &sheet.rows[matched.header_row_index + 1..];
    let mut paid_orders: Vec<ParsedPaidOrder> = Vec::new();
    let mut order_lines: Vec<ParsedOrderLine> = Vec::new();
    let mut row_count = 0usize;
    let mut has_explicit_payout_total = true;

    match matched.map.row_model {
        RowModel::OneRowPerOrder => {
            for row in data_rows {
                let order_id = cell_at(row, &matched.col_indices, "orderId");
                if order_id.is_empty() {
                    if row_has_any_mapped_value(row, matched) {
                        return SellerReadOutcome::Refused {
                            reason: RefusalDetail::simple("missing_order_id", Some(file_name.to_string())),
                        };
                    }
                    continue;
                }
                let paid_at_raw = cell_at(row, &matched.col_indices, "paidAt");
                if is_summary_order_id(order_id) && paid_at_raw.is_empty() {
                    continue;
                }
                row_count += 1;
                match extract_one_row_income(row, header_row, matched) {
                    Ok(order) => paid_orders.push(order),
                    Err(code) => {
                        return SellerReadOutcome::Refused {
                            reason: RefusalDetail::simple(code, Some(file_name.to_string())),
                        };
                    }
                }
            }
        }
        RowModel::OneRowPerFee => {
            match extract_fee_rows_income(data_rows, matched) {
                Ok((orders, count, explicit_total)) => {
                    paid_orders = orders;
                    row_count = count;
                    has_explicit_payout_total = explicit_total;
                }
                Err(code) => {
                    return SellerReadOutcome::Refused {
                        reason: RefusalDetail::simple(code, Some(file_name.to_string())),
                    };
                }
            }
        }
        RowModel::OrderLines => {
            for row in data_rows {
                let order_id = cell_at(row, &matched.col_indices, "orderId");
                if order_id.is_empty() {
                    if row_has_any_mapped_value(row, matched) {
                        return SellerReadOutcome::Refused {
                            reason: RefusalDetail::simple("missing_order_id", Some(file_name.to_string())),
                        };
                    }
                    continue;
                }
                if is_summary_order_id(order_id)
                    && cell_at(row, &matched.col_indices, "sku").is_empty()
                    && cell_at(row, &matched.col_indices, "trackingNumber").is_empty()
                {
                    continue;
                }
                row_count += 1;
                match extract_order_line(row, matched) {
                    Ok(line) => order_lines.push(line),
                    Err(code) => {
                        return SellerReadOutcome::Refused {
                            reason: RefusalDetail::simple(code, Some(file_name.to_string())),
                        };
                    }
                }
            }
            if matched.map.marketplace == Marketplace::Shopee {
                allocate_shopee_order_vouchers(&mut order_lines);
            }
        }
    }

    let mut present_columns: Vec<String> = matched.col_indices.keys().cloned().collect();
    present_columns.sort();

    SellerReadOutcome::Ok {
        file_name: file_name.to_string(),
        file_modified_at_ms,
        map_id: matched.map.id.clone(),
        map_version: matched.map.version,
        marketplace: matched.map.marketplace,
        file_kind: matched.map.file_kind,
        checked: matched.map.checked,
        source: matched.map.source.clone(),
        sheet_name: sheet.name.clone(),
        other_sheets,
        row_count,
        present_columns,
        unmapped_headers,
        has_explicit_payout_total,
        paid_orders,
        order_lines,
    }
}

fn push_fee_from_signed(
    fees: &mut Vec<ParsedFeeLine>,
    kind: &str,
    label: String,
    signed: i64,
) -> Result<(), &'static str> {
    if signed == 0 {
        return Ok(());
    }
    // Negative values in marketplace income exports are deductions (`credit: false`);
    // positive values in fee columns are fee credits/refunds (`credit: true`).
    fees.push(ParsedFeeLine {
        kind: kind.to_string(),
        label,
        satang: abs_satang(signed)?,
        credit: signed > 0,
    });
    Ok(())
}

fn extract_one_row_income(
    row: &[String],
    header_row: &[String],
    matched: &HeaderMatch,
) -> Result<ParsedPaidOrder, &'static str> {
    let order_id = cell_at(row, &matched.col_indices, "orderId").to_string();
    let paid_at = parse_timestamp_ms(cell_at(row, &matched.col_indices, "paidAt"));

    let gross_cell = cell_at(row, &matched.col_indices, "gross");
    let (gross_raw, used_net_total_revenue) = if !gross_cell.is_empty() {
        (parse_required_baht_to_satang(gross_cell)?, false)
    } else if matched.col_indices.contains_key("totalRevenue") {
        (
            parse_required_baht_to_satang(cell_at(row, &matched.col_indices, "totalRevenue"))?,
            true,
        )
    } else if matched.col_indices.contains_key("gross") {
        return Err("invalid_money_value");
    } else {
        (0, false)
    };

    let paid_out_satang = parse_required_baht_to_satang(cell_at(row, &matched.col_indices, "paidOut"))?;

    let mut fees: Vec<ParsedFeeLine> = Vec::new();
    let label_for = |field: &str, fallback: &str| -> String {
        matched
            .col_indices
            .get(field)
            .and_then(|&idx| header_row.get(idx))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback.to_string())
    };

    let (gross_satang, mut refund_satang) = if gross_raw >= 0 {
        (gross_raw, 0)
    } else {
        (0, abs_satang(gross_raw)?)
    };

    let mut seller_discount_satang: i64 = 0;
    let mut platform_support_satang: i64 = 0;

    if !used_net_total_revenue {
        let seller_disc_raw = parse_baht_to_satang(cell_at(row, &matched.col_indices, "sellerDiscount"))?;
        let seller_voucher_raw = parse_baht_to_satang(cell_at(row, &matched.col_indices, "sellerVoucher"))?;
        let refund_raw = parse_baht_to_satang(cell_at(row, &matched.col_indices, "refund"))?;
        let platform_raw = parse_baht_to_satang(cell_at(row, &matched.col_indices, "platformSupport"))?;

        if seller_disc_raw <= 0 {
            seller_discount_satang = seller_discount_satang
                .checked_add(abs_satang(seller_disc_raw)?)
                .ok_or("invalid_money_value")?;
        } else {
            push_fee_from_signed(
                &mut fees,
                "adjustment",
                label_for("sellerDiscount", "Seller discount"),
                seller_disc_raw,
            )?;
        }

        if seller_voucher_raw <= 0 {
            seller_discount_satang = seller_discount_satang
                .checked_add(abs_satang(seller_voucher_raw)?)
                .ok_or("invalid_money_value")?;
        } else {
            push_fee_from_signed(
                &mut fees,
                "adjustment",
                label_for("sellerVoucher", "Seller voucher"),
                seller_voucher_raw,
            )?;
        }

        if refund_raw <= 0 {
            refund_satang = refund_satang
                .checked_add(abs_satang(refund_raw)?)
                .ok_or("invalid_money_value")?;
        } else {
            push_fee_from_signed(
                &mut fees,
                "adjustment",
                label_for("refund", "Refund"),
                refund_raw,
            )?;
        }

        if platform_raw >= 0 {
            platform_support_satang = platform_raw;
        } else {
            push_fee_from_signed(
                &mut fees,
                "adjustment",
                label_for("platformSupport", "Platform support"),
                platform_raw,
            )?;
        }
    }

    let buyer_ship_raw = parse_baht_to_satang(cell_at(row, &matched.col_indices, "buyerShipping"))?;
    let buyer_shipping_satang = if buyer_ship_raw >= 0 {
        buyer_ship_raw
    } else {
        push_fee_from_signed(
            &mut fees,
            "shipping",
            label_for("buyerShipping", "Buyer shipping"),
            buyer_ship_raw,
        )?;
        0
    };

    // Coins cashback column (Shopee) enters as a service fee under the file's own header label.
    if let Some(&coins_idx) = matched.col_indices.get("coins") {
        let coins_raw = parse_baht_to_satang(row.get(coins_idx).map(String::as_str).unwrap_or(""))?;
        push_fee_from_signed(&mut fees, "service", label_for("coins", "Coins"), coins_raw)?;
    }

    for (kind, idx, label) in &matched.fee_col_indices {
        let val = parse_baht_to_satang(row.get(*idx).map(String::as_str).unwrap_or(""))?;
        push_fee_from_signed(&mut fees, kind, label.clone(), val)?;
    }

    // For TikTok minimal files where only `Total fees` (and no granular fee breakdown columns) exist,
    // carry `Total fees` as a single `other` fee line under the file's own header name.
    if matched.fee_col_indices.is_empty() && matched.col_indices.contains_key("totalFees") {
        let total_fees = parse_baht_to_satang(cell_at(row, &matched.col_indices, "totalFees"))?;
        push_fee_from_signed(&mut fees, "other", label_for("totalFees", "Total fees"), total_fees)?;
    }

    Ok(ParsedPaidOrder {
        marketplace: matched.map.marketplace,
        order_id,
        paid_at,
        gross_satang,
        seller_discount_satang,
        refund_satang,
        platform_support_satang,
        buyer_shipping_satang,
        fees,
        paid_out_satang,
        has_explicit_payout_total: Some(true),
    })
}

fn extract_fee_rows_income(
    data_rows: &[Vec<String>],
    matched: &HeaderMatch,
) -> Result<(Vec<ParsedPaidOrder>, usize, bool), &'static str> {
    let normalized_fee_map: HashMap<String, String> = matched
        .map
        .fee_row_kind_map
        .iter()
        .map(|(k, v)| (normalize_header(k), v.clone()))
        .collect();

    struct Acc {
        order_id: String,
        paid_at: Option<i64>,
        gross: i64,
        seller_discount: i64,
        refund: i64,
        platform_support: i64,
        buyer_shipping: i64,
        fees: Vec<ParsedFeeLine>,
        ledger_sum: i64,
        explicit_paid_out: Option<i64>,
    }

    let mut order_ids: Vec<String> = Vec::new();
    let mut by_order: HashMap<String, Acc> = HashMap::new();
    let mut row_count = 0usize;
    let has_paid_out_col = matched.col_indices.contains_key("paidOut");

    for row in data_rows {
        let order_id = cell_at(row, &matched.col_indices, "orderId");
        if order_id.is_empty() {
            if row_has_any_mapped_value(row, matched) {
                return Err("missing_order_id");
            }
            continue;
        }
        let paid_at_raw = cell_at(row, &matched.col_indices, "paidAt");
        if is_summary_order_id(order_id) && paid_at_raw.is_empty() {
            continue;
        }
        row_count += 1;
        let fee_name = cell_at(row, &matched.col_indices, "feeName");
        let amount = parse_required_baht_to_satang(cell_at(row, &matched.col_indices, "amount"))?;
        let paid_at = parse_timestamp_ms(paid_at_raw);

        let explicit_po = if has_paid_out_col {
            let raw_po = cell_at(row, &matched.col_indices, "paidOut");
            if raw_po.is_empty() {
                None
            } else {
                Some(parse_required_baht_to_satang(raw_po)?)
            }
        } else {
            None
        };

        let acc = by_order.entry(order_id.to_string()).or_insert_with(|| {
            order_ids.push(order_id.to_string());
            Acc {
                order_id: order_id.to_string(),
                paid_at: None,
                gross: 0,
                seller_discount: 0,
                refund: 0,
                platform_support: 0,
                buyer_shipping: 0,
                fees: Vec::new(),
                ledger_sum: 0,
                explicit_paid_out: None,
            }
        });

        if let Some(ts) = paid_at {
            acc.paid_at = Some(match acc.paid_at {
                Some(prev) => prev.max(ts),
                None => ts,
            });
        }
        if let Some(po) = explicit_po {
            if let Some(prev_po) = acc.explicit_paid_out {
                if prev_po != po {
                    return Err("conflicting_payout_total");
                }
            } else {
                acc.explicit_paid_out = Some(po);
            }
        }
        acc.ledger_sum = acc.ledger_sum.checked_add(amount).ok_or("invalid_money_value")?;

        let norm_fee = normalize_header(fee_name);
        match normalized_fee_map.get(&norm_fee).map(String::as_str) {
            Some("gross") => {
                if amount >= 0 {
                    acc.gross = acc.gross.checked_add(amount).ok_or("invalid_money_value")?;
                } else {
                    acc.refund = acc.refund.checked_add(abs_satang(amount)?).ok_or("invalid_money_value")?;
                }
            }
            Some("seller_discount") => {
                if amount <= 0 {
                    acc.seller_discount = acc
                        .seller_discount
                        .checked_add(abs_satang(amount)?)
                        .ok_or("invalid_money_value")?;
                } else {
                    push_fee_from_signed(&mut acc.fees, "adjustment", fee_name.to_string(), amount)?;
                }
            }
            Some("refund") => {
                if amount <= 0 {
                    acc.refund = acc.refund.checked_add(abs_satang(amount)?).ok_or("invalid_money_value")?;
                } else {
                    push_fee_from_signed(&mut acc.fees, "adjustment", fee_name.to_string(), amount)?;
                }
            }
            Some("platform_support") => {
                if amount >= 0 {
                    acc.platform_support = acc
                        .platform_support
                        .checked_add(amount)
                        .ok_or("invalid_money_value")?;
                } else {
                    push_fee_from_signed(&mut acc.fees, "adjustment", fee_name.to_string(), amount)?;
                }
            }
            Some("buyer_shipping") => {
                if amount >= 0 {
                    acc.buyer_shipping = acc
                        .buyer_shipping
                        .checked_add(amount)
                        .ok_or("invalid_money_value")?;
                } else {
                    push_fee_from_signed(&mut acc.fees, "shipping", fee_name.to_string(), amount)?;
                }
            }
            Some(known_kind) => {
                push_fee_from_signed(&mut acc.fees, known_kind, fee_name.to_string(), amount)?;
            }
            None => {
                // Unknown fee name: keep under `other` with the file's exact label, never dropped.
                push_fee_from_signed(&mut acc.fees, "other", fee_name.to_string(), amount)?;
            }
        }
    }

    let mut orders = Vec::with_capacity(order_ids.len());
    for id in order_ids {
        if let Some(acc) = by_order.remove(&id) {
            let (paid_out_satang, has_explicit) = match acc.explicit_paid_out {
                Some(po) => (po, true),
                None if has_paid_out_col => return Err("invalid_money_value"),
                None => (acc.ledger_sum, false),
            };
            orders.push(ParsedPaidOrder {
                marketplace: matched.map.marketplace,
                order_id: acc.order_id,
                paid_at: acc.paid_at,
                gross_satang: acc.gross,
                seller_discount_satang: acc.seller_discount,
                refund_satang: acc.refund,
                platform_support_satang: acc.platform_support,
                buyer_shipping_satang: acc.buyer_shipping,
                fees: acc.fees,
                paid_out_satang,
                has_explicit_payout_total: Some(has_explicit),
            });
        }
    }
    Ok((orders, row_count, has_paid_out_col))
}

/// Share an order-level Shopee `Seller Voucher` repeated on every SKU row of a multi-SKU order
/// proportionally by line `gross_satang` (largest-remainder exact satang split, clamped to each line's gross).
fn allocate_shopee_order_vouchers(lines: &mut [ParsedOrderLine]) {
    let mut groups: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, line) in lines.iter().enumerate() {
        groups.entry(line.order_id.clone()).or_default().push(idx);
    }
    for indices in groups.values() {
        if indices.len() <= 1 {
            continue;
        }
        let first_voucher = lines[indices[0]].seller_discount_satang;
        if first_voucher <= 0 {
            continue;
        }
        let all_identical = indices.iter().all(|&i| lines[i].seller_discount_satang == first_voucher);
        if !all_identical {
            continue;
        }
        let total_gross: i128 = indices.iter().map(|&i| lines[i].gross_satang as i128).sum();
        if total_gross <= 0 {
            for &i in indices {
                lines[i].seller_discount_satang = 0;
            }
            continue;
        }
        let order_voucher = (first_voucher as i128).min(total_gross);
        let mut floors: Vec<(usize, i128, i128)> = Vec::with_capacity(indices.len());
        let mut allocated: i128 = 0;
        for &i in indices {
            let num = order_voucher * (lines[i].gross_satang as i128);
            let q = num / total_gross;
            let r = num % total_gross;
            allocated += q;
            floors.push((i, q, r));
        }
        let mut rem = (order_voucher - allocated) as usize;
        // Deterministic largest-remainder order (highest remainder, then original row order).
        floors.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(&b.0)));
        for entry in &mut floors {
            if rem == 0 {
                break;
            }
            if entry.1 < lines[entry.0].gross_satang as i128 {
                entry.1 += 1;
                rem -= 1;
            }
        }
        for (i, share, _) in floors {
            lines[i].seller_discount_satang = share as i64;
        }
    }
}

fn extract_order_line(row: &[String], matched: &HeaderMatch) -> Result<ParsedOrderLine, &'static str> {
    let order_id = cell_at(row, &matched.col_indices, "orderId").to_string();
    let quantity: i64 = if matched.col_indices.contains_key("quantity") {
        parse_quantity_exact(cell_at(row, &matched.col_indices, "quantity"))?
    } else {
        1
    };

    let platform_discount_satang = if matched.col_indices.contains_key("platformDiscount") {
        Some(abs_satang(parse_baht_to_satang(cell_at(
            row,
            &matched.col_indices,
            "platformDiscount",
        ))?)?)
    } else {
        None
    };
    let buyer_shipping_satang = if matched.col_indices.contains_key("buyerShipping") {
        Some(abs_satang(parse_baht_to_satang(cell_at(
            row,
            &matched.col_indices,
            "buyerShipping",
        ))?)?)
    } else {
        None
    };

    let (gross_satang, seller_discount_satang) = match matched.map.marketplace {
        Marketplace::Shopee => {
            let unit_price =
                abs_satang(parse_required_baht_to_satang(cell_at(row, &matched.col_indices, "price"))?)?;
            let line_gross = unit_price.checked_mul(quantity).ok_or("invalid_money_value")?;
            let seller_voucher =
                abs_satang(parse_baht_to_satang(cell_at(row, &matched.col_indices, "sellerVoucher"))?)?;
            (line_gross, seller_voucher)
        }
        Marketplace::Lazada => {
            let paid_price =
                abs_satang(parse_required_baht_to_satang(cell_at(row, &matched.col_indices, "paidPrice"))?)?;
            let unit_price_str = cell_at(row, &matched.col_indices, "unitPrice");
            let seller_disc =
                abs_satang(parse_baht_to_satang(cell_at(row, &matched.col_indices, "sellerDiscount"))?)?;
            if !unit_price_str.is_empty() {
                let unit_price = abs_satang(parse_required_baht_to_satang(unit_price_str)?)?;
                let gross = unit_price.checked_mul(quantity).ok_or("invalid_money_value")?;
                (gross, seller_disc)
            } else {
                let gross = paid_price.checked_add(seller_disc).ok_or("invalid_money_value")?;
                (gross, seller_disc)
            }
        }
        Marketplace::Tiktok => {
            let gross =
                abs_satang(parse_required_baht_to_satang(cell_at(row, &matched.col_indices, "gross"))?)?;
            let seller_disc =
                abs_satang(parse_baht_to_satang(cell_at(row, &matched.col_indices, "sellerDiscount"))?)?;
            (gross, seller_disc)
        }
    };

    let product_name = opt_text(row, &matched.col_indices, "productName").unwrap_or_default();
    let sku = opt_text(row, &matched.col_indices, "sku")
        .or_else(|| if product_name.is_empty() { None } else { Some(product_name.clone()) })
        .unwrap_or_else(|| format!("order-{order_id}"));

    Ok(ParsedOrderLine {
        marketplace: matched.map.marketplace,
        order_id,
        sku,
        product_name,
        quantity,
        gross_satang,
        seller_discount_satang,
        platform_discount_satang,
        buyer_shipping_satang,
        order_status: opt_text(row, &matched.col_indices, "orderStatus"),
        ship_by_at: parse_timestamp_ms(cell_at(row, &matched.col_indices, "shipByDate")),
        shipped_at: parse_timestamp_ms(cell_at(row, &matched.col_indices, "shippedDate")),
        delivered_at: parse_timestamp_ms(cell_at(row, &matched.col_indices, "deliveredDate")),
        carrier: opt_text(row, &matched.col_indices, "carrier"),
        tracking_number: opt_text(row, &matched.col_indices, "trackingNumber"),
        return_status: opt_text(row, &matched.col_indices, "returnStatus"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("manut-seller-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn xml_escape(s: &str) -> String {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    }

    fn col_letters(mut col: usize) -> String {
        let mut out = Vec::new();
        col += 1;
        while col > 0 {
            let rem = (col - 1) % 26;
            out.push((b'A' + rem as u8) as char);
            col = (col - 1) / 26;
        }
        out.into_iter().rev().collect()
    }

    fn build_xlsx(sheets: &[(&str, Vec<Vec<&str>>)], extra_entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

            zip.start_file("[Content_Types].xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>"#,
            )
            .unwrap();

            zip.start_file("_rels/.rels", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#,
            )
            .unwrap();

            let mut wb = String::from(
                r#"<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>"#,
            );
            let mut rels = String::from(
                r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
            );

            for (idx, (sheet_name, _)) in sheets.iter().enumerate() {
                let n = idx + 1;
                wb.push_str(&format!(
                    r#"<sheet name="{}" sheetId="{n}" r:id="rId{n}"/>"#,
                    xml_escape(sheet_name)
                ));
                rels.push_str(&format!(
                    r#"<Relationship Id="rId{n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{n}.xml"/>"#
                ));
            }
            wb.push_str("</sheets></workbook>");
            rels.push_str("</Relationships>");

            zip.start_file("xl/workbook.xml", opts).unwrap();
            zip.write_all(wb.as_bytes()).unwrap();

            zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
            zip.write_all(rels.as_bytes()).unwrap();

            for (idx, (_, rows)) in sheets.iter().enumerate() {
                let n = idx + 1;
                let mut xml = String::from(
                    r#"<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
                );
                for (r_idx, row) in rows.iter().enumerate() {
                    let r_num = r_idx + 1;
                    xml.push_str(&format!(r#"<row r="{r_num}">"#));
                    for (c_idx, val) in row.iter().enumerate() {
                        let cell_ref = format!("{}{r_num}", col_letters(c_idx));
                        xml.push_str(&format!(
                            r#"<c r="{cell_ref}" t="inlineStr"><is><t>{}</t></is></c>"#,
                            xml_escape(val)
                        ));
                    }
                    xml.push_str("</row>");
                }
                xml.push_str("</sheetData></worksheet>");
                zip.start_file(format!("xl/worksheets/sheet{n}.xml"), opts).unwrap();
                zip.write_all(xml.as_bytes()).unwrap();
            }

            for (name, data) in extra_entries {
                zip.start_file(*name, opts).unwrap();
                zip.write_all(data).unwrap();
            }
            zip.finish().unwrap();
        }
        cursor.into_inner()
    }

    fn owner_req(kind: SellerFileKind) -> SellerReadFileRequest {
        SellerReadFileRequest {
            workspace: "ws-demo".to_string(),
            role: "owner".to_string(),
            expected_kind: kind,
            expected_marketplace: None,
        }
    }

    #[test]
    fn parses_all_six_marketplace_shapes_from_fixtures_with_checked_false() {
        let dir = scratch_dir("six-shapes");

        // 1. Shopee Income (.xlsx, with worked example numbers + Thai sheet name)
        let shopee_inc = dir.join("shopee-income.xlsx");
        std::fs::write(
            &shopee_inc,
            build_xlsx(
                &[(
                    "โอนเงินแล้ว",
                    vec![
                        vec![
                            "Order ID", "Payout Completed Date", "Original Price", "Seller Discount",
                            "Refund Amount", "Shopee Discount", "Seller Voucher", "Seller Coin Cashback",
                            "Buyer Paid Shipping Fee", "Actual Shipping Fee", "Commission Fee",
                            "Transaction Fee", "Service Fee", "Total Released Amount",
                        ],
                        vec![
                            "SHP-1001", "2026-12-20 14:30:00", "290.00", "-20.00",
                            "0.00", "0.00", "0.00", "0.00",
                            "0.00", "0.00", "-21.60",
                            "-8.67", "-13.50", "226.23",
                        ],
                    ],
                )],
                &[],
            ),
        )
        .unwrap();
        let res = read_picked_path(&shopee_inc, &owner_req(SellerFileKind::Income), ReaderCaps::default());
        match res {
            SellerReadOutcome::Ok { map_id, marketplace, file_kind, checked, paid_orders, .. } => {
                assert_eq!(map_id, "shopee-income-v1");
                assert_eq!(marketplace, Marketplace::Shopee);
                assert_eq!(file_kind, SellerFileKind::Income);
                assert!(!checked);
                assert_eq!(paid_orders.len(), 1);
                assert_eq!(paid_orders[0].gross_satang, 29_000);
                assert_eq!(paid_orders[0].seller_discount_satang, 2_000);
                assert_eq!(paid_orders[0].paid_out_satang, 22_623);
                assert_eq!(paid_orders[0].paid_at, Some(1_797_751_800_000));
                assert_eq!(paid_orders[0].fees.len(), 3);
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 2. Shopee Orders (.csv) with ship-by, shipped, delivered, return status, and a missing optional column check
        let shopee_ord = dir.join("shopee-orders.csv");
        std::fs::write(
            &shopee_ord,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee,SKU Reference No.,Product Name,Order Status,Ship By Date,Ship Time,Order Complete Time,Shipping Option,Tracking Number*,Return / Refund Status\r\n\
             SHP-1001,1,290.00,0.00,20.00,0.00,SKU-MUG-01,Ceramic Mug,To Ship,2026-12-28 18:00:00,2026-12-21 10:00:00,2026-12-25 14:30:00,Flash Express,TH12345678,Return in transit\r\n",
        )
        .unwrap();
        let res = read_picked_path(&shopee_ord, &owner_req(SellerFileKind::Orders), ReaderCaps::default());
        match res {
            SellerReadOutcome::Ok { map_id, checked, present_columns, order_lines, .. } => {
                assert_eq!(map_id, "shopee-orders-v1");
                assert!(!checked);
                assert!(present_columns.contains(&"shipByDate".to_string()));
                assert!(present_columns.contains(&"shippedDate".to_string()));
                assert!(present_columns.contains(&"deliveredDate".to_string()));
                assert!(present_columns.contains(&"returnStatus".to_string()));
                assert_eq!(order_lines.len(), 1);
                assert_eq!(order_lines[0].sku, "SKU-MUG-01");
                assert_eq!(order_lines[0].gross_satang, 29_000);
                assert_eq!(order_lines[0].seller_discount_satang, 2_000);
                assert_eq!(order_lines[0].order_status.as_deref(), Some("To Ship"));
                assert_eq!(order_lines[0].carrier.as_deref(), Some("Flash Express"));
                assert_eq!(order_lines[0].tracking_number.as_deref(), Some("TH12345678"));
                assert_eq!(order_lines[0].ship_by_at, parse_timestamp_ms("2026-12-28 18:00:00"));
                assert_eq!(order_lines[0].shipped_at, parse_timestamp_ms("2026-12-21 10:00:00"));
                assert_eq!(order_lines[0].delivered_at, parse_timestamp_ms("2026-12-25 14:30:00"));
                assert_eq!(order_lines[0].return_status.as_deref(), Some("Return in transit"));
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 3. Lazada Income (one row per fee CSV, including an unknown Freename kept as `other`)
        let laz_inc = dir.join("lazada-finance.csv");
        std::fs::write(
            &laz_inc,
            "Order No.,Freename,Amount,Transaction Date\r\n\
             LZD-2001,Item Price Credit,290.00,2026-12-20\r\n\
             LZD-2001,Seller Voucher,-20.00,2026-12-20\r\n\
             LZD-2001,Commission,-21.60,2026-12-20\r\n\
             LZD-2001,Campaign Boost Levy,-5.00,2026-12-20\r\n",
        )
        .unwrap();
        let res = read_picked_path(&laz_inc, &owner_req(SellerFileKind::Income), ReaderCaps::default());
        match res {
            SellerReadOutcome::Ok { map_id, marketplace, checked, has_explicit_payout_total, paid_orders, .. } => {
                assert_eq!(map_id, "lazada-income-v1");
                assert_eq!(marketplace, Marketplace::Lazada);
                assert!(!checked);
                assert!(!has_explicit_payout_total);
                assert_eq!(paid_orders.len(), 1);
                assert_eq!(paid_orders[0].gross_satang, 29_000);
                assert_eq!(paid_orders[0].seller_discount_satang, 2_000);
                assert_eq!(paid_orders[0].paid_out_satang, 24_340);
                assert!(paid_orders[0]
                    .fees
                    .iter()
                    .any(|f| f.kind == "other" && f.label == "Campaign Boost Levy" && f.satang == 500));
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 4. Lazada Orders (.csv)
        let laz_ord = dir.join("lazada-orders.csv");
        std::fs::write(
            &laz_ord,
            "orderNumber,paidPrice,status,sellerSku,itemName,shippingProvider,trackingCode\r\n\
             LZD-2001,270.00,shipped,SKU-CUP-02,Glass Cup,LEX TH,LEX998877\r\n",
        )
        .unwrap();
        let res = read_picked_path(&laz_ord, &owner_req(SellerFileKind::Orders), ReaderCaps::default());
        match res {
            SellerReadOutcome::Ok { map_id, checked, present_columns, order_lines, .. } => {
                assert_eq!(map_id, "lazada-orders-v1");
                assert!(!checked);
                assert!(present_columns.contains(&"orderStatus".to_string()));
                assert!(!present_columns.contains(&"shipByDate".to_string()));
                assert!(!present_columns.contains(&"deliveredDate".to_string()));
                assert_eq!(order_lines.len(), 1);
                assert_eq!(order_lines[0].gross_satang, 27_000);
                assert_eq!(order_lines[0].order_status.as_deref(), Some("shipped"));
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 5. TikTok Shop Income (multi-sheet .xlsx: Reports, Order details, Withdrawals, Fee descriptions)
        let tt_inc = dir.join("tiktok-income.xlsx");
        std::fs::write(
            &tt_inc,
            build_xlsx(
                &[
                    ("Reports", vec![vec!["Summary"], vec!["Dec 2026"]]),
                    (
                        "Order details",
                        vec![
                            vec![
                                "Order/adjustment ID", "Order settled time", "Total revenue",
                                "Total fees", "Customer shipping fee", "Total settlement amount",
                            ],
                            vec!["TT-3001", "2026-12-21 10:00:00", "270.00", "-43.77", "25.00", "251.23"],
                        ],
                    ),
                    ("Withdrawals", vec![vec!["Withdrawal ID", "Amount"]]),
                    ("Fee descriptions", vec![vec!["Fee", "Description"]]),
                ],
                &[],
            ),
        )
        .unwrap();
        let res = read_picked_path(&tt_inc, &owner_req(SellerFileKind::Income), ReaderCaps::default());
        match res {
            SellerReadOutcome::Ok { map_id, marketplace, checked, sheet_name, other_sheets, paid_orders, .. } => {
                assert_eq!(map_id, "tiktok-income-v1");
                assert_eq!(marketplace, Marketplace::Tiktok);
                assert!(!checked);
                assert_eq!(sheet_name.as_deref(), Some("Order details"));
                assert_eq!(other_sheets, vec!["Reports", "Withdrawals", "Fee descriptions"]);
                assert_eq!(paid_orders.len(), 1);
                assert_eq!(paid_orders[0].paid_out_satang, 25_123);
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 6. TikTok Shop Orders (.xlsx)
        let tt_ord = dir.join("tiktok-orders.xlsx");
        std::fs::write(
            &tt_ord,
            build_xlsx(
                &[(
                    "OrderSKUList",
                    vec![
                        vec![
                            "Order ID", "Order status", "SKU Subtotal Before discount",
                            "SKU Seller Discount", "Shipping Fee After Discount", "Quantity",
                            "Seller SKU", "Product Name", "Tracking ID",
                        ],
                        vec![
                            "TT-3001", "Awaiting Shipment", "290.00", "20.00", "25.00", "1",
                            "SKU-BAG-03", "Canvas Tote", "JNT554433",
                        ],
                    ],
                )],
                &[],
            ),
        )
        .unwrap();
        let res = read_picked_path(&tt_ord, &owner_req(SellerFileKind::Orders), ReaderCaps::default());
        match res {
            SellerReadOutcome::Ok { map_id, checked, order_lines, .. } => {
                assert_eq!(map_id, "tiktok-orders-v1");
                assert!(!checked);
                assert_eq!(order_lines.len(), 1);
                assert_eq!(order_lines[0].gross_satang, 29_000);
                assert_eq!(order_lines[0].seller_discount_satang, 2_000);
                assert_eq!(order_lines[0].tracking_number.as_deref(), Some("JNT554433"));
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_wrong_file_kind_and_renamed_header_by_name_never_guessing() {
        let dir = scratch_dir("refuse-kind");

        // Order file picked as income file -> refused by name!
        let shopee_ord = dir.join("shopee-orders.csv");
        std::fs::write(
            &shopee_ord,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee\r\n\
             SHP-1,1,100.00,0,0,0\r\n",
        )
        .unwrap();
        let wrong = read_picked_path(&shopee_ord, &owner_req(SellerFileKind::Income), ReaderCaps::default());
        match wrong {
            SellerReadOutcome::Refused { reason } => {
                assert_eq!(reason.code, "wrong_file_kind");
                assert_eq!(reason.expected_kind, Some(SellerFileKind::Income));
                assert_eq!(reason.detected_kind, Some(SellerFileKind::Orders));
                assert_eq!(reason.detected_marketplace, Some(Marketplace::Shopee));
            }
            other => panic!("expected wrong_file_kind, got {other:?}"),
        }

        // Renamed header (`Commission Fee` -> `Platform Cut`) -> plain refusal naming `Commission Fee`.
        let renamed = dir.join("shopee-renamed.csv");
        std::fs::write(
            &renamed,
            "Order ID,Original Price,Seller Discount,Refund Amount,Shopee Discount,Seller Voucher,Seller Coin Cashback,Buyer Paid Shipping Fee,Actual Shipping Fee,Platform Cut,Service Fee,Total Released Amount\r\n\
             SHP-1,290.00,-20.00,0,0,0,0,0,0,-21.60,-13.50,234.90\r\n",
        )
        .unwrap();
        let res = read_picked_path(&renamed, &owner_req(SellerFileKind::Income), ReaderCaps::default());
        match res {
            SellerReadOutcome::Refused { reason } => {
                assert_eq!(reason.code, "missing_required_headers");
                assert_eq!(reason.missing_headers, vec!["Commission Fee"]);
                assert!(reason.unmapped_headers.contains(&"Platform Cut".to_string()));
            }
            other => panic!("expected missing_required_headers, got {other:?}"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn buyer_canary_details_never_appear_anywhere_in_output_while_unmapped_headers_only_appear_as_names() {
        let dir = scratch_dir("canary");
        let file = dir.join("shopee-orders-canary.csv");
        std::fs::write(
            &file,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee,SKU Reference No.,Product Name,Buyer Name,Buyer Username,Phone Number,Delivery Address,Tax ID,Buyer Note\r\n\
             SHP-CAN-1,1,290.00,0,20.00,0,SKU-MUG-01,Ceramic Mug,CANARY-SOMCHAI-BUYER,canary_user_88,089-555-0199,99/9 Canary Soi Bangkok 10110,1100800123456,CANARY-LEAVE-AT-GATE\r\n",
        )
        .unwrap();
        let res = read_picked_path(&file, &owner_req(SellerFileKind::Orders), ReaderCaps::default());
        let json = serde_json::to_string(&res).unwrap();

        for secret in [
            "CANARY-SOMCHAI-BUYER",
            "canary_user_88",
            "089-555-0199",
            "99/9 Canary Soi",
            "1100800123456",
            "CANARY-LEAVE-AT-GATE",
            dir.to_str().unwrap(),
        ] {
            assert!(!json.contains(secret), "leaked canary or path `{secret}` into {json}");
        }

        match res {
            SellerReadOutcome::Ok { unmapped_headers, order_lines, .. } => {
                assert_eq!(order_lines.len(), 1);
                assert_eq!(
                    unmapped_headers,
                    vec!["Buyer Name", "Buyer Username", "Phone Number", "Delivery Address", "Tax ID", "Buyer Note"]
                );
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_xlsm_xls_password_protected_broken_archives_entities_external_links_and_caps() {
        let dir = scratch_dir("hostile");

        // 1. .xlsm and .xls extensions refused plainly
        let xlsm = dir.join("macros.xlsm");
        std::fs::write(&xlsm, b"PK").unwrap();
        assert!(matches!(
            read_picked_path(&xlsm, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "macro_workbook_refused"
        ));

        let xls = dir.join("legacy.xls");
        std::fs::write(&xls, OLE2_MAGIC).unwrap();
        assert!(matches!(
            read_picked_path(&xls, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "legacy_xls_refused"
        ));

        // 2. Password-protected .xlsx (OLE2 EncryptedPackage)
        let enc = dir.join("locked.xlsx");
        let mut enc_bytes = OLE2_MAGIC.to_vec();
        enc_bytes.extend_from_slice(UTF16LE_ENCRYPTED_PACKAGE);
        std::fs::write(&enc, &enc_bytes).unwrap();
        assert!(matches!(
            read_picked_path(&enc, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "password_protected"
        ));

        // 3. Renamed .xlsm carrying xl/vbaProject.bin inside .xlsx
        let sneaky_macro = dir.join("sneaky.xlsx");
        std::fs::write(
            &sneaky_macro,
            build_xlsx(&[("Sheet1", vec![vec!["A"]])], &[("xl/vbaProject.bin", b"vba")]),
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&sneaky_macro, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "macro_workbook_refused"
        ));

        // 4. Broken/truncated archives never panic
        for (name, bytes) in [
            ("empty.xlsx", &[][..]),
            ("garbage.xlsx", b"not a zip archive at all"),
            ("truncated.xlsx", b"PK\x03\x04\x14\x00\x00\x00"),
        ] {
            let p = dir.join(name);
            std::fs::write(&p, bytes).unwrap();
            assert!(matches!(
                read_picked_path(&p, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
                SellerReadOutcome::Refused { reason } if reason.code == "broken_archive"
            ));
        }

        // 5. XML DTD / XXE entity refused
        let xxe_xml = br#"<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row></sheetData></worksheet>"#;
        let xxe = dir.join("xxe.xlsx");
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            zip.start_file("xl/workbook.xml", opts).unwrap();
            zip.write_all(br#"<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>"#).unwrap();
            zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
            zip.write_all(br#"<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#).unwrap();
            zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
            zip.write_all(xxe_xml).unwrap();
            zip.finish().unwrap();
        }
        std::fs::write(&xxe, cursor.into_inner()).unwrap();
        assert!(matches!(
            read_picked_path(&xxe, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "xml_entity_refused"
        ));

        // 6. External link refused
        let ext_link = dir.join("extlink.xlsx");
        std::fs::write(
            &ext_link,
            build_xlsx(
                &[("Sheet1", vec![vec!["A"]])],
                &[("xl/externalLinks/externalLink1.xml", b"<externalLink/>")],
            ),
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&ext_link, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "external_link_refused"
        ));

        // 7. Oversized archive (> 100 entries) and unpacked cap (> max_unpacked_bytes)
        let many_entries = dir.join("too-many-entries.xlsx");
        let extras: Vec<(String, Vec<u8>)> = (0..101).map(|i| (format!("xl/extra_{i}.txt"), b"x".to_vec())).collect();
        let extra_refs: Vec<(&str, &[u8])> = extras.iter().map(|(k, v)| (k.as_str(), v.as_slice())).collect();
        std::fs::write(&many_entries, build_xlsx(&[("S1", vec![vec!["A"]])], &extra_refs)).unwrap();
        assert!(matches!(
            read_picked_path(&many_entries, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "too_many_archive_entries"
        ));

        let tight_unpacked = ReaderCaps { max_unpacked_bytes: 512, ..ReaderCaps::default() };
        let big_unpacked = dir.join("unpacked-bomb.xlsx");
        let big_cell = "A".repeat(2000);
        std::fs::write(&big_unpacked, build_xlsx(&[("S1", vec![vec![big_cell.as_str()]])], &[])).unwrap();
        assert!(matches!(
            read_picked_path(&big_unpacked, &owner_req(SellerFileKind::Income), tight_unpacked),
            SellerReadOutcome::Refused { reason } if reason.code == "unpacked_too_large"
        ));

        // 8. Column cap (201 columns) and row cap (cap + 1)
        let wide = dir.join("wide.csv");
        let cols_201 = (0..201).map(|i| format!("c{i}")).collect::<Vec<_>>().join(",");
        std::fs::write(&wide, format!("{cols_201}\r\n")).unwrap();
        assert!(matches!(
            read_picked_path(&wide, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "too_many_columns"
        ));

        let tall = dir.join("tall.csv");
        let mut tall_data = String::from("orderNumber,paidPrice,status\r\n");
        for i in 0..5 {
            tall_data.push_str(&format!("ORD-{i},100.00,shipped\r\n"));
        }
        std::fs::write(&tall, &tall_data).unwrap();
        let tight_rows = ReaderCaps { max_rows: 5, ..ReaderCaps::default() };
        assert!(matches!(
            read_picked_path(&tall, &owner_req(SellerFileKind::Orders), tight_rows),
            SellerReadOutcome::Refused { reason } if reason.code == "too_many_rows"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cancelled_dialog_helper_role_and_forged_path_field_are_handled_fail_closed() {
        // Cancelled dialog returns Cancelled without reading anything.
        let got = read_seller_file_with(owner_req(SellerFileKind::Income), ReaderCaps::default(), || None);
        assert_eq!(got, Ok(SellerReadOutcome::Cancelled));

        // Helper role is refused BEFORE opening the dialog.
        let helper_req = SellerReadFileRequest {
            workspace: "ws-demo".to_string(),
            role: "helper".to_string(),
            expected_kind: SellerFileKind::Income,
            expected_marketplace: None,
        };
        let helper_res = read_seller_file_with(helper_req, ReaderCaps::default(), || {
            panic!("dialog must never open for a helper session")
        });
        assert_eq!(helper_res, Err("owner_only".to_string()));

        // A page call carrying a `path` field is refused at deserialization (`deny_unknown_fields`).
        let forged = r#"{"workspace":"ws-demo","role":"owner","expectedKind":"income","path":"/etc/passwd"}"#;
        assert!(serde_json::from_str::<SellerReadFileRequest>(forged).is_err());
    }

    #[test]
    fn formulas_are_never_evaluated_and_ieee_noise_is_handled_safely() {
        assert_eq!(parse_baht_to_satang("226.23"), Ok(22_623));
        assert_eq!(parse_baht_to_satang("226.22999999999999"), Ok(22_623));
        assert_eq!(parse_baht_to_satang("-21.600000000000001"), Ok(-2_160));
        assert_eq!(parse_baht_to_satang("(35.00)"), Ok(-3_500));
        assert_eq!(parse_baht_to_satang("10.125"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("=SUM(A1:A2)"), Err("formula_value_refused"));

        // Worksheet XML with <f>formula</f> and cached <v> reads only cached <v> (never runs formula).
        let xml = br#"<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1"><f>999+1</f><v>10</v></c></row></sheetData></worksheet>"#;
        let rows = parse_worksheet_xml(xml, &[], "f.xlsx", ReaderCaps::default()).unwrap();
        assert_eq!(rows, vec![vec!["10".to_string()]]);
    }

    #[test]
    fn refuses_bare_custom_xml_entity_external_rels_oversized_file_and_symlinks() {
        let dir = scratch_dir("extra-sec");

        // Bare custom entity `&xxe;` with NO DOCTYPE still refused.
        let bare_entity_xml = br#"<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row></sheetData></worksheet>"#;
        let err = parse_worksheet_xml(bare_entity_xml, &[], "bare.xlsx", ReaderCaps::default()).unwrap_err();
        assert_eq!(err.code, "xml_entity_refused");

        // TargetMode="External" in .rels refused.
        let ext_rels = br#"<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.invalid/leak" TargetMode="External"/></Relationships>"#;
        assert_eq!(parse_rels_xml(ext_rels, "ext.xlsx").unwrap_err().code, "external_link_refused");

        // File size cap + 1 refused before reading.
        let big_csv = dir.join("big.csv");
        std::fs::write(&big_csv, "a".repeat(200)).unwrap();
        let tight_file = ReaderCaps { max_file_bytes: 100, ..ReaderCaps::default() };
        assert!(matches!(
            read_picked_path(&big_csv, &owner_req(SellerFileKind::Orders), tight_file),
            SellerReadOutcome::Refused { reason } if reason.code == "file_too_large"
        ));

        // Symlink refused on Unix.
        #[cfg(unix)]
        {
            let target = dir.join("real.csv");
            let link = dir.join("link.csv");
            std::fs::write(&target, "orderNumber,paidPrice,status\r\n1,100,ok\r\n").unwrap();
            std::os::unix::fs::symlink(&target, &link).unwrap();
            assert!(matches!(
                read_picked_path(&link, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
                SellerReadOutcome::Refused { reason } if reason.code == "symlink_refused"
            ));
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn seller_read_file_checks_main_window_only_before_spawn_blocking() {
        let src = include_str!("seller_files.rs");
        let start = src.find("pub async fn seller_read_file(").unwrap();
        let body = &src[start..];
        let body = &body[..body.find("\n}\n").unwrap()];
        let guard = body.find("crate::main_window_only(webview.label())?;").unwrap();
        let work = body.find("spawn_blocking").unwrap();
        assert!(guard < work);
    }

    #[test]
    fn rejects_orderless_money_rows_skips_summary_footers_and_keeps_multiple_fee_columns() {
        let dir = scratch_dir("accounting-edges");

        // 1. Orderless account-level Lazada deduction must refuse (`missing_order_id`), never drop silently.
        let laz_orderless = dir.join("laz-orderless.csv");
        std::fs::write(
            &laz_orderless,
            "Order No.,Freename,Amount,Transaction Date\r\n\
             LZD-2001,Item Price Credit,290.00,2026-12-20\r\n\
             ,Sponsored Solutions,-100.00,2026-12-20\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&laz_orderless, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "missing_order_id"
        ));

        // 2. Summary footer row ("Total" / "รวม" with blank paidAt) must be skipped, not double-counted.
        let shopee_total = dir.join("shopee-total-footer.csv");
        std::fs::write(
            &shopee_total,
            "Order ID,Payout Completed Date,Original Price,Seller Discount,Refund Amount,Shopee Discount,Seller Voucher,Seller Coin Cashback,Buyer Paid Shipping Fee,Actual Shipping Fee,Commission Fee,Service Fee,Total Released Amount\r\n\
             SHP-1,2026-12-20 14:30:00,290.00,-20.00,0,0,0,0,0,0,-21.60,-13.50,234.90\r\n\
             Total,,290.00,-20.00,0,0,0,0,0,0,-21.60,-13.50,234.90\r\n\
             รวม,,290.00,-20.00,0,0,0,0,0,0,-21.60,-13.50,234.90\r\n",
        )
        .unwrap();
        match read_picked_path(&shopee_total, &owner_req(SellerFileKind::Income), ReaderCaps::default()) {
            SellerReadOutcome::Ok { paid_orders, row_count, .. } => {
                assert_eq!(row_count, 1);
                assert_eq!(paid_orders.len(), 1);
                assert_eq!(paid_orders[0].order_id, "SHP-1");
            }
            other => panic!("expected Ok with 1 order, got {other:?}"),
        }

        // 3. Multiple fee columns matching aliases of the same FeeColumnSpec are ALL collected.
        let tt_multi_fee = dir.join("tiktok-multi-fee.csv");
        std::fs::write(
            &tt_multi_fee,
            "Order/adjustment ID,Order settled time,Total revenue,Total fees,Customer shipping fee,Total settlement amount,Service fee,Shipping fee program service fee,Withholding tax,VAT,ภาษีมูลค่าเพิ่ม\r\n\
             TT-9,2026-12-20 10:00:00,270.00,-33.50,0.00,236.50,-10.00,-12.00,-5.00,-3.50,-3.00\r\n",
        )
        .unwrap();
        match read_picked_path(&tt_multi_fee, &owner_req(SellerFileKind::Income), ReaderCaps::default()) {
            SellerReadOutcome::Ok { paid_orders, .. } => {
                assert_eq!(paid_orders.len(), 1);
                assert_eq!(paid_orders[0].fees.len(), 5);
                let fee_sum: i64 = paid_orders[0].fees.iter().map(|f| f.satang).sum();
                assert_eq!(fee_sum, 3_350);
            }
            other => panic!("expected Ok with 5 fees, got {other:?}"),
        }

        // 4. Duplicate scalar headers refuse with `duplicate_header`.
        let dup_hdr = dir.join("dup-header.csv");
        std::fs::write(
            &dup_hdr,
            "orderNumber,Order Number,paidPrice,status\r\nLZD-1,LZD-2,270.00,shipped\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&dup_hdr, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "duplicate_header"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ranks_shopee_income_with_quantity_as_wrong_file_kind_and_fixes_sign_reversals_and_tiktok_net_revenue() {
        let dir = scratch_dir("ranking-and-signs");

        // 1. Shopee Income with an extra Quantity column picked as Orders must refuse as `wrong_file_kind`.
        let shopee_inc_qty = dir.join("shopee-income-with-qty.xlsx");
        std::fs::write(
            &shopee_inc_qty,
            build_xlsx(
                &[(
                    "โอนเงินแล้ว",
                    vec![
                        vec![
                            "Order ID", "Quantity", "Original Price", "Seller Discount", "Refund Amount",
                            "Shopee Discount", "Seller Voucher", "Seller Coin Cashback",
                            "Buyer Paid Shipping Fee", "Actual Shipping Fee", "Commission Fee",
                            "Service Fee", "Total Released Amount",
                        ],
                        vec![
                            "SHP-1", "3", "290.00", "-20.00", "0.00", "0.00", "0.00", "0.00",
                            "0.00", "0.00", "-21.60", "-13.50", "234.90",
                        ],
                    ],
                )],
                &[],
            ),
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&shopee_inc_qty, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason }
                if reason.code == "wrong_file_kind" && reason.detected_kind == Some(SellerFileKind::Income)
        ));

        // 2. Positive voucher & refund reversals emit adjustment credits instead of doubling deductions.
        let reversal = dir.join("shopee-reversal.csv");
        std::fs::write(
            &reversal,
            "Order ID,Original Price,Seller Discount,Refund Amount,Shopee Discount,Seller Voucher,Seller Coin Cashback,Buyer Paid Shipping Fee,Actual Shipping Fee,Commission Fee,Service Fee,Total Released Amount\r\n\
             SHP-REV,290.00,-20.00,100.00,0,20.00,0,0,0,0,0,390.00\r\n",
        )
        .unwrap();
        match read_picked_path(&reversal, &owner_req(SellerFileKind::Income), ReaderCaps::default()) {
            SellerReadOutcome::Ok { paid_orders, .. } => {
                let o = &paid_orders[0];
                assert_eq!(o.seller_discount_satang, 2_000);
                assert_eq!(o.refund_satang, 0);
                let credits: i64 = o.fees.iter().filter(|f| f.credit).map(|f| f.satang).sum();
                assert_eq!(credits, 12_000);
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 3. TikTok negative Total revenue clawback row succeeds (moves into refund_satang) and
        //    falling back to net Total revenue never double-deducts Seller discounts.
        let tt_net = dir.join("tiktok-net-and-clawback.csv");
        std::fs::write(
            &tt_net,
            "Order/adjustment ID,Order settled time,Total revenue,Total fees,Customer shipping fee,Total settlement amount,Seller discounts\r\n\
             TT-NET,2026-12-20 10:00:00,270.00,-43.77,25.00,251.23,-20.00\r\n\
             TT-CLAW,2026-12-21 10:00:00,-270.00,0.00,0.00,-270.00,0.00\r\n",
        )
        .unwrap();
        match read_picked_path(&tt_net, &owner_req(SellerFileKind::Income), ReaderCaps::default()) {
            SellerReadOutcome::Ok { paid_orders, .. } => {
                assert_eq!(paid_orders.len(), 2);
                assert_eq!(paid_orders[0].gross_satang, 27_000);
                assert_eq!(paid_orders[0].seller_discount_satang, 0);
                assert_eq!(paid_orders[1].gross_satang, 0);
                assert_eq!(paid_orders[1].refund_satang, 27_000);
                assert_eq!(paid_orders[1].paid_out_satang, -27_000);
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 4. Lazada Thai refund row maps to `refund` (not `other` fee), conflicting Order Payout refuses, missing Order Payout refuses.
        let laz_thai_refund = dir.join("laz-thai-refund.csv");
        std::fs::write(
            &laz_thai_refund,
            "Order No.,Freename,Amount,Transaction Date\r\n\
             LZD-TH-1,ค่าสินค้า,290.00,20/12/2569\r\n\
             LZD-TH-1,คืนเงินค่าสินค้า,-290.00,20/12/2569\r\n",
        )
        .unwrap();
        match read_picked_path(&laz_thai_refund, &owner_req(SellerFileKind::Income), ReaderCaps::default()) {
            SellerReadOutcome::Ok { paid_orders, has_explicit_payout_total, .. } => {
                assert!(!has_explicit_payout_total);
                assert_eq!(paid_orders[0].gross_satang, 29_000);
                assert_eq!(paid_orders[0].refund_satang, 29_000);
                assert!(paid_orders[0].fees.is_empty());
                assert_eq!(paid_orders[0].has_explicit_payout_total, Some(false));
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        let laz_conflict = dir.join("laz-conflict.csv");
        std::fs::write(
            &laz_conflict,
            "Order No.,Freename,Amount,Order Payout,Transaction Date\r\n\
             LZD-1,Item Price Credit,290.00,250.00,2026-12-20\r\n\
             LZD-1,Commission,-40.00,240.00,2026-12-21\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&laz_conflict, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "conflicting_payout_total"
        ));

        let laz_missing_po = dir.join("laz-missing-po.csv");
        std::fs::write(
            &laz_missing_po,
            "Order No.,Freename,Amount,Order Payout,Transaction Date\r\n\
             LZD-1,Item Price Credit,290.00,,2026-12-20\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&laz_missing_po, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "invalid_money_value"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn allocates_shopee_multi_sku_voucher_validates_order_columns_and_refuses_blank_required_values() {
        let dir = scratch_dir("order-lines-validation");

        // 1. Multi-SKU Shopee order with repeated order-level Seller Voucher shares it proportionally without exceeding line gross.
        let multi_sku = dir.join("shopee-multi-sku.csv");
        std::fs::write(
            &multi_sku,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee,SKU Reference No.,Product Name\r\n\
             SHP-M1,1.0,15.00,5.00,20.00,25.00,SKU-A,Small Spoon\r\n\
             SHP-M1,1,200.00,5.00,20.00,25.00,SKU-B,Ceramic Pot\r\n",
        )
        .unwrap();
        match read_picked_path(&multi_sku, &owner_req(SellerFileKind::Orders), ReaderCaps::default()) {
            SellerReadOutcome::Ok { order_lines, .. } => {
                assert_eq!(order_lines.len(), 2);
                assert_eq!(order_lines[0].quantity, 1);
                assert_eq!(order_lines[0].platform_discount_satang, Some(500));
                assert_eq!(order_lines[0].buyer_shipping_satang, Some(2_500));
                assert!(order_lines[0].seller_discount_satang <= order_lines[0].gross_satang);
                assert!(order_lines[1].seller_discount_satang <= order_lines[1].gross_satang);
                assert_eq!(
                    order_lines[0].seller_discount_satang + order_lines[1].seller_discount_satang,
                    2_000
                );
            }
            other => panic!("expected Ok, got {other:?}"),
        }

        // 2. Formula or garbage in required Shopee Discount / Buyer Paid Shipping Fee must be refused.
        let bad_disc = dir.join("shopee-bad-disc.csv");
        std::fs::write(
            &bad_disc,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee\r\n\
             SHP-1,1,290.00,=SUM(A1:A2),0.00,0.00\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&bad_disc, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "formula_value_refused"
        ));

        let bad_ship = dir.join("shopee-bad-ship.csv");
        std::fs::write(
            &bad_ship,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee\r\n\
             SHP-1,1,290.00,0.00,0.00,GARBAGE\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&bad_ship, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "invalid_money_value"
        ));

        // 3. Blank Quantity on required Quantity column refuses instead of guessing 1.
        let blank_qty = dir.join("shopee-blank-qty.csv");
        std::fs::write(
            &blank_qty,
            "Order ID,Quantity,Original Price,Shopee Discount,Seller Voucher,Buyer Paid Shipping Fee\r\n\
             SHP-1,,290.00,0.00,0.00,0.00\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&blank_qty, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "invalid_quantity"
        ));

        // 4. Blank Total Released Amount refuses instead of becoming 0.
        let blank_payout = dir.join("shopee-blank-payout.csv");
        std::fs::write(
            &blank_payout,
            "Order ID,Original Price,Seller Discount,Refund Amount,Shopee Discount,Seller Voucher,Seller Coin Cashback,Buyer Paid Shipping Fee,Actual Shipping Fee,Commission Fee,Service Fee,Total Released Amount\r\n\
             SHP-1,290.00,0,0,0,0,0,0,0,0,0,\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&blank_payout, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "invalid_money_value"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn no_buyer_pii_leaks_on_refusals_and_xlsx_shared_strings_work_with_canary_isolation() {
        let dir = scratch_dir("pii-refusal-and-shared-strings");

        // 1. Headerless CSV (`unrecognized_file`) and data row with coincidental "SKU"+"status" must leak ZERO buyer PII.
        for (name, body) in [
            (
                "headerless.csv",
                "SHP-99,CANARY-SOMCHAI-BUYER,089-555-0199,99/9 Canary Soi Bangkok 10110,1100800123456,CANARY-LEAVE-AT-GATE\r\n",
            ),
            (
                "coincidental.csv",
                "ORD-1,SKU,status,CANARY-SOMCHAI-BUYER,089-555-0199,99/9 Canary Soi Bangkok 10110,1100800123456,CANARY-LEAVE-AT-GATE\r\n",
            ),
        ] {
            let p = dir.join(name);
            std::fs::write(&p, body).unwrap();
            let res = read_picked_path(&p, &owner_req(SellerFileKind::Orders), ReaderCaps::default());
            let dump = serde_json::to_string(&res).unwrap();
            assert!(matches!(res, SellerReadOutcome::Refused { ref reason } if reason.code == "unrecognized_file"));
            for secret in [
                "CANARY-SOMCHAI-BUYER",
                "089-555-0199",
                "99/9 Canary Soi",
                "1100800123456",
                "CANARY-LEAVE-AT-GATE",
            ] {
                assert!(!dump.contains(secret), "{name} leaked `{secret}` in {dump}");
            }
        }

        // 2. Real `.xlsx` using `xl/sharedStrings.xml` (<c t="s"> with rich text <r><t>, ignored <rPh>, and buyer PII).
        let ss_xlsx = dir.join("shared-strings.xlsx");
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            zip.start_file("[Content_Types].xml", opts).unwrap();
            zip.write_all(br#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>"#).unwrap();
            zip.start_file("xl/workbook.xml", opts).unwrap();
            zip.write_all(br#"<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>"#).unwrap();
            zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
            zip.write_all(br#"<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#).unwrap();
            zip.start_file("xl/sharedStrings.xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                  <si><t>orderNumber</t></si>
                  <si><t>paidPrice</t></si>
                  <si><t>status</t></si>
                  <si><t>Buyer Name</t></si>
                  <si><r><t>LZD-</t></r><r><t>SS-1</t></r><rPh sb="0" eb="1"><t>IGNORED</t></rPh></si>
                  <si><t>shipped</t></si>
                  <si><t>CANARY-XLSX-BUYER-0895550199</t></si>
                </sst>"#,
            )
            .unwrap();
            zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>
                  <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
                  <row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>270.00</v></c><c r="C2" t="s"><v>5</v></c><c r="D2" t="s"><v>6</v></c></row>
                </sheetData></worksheet>"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }
        std::fs::write(&ss_xlsx, cursor.into_inner()).unwrap();
        let res = read_picked_path(&ss_xlsx, &owner_req(SellerFileKind::Orders), ReaderCaps::default());
        let dump = serde_json::to_string(&res).unwrap();
        assert!(!dump.contains("CANARY-XLSX-BUYER"));
        assert!(!dump.contains("IGNORED"));
        match res {
            SellerReadOutcome::Ok { order_lines, unmapped_headers, .. } => {
                assert_eq!(order_lines.len(), 1);
                assert_eq!(order_lines[0].order_id, "LZD-SS-1");
                assert_eq!(order_lines[0].gross_satang, 27_000);
                assert_eq!(unmapped_headers, vec!["Buyer Name"]);
            }
            other => panic!("expected Ok from sharedStrings xlsx, got {other:?}"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prevents_hostile_panics_memory_bombs_attribute_entities_spoofed_zip_bombs_and_encrypted_zip() {
        let dir = scratch_dir("hardening");

        // 1. Money bounds, scientific notation, 7-zero IEEE dust, and no i64::MIN.abs() panic.
        assert_eq!(parse_baht_to_satang("-92233720368547758.08"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("90071992547409.93"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("5.5511151231257827E-17"), Ok(0));
        assert_eq!(parse_baht_to_satang("1000000.2200000001"), Ok(100_000_022));
        assert_eq!(parse_baht_to_satang("1.25E+2"), Ok(12_500));
        assert_eq!(parse_baht_to_satang("1.25E-3"), Err("invalid_money_value"));
        // Strict thousands grouping: valid commas parse, decimal/malformed commas refuse.
        assert_eq!(parse_baht_to_satang("1,234"), Ok(123_400));
        assert_eq!(parse_baht_to_satang("12,345,678.90"), Ok(1_234_567_890));
        assert_eq!(parse_baht_to_satang("(1,234.50)"), Ok(-123_450));
        assert_eq!(parse_baht_to_satang("1,25"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("12,34"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("0,125"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("00,500"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("1,234e2"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("1,23.45"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("1234,567"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("1,,000"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang(",100"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("100,"), Err("invalid_money_value"));
        assert_eq!(parse_baht_to_satang("100.1,2"), Err("invalid_money_value"));
        assert_eq!(parse_quantity_exact("1,000"), Ok(1_000));
        assert_eq!(parse_quantity_exact("1,25"), Err("invalid_quantity"));

        // 2. Timestamp parsing: Buddhist Era (-543), leap year, invalid calendar date, and huge tz offset (no panic).
        let expected_2026_dec_20_1430_bkk = parse_timestamp_ms("2026-12-20 14:30:00").unwrap();
        assert_eq!(expected_2026_dec_20_1430_bkk, 1_797_751_800_000);
        assert_eq!(parse_timestamp_ms("2569-12-20 14:30:00"), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("20/12/2569 14:30:00"), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("20 ธ.ค. 2569 14:30:00"), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("20 ธ.ค. 2569 14:30 น."), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("20/12/2569 14:30 น"), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("๒๐/๑๒/๒๕๖๙ ๑๔:๓๐:๐๐"), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("20/12/2569 02:30 PM"), Some(expected_2026_dec_20_1430_bkk));
        assert_eq!(parse_timestamp_ms("29/02/2567"), parse_timestamp_ms("2024-02-29"));
        assert_eq!(parse_timestamp_ms("2026-02-31"), None);
        assert_eq!(parse_timestamp_ms("2026-12-20 10:00:00+900000000000000000:00"), None);
        assert_eq!(parse_timestamp_ms("2026-12-20 10:00:00+100000000000:00"), None);

        // 3. Uncached `<f>` without `<v>` and Excel error cell `t="e"` are refused.
        let uncached_f = br#"<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1"><f>999+1</f></c></row></sheetData></worksheet>"#;
        assert_eq!(
            parse_worksheet_xml(uncached_f, &[], "f.xlsx", ReaderCaps::default()).unwrap_err().code,
            "formula_value_refused"
        );
        let err_cell = br#"<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="e"><f>1/0</f><v>#DIV/0!</v></c></row></sheetData></worksheet>"#;
        assert_eq!(
            parse_worksheet_xml(err_cell, &[], "e.xlsx", ReaderCaps::default()).unwrap_err().code,
            "formula_value_refused"
        );

        // 4. Cell exceeding MAX_CELL_BYTES refuses (`cell_too_large`) instead of truncating leading spaces to 0.
        let padded = format!("orderNumber,paidPrice,status\r\nLZD-1,{}290.00,ok\r\n", " ".repeat(MAX_CELL_BYTES));
        let padded_csv = dir.join("padded.csv");
        std::fs::write(&padded_csv, padded).unwrap();
        assert!(matches!(
            read_picked_path(&padded_csv, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "cell_too_large"
        ));

        // 5. Custom entity in attribute (`s="&xxe;"`) and in `[Content_Types].xml` refused.
        let attr_xxe = br#"<?xml version="1.0"?><worksheet><sheetData><row r="1" s="&xxe;"><c r="A1"><v>1</v></c></row></sheetData></worksheet>"#;
        assert_eq!(
            parse_worksheet_xml(attr_xxe, &[], "attr.xlsx", ReaderCaps::default()).unwrap_err().code,
            "xml_entity_refused"
        );
        let ct_xxe = br#"<?xml version="1.0"?><Types><Default Extension="&xxe;" ContentType="application/xml"/></Types>"#;
        assert_eq!(validate_xml_entities_only(ct_xxe, "ct.xlsx").unwrap_err().code, "xml_entity_refused");

        // 6. External Target URL without TargetMode="External", plus `xl/connections.xml` refused.
        let implicit_ext = br#"<Relationships><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.invalid/leak"/></Relationships>"#;
        assert_eq!(parse_rels_xml(implicit_ext, "ext2.xlsx").unwrap_err().code, "external_link_refused");
        let conn_xlsx = dir.join("connections.xlsx");
        std::fs::write(
            &conn_xlsx,
            build_xlsx(&[("S1", vec![vec!["A"]])], &[("xl/connections.xml", b"<connections/>")]),
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&conn_xlsx, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "external_link_refused"
        ));

        // 7. Duplicate `<sheet>` referencing same target refuses (`broken_archive`), and shared-string clone bomb hits memory cap.
        let dup_sheet_xlsx = dir.join("dup-sheet.xlsx");
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default();
            zip.start_file("xl/workbook.xml", opts).unwrap();
            zip.write_all(br#"<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/><sheet name="S2" sheetId="2" r:id="rId1"/></sheets></workbook>"#).unwrap();
            zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
            zip.write_all(br#"<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#).unwrap();
            zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
            zip.write_all(br#"<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>"#).unwrap();
            zip.finish().unwrap();
        }
        std::fs::write(&dup_sheet_xlsx, cursor.into_inner()).unwrap();
        assert!(matches!(
            read_picked_path(&dup_sheet_xlsx, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "broken_archive"
        ));

        let ss_bomb_xml = br#"<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>0</v></c></row></sheetData></worksheet>"#;
        let big_shared = vec!["X".repeat(200)];
        let tight_mem = ReaderCaps { max_unpacked_bytes: 400, ..ReaderCaps::default() };
        assert_eq!(
            parse_worksheet_xml(ss_bomb_xml, &big_shared, "bomb.xlsx", tight_mem).unwrap_err().code,
            "unpacked_too_large"
        );

        // 8. Streaming unpacked cap: both direct `read_zip_entry_capped` on an honest archive AND
        //    a forged ZIP header (declared uncompressed size of sheet1.xml patched to 0) return `unpacked_too_large`.
        let honest_zip = build_xlsx(&[("S1", vec![vec!["A".repeat(4000).as_str()]])], &[]);
        let tight_stream = ReaderCaps { max_unpacked_bytes: 2000, ..ReaderCaps::default() };
        {
            let mut arch = ZipArchive::new(Cursor::new(honest_zip.as_slice())).unwrap();
            let sheet_idx = (0..arch.len())
                .find(|&idx| arch.by_index_raw(idx).ok().and_then(|r| r.name().ok().map(|n| n == "xl/worksheets/sheet1.xml")).unwrap_or(false))
                .expect("sheet1.xml entry");
            let mut total = 0u64;
            let err = read_zip_entry_capped(&mut arch, sheet_idx, &mut total, tight_stream, "stream.xlsx").unwrap_err();
            assert_eq!(err.code, "unpacked_too_large");
        }
        let mut raw_zip = honest_zip;
        // Patch ONLY `sheet1.xml`'s local header (offset 22..26) and central directory (offset 24..28) uncompressed_size to 0,
        // so the central-directory sum stays under 2000 bytes while streaming decompression of `sheet1.xml` trips the cap.
        let mut i = 0;
        while i + 30 <= raw_zip.len() {
            if &raw_zip[i..i + 4] == b"PK\x03\x04" {
                let nlen = u16::from_le_bytes([raw_zip[i + 26], raw_zip[i + 27]]) as usize;
                if i + 30 + nlen <= raw_zip.len() && &raw_zip[i + 30..i + 30 + nlen] == b"xl/worksheets/sheet1.xml" {
                    raw_zip[i + 22..i + 26].copy_from_slice(&0u32.to_le_bytes());
                }
                i += 30;
            } else if i + 46 <= raw_zip.len() && &raw_zip[i..i + 4] == b"PK\x01\x02" {
                let nlen = u16::from_le_bytes([raw_zip[i + 28], raw_zip[i + 29]]) as usize;
                if i + 46 + nlen <= raw_zip.len() && &raw_zip[i + 46..i + 46 + nlen] == b"xl/worksheets/sheet1.xml" {
                    raw_zip[i + 24..i + 28].copy_from_slice(&0u32.to_le_bytes());
                }
                i += 46;
            } else {
                i += 1;
            }
        }
        let forged_bomb = dir.join("forged-bomb.xlsx");
        std::fs::write(&forged_bomb, &raw_zip).unwrap();
        assert!(matches!(
            read_picked_path(&forged_bomb, &owner_req(SellerFileKind::Income), tight_stream),
            SellerReadOutcome::Refused { reason } if reason.code == "unpacked_too_large"
        ));

        // 9. Encrypted ZIP entry (bit 0 of general purpose bit flag set in local & central headers) -> `password_protected`.
        let mut enc_zip = build_xlsx(&[("S1", vec![vec!["A"]])], &[]);
        let mut j = 0;
        while j + 30 <= enc_zip.len() {
            if &enc_zip[j..j + 4] == b"PK\x03\x04" {
                enc_zip[j + 6] |= 0x01;
                j += 30;
            } else if j + 46 <= enc_zip.len() && &enc_zip[j..j + 4] == b"PK\x01\x02" {
                enc_zip[j + 8] |= 0x01;
                j += 46;
            } else {
                j += 1;
            }
        }
        let enc_zip_path = dir.join("enc-zip.xlsx");
        std::fs::write(&enc_zip_path, &enc_zip).unwrap();
        assert!(matches!(
            read_picked_path(&enc_zip_path, &owner_req(SellerFileKind::Income), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason } if reason.code == "password_protected"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn decodes_legacy_thai_csv_encodings_semicolon_csv_and_enforces_dialog_single_flight() {
        let dir = scratch_dir("encodings-and-dialog");

        // 1. Windows-874 / TIS-620 Thai Shopee Orders CSV with exact Thai headers.
        let thai_csv = "หมายเลขคำสั่งซื้อ,จำนวน,ราคาสินค้า,ส่วนลดจาก Shopee,โค้ดส่วนลดจากผู้ขาย,ค่าจัดส่งที่ชำระโดยผู้ซื้อ,เวลาที่คำสั่งซื้อเสร็จสมบูรณ์\r\n\
                        SHP-TH-1,1,290.00,0.00,20.00,0.00,20/12/2569 14:30:00\r\n";
        let mut win874 = Vec::with_capacity(thai_csv.len());
        for ch in thai_csv.chars() {
            if (ch as u32) < 0x80 {
                win874.push(ch as u8);
            } else {
                let pos = WIN874_HIGH
                    .iter()
                    .position(|&cp| cp == ch as u16)
                    .expect("thai char in win874");
                win874.push((0x80 + pos) as u8);
            }
        }
        let win874_path = dir.join("shopee-win874.csv");
        std::fs::write(&win874_path, &win874).unwrap();
        match read_picked_path(&win874_path, &owner_req(SellerFileKind::Orders), ReaderCaps::default()) {
            SellerReadOutcome::Ok { order_lines, .. } => {
                assert_eq!(order_lines.len(), 1);
                assert_eq!(order_lines[0].order_id, "SHP-TH-1");
                assert_eq!(order_lines[0].delivered_at, parse_timestamp_ms("2026-12-20 14:30:00"));
            }
            other => panic!("expected Ok from Windows-874 Thai CSV, got {other:?}"),
        }

        // Thai "ส่วนลดจากผู้ขาย" must NOT match Seller Voucher on Shopee Orders (missing Seller Voucher).
        let wrong_thai = dir.join("shopee-wrong-thai-voucher.csv");
        std::fs::write(
            &wrong_thai,
            "หมายเลขคำสั่งซื้อ,จำนวน,ราคาสินค้า,ส่วนลดจาก Shopee,ส่วนลดจากผู้ขาย,ค่าจัดส่งที่ชำระโดยผู้ซื้อ\r\n\
             SHP-1,1,290.00,0,20,0\r\n",
        )
        .unwrap();
        assert!(matches!(
            read_picked_path(&wrong_thai, &owner_req(SellerFileKind::Orders), ReaderCaps::default()),
            SellerReadOutcome::Refused { reason }
                if reason.code == "missing_required_headers" && reason.missing_headers == vec!["Seller Voucher"]
        ));

        // 2. UTF-16LE BOM CSV + semicolon-delimited Lazada CSV.
        let semi_text = "orderNumber;paidPrice;status\r\nLZD-SEMI-1;270.00;shipped\r\n";
        let mut utf16le = vec![0xFF, 0xFE];
        for unit in semi_text.encode_utf16() {
            utf16le.extend_from_slice(&unit.to_le_bytes());
        }
        let utf16_path = dir.join("lazada-utf16-semi.csv");
        std::fs::write(&utf16_path, &utf16le).unwrap();
        match read_picked_path(&utf16_path, &owner_req(SellerFileKind::Orders), ReaderCaps::default()) {
            SellerReadOutcome::Ok { order_lines, .. } => {
                assert_eq!(order_lines.len(), 1);
                assert_eq!(order_lines[0].order_id, "LZD-SEMI-1");
                assert_eq!(order_lines[0].gross_satang, 27_000);
            }
            other => panic!("expected Ok from UTF-16LE semicolon CSV, got {other:?}"),
        }

        // 3. Dialog single-flight guard blocks concurrent pickers and PickDialogOutcome::NotAFile refuses cleanly.
        {
            let _first = DialogFlightGuard::acquire().unwrap();
            assert_eq!(DialogFlightGuard::acquire().err(), Some("dialog_already_open"));
        }
        assert!(DialogFlightGuard::acquire().is_ok());

        let not_a_file = read_seller_file_with_dialog(
            owner_req(SellerFileKind::Income),
            ReaderCaps::default(),
            || PickDialogOutcome::NotAFile,
        )
        .unwrap();
        assert!(matches!(
            not_a_file,
            SellerReadOutcome::Refused { reason } if reason.code == "not_a_file"
        ));

        // 4. Fee-only Lazada statement without an explicit Order Payout column carries
        // `has_explicit_payout_total: false` so cross-file reconciliation refuses to let it overwrite a full sale.
        let fee_only_lzd = dir.join("lazada-fee-only.csv");
        std::fs::write(
            &fee_only_lzd,
            "Order No.,Freename,Amount\r\nLZD-SPLIT-1,Return Shipping Fee,-35.00\r\n",
        )
        .unwrap();
        match read_picked_path(&fee_only_lzd, &owner_req(SellerFileKind::Income), ReaderCaps::default()) {
            SellerReadOutcome::Ok {
                has_explicit_payout_total,
                paid_orders,
                ..
            } => {
                assert!(!has_explicit_payout_total);
                assert_eq!(paid_orders.len(), 1);
                assert_eq!(paid_orders[0].has_explicit_payout_total, Some(false));
                assert_eq!(paid_orders[0].gross_satang, 0);
                assert_eq!(paid_orders[0].paid_out_satang, -3_500);
            }
            other => panic!("expected Ok from fee-only Lazada CSV, got {other:?}"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
