//! Account name validation and case-safe NTFS filename mapping.
//!
//! Allowed account names are 1 to 200 ASCII characters drawn from letters,
//! digits, `.`, `_`, `-` and `/`, with traversal segments (`.` and `..`),
//! empty segments, trailing dots and Windows reserved device names refused.
//! Each valid account hashes with domain-separated SHA-256 to a 73-character
//! lowercase filename (`s-<64 hex>.sealed`), so two accounts that differ only
//! in letter case never collide on case-insensitive NTFS and full paths stay
//! short on Windows.

use crate::StoreError;
#[cfg(any(windows, test))]
use crate::sha256::{Sha256, hex_lower};

/// Maximum allowed length of an account name in ASCII bytes.
pub const MAX_ACCOUNT_LEN: usize = 200;

/// Domain prefix for mapping account names to filenames inside the store folder.
#[cfg(any(windows, test))]
const FILE_HASH_DOMAIN: &[u8] = b"manut-ai:win-secrets:file:v1\0";

/// Windows reserved DOS device names (matched case-insensitively on any segment
/// stem before the first `.`).
const RESERVED_WINDOWS_NAMES: &[&str] = &[
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Validates `account` against the strict allowlist and Windows path rules.
pub fn validate_account(account: &str) -> Result<(), StoreError> {
    if account.is_empty() || account.len() > MAX_ACCOUNT_LEN {
        return Err(StoreError::InvalidAccount);
    }

    // Only ASCII letters, digits, '.', '_', '-' and '/' are allowed.
    if !account
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b'/'))
    {
        return Err(StoreError::InvalidAccount);
    }

    // Refuse traversal sequences and leading or trailing dots anywhere.
    if account.contains("..") || account.starts_with('.') || account.ends_with('.') {
        return Err(StoreError::InvalidAccount);
    }

    // Check every '/'-separated segment so empty segments (leading '/',
    // trailing '/', '//'), single-dot segments, trailing dots on a segment,
    // and Windows reserved device names (with or without extensions) are refused.
    for segment in account.split('/') {
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.starts_with('.')
            || segment.ends_with('.')
        {
            return Err(StoreError::InvalidAccount);
        }

        let stem = segment.split('.').next().unwrap_or("");
        let lower_stem = stem.to_ascii_lowercase();
        if RESERVED_WINDOWS_NAMES.contains(&lower_stem.as_str()) {
            return Err(StoreError::InvalidAccount);
        }
    }

    Ok(())
}

/// Maps a validated account name to its case-safe filename inside the store folder.
///
/// The filename is always `s-<64 lowercase hex>.sealed` (73 ASCII bytes): never
/// collides on case-insensitive NTFS when two accounts differ only in case, never
/// matches a Windows reserved name, and does not expose the account name in
/// directory listings.
#[cfg(any(windows, test))]
pub(crate) fn account_file_name(account: &str) -> Result<String, StoreError> {
    validate_account(account)?;
    let mut hasher = Sha256::new();
    hasher.update(FILE_HASH_DOMAIN);
    hasher.update(account.as_bytes());
    let digest = hasher.finalize();
    Ok(format!("s-{}.sealed", hex_lower(&digest)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_expected_account_shapes_up_to_200_chars() {
        for ok in [
            "a",
            "session",
            "shop-cache-key",
            "openai",
            "xyz.manut.desktop.api/session",
            "xyz.manut.desktop.ai/OpenAI_1",
            "Account",
            "account",
            "conn-1.v2/sub_name",
        ] {
            assert_eq!(validate_account(ok), Ok(()), "expected valid: {ok}");
        }
        let max_len = "a".repeat(MAX_ACCOUNT_LEN);
        assert_eq!(validate_account(&max_len), Ok(()));
    }

    #[test]
    fn refuses_empty_and_over_200_chars() {
        assert_eq!(validate_account(""), Err(StoreError::InvalidAccount));
        let over = "a".repeat(MAX_ACCOUNT_LEN + 1);
        assert_eq!(validate_account(&over), Err(StoreError::InvalidAccount));
    }

    #[test]
    fn refuses_traversal_drive_letters_backslashes_reserved_names_and_trailing_dots() {
        for bad in [
            ".",
            "..",
            "../secret",
            "a/../b",
            "a/..",
            "./a",
            "a/./b",
            "a..b",
            ".hidden",
            "a/.hidden",
            "C:",
            "C:/secret",
            "c:foo",
            "a\\b",
            "\\foo",
            "CON",
            "con",
            "Con.txt",
            "PRN",
            "AUX",
            "NUL",
            "COM1",
            "com9",
            "LPT1",
            "lpt9.json",
            "service/CON",
            "service/nul.dat",
            "foo.",
            "a/b.",
            "a./b",
            "/leading",
            "trailing/",
            "a//b",
            "with space",
            "tab\there",
            "line\nbreak",
            "nul\0byte",
            "บัญชี",
            "a:b",
            "a*b",
            "a?b",
        ] {
            assert_eq!(
                validate_account(bad),
                Err(StoreError::InvalidAccount),
                "expected refused: {bad:?}"
            );
        }
    }

    #[test]
    fn maps_case_distinct_accounts_to_distinct_lowercase_filenames() {
        let upper = account_file_name("OpenAI/Key").unwrap();
        let lower = account_file_name("openai/key").unwrap();
        assert_ne!(upper, lower);
        assert_ne!(upper.to_ascii_lowercase(), lower.to_ascii_lowercase());
        assert_eq!(upper.len(), 73);
        assert!(upper.starts_with("s-"));
        assert!(upper.ends_with(".sealed"));
        assert!(
            upper
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        );
    }
}
