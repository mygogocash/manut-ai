//! Local chat log on this computer (item 400): one append-only, AES-256-GCM sealed JSONL file per chat at
//! `<home>/.manut/chats/<chat id>.jsonl`.
//!
//! - Mode 0600 files inside a mode 0700 folder; symlinks anywhere on the path are refused.
//! - Secrets are masked through [`crate::mask::mask_secrets`] before anything is sealed or written.
//! - Each line is sealed with AES-256-GCM (`ring::aead`) under a 256-bit random key kept in the macOS login keychain
//!   (service `xyz.manut.desktop.api`, account `chat-log-key`, same pattern as `shop_cache_key.rs`). The key never
//!   leaves Rust and never reaches the page.
//! - Every line uses a fresh random 96-bit nonce and binds the format version (`1`), the chat id, and the entry's
//!   sequence number into AES-GCM AAD, so a changed byte, a moved or swapped line, or a file renamed to another chat
//!   all fail authentication and show as unreadable without crashing.
//! - On platforms with no keychain yet (Windows, Linux), nothing is written to disk and every call reports
//!   `unavailable`.
//! - Full is refused (`chat_full` at 32 MiB), never trimmed.
//! - Tail pagination scans backwards from EOF in bounded chunks so a 10,000-message chat opens its newest page in
//!   milliseconds.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use data_encoding::BASE64URL_NOPAD;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use zeroize::Zeroizing;

use crate::mask::mask_secrets;

/// Record and envelope version. Readers refuse any other version rather than guess.
pub const VERSION: u32 = 1;
/// Keychain item account name under service `xyz.manut.desktop.api` (beside `shop-cache-key`).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const ACCOUNT: &str = "chat-log-key";
/// Maximum size of one chat file on disk (32 MiB). Full is refused, never trimmed.
pub const MAX_CHAT_BYTES: u64 = 32 * 1024 * 1024;
/// Space reserved inside `MAX_CHAT_BYTES` for small append-only `omit` entries so privacy choices can still be
/// written even after regular messages hit the chat cap, without ever exceeding 32 MiB on disk.
pub const OMIT_HEADROOM_BYTES: u64 = 64 * 1024;
/// Lock file inside `~/.manut/chats` used with `File::lock` / `File::lock_shared` to serialize concurrent windows.
const LOCK_FILE: &str = ".lock";
/// Maximum number of local chat files allowed in `~/.manut/chats`, matching the API's 500-chat limit (item 383c1).
pub const MAX_CHATS: usize = 500;
/// Default number of entries returned for one page of a chat.
pub const DEFAULT_PAGE: usize = 50;
/// Maximum number of entries returned in one read call.
pub const MAX_PAGE: usize = 200;
/// Maximum size of a single sealed JSONL line in bytes.
pub const MAX_LINE_BYTES: usize = 512 * 1024;
/// Chunk size for reverse-scanning from EOF so long chats open their newest page without reading earlier lines.
const TAIL_CHUNK_BYTES: usize = 64 * 1024;
/// Maximum bytes read from the front of a file when building a chat summary in `list`.
const HEAD_SCAN_BYTES: usize = 64 * 1024;
/// AES-256 key length in bytes.
const KEY_BYTES: usize = 32;
/// AES-256-GCM nonce length in bytes.
const NONCE_BYTES: usize = 12;
/// AES-256-GCM authentication tag length in bytes.
const TAG_BYTES: usize = 16;
/// Maximum allowed length of a chat id (used as a filename).
pub const MAX_CHAT_ID_LEN: usize = 64;
/// Maximum allowed length of an entry id.
pub const MAX_ENTRY_ID_LEN: usize = 128;

const PLACES: [&str; 4] = ["computer", "web", "phone", "cloud"];
const ROADS: [&str; 4] = ["own_key", "manut", "coding_agent", "this_computer"];
const ENDED: [&str; 3] = ["whole", "cut", "failed"];

/// Coordinates in-process readers and writers; paired with an OS file lock on `~/.manut/chats/.lock` across windows.
static LOG_LOCK: RwLock<()> = RwLock::new(());

/// Availability of local sealed chat storage on this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageStatus {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Ready,
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Unavailable,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Locked,
}

/// Key provider abstraction so tests exercise every encryption, crash, tamper, canary, delete, and speed path
/// without touching the owner's macOS login keychain.
pub trait KeyStore: Sync {
    fn status(&self) -> StorageStatus;
    /// Cheap platform-support check with no keychain I/O (false on platforms without a keychain yet).
    fn supported(&self) -> bool {
        true
    }
    fn get(&self, make: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, String>;
    fn clear(&self) -> Result<(), String>;
}

/// Production key store backed by the macOS login keychain (or `unavailable` on platforms without keychain support).
pub struct KeychainStore;

impl KeyStore for KeychainStore {
    fn supported(&self) -> bool {
        cfg!(target_os = "macos")
    }

    fn status(&self) -> StorageStatus {
        #[cfg(target_os = "macos")]
        {
            match crate::api_link::mac::default_keychain().and_then(|kc| mac::probe(&kc).map_err(String::from)) {
                Ok(()) => StorageStatus::Ready,
                Err(_) => StorageStatus::Locked,
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            StorageStatus::Unavailable
        }
    }

    fn get(&self, make: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, String> {
        #[cfg(target_os = "macos")]
        {
            let kc = crate::api_link::mac::default_keychain()?;
            mac::get(&kc, make).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = make;
            Err("unavailable".into())
        }
    }

    fn clear(&self) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            let kc = crate::api_link::mac::default_keychain()?;
            mac::clear(&kc).map_err(String::from)
        }
        #[cfg(not(target_os = "macos"))]
        {
            Ok(())
        }
    }
}

/// Decodes 64 lowercase hex characters into a 32-byte key wrapped in `Zeroizing`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn decode_hex_key(text: &str) -> Option<Zeroizing<[u8; KEY_BYTES]>> {
    if text.len() != KEY_BYTES * 2 || !text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    let mut out = Zeroizing::new([0u8; KEY_BYTES]);
    let raw = text.as_bytes();
    for i in 0..KEY_BYTES {
        let hi = hex_nibble(raw[i * 2])?;
        let lo = hex_nibble(raw[i * 2 + 1])?;
        out[i] = (hi << 4) | lo;
    }
    Some(out)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        _ => None,
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn encode_hex_key(bytes: &[u8; KEY_BYTES]) -> Zeroizing<String> {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = Zeroizing::new(String::with_capacity(KEY_BYTES * 2));
    for b in bytes {
        out.push(DIGITS[usize::from(b >> 4)] as char);
        out.push(DIGITS[usize::from(b & 0x0f)] as char);
    }
    out
}

#[cfg(target_os = "macos")]
pub mod mac {
    use super::{decode_hex_key, encode_hex_key, ACCOUNT, KEY_BYTES};
    use crate::api_link::mac::{clear_item, read_item, write_item};
    use ring::rand::{SecureRandom, SystemRandom};
    use security_framework::os::macos::keychain::SecKeychain;
    use std::sync::Mutex;
    use zeroize::Zeroizing;

    static KEY_LOCK: Mutex<()> = Mutex::new(());

    /// Checks whether the login keychain can be read without creating any item.
    pub fn probe(keychain: &SecKeychain) -> Result<(), &'static str> {
        let _lock = KEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let _ = read_item(keychain, ACCOUNT)?;
        Ok(())
    }

    pub fn get(keychain: &SecKeychain, make: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, &'static str> {
        let _lock = KEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(held) = read_item(keychain, ACCOUNT)? {
            if let Some(decoded) = decode_hex_key(&held) {
                return Ok(Some(decoded));
            }
        }
        if !make {
            return Ok(None);
        }
        let mut bytes = Zeroizing::new([0u8; KEY_BYTES]);
        SystemRandom::new().fill(&mut bytes[..]).map_err(|_| "random")?;
        let encoded = encode_hex_key(&bytes);
        write_item(keychain, ACCOUNT, &encoded)?;
        Ok(Some(bytes))
    }

    pub fn clear(keychain: &SecKeychain) -> Result<(), &'static str> {
        let _lock = KEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        clear_item(keychain, ACCOUNT)
    }
}

/// `<home>/.manut/chats`.
pub fn root(home: &Path) -> PathBuf {
    home.join(".manut").join("chats")
}

/// A chat id safe to use as a filename inside `~/.manut/chats`: 1..=64 lowercase ASCII letters, digits, dots,
/// underscores, or hyphens, never starting with a dot and never containing `..`. Uppercase ASCII is rejected so
/// case-insensitive filesystems (default macOS APFS) cannot alias `MAIN-BUDDY.jsonl` to `main-buddy.jsonl` or alias
/// two local chat ids modulo case.
pub fn valid_chat_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_CHAT_ID_LEN
        && !id.starts_with('.')
        && !id.contains("..")
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.'))
}

pub fn valid_entry_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_ENTRY_ID_LEN && !id.chars().any(|c| c.is_control())
}

fn file_of(home: &Path, chat: &str) -> Result<PathBuf, String> {
    if !valid_chat_id(chat) {
        return Err("invalid_chat_id".into());
    }
    Ok(root(home).join(format!("{chat}.jsonl")))
}

/// Refuses symlinks anywhere along `~/.manut`, `~/.manut/chats`, or the target file.
fn no_links(home: &Path, file: Option<&Path>) -> Result<(), String> {
    if home.join(".manut").is_symlink() || root(home).is_symlink() {
        return Err("symlink_refused".into());
    }
    if let Some(f) = file {
        if f.is_symlink() {
            return Err("symlink_refused".into());
        }
    }
    Ok(())
}

/// Ensures `~/.manut/chats` exists with mode 0700 (including when the folder already exists).
fn ensure_dir(home: &Path) -> Result<(), String> {
    no_links(home, None)?;
    let dir = root(home);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    no_links(home, None)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Acquires an OS-level lock on `<home>/.manut/chats/.lock` so two app windows cannot interleave appends or read
/// partially written lines. When `create` is false and the folder does not exist yet, returns `Ok(None)` without
/// creating any directory or file.
fn lock_dir(home: &Path, exclusive: bool, create: bool) -> Result<Option<File>, String> {
    if create {
        ensure_dir(home)?;
    } else {
        no_links(home, None)?;
        if !root(home).is_dir() {
            return Ok(None);
        }
    }
    let lock_path = root(home).join(LOCK_FILE);
    no_links(home, Some(&lock_path))?;
    if exclusive {
        let mut opts = OpenOptions::new();
        opts.create(true).read(true).write(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let f = opts.open(&lock_path).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&lock_path, fs::Permissions::from_mode(0o600));
        }
        f.lock().map_err(|e| e.to_string())?;
        return Ok(Some(f));
    }
    let file = match File::open(&lock_path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let mut opts = OpenOptions::new();
            opts.create(true).read(true).write(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
            match opts.open(&lock_path) {
                Ok(f) => f,
                Err(_) => return Ok(None),
            }
        }
        Err(e) => return Err(e.to_string()),
    };
    file.lock_shared().map_err(|e| e.to_string())?;
    Ok(Some(file))
}

/// Input to append one `HistoryEntryV1` to a chat log.
#[derive(Debug, Clone, Deserialize)]
pub struct AppendInput {
    pub chat: String,
    pub id: String,
    pub at: u64,
    pub place: String,
    pub by: Value,
    pub what: Value,
    #[serde(default)]
    pub model: Option<Value>,
}

/// Result of reading one page of a chat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ReadResult {
    Ok {
        entries: Vec<Value>,
        older: Option<u64>,
        total: u64,
    },
    Unreadable {
        reason: String,
    },
    Unavailable,
    Locked,
}

/// Summary of one chat file in `~/.manut/chats` for sidebar listing.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChatSummary {
    pub chat: String,
    pub started_at: u64,
    pub updated_at: u64,
    pub message_count: u64,
    pub preview: String,
    pub unreadable: bool,
    pub cut_short: bool,
}

/// Result of listing local chats.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ListResult {
    Ok { chats: Vec<ChatSummary> },
    Unavailable,
    Locked,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SealedEnvelope {
    v: u32,
    seq: u64,
    n: String,
    c: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum OpenErr {
    UnsupportedVersion,
    Corrupt,
}

impl OpenErr {
    fn reason(&self) -> &'static str {
        match self {
            OpenErr::UnsupportedVersion => "unsupported_version",
            OpenErr::Corrupt => "corrupt",
        }
    }
}

/// Builds the length-prefixed AES-GCM AAD binding version, chat id, and sequence number.
fn aad_bytes(version: u32, chat: &str, seq: u64) -> Vec<u8> {
    let mut buf = Vec::with_capacity(16 + 4 + 4 + chat.len() + 8);
    buf.extend_from_slice(b"manut-chat-log-v");
    buf.extend_from_slice(&version.to_be_bytes());
    buf.extend_from_slice(&(chat.len() as u32).to_be_bytes());
    buf.extend_from_slice(chat.as_bytes());
    buf.extend_from_slice(&seq.to_be_bytes());
    buf
}

fn seal_line(key: &[u8; KEY_BYTES], chat: &str, seq: u64, plaintext: &[u8]) -> Result<String, String> {
    let mut nonce_bytes = [0u8; NONCE_BYTES];
    SystemRandom::new().fill(&mut nonce_bytes).map_err(|_| "random")?;
    let unbound = UnboundKey::new(&AES_256_GCM, key).map_err(|_| "crypto")?;
    let aead_key = LessSafeKey::new(unbound);
    let aad = aad_bytes(VERSION, chat, seq);
    let mut buf = Vec::with_capacity(plaintext.len() + TAG_BYTES);
    buf.extend_from_slice(plaintext);
    aead_key
        .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce_bytes), Aad::from(&aad), &mut buf)
        .map_err(|_| "crypto")?;
    let env = SealedEnvelope {
        v: VERSION,
        seq,
        n: BASE64URL_NOPAD.encode(&nonce_bytes),
        c: BASE64URL_NOPAD.encode(&buf),
    };
    serde_json::to_string(&env).map_err(|_| "encode".to_string())
}

fn open_line(key: &[u8; KEY_BYTES], chat: &str, raw_line: &str) -> Result<(u64, Value), OpenErr> {
    if raw_line.is_empty() || raw_line.len() > MAX_LINE_BYTES {
        return Err(OpenErr::Corrupt);
    }
    let val: Value = serde_json::from_str(raw_line).map_err(|_| OpenErr::Corrupt)?;
    let obj = val.as_object().ok_or(OpenErr::Corrupt)?;
    if obj.len() != 4 {
        return Err(OpenErr::Corrupt);
    }
    let v = obj.get("v").and_then(Value::as_u64).ok_or(OpenErr::Corrupt)?;
    if v != u64::from(VERSION) {
        return Err(OpenErr::UnsupportedVersion);
    }
    let seq = obj.get("seq").and_then(Value::as_u64).ok_or(OpenErr::Corrupt)?;
    if seq < 1 {
        return Err(OpenErr::Corrupt);
    }
    let n_str = obj.get("n").and_then(Value::as_str).ok_or(OpenErr::Corrupt)?;
    let c_str = obj.get("c").and_then(Value::as_str).ok_or(OpenErr::Corrupt)?;
    let nonce_vec = BASE64URL_NOPAD.decode(n_str.as_bytes()).map_err(|_| OpenErr::Corrupt)?;
    let nonce_arr: [u8; NONCE_BYTES] = nonce_vec.try_into().map_err(|_| OpenErr::Corrupt)?;
    let mut cipher = BASE64URL_NOPAD.decode(c_str.as_bytes()).map_err(|_| OpenErr::Corrupt)?;
    if cipher.len() < TAG_BYTES {
        return Err(OpenErr::Corrupt);
    }
    let unbound = UnboundKey::new(&AES_256_GCM, key).map_err(|_| OpenErr::Corrupt)?;
    let aead_key = LessSafeKey::new(unbound);
    let aad = aad_bytes(VERSION, chat, seq);
    let plain = aead_key
        .open_in_place(Nonce::assume_unique_for_key(nonce_arr), Aad::from(&aad), &mut cipher)
        .map_err(|_| OpenErr::Corrupt)?;
    let entry: Value = serde_json::from_slice(plain).map_err(|_| OpenErr::Corrupt)?;
    let entry_obj = entry.as_object().ok_or(OpenErr::Corrupt)?;
    if entry_obj.get("v").and_then(Value::as_u64) != Some(u64::from(VERSION)) {
        return Err(OpenErr::UnsupportedVersion);
    }
    if entry_obj.get("chat").and_then(Value::as_str) != Some(chat) {
        return Err(OpenErr::Corrupt);
    }
    if entry_obj.get("seq").and_then(Value::as_u64) != Some(seq) {
        return Err(OpenErr::Corrupt);
    }
    Ok((seq, entry))
}

/// Validates and masks every secret-bearing string inside `what` before sealing.
fn mask_what(what: Value) -> Result<Value, String> {
    let obj = what.as_object().ok_or_else(|| "invalid_what".to_string())?;
    let kind = obj.get("type").and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or_else(|| "invalid_what".to_string())?;
    if kind == "message" {
        let text = obj.get("text").and_then(Value::as_str).ok_or_else(|| "invalid_what".to_string())?;
        let mut out = Map::new();
        out.insert("type".into(), Value::String("message".into()));
        out.insert("text".into(), Value::String(mask_secrets(text)));
        if let Some(ended) = obj.get("ended") {
            let e = ended.as_str().filter(|s| ENDED.contains(s)).ok_or_else(|| "invalid_what".to_string())?;
            out.insert("ended".into(), Value::String(e.into()));
        }
        return Ok(Value::Object(out));
    }
    if kind == "omit" {
        let Some(arr) = obj.get("ids").and_then(Value::as_array) else {
            return Err("invalid_what".into());
        };
        if arr.is_empty() || arr.len() > 64 {
            return Err("invalid_what".into());
        }
        let mut clean_ids = Vec::with_capacity(arr.len());
        for item in arr {
            let Some(id) = item.as_str() else {
                return Err("invalid_what".into());
            };
            if !valid_entry_id(id) {
                return Err("invalid_what".into());
            }
            clean_ids.push(Value::String(id.to_string()));
        }
        let mut out = Map::new();
        out.insert("type".into(), Value::String("omit".into()));
        out.insert("ids".into(), Value::Array(clean_ids));
        return Ok(Value::Object(out));
    }
    Ok(mask_value_preserving_type(what, true))
}

fn mask_value_preserving_type(val: Value, root_what: bool) -> Value {
    match val {
        Value::String(s) => Value::String(mask_secrets(&s)),
        Value::Array(arr) => Value::Array(arr.into_iter().map(|x| mask_value_preserving_type(x, false)).collect()),
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                if root_what && k == "type" {
                    out.insert(k, v);
                } else {
                    out.insert(k, mask_value_preserving_type(v, false));
                }
            }
            Value::Object(out)
        }
        other => other,
    }
}

fn validate_by(by: &Value) -> Result<Value, String> {
    let obj = by.as_object().ok_or_else(|| "invalid_by".to_string())?;
    let kind = obj.get("kind").and_then(Value::as_str).ok_or_else(|| "invalid_by".to_string())?;
    match kind {
        "owner" => Ok(json!({ "kind": "owner" })),
        "helper" | "member" => {
            let id = obj.get("id").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 64).ok_or_else(|| "invalid_by".to_string())?;
            Ok(json!({ "kind": kind, "id": id }))
        }
        _ => Err("invalid_by".into()),
    }
}

fn validate_model(model: Option<Value>, by_kind: &str) -> Result<Option<Value>, String> {
    let Some(m) = model else { return Ok(None) };
    if by_kind != "member" {
        return Ok(None);
    }
    let obj = m.as_object().ok_or_else(|| "invalid_model".to_string())?;
    let road = obj.get("road").and_then(Value::as_str).filter(|s| ROADS.contains(s)).ok_or_else(|| "invalid_model".to_string())?;
    let maker = obj.get("maker").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 64).ok_or_else(|| "invalid_model".to_string())?;
    let name = obj.get("name").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 128).ok_or_else(|| "invalid_model".to_string())?;
    Ok(Some(json!({ "road": road, "maker": maker, "name": name })))
}

/// Classifies any trailing bytes after the final `\n` in a file.
/// Returns the byte offset of the end of valid complete lines (`valid_end`), plus an optional valid last line that
/// ended right after `}` before `\n` (a crash between `}` and `\n`), and whether a torn unacknowledged tail exists.
fn classify_tail(file: &mut File, chat: &str, key: &[u8; KEY_BYTES]) -> Result<(u64, Option<(u64, Value)>, bool), OpenErr> {
    let file_len = file.metadata().map_err(|_| OpenErr::Corrupt)?.len();
    if file_len == 0 {
        return Ok((0, None, false));
    }
    if file_len > MAX_CHAT_BYTES {
        return Err(OpenErr::Corrupt);
    }
    file.seek(SeekFrom::Start(file_len - 1)).map_err(|_| OpenErr::Corrupt)?;
    let mut last_byte = [0u8; 1];
    file.read_exact(&mut last_byte).map_err(|_| OpenErr::Corrupt)?;
    if last_byte[0] == b'\n' {
        return Ok((file_len, None, false));
    }

    // File does not end with `\n`. Read back to the previous `\n` (bounded by MAX_LINE_BYTES).
    let scan_len = usize::try_from(file_len).unwrap_or(MAX_LINE_BYTES).min(MAX_LINE_BYTES);
    let start = file_len - scan_len as u64;
    file.seek(SeekFrom::Start(start)).map_err(|_| OpenErr::Corrupt)?;
    let mut buf = vec![0u8; scan_len];
    file.read_exact(&mut buf).map_err(|_| OpenErr::Corrupt)?;

    let (valid_end, tail) = match buf.iter().rposition(|&b| b == b'\n') {
        Some(pos) => (start + pos as u64 + 1, &buf[pos + 1..]),
        None if start == 0 => (0, &buf[..]),
        None => return Err(OpenErr::Corrupt),
    };

    // If `}` appears anywhere before the very last byte, the trailing `\n` itself was altered or garbage followed `}`.
    if let Some(brace) = tail.iter().position(|&b| b == b'}') {
        if brace + 1 != tail.len() {
            return Err(OpenErr::Corrupt);
        }
        // Crash right between `}` and `\n`: only accept if it authenticates cleanly under AES-GCM.
        let line_str = std::str::from_utf8(tail).map_err(|_| OpenErr::Corrupt)?;
        let decoded = open_line(key, chat, line_str)?;
        return Ok((valid_end, Some(decoded), false));
    }

    // Incomplete torn write (no `}` and no `\n`): never acknowledged, safe to ignore on read and truncate on next write.
    Ok((valid_end, None, true))
}

/// Scans backwards from `end_offset` (which sits right after a `\n`, or 0) collecting up to `want` complete lines
/// strictly before `before_seq` (if given), verifying contiguous descending sequence numbers and AES-GCM tags.
/// Returns `(entries_oldest_first, newest_seq_seen, reached_start)`.
fn scan_backwards(
    file: &mut File,
    chat: &str,
    key: &[u8; KEY_BYTES],
    end_offset: u64,
    trailing_complete: Option<(u64, Value)>,
    before_seq: Option<u64>,
    want: usize,
) -> Result<(Vec<(u64, Value)>, u64, bool), OpenErr> {
    let mut collected: Vec<(u64, Value)> = Vec::with_capacity(want.min(MAX_PAGE));
    let mut expected_next_lower: Option<u64> = None;
    let mut newest_seq: u64 = 0;

    let mut process_line = |seq: u64, entry: Value| -> Result<bool, OpenErr> {
        if newest_seq == 0 {
            newest_seq = seq;
        }
        if let Some(exp) = expected_next_lower {
            if seq != exp {
                return Err(OpenErr::Corrupt);
            }
        }
        expected_next_lower = Some(seq.saturating_sub(1));
        let take = before_seq.is_none_or(|b| seq < b);
        if take && collected.len() < want {
            collected.push((seq, entry));
        }
        Ok(collected.len() >= want && before_seq.is_none_or(|b| seq < b))
    };

    if let Some((seq, entry)) = trailing_complete {
        let done = process_line(seq, entry)?;
        if done && end_offset == 0 {
            if seq != 1 {
                return Err(OpenErr::Corrupt);
            }
            collected.reverse();
            return Ok((collected, newest_seq, true));
        }
    }

    let mut pos = end_offset;
    let mut carry: Vec<u8> = Vec::new();
    let mut reached_start = pos == 0;

    'outer: while pos > 0 {
        let chunk_len = usize::try_from(pos).unwrap_or(TAIL_CHUNK_BYTES).min(TAIL_CHUNK_BYTES);
        pos -= chunk_len as u64;
        file.seek(SeekFrom::Start(pos)).map_err(|_| OpenErr::Corrupt)?;
        let mut chunk = vec![0u8; chunk_len];
        file.read_exact(&mut chunk).map_err(|_| OpenErr::Corrupt)?;

        // Combine chunk with carry from the right (next higher offset).
        chunk.extend_from_slice(&carry);
        carry.clear();

        // Walk complete lines from the right end of `chunk`.
        let mut end = chunk.len();
        // Only the very first chunk ending at `end_offset` has the file's trailing `\n` to strip;
        // stripping on earlier chunks would silently swallow a stray empty line at a 64 KiB boundary.
        let first_chunk = pos + chunk_len as u64 == end_offset;
        if first_chunk && end > 0 && chunk[end - 1] == b'\n' {
            end -= 1;
        }
        loop {
            let line_start = match chunk[..end].iter().rposition(|&b| b == b'\n') {
                Some(nl) => nl + 1,
                None => {
                    if pos == 0 {
                        0
                    } else {
                        // Incomplete prefix spanning an earlier chunk.
                        if end > MAX_LINE_BYTES {
                            return Err(OpenErr::Corrupt);
                        }
                        carry = chunk[..end].to_vec();
                        break;
                    }
                }
            };
            let line_bytes = &chunk[line_start..end];
            if line_bytes.is_empty() {
                return Err(OpenErr::Corrupt);
            }
            let line_str = std::str::from_utf8(line_bytes).map_err(|_| OpenErr::Corrupt)?;
            let (seq, entry) = open_line(key, chat, line_str)?;
            let done = process_line(seq, entry)?;

            if line_start == 0 {
                if pos == 0 {
                    reached_start = true;
                    if seq != 1 {
                        return Err(OpenErr::Corrupt);
                    }
                }
                break;
            }
            if done {
                break 'outer;
            }
            end = line_start - 1;
        }
    }

    if reached_start {
        if let Some(exp) = expected_next_lower {
            if exp != 0 {
                return Err(OpenErr::Corrupt);
            }
        }
    }

    collected.reverse();
    Ok((collected, newest_seq, reached_start))
}

/// Reads the very first complete line of a chat file and authenticates it as `seq == 1`.
fn read_first_line(file: &mut File, chat: &str, key: &[u8; KEY_BYTES]) -> Result<Option<(u64, Value)>, OpenErr> {
    file.seek(SeekFrom::Start(0)).map_err(|_| OpenErr::Corrupt)?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = file.read(&mut chunk).map_err(|_| OpenErr::Corrupt)?;
        if n == 0 {
            break;
        }
        if let Some(nl) = chunk[..n].iter().position(|&b| b == b'\n') {
            buf.extend_from_slice(&chunk[..nl]);
            let line_str = std::str::from_utf8(&buf).map_err(|_| OpenErr::Corrupt)?;
            let (seq, entry) = open_line(key, chat, line_str)?;
            if seq != 1 {
                return Err(OpenErr::Corrupt);
            }
            return Ok(Some((seq, entry)));
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.len() > HEAD_SCAN_BYTES.max(MAX_LINE_BYTES) {
            return Err(OpenErr::Corrupt);
        }
    }
    if buf.is_empty() {
        return Ok(None);
    }
    // Single line with no `\n`: check if complete `}` or torn unacknowledged write.
    if let Some(brace) = buf.iter().position(|&b| b == b'}') {
        if brace + 1 != buf.len() {
            return Err(OpenErr::Corrupt);
        }
        let line_str = std::str::from_utf8(&buf).map_err(|_| OpenErr::Corrupt)?;
        let (seq, entry) = open_line(key, chat, line_str)?;
        if seq != 1 {
            return Err(OpenErr::Corrupt);
        }
        return Ok(Some((seq, entry)));
    }
    Ok(None)
}

/// Checks whether local chat storage is available on this computer.
pub fn status(keys: &dyn KeyStore) -> StorageStatus {
    keys.status()
}

/// Appends one `HistoryEntryV1` to `~/.manut/chats/<chat>.jsonl`, masking secrets before sealing,
/// enforcing the 32 MiB cap (refusing `chat_full`, never trimming), and deduplicating by `id`.
pub fn append(home: &Path, keys: &dyn KeyStore, input: AppendInput) -> Result<Value, String> {
    if !valid_chat_id(&input.chat) {
        return Err("invalid_chat_id".into());
    }
    if !valid_entry_id(&input.id) {
        return Err("invalid_entry_id".into());
    }
    if !PLACES.contains(&input.place.as_str()) {
        return Err("invalid_place".into());
    }
    let by = validate_by(&input.by)?;
    let by_kind = by.get("kind").and_then(Value::as_str).unwrap_or("");
    let what = mask_what(input.what)?;
    let is_omit = what.get("type").and_then(Value::as_str) == Some("omit");
    let model = validate_model(input.model, by_kind)?;

    if !keys.supported() {
        return Err("unavailable".into());
    }
    let file_path = file_of(home, &input.chat)?;

    let _guard = LOG_LOCK.write().unwrap_or_else(|e| e.into_inner());
    let _file_lock = lock_dir(home, true, true)?;
    no_links(home, Some(&file_path))?;
    // Read or create the sealing key strictly inside both locks so a concurrent `delete_all` can never clear the
    // key after `append` read it and leave a file sealed with a deleted key.
    let key = keys.get(true)?.ok_or_else(|| "keychain".to_string())?;

    let existed_len = fs::symlink_metadata(&file_path).ok().map(|m| m.len());
    let existed = existed_len.is_some();
    let existed_nonempty = existed_len.is_some_and(|n| n > 0);
    if !existed_nonempty {
        // Count existing non-empty chat files against MAX_CHATS before creating a new one (0-byte orphans do not count).
        let count = fs::read_dir(root(home))
            .map_err(|e| e.to_string())?
            .flatten()
            .filter(|e| {
                e.file_name().to_string_lossy().ends_with(".jsonl")
                    && e.metadata().is_ok_and(|m| m.is_file() && m.len() > 0)
            })
            .count();
        if count >= MAX_CHATS {
            return Err("chats_full".into());
        }
    }

    let (valid_end, last_seq, existing_dup, needs_newline, needs_truncate) = if existed_nonempty {
        let mut reader = File::open(&file_path).map_err(|e| e.to_string())?;
        let (v_end, trailing, has_torn) = classify_tail(&mut reader, &input.chat, &key).map_err(|e| e.reason().to_string())?;
        let needs_nl = trailing.is_some();
        let (tail_entries, newest_seq, _) =
            scan_backwards(&mut reader, &input.chat, &key, v_end, trailing, None, DEFAULT_PAGE).map_err(|e| e.reason().to_string())?;
        let dup = tail_entries
            .into_iter()
            .map(|(_, v)| v)
            .find(|v| v.get("id").and_then(Value::as_str) == Some(input.id.as_str()));
        let effective_len = if needs_nl {
            reader.metadata().map_err(|e| e.to_string())?.len()
        } else {
            v_end
        };
        (effective_len, newest_seq, dup, needs_nl, has_torn)
    } else {
        (0, 0, None, false, false)
    };

    if let Some(existing) = existing_dup {
        return Ok(existing);
    }

    let seq = last_seq.checked_add(1).ok_or_else(|| "chat_full".to_string())?;
    let mut entry_map = Map::new();
    entry_map.insert("v".into(), json!(VERSION));
    entry_map.insert("id".into(), Value::String(input.id));
    entry_map.insert("chat".into(), Value::String(input.chat.clone()));
    entry_map.insert("seq".into(), json!(seq));
    entry_map.insert("at".into(), json!(input.at));
    entry_map.insert("place".into(), Value::String(input.place));
    entry_map.insert("by".into(), by);
    entry_map.insert("what".into(), what);
    if let Some(m) = model {
        entry_map.insert("model".into(), m);
    }
    let entry_val = Value::Object(entry_map);
    let plain = serde_json::to_vec(&entry_val).map_err(|_| "encode".to_string())?;
    let sealed = seal_line(&key, &input.chat, seq, &plain)?;
    if sealed.len() > MAX_LINE_BYTES {
        return Err("entry_too_large".into());
    }

    let extra_nl: u64 = if needs_newline { 1 } else { 0 };
    let new_len = valid_end
        .checked_add(extra_nl)
        .and_then(|n| n.checked_add(sealed.len() as u64 + 1))
        .ok_or_else(|| "chat_full".to_string())?;
    let size_cap = if is_omit { MAX_CHAT_BYTES } else { MAX_CHAT_BYTES - OMIT_HEADROOM_BYTES };
    if new_len > size_cap {
        return Err("chat_full".into());
    }

    // If a prior crash left an unacknowledged partial line without `}`, truncate strictly to `valid_end` before appending.
    if needs_truncate {
        let trunc = OpenOptions::new().write(true).open(&file_path).map_err(|e| e.to_string())?;
        trunc.set_len(valid_end).map_err(|e| e.to_string())?;
        trunc.sync_all().map_err(|e| e.to_string())?;
    }

    let mut opts = OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let mut f = opts.open(&file_path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    if !existed {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&file_path, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    }

    let mut line_buf = Vec::with_capacity(sealed.len() + 2);
    if needs_newline {
        line_buf.push(b'\n');
    }
    line_buf.extend_from_slice(sealed.as_bytes());
    line_buf.push(b'\n');
    if let Err(e) = f.write_all(&line_buf).and_then(|()| f.sync_all()) {
        drop(f);
        if !existed_nonempty {
            let _ = fs::remove_file(&file_path);
        } else if let Ok(trunc) = OpenOptions::new().write(true).open(&file_path) {
            let _ = trunc.set_len(valid_end);
            let _ = trunc.sync_all();
        }
        return Err(e.to_string());
    }

    Ok(entry_val)
}

/// Reads one page of `chat`, oldest first. When `before_seq` is `None`, reads the newest `limit` entries.
pub fn read_page(home: &Path, keys: &dyn KeyStore, chat: &str, before_seq: Option<u64>, limit: Option<usize>) -> Result<ReadResult, String> {
    if !valid_chat_id(chat) {
        return Err("invalid_chat_id".into());
    }
    if !keys.supported() {
        return Ok(ReadResult::Unavailable);
    }
    let file_path = file_of(home, chat)?;
    let _guard = LOG_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let _file_lock = lock_dir(home, false, false)?;
    no_links(home, Some(&file_path))?;

    let Ok(meta) = fs::symlink_metadata(&file_path) else {
        return Ok(ReadResult::Ok { entries: vec![], older: None, total: 0 });
    };
    if !meta.is_file() {
        return Ok(ReadResult::Unreadable { reason: "not_a_file".into() });
    }
    if meta.len() == 0 {
        return Ok(ReadResult::Ok { entries: vec![], older: None, total: 0 });
    }

    let key = match keys.get(false) {
        Ok(Some(k)) => k,
        Ok(None) => return Ok(ReadResult::Unreadable { reason: "missing_key".into() }),
        Err(e) if e == "unavailable" => return Ok(ReadResult::Unavailable),
        Err(_) => return Ok(ReadResult::Locked),
    };

    let want = limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    let mut file = File::open(&file_path).map_err(|e| e.to_string())?;
    let (valid_end, trailing, _) = match classify_tail(&mut file, chat, &key) {
        Ok(t) => t,
        Err(e) => return Ok(ReadResult::Unreadable { reason: e.reason().into() }),
    };

    let (pairs, newest_seq, _) = match scan_backwards(&mut file, chat, &key, valid_end, trailing, before_seq, want) {
        Ok(r) => r,
        Err(e) => return Ok(ReadResult::Unreadable { reason: e.reason().into() }),
    };

    let older = pairs.first().and_then(|(seq, _)| if *seq > 1 { Some(*seq) } else { None });
    let entries = pairs.into_iter().map(|(_, v)| v).collect();
    Ok(ReadResult::Ok { entries, older, total: newest_seq })
}

/// Lists all saved chats in `~/.manut/chats`, reading only the first and last line of each file.
pub fn list_chats(home: &Path, keys: &dyn KeyStore) -> Result<ListResult, String> {
    if !keys.supported() {
        return Ok(ListResult::Unavailable);
    }
    let _guard = LOG_LOCK.read().unwrap_or_else(|e| e.into_inner());
    let _file_lock = lock_dir(home, false, false)?;
    no_links(home, None)?;
    let dir = root(home);
    if !dir.is_dir() {
        return Ok(ListResult::Ok { chats: vec![] });
    }
    let key_opt = match keys.get(false) {
        Ok(k) => k,
        Err(e) if e == "unavailable" => return Ok(ListResult::Unavailable),
        Err(_) => return Ok(ListResult::Locked),
    };

    let mut out = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        if out.len() >= MAX_CHATS {
            break;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(chat_id) = name.strip_suffix(".jsonl") else { continue };
        if !valid_chat_id(chat_id) {
            continue;
        }
        let path = entry.path();
        if path.is_symlink() {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&path) else { continue };
        if !meta.is_file() || meta.len() == 0 {
            continue;
        }
        let Some(ref key) = key_opt else {
            out.push(ChatSummary {
                chat: chat_id.to_string(),
                started_at: 0,
                updated_at: 0,
                message_count: 0,
                preview: String::new(),
                unreadable: true,
                cut_short: false,
            });
            continue;
        };
        let summary = summarize_file(&path, chat_id, key);
        out.push(summary);
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.chat.cmp(&b.chat)));
    Ok(ListResult::Ok { chats: out })
}

fn summarize_file(path: &Path, chat_id: &str, key: &[u8; KEY_BYTES]) -> ChatSummary {
    let unreadable = || ChatSummary {
        chat: chat_id.to_string(),
        started_at: 0,
        updated_at: 0,
        message_count: 0,
        preview: String::new(),
        unreadable: true,
        cut_short: false,
    };
    let Ok(mut file) = File::open(path) else { return unreadable() };
    let Ok(first) = read_first_line(&mut file, chat_id, key) else { return unreadable() };
    let Some((_, first_entry)) = first else {
        return ChatSummary {
            chat: chat_id.to_string(),
            started_at: 0,
            updated_at: 0,
            message_count: 0,
            preview: String::new(),
            unreadable: false,
            cut_short: false,
        };
    };
    let Ok((valid_end, trailing, _)) = classify_tail(&mut file, chat_id, key) else { return unreadable() };
    let Ok((last_pair, newest_seq, _)) = scan_backwards(&mut file, chat_id, key, valid_end, trailing, None, 1) else {
        return unreadable();
    };
    let Some((_, last_entry)) = last_pair.into_iter().next() else { return unreadable() };

    let started_at = first_entry.get("at").and_then(Value::as_u64).unwrap_or(0);
    let updated_at = last_entry.get("at").and_then(Value::as_u64).unwrap_or(started_at);
    let preview = first_entry
        .pointer("/what/text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(80)
        .collect::<String>();
    let last_type = last_entry.pointer("/what/type").and_then(Value::as_str);
    let last_by = last_entry.pointer("/by/kind").and_then(Value::as_str);
    let last_ended = last_entry.pointer("/what/ended").and_then(Value::as_str);
    let cut_short = last_type == Some("message") && (last_by == Some("owner") || last_ended == Some("cut"));

    ChatSummary {
        chat: chat_id.to_string(),
        started_at,
        updated_at,
        message_count: newest_seq,
        preview,
        unreadable: false,
        cut_short,
    }
}

/// Deletes one chat file (`~/.manut/chats/<chat>.jsonl`), leaving other chats and the keychain key intact.
/// Refuses any case variant of `main-buddy` so single-chat removal can never unlink the main Buddy chat log.
pub fn delete_chat(home: &Path, chat: &str) -> Result<(), String> {
    if chat.eq_ignore_ascii_case("main-buddy") {
        return Err("main_chat_protected".into());
    }
    let file_path = file_of(home, chat)?;
    let _guard = LOG_LOCK.write().unwrap_or_else(|e| e.into_inner());
    let _file_lock = lock_dir(home, true, false)?;
    no_links(home, Some(&file_path))?;
    match fs::remove_file(&file_path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Deletes the keychain key first (so a locked keychain fails cleanly before any file is lost), then deletes every
/// chat file in `~/.manut/chats`, removes the lock file, and removes the folder if empty.
/// Acquires `LOG_LOCK` and `.lock` before `keys.clear()` even when `~/.manut/chats` does not exist yet so the lock
/// hierarchy (`LOG_LOCK -> .lock -> KEY_LOCK`) is preserved across processes.
pub fn delete_all(home: &Path, keys: &dyn KeyStore) -> Result<(), String> {
    if !keys.supported() {
        return Ok(());
    }
    let _guard = LOG_LOCK.write().unwrap_or_else(|e| e.into_inner());
    let dir = root(home);
    let dir_existed = dir.is_dir();
    let file_lock = lock_dir(home, true, true)?;
    no_links(home, None)?;
    if let Err(err) = keys.clear() {
        if !dir_existed {
            drop(file_lock);
            let lock_path = dir.join(LOCK_FILE);
            if !lock_path.is_symlink() {
                let _ = fs::remove_file(&lock_path);
            }
            let _ = fs::remove_dir(&dir);
        }
        return Err(err);
    }
    if dir.is_dir() {
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".jsonl") {
                let p = entry.path();
                if p.is_symlink() {
                    return Err("symlink_refused".into());
                }
                match fs::remove_file(&p) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e.to_string()),
                }
            }
        }
        drop(file_lock);
        let lock_path = dir.join(LOCK_FILE);
        if !lock_path.is_symlink() {
            let _ = fs::remove_file(&lock_path);
        }
        let _ = fs::remove_dir(&dir);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::time::Instant;

    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_home(tag: &str) -> PathBuf {
        let n = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let h = std::env::temp_dir().join(format!("manut-chat-log-{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&h);
        fs::create_dir_all(&h).unwrap();
        h.canonicalize().unwrap()
    }

    struct MemKeys {
        key: Mutex<Option<Zeroizing<[u8; KEY_BYTES]>>>,
        status: StorageStatus,
    }

    impl MemKeys {
        fn new() -> Self {
            Self { key: Mutex::new(None), status: StorageStatus::Ready }
        }
        fn unavailable() -> Self {
            Self { key: Mutex::new(None), status: StorageStatus::Unavailable }
        }
        fn locked() -> Self {
            Self { key: Mutex::new(None), status: StorageStatus::Locked }
        }
        fn has_key(&self) -> bool {
            self.key.lock().unwrap().is_some()
        }
    }

    impl KeyStore for MemKeys {
        fn supported(&self) -> bool {
            self.status != StorageStatus::Unavailable
        }
        fn status(&self) -> StorageStatus {
            self.status
        }
        fn get(&self, make: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, String> {
            match self.status {
                StorageStatus::Unavailable => return Err("unavailable".into()),
                StorageStatus::Locked => return Err("keychain".into()),
                StorageStatus::Ready => {}
            }
            let mut guard = self.key.lock().unwrap();
            if let Some(ref k) = *guard {
                return Ok(Some(Zeroizing::new(**k)));
            }
            if !make {
                return Ok(None);
            }
            let mut bytes = Zeroizing::new([0u8; KEY_BYTES]);
            SystemRandom::new().fill(&mut bytes[..]).unwrap();
            *guard = Some(Zeroizing::new(*bytes));
            Ok(Some(bytes))
        }
        fn clear(&self) -> Result<(), String> {
            match self.status {
                StorageStatus::Unavailable => return Ok(()),
                StorageStatus::Locked => return Err("keychain".into()),
                StorageStatus::Ready => {}
            }
            *self.key.lock().unwrap() = None;
            Ok(())
        }
    }

    fn owner_input(chat: &str, id: &str, at: u64, text: &str) -> AppendInput {
        AppendInput {
            chat: chat.into(),
            id: id.into(),
            at,
            place: "computer".into(),
            by: json!({ "kind": "owner" }),
            what: json!({ "type": "message", "text": text }),
            model: None,
        }
    }

    fn member_input(chat: &str, id: &str, at: u64, text: &str, ended: &str) -> AppendInput {
        AppendInput {
            chat: chat.into(),
            id: id.into(),
            at,
            place: "computer".into(),
            by: json!({ "kind": "member", "id": "buddy" }),
            what: json!({ "type": "message", "text": text, "ended": ended }),
            model: Some(json!({ "road": "own_key", "maker": "openai", "name": "gpt-4.1-mini" })),
        }
    }

    #[test]
    fn seals_append_only_with_private_permissions_and_fresh_nonces() {
        let h = temp_home("seal");
        let keys = MemKeys::new();

        let e1 = append(&h, &keys, owner_input("main-buddy", "e-1", 1_735_257_600_000, "Hello")).unwrap();
        let e2 = append(&h, &keys, member_input("main-buddy", "e-2", 1_735_257_601_000, "Hello", "whole")).unwrap();
        assert_eq!(e1["seq"], 1);
        assert_eq!(e2["seq"], 2);

        let path = root(&h).join("main-buddy.jsonl");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(root(&h)).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }

        // Plaintext never appears on disk and identical messages get distinct nonces and ciphertexts.
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("Hello"));
        let lines: Vec<&str> = raw.lines().collect();
        assert_eq!(lines.len(), 2);
        let l1: SealedEnvelope = serde_json::from_str(lines[0]).unwrap();
        let l2: SealedEnvelope = serde_json::from_str(lines[1]).unwrap();
        assert_ne!(l1.n, l2.n);
        assert_ne!(l1.c, l2.c);

        let page = read_page(&h, &keys, "main-buddy", None, None).unwrap();
        assert_eq!(page, ReadResult::Ok { entries: vec![e1, e2], older: None, total: 2 });
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn canary_masks_and_seals_a_made_up_key_typed_into_chat() {
        let h = temp_home("canary");
        let keys = MemKeys::new();
        // Synthetic canary secret assembled at runtime to test masking without embedding a literal key shape in source.
        let canary = format!("{}-{}-canaryTestKey9876543210ABCDEFGHIJKLMNOPQRSTUVWXYZ1234", "sk", "proj");
        let kept = append(&h, &keys, owner_input("main-buddy", "e-canary", 1_735_257_600_000, &format!("my key is {canary}"))).unwrap();

        // 1. Even in decrypted form returned to the page, the secret was masked before keeping.
        let kept_text = kept.pointer("/what/text").and_then(Value::as_str).unwrap();
        assert!(!kept_text.contains(&canary), "decrypted entry must not hold canary");
        assert!(!kept_text.contains("canaryTestKey9876543210"), "partial canary must not remain");

        // 2. Scanning every byte under ~/.manut/chats finds nothing of the canary.
        for entry in fs::read_dir(root(&h)).unwrap().flatten() {
            let bytes = fs::read(entry.path()).unwrap();
            let text = String::from_utf8_lossy(&bytes);
            assert!(!text.contains(&canary), "raw file must not contain canary");
            assert!(!text.contains("canaryTestKey9876543210"), "raw file must not contain canary fragment");
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn tamper_changed_byte_moved_line_renamed_file_and_copied_folder_each_show_unreadable() {
        let h = temp_home("tamper");
        let keys = MemKeys::new();
        append(&h, &keys, owner_input("chat-a", "e-1", 1000, "First")).unwrap();
        append(&h, &keys, member_input("chat-a", "e-2", 2000, "Second", "whole")).unwrap();
        append(&h, &keys, owner_input("chat-a", "e-3", 3000, "Third")).unwrap();

        let path_a = root(&h).join("chat-a.jsonl");
        let orig = fs::read(&path_a).unwrap();
        let orig_lines: Vec<String> = String::from_utf8(orig.clone()).unwrap().lines().map(String::from).collect();

        // 1. Copied folder without key (different MemKeys with no key, or a different random key) opens nothing.
        let no_key = MemKeys::new();
        assert!(matches!(read_page(&h, &no_key, "chat-a", None, None).unwrap(), ReadResult::Unreadable { .. }));
        let wrong_key = MemKeys::new();
        let _ = wrong_key.get(true).unwrap();
        assert!(matches!(read_page(&h, &wrong_key, "chat-a", None, None).unwrap(), ReadResult::Unreadable { .. }));

        // 2. File renamed to another chat fails AAD check (chat id bound).
        let path_b = root(&h).join("chat-b.jsonl");
        fs::write(&path_b, &orig).unwrap();
        assert!(matches!(read_page(&h, &keys, "chat-b", None, None).unwrap(), ReadResult::Unreadable { .. }));
        let _ = fs::remove_file(&path_b);

        // 3. Moved / swapped lines fail sequence contiguity (and even rewriting seq fails AAD).
        let swapped = format!("{}\n{}\n{}\n", orig_lines[0], orig_lines[2], orig_lines[1]);
        fs::write(&path_a, &swapped).unwrap();
        assert!(matches!(read_page(&h, &keys, "chat-a", None, None).unwrap(), ReadResult::Unreadable { .. }));

        // Swap + rewrite envelope seq to match positions -> AES-GCM AAD catches it!
        let mut l2_env: SealedEnvelope = serde_json::from_str(&orig_lines[1]).unwrap();
        let mut l3_env: SealedEnvelope = serde_json::from_str(&orig_lines[2]).unwrap();
        l2_env.seq = 3;
        l3_env.seq = 2;
        let forged_swap = format!(
            "{}\n{}\n{}\n",
            orig_lines[0],
            serde_json::to_string(&l3_env).unwrap(),
            serde_json::to_string(&l2_env).unwrap(),
        );
        fs::write(&path_a, &forged_swap).unwrap();
        assert!(matches!(read_page(&h, &keys, "chat-a", None, None).unwrap(), ReadResult::Unreadable { .. }));

        // 4. Changed byte anywhere inside ciphertext, nonce, version, or trailing newline shows unreadable.
        fs::write(&path_a, &orig).unwrap();
        let mut flipped = orig.clone();
        let mid = flipped.len() / 2;
        flipped[mid] ^= 0x01;
        fs::write(&path_a, &flipped).unwrap();
        assert!(matches!(read_page(&h, &keys, "chat-a", None, None).unwrap(), ReadResult::Unreadable { .. }));

        // Flipped trailing newline byte.
        let mut flipped_nl = orig.clone();
        let last = flipped_nl.len() - 1;
        flipped_nl[last] = b'X';
        fs::write(&path_a, &flipped_nl).unwrap();
        assert!(matches!(read_page(&h, &keys, "chat-a", None, None).unwrap(), ReadResult::Unreadable { .. }));

        // Newer version in envelope is refused rather than guessed.
        let mut v2_env: SealedEnvelope = serde_json::from_str(&orig_lines[0]).unwrap();
        v2_env.v = 2;
        fs::write(&path_a, format!("{}\n", serde_json::to_string(&v2_env).unwrap())).unwrap();
        assert_eq!(
            read_page(&h, &keys, "chat-a", None, None).unwrap(),
            ReadResult::Unreadable { reason: "unsupported_version".into() }
        );

        // Listing also reports unreadable without crashing.
        let listed = list_chats(&h, &keys).unwrap();
        match listed {
            ListResult::Ok { chats } => {
                assert_eq!(chats.len(), 1);
                assert!(chats[0].unreadable);
            }
            other => panic!("unexpected list result: {other:?}"),
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn survives_100_random_kills_with_no_acknowledged_message_lost_or_doubled() {
        let h = temp_home("kills-100");
        let keys = MemKeys::new();
        let chat = "crash-chat";
        let path = root(&h).join(format!("{chat}.jsonl"));

        // Deterministic xorshift64 so the 100-kill test is fast and reproducible.
        let mut rng: u64 = 0x9e37_79b9_7f4a_7c15;
        let mut next_rand = || -> u64 {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        };

        let mut acknowledged: Vec<(String, String)> = Vec::new();
        let mut msg_num: u64 = 0;

        for kill_round in 0..100u64 {
            // Write 1..=3 acknowledged messages before the next kill.
            let batch = (next_rand() % 3) + 1;
            for _ in 0..batch {
                msg_num += 1;
                let id = format!("ack-{msg_num}");
                let text = format!("acknowledged message #{msg_num} in round {kill_round}");
                let entry = append(&h, &keys, owner_input(chat, &id, 1_735_257_600_000 + msg_num, &text)).unwrap();
                assert_eq!(entry["id"], id);
                acknowledged.push((id, text));
            }

            // Pick a random kill point for the next in-flight message:
            // 0 = killed mid-write (torn partial bytes without `}` or `\n`, NOT acknowledged)
            // 1 = killed right after `}` before `\n` (disk write completed, caller retries same id)
            // 2 = killed right after `sync_all` before caller got ack (caller retries same id)
            // 3 = killed before writing anything (NOT acknowledged)
            let mode = next_rand() % 4;
            match mode {
                0 => {
                    let key = keys.get(false).unwrap().unwrap();
                    let next_seq = (acknowledged.len() as u64) + 1;
                    let unack = json!({
                        "v": 1, "id": format!("unack-{kill_round}"), "chat": chat, "seq": next_seq,
                        "at": 1_735_257_900_000u64 + kill_round, "place": "computer",
                        "by": { "kind": "owner" }, "what": { "type": "message", "text": "cut mid write" }
                    });
                    let sealed = seal_line(&key, chat, next_seq, &serde_json::to_vec(&unack).unwrap()).unwrap();
                    let cut = 1 + (next_rand() as usize % (sealed.len() - 2)); // strictly before `}`
                    let mut f = OpenOptions::new().append(true).open(&path).unwrap();
                    f.write_all(&sealed.as_bytes()[..cut]).unwrap();
                    f.sync_all().unwrap();
                }
                1 => {
                    msg_num += 1;
                    let id = format!("edge-{msg_num}");
                    let text = format!("edge message #{msg_num}");
                    let key = keys.get(false).unwrap().unwrap();
                    let next_seq = (acknowledged.len() as u64) + 1;
                    let entry = json!({
                        "v": 1, "id": id, "chat": chat, "seq": next_seq,
                        "at": 1_735_257_600_000u64 + msg_num, "place": "computer",
                        "by": { "kind": "owner" }, "what": { "type": "message", "text": text }
                    });
                    let sealed = seal_line(&key, chat, next_seq, &serde_json::to_vec(&entry).unwrap()).unwrap();
                    // Write whole sealed JSON ending at `}` without `\n`, simulating kill before `\n`.
                    let mut f = OpenOptions::new().append(true).open(&path).unwrap();
                    f.write_all(sealed.as_bytes()).unwrap();
                    f.sync_all().unwrap();
                    // Restart & caller retries same id -> deduplicates without doubling!
                    let retried = append(&h, &keys, owner_input(chat, &id, 1_735_257_600_000 + msg_num, &text)).unwrap();
                    assert_eq!(retried["id"], id);
                    assert_eq!(retried["seq"], next_seq);
                    acknowledged.push((id, text));
                }
                2 => {
                    // Already synced, caller crashed before receiving ack and retries the exact same id.
                    let (last_id, last_text) = acknowledged.last().unwrap().clone();
                    let before_len = fs::metadata(&path).unwrap().len();
                    let retried = append(&h, &keys, owner_input(chat, &last_id, 1_735_257_600_000, &last_text)).unwrap();
                    assert_eq!(retried["id"], last_id);
                    assert_eq!(fs::metadata(&path).unwrap().len(), before_len, "retry must not double entry");
                }
                _ => {
                    // Killed before disk write began; nothing written.
                }
            }

            // Simulate app restart: read back newest page and verify exact count and tail integrity.
            let page = read_page(&h, &keys, chat, None, Some(DEFAULT_PAGE)).unwrap();
            match page {
                ReadResult::Ok { entries, total, .. } => {
                    assert_eq!(total as usize, acknowledged.len(), "round {kill_round} total mismatch");
                    assert!(!entries.is_empty());
                    let last = entries.last().unwrap();
                    assert_eq!(last["id"].as_str().unwrap(), acknowledged.last().unwrap().0);
                }
                other => panic!("round {kill_round} unreadable after crash: {other:?}"),
            }
        }

        // Full walk back through every page to verify every single acknowledged message is present once in order.
        let mut all: Vec<Value> = Vec::new();
        let mut cursor: Option<u64> = None;
        loop {
            match read_page(&h, &keys, chat, cursor, Some(100)).unwrap() {
                ReadResult::Ok { mut entries, older, .. } => {
                    entries.extend(all);
                    all = entries;
                    if older.is_none() {
                        break;
                    }
                    cursor = older;
                }
                other => panic!("full walk failed: {other:?}"),
            }
        }
        assert_eq!(all.len(), acknowledged.len());
        let mut seen = HashSet::new();
        for (idx, (entry, (exp_id, exp_text))) in all.iter().zip(acknowledged.iter()).enumerate() {
            assert_eq!(entry["seq"].as_u64().unwrap(), (idx + 1) as u64);
            assert_eq!(entry["id"].as_str().unwrap(), exp_id);
            assert_eq!(entry.pointer("/what/text").and_then(Value::as_str).unwrap(), exp_text);
            assert!(seen.insert(exp_id.clone()), "duplicate id {exp_id}");
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn refuses_when_32mb_cap_is_reached_without_trimming() {
        let h = temp_home("cap-32mb");
        let keys = MemKeys::new();
        let chat = "big-chat";
        let first = append(&h, &keys, owner_input(chat, "e-1", 1000, "first")).unwrap();
        let key = keys.get(false).unwrap().unwrap();
        let path = root(&h).join(format!("{chat}.jsonl"));

        // Pre-fill the file with valid sealed 240 KiB lines until only [4 KiB, ~324 KiB) remain before the 32 MiB cap,
        // then exercise real `append()` across the exact boundary.
        let big_text = "a".repeat(240 * 1024);
        let mut cur_len = fs::metadata(&path).unwrap().len();
        let mut seq = 1u64;
        let mut buf = Vec::new();
        loop {
            let next_seq = seq + 1;
            let entry = json!({
                "v": 1, "id": format!("e-{next_seq}"), "chat": chat, "seq": next_seq,
                "at": 1000 + next_seq, "place": "computer",
                "by": { "kind": "owner" }, "what": { "type": "message", "text": big_text }
            });
            let sealed = seal_line(&key, chat, next_seq, &serde_json::to_vec(&entry).unwrap()).unwrap();
            let line_len = (sealed.len() + 1) as u64;
            if cur_len + line_len > MAX_CHAT_BYTES - OMIT_HEADROOM_BYTES - 4096 {
                break;
            }
            buf.extend_from_slice(sealed.as_bytes());
            buf.push(b'\n');
            cur_len += line_len;
            seq = next_seq;
        }
        {
            let mut f = OpenOptions::new().append(true).open(&path).unwrap();
            f.write_all(&buf).unwrap();
            f.sync_all().unwrap();
        }

        // One small entry still fits cleanly inside the 32 MiB cap.
        let small = append(&h, &keys, owner_input(chat, "e-fit", 500_000, "still fits")).unwrap();
        assert_eq!(small["seq"].as_u64().unwrap(), seq + 1);

        // Next large entry (~400 KiB sealed) is guaranteed to cross MAX_CHAT_BYTES and is refused with `chat_full`.
        let over_text = "a".repeat(300 * 1024);
        let len_at_full = fs::metadata(&path).unwrap().len();
        assert!(len_at_full <= MAX_CHAT_BYTES);
        assert_eq!(
            append(&h, &keys, owner_input(chat, "e-over", 999_999, &over_text)).unwrap_err(),
            "chat_full"
        );
        assert_eq!(fs::metadata(&path).unwrap().len(), len_at_full);

        // First entry is still intact (never trimmed!).
        let mut f = File::open(&path).unwrap();
        let (first_seq, first_read) = read_first_line(&mut f, chat, &key).unwrap().unwrap();
        assert_eq!(first_seq, 1);
        assert_eq!(first_read, first);
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn opens_newest_page_of_10000_message_chat_under_300ms() {
        let h = temp_home("perf-10k");
        let keys = MemKeys::new();
        let chat = "long-chat";
        let key = keys.get(true).unwrap().unwrap();
        ensure_dir(&h).unwrap();

        // Build a genuine 10,000-line AES-256-GCM sealed JSONL file.
        let path = root(&h).join(format!("{chat}.jsonl"));
        let mut f = OpenOptions::new().create(true).write(true).truncate(true).open(&path).unwrap();
        let mut buf = Vec::with_capacity(2 * 1024 * 1024);
        for seq in 1..=10_000u64 {
            let entry = json!({
                "v": 1,
                "id": format!("m-{seq}"),
                "chat": chat,
                "seq": seq,
                "at": 1_735_257_600_000u64 + seq * 1000,
                "place": "computer",
                "by": if seq % 2 == 1 { json!({ "kind": "owner" }) } else { json!({ "kind": "member", "id": "buddy" }) },
                "what": { "type": "message", "text": format!("Message number {seq} in a long conversation") },
            });
            let line = seal_line(&key, chat, seq, &serde_json::to_vec(&entry).unwrap()).unwrap();
            buf.extend_from_slice(line.as_bytes());
            buf.push(b'\n');
        }
        f.write_all(&buf).unwrap();
        f.sync_all().unwrap();
        drop(f);

        let started = Instant::now();
        let page = read_page(&h, &keys, chat, None, Some(DEFAULT_PAGE)).unwrap();
        let elapsed = started.elapsed();

        match page {
            ReadResult::Ok { entries, older, total } => {
                assert_eq!(total, 10_000);
                assert_eq!(entries.len(), DEFAULT_PAGE);
                assert_eq!(entries.first().unwrap()["seq"], 9_951);
                assert_eq!(entries.last().unwrap()["seq"], 10_000);
                assert_eq!(older, Some(9_951));
            }
            other => panic!("unexpected page: {other:?}"),
        }
        assert!(elapsed.as_millis() < 300, "opening newest page took {} ms (budget 300 ms)", elapsed.as_millis());
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn delete_one_and_delete_all_leave_no_file_and_no_key() {
        let h = temp_home("delete");
        let keys = MemKeys::new();
        append(&h, &keys, owner_input("chat-1", "e-1", 1000, "one")).unwrap();
        append(&h, &keys, owner_input("chat-2", "e-2", 2000, "two")).unwrap();
        assert!(keys.has_key());

        // Delete one leaves the other chat and the key intact.
        delete_chat(&h, "chat-1").unwrap();
        assert!(!root(&h).join("chat-1.jsonl").exists());
        assert!(root(&h).join("chat-2.jsonl").exists());
        assert!(keys.has_key());

        // Delete all removes every file, the empty directory, and the key.
        delete_all(&h, &keys).unwrap();
        assert!(!root(&h).join("chat-2.jsonl").exists());
        assert!(!root(&h).exists());
        assert!(!keys.has_key());
        // Calling delete_all again when already empty is a clean no-op.
        delete_all(&h, &keys).unwrap();
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn unavailable_platform_keeps_nothing_on_disk() {
        let h = temp_home("unavailable");
        let keys = MemKeys::unavailable();
        assert_eq!(status(&keys), StorageStatus::Unavailable);
        assert_eq!(append(&h, &keys, owner_input("main-buddy", "e-1", 1000, "hi")).unwrap_err(), "unavailable");
        assert!(!root(&h).exists(), "must not create ~/.manut/chats when keychain is unavailable");
        assert_eq!(read_page(&h, &keys, "main-buddy", None, None).unwrap(), ReadResult::Unavailable);
        assert_eq!(list_chats(&h, &keys).unwrap(), ListResult::Unavailable);
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn rejects_invalid_chat_ids_and_preserves_unknown_what_types() {
        let h = temp_home("unknown-what");
        let keys = MemKeys::new();
        for bad in ["", ".", "..", "../escape", ".hidden", "a/b", "a\\b", &"a".repeat(65)] {
            assert!(!valid_chat_id(bad), "{bad}");
            assert!(append(&h, &keys, owner_input(bad, "e-1", 1000, "x")).is_err());
            assert!(read_page(&h, &keys, bad, None, None).is_err());
            assert!(delete_chat(&h, bad).is_err());
        }

        // Unknown what.type is preserved cleanly (with strings inside it still masked).
        let canary = format!("{}-{}-unknownWhatSecret9876543210ABCDEFGHIJKLMNOPQRSTUVWXYZ", "sk", "proj");
        let saved = append(
            &h,
            &keys,
            AppendInput {
                chat: "future-chat".into(),
                id: "e-job".into(),
                at: 5000,
                place: "computer".into(),
                by: json!({ "kind": "member", "id": "pim" }),
                what: json!({ "type": "job", "taskId": "t-1", "note": format!("token {canary}") }),
                model: None,
            },
        )
        .unwrap();
        assert_eq!(saved.pointer("/what/type").and_then(Value::as_str), Some("job"));
        assert!(!saved.pointer("/what/note").and_then(Value::as_str).unwrap().contains(&canary));
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn no_chat_text_reaches_any_error_message() {
        let sentinel = "PRIVATE_CHAT_SENTINEL_492817";
        let h = temp_home("no-leak");
        let keys = MemKeys::new();

        // Collect errors from every refusal and failure path carrying `sentinel` in the chat payload.
        let mut errors: Vec<String> = Vec::new();
        errors.push(append(&h, &keys, owner_input("../bad", "e-1", 1000, sentinel)).unwrap_err());
        errors.push(append(&h, &keys, owner_input("c-ok", "", 1000, sentinel)).unwrap_err());
        errors.push(
            append(
                &h,
                &keys,
                AppendInput {
                    chat: "c-ok".into(),
                    id: "e-place".into(),
                    at: 1000,
                    place: "mars".into(),
                    by: json!({ "kind": "owner" }),
                    what: json!({ "type": "message", "text": sentinel }),
                    model: None,
                },
            )
            .unwrap_err(),
        );
        errors.push(
            append(
                &h,
                &keys,
                AppendInput {
                    chat: "c-ok".into(),
                    id: "e-by".into(),
                    at: 1000,
                    place: "computer".into(),
                    by: json!({ "kind": "stranger" }),
                    what: json!({ "type": "message", "text": sentinel }),
                    model: None,
                },
            )
            .unwrap_err(),
        );
        let oversized = format!("{sentinel} {}", "x".repeat(MAX_LINE_BYTES + 1024));
        errors.push(append(&h, &keys, owner_input("c-ok", "e-big", 1000, &oversized)).unwrap_err());
        errors.push(append(&h, &MemKeys::unavailable(), owner_input("c-ok", "e-unavail", 1000, sentinel)).unwrap_err());
        errors.push(append(&h, &MemKeys::locked(), owner_input("c-ok", "e-lock", 1000, sentinel)).unwrap_err());

        // Corrupt and newer-version files on disk refuse append and read without echoing chat text.
        append(&h, &keys, owner_input("c-corrupt", "e-1", 1000, sentinel)).unwrap();
        let path = root(&h).join("c-corrupt.jsonl");
        let mut raw = fs::read(&path).unwrap();
        let mid = raw.len() / 2;
        raw[mid] ^= 0xff;
        fs::write(&path, raw).unwrap();
        errors.push(append(&h, &keys, owner_input("c-corrupt", "e-2", 2000, sentinel)).unwrap_err());
        if let ReadResult::Unreadable { reason } = read_page(&h, &keys, "c-corrupt", None, None).unwrap() {
            errors.push(reason);
        } else {
            panic!("expected unreadable corrupt file");
        }

        // Future version v2 file refuses without leaking text.
        let v2_path = root(&h).join("c-v2.jsonl");
        fs::write(&v2_path, "{\"v\":2,\"seq\":1,\"n\":\"AAAAAAAAAAAAAAAA\",\"c\":\"AAAAAAAAAAAAAAAAAAAAAA\"}\n").unwrap();
        errors.push(append(&h, &keys, owner_input("c-v2", "e-1", 1000, sentinel)).unwrap_err());
        if let ReadResult::Unreadable { reason } = read_page(&h, &keys, "c-v2", None, None).unwrap() {
            errors.push(reason);
        } else {
            panic!("expected unreadable v2 file");
        }

        // Copied file opened on another computer (fresh key) refuses with only a static reason code.
        append(&h, &keys, owner_input("c-copy", "e-1", 1000, sentinel)).unwrap();
        let other_keys = MemKeys::new();
        other_keys.get(true).unwrap();
        if let ReadResult::Unreadable { reason } = read_page(&h, &other_keys, "c-copy", None, None).unwrap() {
            errors.push(reason);
        } else {
            panic!("expected unreadable on another computer's key");
        }

        assert!(!errors.is_empty());
        for err in &errors {
            assert!(!err.contains(sentinel), "chat text leaked into error: {err}");
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn omit_entry_is_sealed_read_back_validated_and_refused_when_moved() {
        let h = temp_home("omit-kind");
        let keys = MemKeys::new();
        let chat = "omit-chat";

        append(&h, &keys, owner_input(chat, "u-1", 1000, "Private prompt")).unwrap();
        append(&h, &keys, member_input(chat, "a-1", 1001, "Refusal notice", "whole")).unwrap();

        // Append omit entry with an extra field; only `type` and `ids` are kept and sealed.
        let saved = append(
            &h,
            &keys,
            AppendInput {
                chat: chat.into(),
                id: "o-1".into(),
                at: 1002,
                place: "computer".into(),
                by: json!({ "kind": "owner" }),
                what: json!({ "type": "omit", "ids": ["u-1", "a-1"], "text": "must not be stored" }),
                model: None,
            },
        )
        .unwrap();
        assert_eq!(saved["seq"], 3);
        assert_eq!(saved["what"], json!({ "type": "omit", "ids": ["u-1", "a-1"] }));

        // On disk the omit line is AES-256-GCM sealed (no plaintext "omit" or "u-1").
        let path = root(&h).join(format!("{chat}.jsonl"));
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("omit"));
        assert!(!raw.contains("u-1"));
        assert!(!raw.contains("must not be stored"));

        // Reads back cleanly, and list_chats does not mark a chat ending in an omit entry as cut_short.
        match read_page(&h, &keys, chat, None, None).unwrap() {
            ReadResult::Ok { entries, total, .. } => {
                assert_eq!(total, 3);
                assert_eq!(entries[2]["what"], json!({ "type": "omit", "ids": ["u-1", "a-1"] }));
            }
            other => panic!("unexpected read: {other:?}"),
        }
        match list_chats(&h, &keys).unwrap() {
            ListResult::Ok { chats } => {
                assert_eq!(chats.len(), 1);
                assert!(!chats[0].cut_short);
            }
            other => panic!("unexpected list: {other:?}"),
        }

        // Invalid omit payloads are rejected with `invalid_what`.
        for bad_what in [
            json!({ "type": "omit" }),
            json!({ "type": "omit", "ids": [] }),
            json!({ "type": "omit", "ids": [""] }),
            json!({ "type": "omit", "ids": [123] }),
            json!({ "type": "omit", "ids": ["bad\nid"] }),
            json!({ "type": "omit", "ids": ["a".repeat(MAX_ENTRY_ID_LEN + 1)] }),
            json!({ "type": "omit", "ids": (0..65).map(|i| format!("id-{i}")).collect::<Vec<_>>() }),
        ] {
            let err = append(
                &h,
                &keys,
                AppendInput {
                    chat: chat.into(),
                    id: "o-bad".into(),
                    at: 1003,
                    place: "computer".into(),
                    by: json!({ "kind": "owner" }),
                    what: bad_what,
                    model: None,
                },
            )
            .unwrap_err();
            assert_eq!(err, "invalid_what");
        }

        // Moving the sealed omit line to another line (swapping lines 2 and 3) fails AAD check -> unreadable.
        let lines: Vec<&str> = raw.lines().collect();
        assert_eq!(lines.len(), 3);
        let moved = format!("{}\n{}\n{}\n", lines[0], lines[2], lines[1]);
        fs::write(&path, moved).unwrap();
        assert_eq!(
            read_page(&h, &keys, chat, None, None).unwrap(),
            ReadResult::Unreadable { reason: "corrupt".into() }
        );

        // Moving the file to another chat id also fails AAD check -> unreadable.
        fs::write(&path, &raw).unwrap();
        let renamed = root(&h).join("other-chat.jsonl");
        fs::copy(&path, &renamed).unwrap();
        assert_eq!(
            read_page(&h, &keys, "other-chat", None, None).unwrap(),
            ReadResult::Unreadable { reason: "corrupt".into() }
        );

        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn regression_chunk_boundary_headroom_locked_store_and_entry_ids() {
        // 1. omit.ids accepts any valid entry id up to MAX_ENTRY_ID_LEN (128 bytes).
        let h = temp_home("regressions");
        let keys = MemKeys::new();
        let long_id = format!("u-{}", "x".repeat(98)); // 100 bytes (> 64, <= 128)
        append(&h, &keys, owner_input("c-long-id", &long_id, 1000, "Private note")).unwrap();
        let omitted = append(
            &h,
            &keys,
            AppendInput {
                chat: "c-long-id".into(),
                id: "o-long".into(),
                at: 1001,
                place: "computer".into(),
                by: json!({ "kind": "owner" }),
                what: json!({ "type": "omit", "ids": [long_id.clone()] }),
                model: None,
            },
        )
        .unwrap();
        assert_eq!(omitted["what"], json!({ "type": "omit", "ids": [long_id] }));

        // 2. Nonexistent chat with locked keychain returns empty Ok (not Locked);
        //    delete_all with locked keychain fails BEFORE deleting existing chat files.
        let locked = MemKeys::locked();
        assert_eq!(
            read_page(&h, &locked, "does-not-exist", None, None).unwrap(),
            ReadResult::Ok { entries: vec![], older: None, total: 0 }
        );
        let err = delete_all(&h, &locked).unwrap_err();
        assert_eq!(err, "keychain");
        assert!(root(&h).join("c-long-id.jsonl").exists(), "locked delete_all must not orphan key by deleting files first");

        // 3. An extra `\n` inserted at the exact 64 KiB chunk boundary from EOF is rejected as corrupt.
        let h_chunk = temp_home("chunk-nl");
        let k_chunk = MemKeys::new();
        let chat_c = "chunk-chat";
        let key_c = k_chunk.get(true).unwrap().unwrap();
        ensure_dir(&h_chunk).unwrap();
        let path_c = root(&h_chunk).join(format!("{chat_c}.jsonl"));
        let mut lines_raw: Vec<Vec<u8>> = Vec::new();
        let payload = "p".repeat(1200);
        for seq in 1..=80u64 {
            let entry = json!({
                "v": 1, "id": format!("m-{seq}"), "chat": chat_c, "seq": seq,
                "at": 1000 + seq, "place": "computer",
                "by": { "kind": "owner" }, "what": { "type": "message", "text": payload }
            });
            let mut sealed = seal_line(&key_c, chat_c, seq, &serde_json::to_vec(&entry).unwrap()).unwrap().into_bytes();
            sealed.push(b'\n');
            lines_raw.push(sealed);
        }
        // Build a suffix whose exact byte length equals TAIL_CHUNK_BYTES (64 KiB) by adjusting the last line's padding,
        // then insert a stray `\n` right at `EOF - 64 KiB` so chunk 2 ends with `\n`!
        let mut suffix_len = 0usize;
        let mut split_idx = lines_raw.len();
        while split_idx > 1 {
            let cand = suffix_len + lines_raw[split_idx - 1].len();
            if cand >= TAIL_CHUNK_BYTES {
                break;
            }
            suffix_len = cand;
            split_idx -= 1;
        }
        // Pad the final line (seq = 80) so lines_raw[split_idx..] is EXACTLY TAIL_CHUNK_BYTES bytes.
        let needed = TAIL_CHUNK_BYTES - suffix_len;
        // Adjust seq = split_idx (1-based) so remaining suffix is exact; easiest: construct a clean line at split_idx
        // and verify exact byte distance from EOF to the extra `\n` is TAIL_CHUNK_BYTES.
        let mut file_bytes = Vec::new();
        for l in &lines_raw[..split_idx] {
            file_bytes.extend_from_slice(l);
        }
        // Insert ONE stray empty line `\n` right before a suffix of exact size TAIL_CHUNK_BYTES:
        // Wait: base64 length changes in multiples of 4, so craft a suffix with an exact TAIL_CHUNK_BYTES distance
        // using a trailing comment? No — `sealed` JSON is ASCII and `seq` length is fixed, while message text length
        // adjusts base64 length by 4 bytes and exact JSON padding via valid escaped chars or whitespace? Even simpler:
        // `needed` bytes can be matched to exact byte by putting a valid sealed line? Base64 is multiple of 4, wait:
        // `{"v":1,"seq":N,"n":"...","c":"..."}` length mod 4 depends on `seq` digits & `c` (NOPAD base64 has length
        // ceil(plain_len * 4 / 3) which hits EVERY residue mod 4: 0, 2, 3, 4!).
        let mut matched = false;
        let last_seq = (split_idx + 1) as u64;
        for text_len in 0..2000usize {
            let entry = json!({
                "v": 1, "id": format!("m-{last_seq}"), "chat": chat_c, "seq": last_seq,
                "at": 9000, "place": "computer",
                "by": { "kind": "owner" }, "what": { "type": "message", "text": "z".repeat(text_len) }
            });
            let mut s = seal_line(&key_c, chat_c, last_seq, &serde_json::to_vec(&entry).unwrap()).unwrap().into_bytes();
            s.push(b'\n');
            let tail_len: usize = lines_raw[split_idx + 1..].iter().map(Vec::len).sum();
            // Place the two `\n` bytes straddling the exact EOF - 64 KiB boundary (one at chunk1[0], stray one at chunk2[last]).
            if s.len() + tail_len == TAIL_CHUNK_BYTES - 1 {
                file_bytes.push(b'\n');
                file_bytes.extend_from_slice(&s);
                for old in &lines_raw[split_idx + 1..] {
                    file_bytes.extend_from_slice(old);
                }
                matched = true;
                break;
            }
        }
        assert!(matched, "should construct exact 64 KiB suffix (needed={needed})");
        fs::write(&path_c, &file_bytes).unwrap();
        assert_eq!(
            read_page(&h_chunk, &k_chunk, chat_c, None, Some(100)).unwrap(),
            ReadResult::Unreadable { reason: "corrupt".into() }
        );
        let _ = fs::remove_dir_all(&h_chunk);

        // 4. When a chat hits the message cap (`chat_full`), an `omit` entry for an already-answered turn
        //    still succeeds using the 64 KiB reserved headroom while keeping file size <= MAX_CHAT_BYTES.
        let h_cap = temp_home("omit-headroom");
        let k_cap = MemKeys::new();
        let chat_cap = "cap-omit-chat";
        append(&h_cap, &k_cap, owner_input(chat_cap, "u-1", 1000, "Private prompt")).unwrap();
        append(&h_cap, &k_cap, member_input(chat_cap, "a-1", 1001, "Whole answer", "whole")).unwrap();
        let key_cap = k_cap.get(false).unwrap().unwrap();
        let path_cap = root(&h_cap).join(format!("{chat_cap}.jsonl"));
        let fill_text = "a".repeat(240 * 1024);
        let mut cur_len = fs::metadata(&path_cap).unwrap().len();
        let mut seq = 2u64;
        let mut buf = Vec::new();
        loop {
            let next_seq = seq + 1;
            let entry = json!({
                "v": 1, "id": format!("f-{next_seq}"), "chat": chat_cap, "seq": next_seq,
                "at": 2000 + next_seq, "place": "computer",
                "by": { "kind": "owner" }, "what": { "type": "message", "text": fill_text }
            });
            let sealed = seal_line(&key_cap, chat_cap, next_seq, &serde_json::to_vec(&entry).unwrap()).unwrap();
            let line_len = (sealed.len() + 1) as u64;
            if cur_len + line_len > MAX_CHAT_BYTES - 80 * 1024 {
                break;
            }
            buf.extend_from_slice(sealed.as_bytes());
            buf.push(b'\n');
            cur_len += line_len;
            seq = next_seq;
        }
        {
            let mut f = OpenOptions::new().append(true).open(&path_cap).unwrap();
            f.write_all(&buf).unwrap();
            f.sync_all().unwrap();
        }
        // Top up with small messages until message append hits `chat_full`.
        let filler_msg = "b".repeat(16 * 1024);
        let mut fill_n = 0u64;
        loop {
            fill_n += 1;
            match append(&h_cap, &k_cap, owner_input(chat_cap, &format!("top-{fill_n}"), 5000 + fill_n, &filler_msg)) {
                Ok(_) => continue,
                Err(e) => {
                    assert_eq!(e, "chat_full");
                    break;
                }
            }
        }
        // Now even a small message is refused with `chat_full`, yet omitting `u-1` STILL succeeds!
        let omit_saved = append(
            &h_cap,
            &k_cap,
            AppendInput {
                chat: chat_cap.into(),
                id: "o-at-cap".into(),
                at: 999_999,
                place: "computer".into(),
                by: json!({ "kind": "owner" }),
                what: json!({ "type": "omit", "ids": ["u-1", "a-1"] }),
                model: None,
            },
        )
        .unwrap();
        assert_eq!(omit_saved["what"], json!({ "type": "omit", "ids": ["u-1", "a-1"] }));
        assert!(fs::metadata(&path_cap).unwrap().len() <= MAX_CHAT_BYTES);
        let _ = fs::remove_dir_all(&h_cap);

        // 5. 0-byte orphaned .jsonl files do not consume MAX_CHATS slots.
        let h_zero = temp_home("zero-slot");
        let k_zero = MemKeys::new();
        ensure_dir(&h_zero).unwrap();
        for i in 0..MAX_CHATS {
            fs::write(root(&h_zero).join(format!("empty-{i}.jsonl")), b"").unwrap();
        }
        append(&h_zero, &k_zero, owner_input("real-chat", "u-1", 1000, "Fits despite empty files")).unwrap();
        let _ = fs::remove_dir_all(&h_zero);
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn append_reads_sealing_key_strictly_inside_lock() {
        struct LockAssertingKeys {
            inner: MemKeys,
            saw_write_lock: std::sync::atomic::AtomicBool,
        }
        impl KeyStore for LockAssertingKeys {
            fn supported(&self) -> bool {
                self.inner.supported()
            }
            fn status(&self) -> StorageStatus {
                self.inner.status()
            }
            fn get(&self, create: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, String> {
                // `append` must already hold `LOG_LOCK.write()` before reading or creating the sealing key,
                // so `try_read()` MUST fail with `WouldBlock`.
                assert!(
                    LOG_LOCK.try_read().is_err(),
                    "append read sealing key outside LOG_LOCK; concurrent delete_all could clear key first"
                );
                self.saw_write_lock.store(true, Ordering::SeqCst);
                self.inner.get(create)
            }
            fn clear(&self) -> Result<(), String> {
                self.inner.clear()
            }
        }

        let h = temp_home("key-inside-lock");
        let keys = LockAssertingKeys {
            inner: MemKeys::new(),
            saw_write_lock: std::sync::atomic::AtomicBool::new(false),
        };
        append(&h, &keys, owner_input("main-buddy", "u-1", 1000, "Locked read check")).unwrap();
        assert!(keys.saw_write_lock.load(Ordering::SeqCst));
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn concurrent_delete_all_and_append_never_seals_with_deleted_key() {
        use std::sync::{Arc, Barrier};

        // Custom KeyStore whose `clear()` blocks inside `delete_all` until a second thread enters `append`.
        // Because `append` reads the key strictly inside `LOG_LOCK`, `append` cannot fetch the old key before
        // `delete_all` clears it, so any file written after `delete_all` is always readable with the live key.
        struct CoordinatedKeys {
            inner: MemKeys,
            in_clear: Barrier,
        }
        impl KeyStore for CoordinatedKeys {
            fn supported(&self) -> bool {
                true
            }
            fn status(&self) -> StorageStatus {
                self.inner.status()
            }
            fn get(&self, create: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, String> {
                self.inner.get(create)
            }
            fn clear(&self) -> Result<(), String> {
                self.in_clear.wait();
                std::thread::sleep(std::time::Duration::from_millis(25));
                self.inner.clear()
            }
        }

        let h = temp_home("concurrent-del-append");
        let keys = Arc::new(CoordinatedKeys {
            inner: MemKeys::new(),
            in_clear: Barrier::new(2),
        });
        append(&h, keys.as_ref(), owner_input("main-buddy", "u-seed", 1000, "Before delete")).unwrap();

        let h_del = h.clone();
        let k_del = Arc::clone(&keys);
        let t_del = std::thread::spawn(move || delete_all(&h_del, k_del.as_ref()));

        // Wait until `delete_all` is inside `LOG_LOCK` and about to clear the old key.
        keys.in_clear.wait();
        let append_res = append(&h, keys.as_ref(), owner_input("main-buddy", "u-race", 1001, "During delete"));
        let del_res = t_del.join().unwrap();

        assert!(del_res.is_ok(), "delete_all must succeed: {del_res:?}");
        assert!(append_res.is_ok(), "append after delete_all must succeed: {append_res:?}");
        // Must NEVER be unreadable (would happen if `append` sealed with the cleared old key).
        match read_page(&h, keys.as_ref(), "main-buddy", None, None).unwrap() {
            ReadResult::Ok { entries, .. } => {
                assert_eq!(entries.len(), 1);
                assert_eq!(entries[0]["id"], "u-race");
            }
            other => panic!("expected readable post-delete entry, got {other:?}"),
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn rejects_uppercase_chat_ids_and_protects_main_buddy_from_delete_chat() {
        let h = temp_home("case-main-buddy");
        let keys = MemKeys::new();
        append(&h, &keys, owner_input("main-buddy", "u-1", 1000, "Keep main chat")).unwrap();

        for bad in ["MAIN-BUDDY", "Main-Buddy", "main-BUDDY", "LCHT-123"] {
            assert!(!valid_chat_id(bad), "uppercase chat id must be rejected: {bad}");
            assert!(append(&h, &keys, owner_input(bad, "u-x", 1001, "x")).is_err());
            assert!(read_page(&h, &keys, bad, None, None).is_err());
            assert!(delete_chat(&h, bad).is_err());
        }
        assert_eq!(delete_chat(&h, "main-buddy").unwrap_err(), "main_chat_protected");
        assert!(root(&h).join("main-buddy.jsonl").exists());
        match read_page(&h, &keys, "main-buddy", None, None).unwrap() {
            ReadResult::Ok { entries, .. } => {
                assert_eq!(entries.len(), 1);
                assert_eq!(entries[0]["id"], "u-1");
            }
            other => panic!("main-buddy must remain intact, got {other:?}"),
        }
        let _ = fs::remove_dir_all(&h);
    }

    #[test]
    fn delete_all_acquires_lock_before_clearing_key_even_when_dir_missing() {
        struct LockCheckingClearKeys {
            home: PathBuf,
            locked: bool,
            saw_lock: std::sync::atomic::AtomicBool,
        }
        impl KeyStore for LockCheckingClearKeys {
            fn supported(&self) -> bool {
                true
            }
            fn status(&self) -> StorageStatus {
                if self.locked { StorageStatus::Locked } else { StorageStatus::Ready }
            }
            fn get(&self, _create: bool) -> Result<Option<Zeroizing<[u8; KEY_BYTES]>>, String> {
                Ok(None)
            }
            fn clear(&self) -> Result<(), String> {
                assert!(LOG_LOCK.try_read().is_err(), "delete_all must hold LOG_LOCK before keys.clear()");
                assert!(root(&self.home).join(LOCK_FILE).exists(), "delete_all must acquire .lock before keys.clear()");
                self.saw_lock.store(true, Ordering::SeqCst);
                if self.locked {
                    Err("keychain".into())
                } else {
                    Ok(())
                }
            }
        }

        let h_ok = temp_home("del-all-missing-ok");
        assert!(!root(&h_ok).exists());
        let k_ok = LockCheckingClearKeys {
            home: h_ok.clone(),
            locked: false,
            saw_lock: std::sync::atomic::AtomicBool::new(false),
        };
        delete_all(&h_ok, &k_ok).unwrap();
        assert!(k_ok.saw_lock.load(Ordering::SeqCst));
        assert!(!root(&h_ok).exists(), "empty chats dir must be cleaned up after delete_all");
        let _ = fs::remove_dir_all(&h_ok);

        let h_err = temp_home("del-all-missing-err");
        assert!(!root(&h_err).exists());
        let k_err = LockCheckingClearKeys {
            home: h_err.clone(),
            locked: true,
            saw_lock: std::sync::atomic::AtomicBool::new(false),
        };
        assert_eq!(delete_all(&h_err, &k_err).unwrap_err(), "keychain");
        assert!(k_err.saw_lock.load(Ordering::SeqCst));
        assert!(!root(&h_err).exists(), "failed delete_all on missing dir must not leave empty dir behind");
        let _ = fs::remove_dir_all(&h_err);
    }

    #[cfg(target_os = "macos")]
    mod keychain {
        use super::super::mac;
        use crate::api_link::scratch_keychain::scratch;

        #[test]
        fn makes_and_clears_chat_log_key_in_scratch_keychain() {
            let s = scratch("chat-log-key");
            assert!(mac::get(&s.keychain, false).unwrap().is_none());
            let k1 = mac::get(&s.keychain, true).unwrap().expect("made");
            let k2 = mac::get(&s.keychain, false).unwrap().expect("read");
            assert_eq!(&*k1, &*k2);
            mac::clear(&s.keychain).unwrap();
            assert!(mac::get(&s.keychain, false).unwrap().is_none());
        }
    }
}
