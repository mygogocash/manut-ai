//! Strict local-only D-Bus session address parsing and validation.
//!
//! Only local Unix domain socket transports (`unix:path=...` or
//! `unix:abstract=...`, optionally with a 32-hex-digit `guid`) are accepted.
//! Network transports, process-spawning transports, relative paths, path
//! traversal sequences, unescaped non-safe bytes, and paths exceeding Linux's
//! `sockaddr_un` length bound are refused fail-closed before `libdbus` ever
//! sees the address string.

use std::path::PathBuf;

use crate::StoreError;

/// Maximum accepted length of a D-Bus session address string in bytes.
pub const MAX_ADDRESS_LEN: usize = 4096;

/// Maximum Unix domain socket path or abstract name length in bytes
/// (`sizeof(sockaddr_un.sun_path) - 1` on Linux, accounting for NUL).
pub const MAX_UNIX_SOCKET_PATH_BYTES: usize = 107;

/// Maximum semicolon-separated transport entries permitted in one address string.
const MAX_ADDRESS_ENTRIES: usize = 16;

/// Validated local Unix domain socket endpoint parsed from a D-Bus address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UnixBusEndpoint {
    /// Filesystem Unix domain socket (`unix:path=/...`).
    Path(PathBuf),
    /// Linux abstract namespace Unix socket (`unix:abstract=...`).
    Abstract(String),
}

/// Validates a D-Bus session bus address string and extracts its local Unix
/// socket endpoints.
///
/// Refuses:
/// - empty strings (`Unavailable`),
/// - oversized strings or control characters (`PermissionDenied`),
/// - any transport other than `unix:` (`PermissionDenied`),
/// - unknown keys or duplicate keys (`PermissionDenied`),
/// - relative paths, root `/`, `.` / `..` / empty segments, or paths > 107 bytes (`PermissionDenied`),
/// - unescaped bytes outside the D-Bus optionally-unescaped set `[0-9A-Za-z_\-/.\\*]`,
/// - malformed percent escapes or invalid `guid` values (`PermissionDenied`).
pub fn validate_dbus_address(raw: &str) -> Result<Vec<UnixBusEndpoint>, StoreError> {
    if raw.is_empty() {
        return Err(StoreError::Unavailable);
    }
    if raw.len() > MAX_ADDRESS_LEN {
        return Err(StoreError::PermissionDenied);
    }
    if raw.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err(StoreError::PermissionDenied);
    }

    let entries: Vec<&str> = raw.split(';').collect();
    if entries.is_empty() || entries.len() > MAX_ADDRESS_ENTRIES {
        return Err(StoreError::PermissionDenied);
    }

    let mut endpoints = Vec::with_capacity(entries.len());
    for entry in entries {
        endpoints.push(parse_unix_entry(entry)?);
    }
    Ok(endpoints)
}

fn parse_unix_entry(entry: &str) -> Result<UnixBusEndpoint, StoreError> {
    let Some(rest) = entry.strip_prefix("unix:") else {
        return Err(StoreError::PermissionDenied);
    };
    if rest.is_empty() {
        return Err(StoreError::PermissionDenied);
    }

    let mut path_val: Option<PathBuf> = None;
    let mut abstract_val: Option<String> = None;
    let mut saw_guid = false;

    for pair in rest.split(',') {
        let Some((key, val)) = pair.split_once('=') else {
            return Err(StoreError::PermissionDenied);
        };
        if val.is_empty() {
            return Err(StoreError::PermissionDenied);
        }
        match key {
            "path" => {
                if path_val.is_some() || abstract_val.is_some() {
                    return Err(StoreError::PermissionDenied);
                }
                let decoded = decode_dbus_value(val)?;
                validate_socket_path(&decoded)?;
                path_val = Some(PathBuf::from(decoded));
            }
            "abstract" => {
                if path_val.is_some() || abstract_val.is_some() {
                    return Err(StoreError::PermissionDenied);
                }
                let decoded = decode_dbus_value(val)?;
                if decoded.is_empty() || decoded.len() > MAX_UNIX_SOCKET_PATH_BYTES {
                    return Err(StoreError::PermissionDenied);
                }
                abstract_val = Some(decoded);
            }
            "guid" => {
                if saw_guid || !is_valid_guid(val) {
                    return Err(StoreError::PermissionDenied);
                }
                saw_guid = true;
            }
            _ => return Err(StoreError::PermissionDenied),
        }
    }

    match (path_val, abstract_val) {
        (Some(p), None) => Ok(UnixBusEndpoint::Path(p)),
        (None, Some(a)) => Ok(UnixBusEndpoint::Abstract(a)),
        _ => Err(StoreError::PermissionDenied),
    }
}

fn is_valid_guid(val: &str) -> bool {
    val.len() == 32 && val.bytes().all(|b| b.is_ascii_hexdigit())
}

/// D-Bus specification optionally-unescaped byte set: `[0-9A-Za-z_\-/.\\*]`.
fn is_dbus_unescaped_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'/' | b'.' | b'\\' | b'*')
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Decodes a D-Bus address parameter value per the D-Bus specification's `%XX`
/// escaping rules, requiring bytes outside `[0-9A-Za-z_\-/.\\*]` to be percent-
/// encoded and rejecting malformed escapes, non-UTF-8 sequences, and decoded
/// control bytes.
fn decode_dbus_value(val: &str) -> Result<String, StoreError> {
    let bytes = val.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'%' {
            if i + 2 >= bytes.len() {
                return Err(StoreError::PermissionDenied);
            }
            let hi = hex_nibble(bytes[i + 1]).ok_or(StoreError::PermissionDenied)?;
            let lo = hex_nibble(bytes[i + 2]).ok_or(StoreError::PermissionDenied)?;
            let decoded = (hi << 4) | lo;
            if decoded < 0x20 || decoded == 0x7f {
                return Err(StoreError::PermissionDenied);
            }
            out.push(decoded);
            i += 3;
        } else {
            if !is_dbus_unescaped_byte(b) {
                return Err(StoreError::PermissionDenied);
            }
            out.push(b);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| StoreError::PermissionDenied)
}

pub(crate) fn validate_socket_path(path: &str) -> Result<(), StoreError> {
    if !path.starts_with('/')
        || path == "/"
        || path.len() > MAX_UNIX_SOCKET_PATH_BYTES
        || path.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return Err(StoreError::PermissionDenied);
    }
    // Inspect raw '/'-separated segments rather than `Path::components()`,
    // because `Path::components()` normalizes away non-leading `.` and empty
    // segments (`//`).
    let rest = &path[1..];
    if rest.is_empty() {
        return Err(StoreError::PermissionDenied);
    }
    for seg in rest.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(StoreError::PermissionDenied);
        }
    }
    Ok(())
}

/// Encodes a validated absolute filesystem path as a `unix:path=...` D-Bus
/// address per the D-Bus address escaping rules.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn format_unix_path_address(path: &str) -> Result<String, StoreError> {
    validate_socket_path(path)?;
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(10 + path.len());
    out.push_str("unix:path=");
    for &b in path.as_bytes() {
        if is_dbus_unescaped_byte(b) {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[usize::from(b >> 4)] as char);
            out.push(HEX[usize::from(b & 0x0f)] as char);
        }
    }
    if out.len() > MAX_ADDRESS_LEN {
        return Err(StoreError::PermissionDenied);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_unix_path_and_abstract_addresses() {
        let eps = validate_dbus_address("unix:path=/run/user/1000/bus").unwrap();
        assert_eq!(
            eps,
            vec![UnixBusEndpoint::Path(PathBuf::from("/run/user/1000/bus"))]
        );

        let with_guid = validate_dbus_address(
            "unix:path=/tmp/dbus%20dir/bus,guid=0123456789abcdef0123456789abcdef",
        )
        .unwrap();
        assert_eq!(
            with_guid,
            vec![UnixBusEndpoint::Path(PathBuf::from("/tmp/dbus dir/bus"))]
        );

        let abs = validate_dbus_address(
            "unix:abstract=/tmp/dbus-abc,guid=0123456789abcdef0123456789abcdef",
        )
        .unwrap();
        assert_eq!(
            abs,
            vec![UnixBusEndpoint::Abstract("/tmp/dbus-abc".to_owned())]
        );

        let formatted = format_unix_path_address("/run/user/1000/bus dir").unwrap();
        assert_eq!(formatted, "unix:path=/run/user/1000/bus%20dir");
        assert_eq!(
            validate_dbus_address(&formatted).unwrap(),
            vec![UnixBusEndpoint::Path(PathBuf::from(
                "/run/user/1000/bus dir"
            ))]
        );

        // Exact 107-byte socket path boundary succeeds.
        let exact_path = format!("/{}", "a".repeat(MAX_UNIX_SOCKET_PATH_BYTES - 1));
        assert_eq!(exact_path.len(), MAX_UNIX_SOCKET_PATH_BYTES);
        assert_eq!(
            validate_dbus_address(&format!("unix:path={exact_path}")).unwrap(),
            vec![UnixBusEndpoint::Path(PathBuf::from(exact_path))]
        );
    }

    #[test]
    fn refuses_empty_relative_traversal_unescaped_oversized_and_malformed_addresses() {
        assert_eq!(validate_dbus_address(""), Err(StoreError::Unavailable));
        let too_long_path = format!("unix:path=/{}", "a".repeat(MAX_UNIX_SOCKET_PATH_BYTES));
        let too_long_abs = format!(
            "unix:abstract={}",
            "a".repeat(MAX_UNIX_SOCKET_PATH_BYTES + 1)
        );
        for bad in [
            "unix:",
            "unix:guid=0123456789abcdef0123456789abcdef",
            "unix:path=relative/bus",
            "unix:path=/",
            "unix:path=/run/../etc/bus",
            "unix:path=/run/./bus",
            "unix:path=/run//bus",
            "unix:path=/run/bus/",
            "unix:path=/tmp/raw space/bus",
            "unix:path=/tmp/eq=val/bus",
            "unix:path=/tmp/nonascii-ก/bus",
            "unix:path=/run/user/1000/bus,abstract=/tmp/a",
            "unix:path=/run/user/1000/bus,path=/tmp/b",
            "unix:path=/run/user/1000/bus,guid=short",
            "unix:path=/run/user/1000/bus,tmpdir=/tmp",
            "unix:path=/run/user/1000/bus%00",
            "unix:path=/run/user/1000/bus%ZZ",
            "unix:path=/run/user/1000/bus%",
            "unix:path=/run/user/1000/bus\n",
            "unix:path=/run/user/1000/bus;",
            ";unix:path=/run/user/1000/bus",
            too_long_path.as_str(),
            too_long_abs.as_str(),
        ] {
            assert_eq!(
                validate_dbus_address(bad),
                Err(StoreError::PermissionDenied),
                "expected refused: {bad:?}"
            );
        }
    }
}
