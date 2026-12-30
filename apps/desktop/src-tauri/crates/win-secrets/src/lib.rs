//! Per-user DPAPI secret store for Windows (`win-secrets`).
//!
//! # What this does
//!
//! Each account's secret is sealed with the Windows Data Protection API
//! (`CryptProtectData` for the current user, with `CRYPTPROTECT_UI_FORBIDDEN`
//! and never the local-machine flag), bound to a fixed application label plus
//! the account name as optional entropy, wrapped in a small versioned envelope,
//! and stored as one file per account inside a caller-supplied folder whose
//! Windows access control list grants access only to the current user and
//! `SYSTEM` (with inheritance disabled). Writes are serialized across processes
//! with a lock file and committed by writing a random temporary file in the same
//! folder, flushing it to disk, and replacing the target file atomically.
//!
//! # What this protects against, and what it does not
//!
//! - **Protects against:** another user account on the same Windows computer, a
//!   copied disk or backup opened on another machine or under another user
//!   account, and a sealed file copied or renamed to another account name.
//! - **Does not protect against:** another program running under the same
//!   Windows user account. Windows Credential Manager does not protect against
//!   same-user programs either.
//! - **Administrator password reset:** if an administrator forcibly resets the
//!   Windows user's password instead of changing it with the old password,
//!   Windows may be unable to unlock the user's DPAPI master key and sealed
//!   files may stop opening. When that happens, the person signs in or pastes
//!   their key again.
//! - **Why not Windows Credential Manager:** one generic credential entry in
//!   Windows Credential Manager holds at most 2,560 bytes (`CRED_MAX_CREDENTIAL_BLOB_SIZE`),
//!   which is too small for sign-in session tokens. This store accepts values up
//!   to 256 KiB (UTF-8 bytes).
//! - **Deletion (`clear`):** `clear` removes the sealed file from the folder and
//!   reports whether a file existed, but it does not promise that the underlying
//!   disk blocks, SSD wear-leveling space, or filesystem journal no longer hold
//!   previous ciphertext bytes.
//! - **Other operating systems:** on macOS and Linux this crate compiles without
//!   Windows dependencies and every store operation answers [`StoreError::Unavailable`]
//!   (`"unavailable"`).

mod account;
#[cfg(any(windows, test))]
mod ace;
mod format;
#[cfg(any(windows, test))]
mod sha256;
#[cfg(windows)]
mod win;

use std::fmt;
use std::path::PathBuf;
use zeroize::Zeroizing;

pub use account::{MAX_ACCOUNT_LEN, validate_account};
pub use format::{FORMAT_VERSION, HEADER_LEN, MAGIC, MAX_FILE_BYTES, MAX_VALUE_BYTES};

/// Fixed, leak-free error codes returned by [`SecretStore`].
///
/// No variant carries a secret value, sealed bytes, an OS error message, or a
/// filesystem path (which could contain the person's Windows username).
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum StoreError {
    /// This platform does not support the Windows DPAPI secret store.
    Unavailable,
    /// The account name failed validation (length, characters, traversal,
    /// trailing dot, or Windows reserved device name).
    InvalidAccount,
    /// The store folder or target file path is invalid, a symlink, a junction,
    /// or not the expected file kind.
    InvalidFolder,
    /// The plaintext secret exceeds [`MAX_VALUE_BYTES`] (256 KiB).
    ValueTooLarge,
    /// The on-disk sealed file exceeds [`MAX_FILE_BYTES`] (1 MiB).
    FileTooLarge,
    /// The sealed file is empty, truncated, malformed, or failed integrity or
    /// UTF-8 validation.
    Corrupt,
    /// The sealed file's envelope version is not supported by this crate.
    UnsupportedVersion,
    /// Another writer held the store lock until the wait deadline expired.
    Locked,
    /// The folder or file permissions could not be verified or tightened, or
    /// Windows denied access.
    PermissionDenied,
    /// A filesystem operation failed.
    Io,
    /// Windows DPAPI sealing or unsealing failed (including wrong user, wrong
    /// account entropy, or tampered ciphertext).
    Dpapi,
}

impl StoreError {
    /// Short fixed ASCII identifier for this error, safe for logs and UI layers.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable",
            Self::InvalidAccount => "invalid_account",
            Self::InvalidFolder => "invalid_folder",
            Self::ValueTooLarge => "value_too_large",
            Self::FileTooLarge => "file_too_large",
            Self::Corrupt => "corrupt",
            Self::UnsupportedVersion => "unsupported_version",
            Self::Locked => "locked",
            Self::PermissionDenied => "permission_denied",
            Self::Io => "io",
            Self::Dpapi => "dpapi",
        }
    }
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

impl fmt::Debug for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

impl std::error::Error for StoreError {}

impl From<StoreError> for String {
    fn from(err: StoreError) -> Self {
        err.code().to_owned()
    }
}

/// File-backed per-user secret store rooted at a single folder.
///
/// Its `Debug` output intentionally omits the folder path so usernames in
/// `C:\Users\<name>\...` cannot leak into logs.
pub struct SecretStore {
    #[cfg(windows)]
    dir: PathBuf,
}

impl fmt::Debug for SecretStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretStore { .. }")
    }
}

impl SecretStore {
    /// Opens the secret store at `dir`, creating the folder if missing and
    /// ensuring its Windows access list allows only the current user and
    /// `SYSTEM` (with inheritance disabled).
    ///
    /// On non-Windows platforms this always returns [`StoreError::Unavailable`].
    pub fn open(dir: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let dir = dir.into();
        #[cfg(windows)]
        {
            let normalized = win::ensure_store_dir(&dir)?;
            Ok(Self { dir: normalized })
        }
        #[cfg(not(windows))]
        {
            let _ = dir;
            Err(StoreError::Unavailable)
        }
    }

    /// Creates a store handle for `dir` without touching the filesystem yet.
    ///
    /// On Windows, every method validates (and for writes, prepares) the folder
    /// before acting. On non-Windows platforms, every method returns
    /// [`StoreError::Unavailable`].
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        let dir = dir.into();
        #[cfg(windows)]
        {
            Self { dir }
        }
        #[cfg(not(windows))]
        {
            let _ = dir;
            Self {}
        }
    }

    /// Reports whether a sealed file is currently stored for `account` without
    /// decrypting or reading its contents.
    pub fn kept(&self, account: &str) -> Result<bool, StoreError> {
        #[cfg(windows)]
        {
            win::kept(&self.dir, account)
        }
        #[cfg(not(windows))]
        {
            let _ = account;
            Err(StoreError::Unavailable)
        }
    }

    /// Reads and unseals the secret for `account`, returning `Ok(None)` when no
    /// secret is stored for that account.
    pub fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, StoreError> {
        #[cfg(windows)]
        {
            win::read(&self.dir, account)
        }
        #[cfg(not(windows))]
        {
            let _ = account;
            Err(StoreError::Unavailable)
        }
    }

    /// Seals and atomically writes `value` for `account`.
    pub fn write(&self, account: &str, value: &str) -> Result<(), StoreError> {
        #[cfg(windows)]
        {
            win::write(&self.dir, account, value)
        }
        #[cfg(not(windows))]
        {
            let _ = (account, value);
            Err(StoreError::Unavailable)
        }
    }

    /// Removes the sealed file for `account` and returns `Ok(true)` if a file
    /// was removed or `Ok(false)` if none existed.
    ///
    /// See the crate documentation for storage persistence caveats: removing
    /// the file does not guarantee that old ciphertext bytes are overwritten on
    /// the underlying disk.
    pub fn clear(&self, account: &str) -> Result<bool, StoreError> {
        #[cfg(windows)]
        {
            win::clear(&self.dir, account)
        }
        #[cfg(not(windows))]
        {
            let _ = account;
            Err(StoreError::Unavailable)
        }
    }
}
