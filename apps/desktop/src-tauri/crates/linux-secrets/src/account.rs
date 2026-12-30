//! Strict validation for service names, account names, item labels, and
//! secret payloads.
//!
//! Account-name rules match `win-secrets` so account identifiers are portable
//! across macOS, Windows, and Linux without ambiguity or injection risk.

#[cfg(any(target_os = "linux", test))]
use std::collections::BTreeMap;

#[cfg(any(target_os = "linux", test))]
use zeroize::{Zeroize, Zeroizing};

use crate::StoreError;

/// Maximum allowed length of an account name in ASCII bytes.
pub const MAX_ACCOUNT_LEN: usize = 200;

/// Maximum allowed length of a service namespace in ASCII bytes.
pub const MAX_SERVICE_LEN: usize = 128;

/// Maximum allowed length of a Secret Service item label in UTF-8 bytes.
pub const MAX_LABEL_LEN: usize = 400;

/// Maximum allowed plaintext secret length in bytes (256 KiB).
pub const MAX_VALUE_BYTES: usize = 256 * 1024;

/// Default service namespace matching the desktop app's API keychain items.
pub const DEFAULT_SERVICE: &str = "xyz.manut.desktop.api";

/// Fixed application attribute stored on every Secret Service item owned by
/// this crate.
pub const APP_ATTRIBUTE: &str = "xyz.manut.desktop";

/// Domain-separating schema attribute stored on every Secret Service item so
/// lookups never collide with unrelated keyring entries.
pub const SCHEMA_ATTRIBUTE: &str = "manut-ai:linux-secrets:v1";

/// Windows reserved DOS device names (kept identical to `win-secrets` so
/// cross-platform account identifiers obey one portable allowlist).
const RESERVED_DEVICE_NAMES: &[&str] = &[
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Validates `account` against the strict cross-platform allowlist.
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
        if RESERVED_DEVICE_NAMES.contains(&lower_stem.as_str()) {
            return Err(StoreError::InvalidAccount);
        }
    }

    Ok(())
}

/// Validates `service` (reverse-DNS or identifier namespace).
pub fn validate_service(service: &str) -> Result<(), StoreError> {
    if service.is_empty() || service.len() > MAX_SERVICE_LEN {
        return Err(StoreError::InvalidService);
    }

    if !service
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(StoreError::InvalidService);
    }

    if service.starts_with('.')
        || service.ends_with('.')
        || service.starts_with('-')
        || service.ends_with('-')
        || service.contains("..")
    {
        return Err(StoreError::InvalidService);
    }

    Ok(())
}

/// Returns true if `c` is a Unicode bidirectional control or BOM character
/// that could spoof item labels in desktop keyring viewers.
fn is_unsafe_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{061C}'
            | '\u{200E}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}'
    )
}

/// Validates a human-readable Secret Service item label.
pub fn validate_label(label: &str) -> Result<(), StoreError> {
    if label.is_empty() || label.len() > MAX_LABEL_LEN || label.trim().is_empty() {
        return Err(StoreError::InvalidLabel);
    }

    if label
        .chars()
        .any(|c| c.is_control() || is_unsafe_format_char(c))
    {
        return Err(StoreError::InvalidLabel);
    }

    Ok(())
}

/// Validates raw secret bytes before writing to Secret Service.
pub fn validate_secret_bytes(value: &[u8]) -> Result<(), StoreError> {
    if value.is_empty() {
        return Err(StoreError::EmptyValue);
    }
    if value.len() > MAX_VALUE_BYTES {
        return Err(StoreError::ValueTooLarge);
    }
    Ok(())
}

/// Validates a UTF-8 secret string before writing to Secret Service.
pub fn validate_secret_value(value: &str) -> Result<(), StoreError> {
    validate_secret_bytes(value.as_bytes())
}

/// Builds the default Secret Service item label for a validated `(service, account)`.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn default_label(service: &str, account: &str) -> Result<String, StoreError> {
    validate_service(service)?;
    validate_account(account)?;
    let label = format!("Manut AI ({service}/{account})");
    validate_label(&label)?;
    Ok(label)
}

/// Builds the canonical Secret Service attribute map for `(service, account)`.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn item_attributes(service: &str, account: &str) -> BTreeMap<String, String> {
    let mut attrs = BTreeMap::new();
    attrs.insert("application".to_owned(), APP_ATTRIBUTE.to_owned());
    attrs.insert("schema".to_owned(), SCHEMA_ATTRIBUTE.to_owned());
    attrs.insert("service".to_owned(), service.to_owned());
    attrs.insert("account".to_owned(), account.to_owned());
    attrs
}

/// Converts raw secret bytes into a `Zeroizing<String>` without leaving unwiped
/// heap copies on either success or failure.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn bytes_to_zeroizing_string(
    mut raw: Zeroizing<Vec<u8>>,
) -> Result<Zeroizing<String>, StoreError> {
    if raw.is_empty() {
        return Err(StoreError::Corrupt);
    }
    if raw.len() > MAX_VALUE_BYTES {
        return Err(StoreError::ValueTooLarge);
    }
    // Validate UTF-8 while bytes are still wrapped in `Zeroizing` so invalid
    // payloads are zeroized immediately on drop.
    if std::str::from_utf8(raw.as_slice()).is_err() {
        return Err(StoreError::Corrupt);
    }
    // Move the underlying buffer without copying secret bytes; wipe it if
    // conversion ever fails.
    let owned = std::mem::take(&mut *raw);
    match String::from_utf8(owned) {
        Ok(text) => Ok(Zeroizing::new(text)),
        Err(err) => {
            let mut leftover = err.into_bytes();
            leftover.zeroize();
            Err(StoreError::Corrupt)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_expected_account_service_and_label_shapes() {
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
            assert_eq!(validate_account(ok), Ok(()), "expected valid account: {ok}");
        }
        assert_eq!(validate_account(&"a".repeat(MAX_ACCOUNT_LEN)), Ok(()));

        for svc in [
            DEFAULT_SERVICE,
            "xyz.manut.desktop.mcp",
            "xyz.manut.desktop.ai",
            "manut_test-1",
            "a",
        ] {
            assert_eq!(
                validate_service(svc),
                Ok(()),
                "expected valid service: {svc}"
            );
        }
        assert_eq!(validate_service(&"s".repeat(MAX_SERVICE_LEN)), Ok(()));

        for label in [
            "Manut AI (xyz.manut.desktop.api/session)",
            "Manut AI คีย์ร้านค้า",
            "a",
        ] {
            assert_eq!(
                validate_label(label),
                Ok(()),
                "expected valid label: {label}"
            );
        }
        assert_eq!(validate_label(&"l".repeat(MAX_LABEL_LEN)), Ok(()));

        // Maximum valid service + account produces a valid default label.
        let max_svc = "s".repeat(MAX_SERVICE_LEN);
        let max_acct = "a".repeat(MAX_ACCOUNT_LEN);
        let lbl = default_label(&max_svc, &max_acct).unwrap();
        assert!(lbl.len() <= MAX_LABEL_LEN);
    }

    #[test]
    fn refuses_invalid_accounts_services_labels_and_secret_sizes() {
        assert_eq!(validate_account(""), Err(StoreError::InvalidAccount));
        assert_eq!(
            validate_account(&"a".repeat(MAX_ACCOUNT_LEN + 1)),
            Err(StoreError::InvalidAccount)
        );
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
            "a\\b",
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
            "foo.",
            "a/b.",
            "/leading",
            "trailing/",
            "a//b",
            "with space",
            "tab\there",
            "line\nbreak",
            "nul\0byte",
            "บัญชี",
        ] {
            assert_eq!(
                validate_account(bad),
                Err(StoreError::InvalidAccount),
                "expected refused account: {bad:?}"
            );
        }

        assert_eq!(validate_service(""), Err(StoreError::InvalidService));
        assert_eq!(
            validate_service(&"s".repeat(MAX_SERVICE_LEN + 1)),
            Err(StoreError::InvalidService)
        );
        for bad in [
            ".lead",
            "trail.",
            "-lead",
            "trail-",
            "a..b",
            "a/b",
            "a b",
            "a\0b",
            "a\nb",
            "บริการ",
        ] {
            assert_eq!(
                validate_service(bad),
                Err(StoreError::InvalidService),
                "expected refused service: {bad:?}"
            );
        }

        assert_eq!(validate_label(""), Err(StoreError::InvalidLabel));
        assert_eq!(validate_label("   "), Err(StoreError::InvalidLabel));
        assert_eq!(
            validate_label(&"x".repeat(MAX_LABEL_LEN + 1)),
            Err(StoreError::InvalidLabel)
        );
        for bad in [
            "line\nbreak",
            "cr\rhere",
            "tab\there",
            "nul\0byte",
            "ansi\x1b[31mred",
            "bidi\u{202E}spoof",
            "isolate\u{2066}spoof",
            "bom\u{FEFF}hidden",
            "alm\u{061C}mark",
        ] {
            assert_eq!(
                validate_label(bad),
                Err(StoreError::InvalidLabel),
                "expected refused label: {bad:?}"
            );
        }

        assert_eq!(validate_secret_value(""), Err(StoreError::EmptyValue));
        assert_eq!(validate_secret_bytes(&[]), Err(StoreError::EmptyValue));
        assert_eq!(validate_secret_bytes(&vec![b'x'; MAX_VALUE_BYTES]), Ok(()));
        assert_eq!(
            validate_secret_bytes(&vec![b'x'; MAX_VALUE_BYTES + 1]),
            Err(StoreError::ValueTooLarge)
        );
    }

    #[test]
    fn converts_zeroizing_bytes_to_string_and_rejects_empty_oversized_and_bad_utf8() {
        let valid = Zeroizing::new("สวัสดี-secret-123".as_bytes().to_vec());
        let text = bytes_to_zeroizing_string(valid).unwrap();
        assert_eq!(text.as_str(), "สวัสดี-secret-123");

        assert_eq!(
            bytes_to_zeroizing_string(Zeroizing::new(Vec::new())),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            bytes_to_zeroizing_string(Zeroizing::new(vec![0xff, 0xfe, 0x80])),
            Err(StoreError::Corrupt)
        );
        assert_eq!(
            bytes_to_zeroizing_string(Zeroizing::new(vec![b'a'; MAX_VALUE_BYTES + 1])),
            Err(StoreError::ValueTooLarge)
        );
    }
}
