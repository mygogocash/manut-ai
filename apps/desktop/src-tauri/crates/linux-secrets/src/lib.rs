//! Per-user freedesktop.org Secret Service secret store for Linux (`linux-secrets`).
//!
//! # What this does
//!
//! Each secret is stored in the current user's desktop Secret Service daemon
//! (`org.freedesktop.secrets` over the local session D-Bus Unix domain socket)
//! inside the `"default"` collection, tagged with domain-separated attributes
//! (`application = "xyz.manut.desktop"`, `schema = "manut-ai:linux-secrets:v1"`,
//! `service`, and `account`).
//!
//! # Fail-closed guarantees
//!
//! - **Zero plaintext fallback on disk:** if no local session D-Bus or Secret
//!   Service daemon is reachable, every operation returns
//!   [`StoreError::Unavailable`] (`"unavailable"`). Nothing is ever written to
//!   a plaintext file.
//! - **Locked keyring refusal:** if the default collection or matching item is
//!   locked — or if the daemon returns an interactive unlock prompt — every
//!   operation fails closed with [`StoreError::Locked`] (`"locked"`) without
//!   blocking on a GUI prompt.
//! - **Local same-user transport only:** session bus addresses are restricted
//!   to local Unix domain sockets (`unix:path=...` or `unix:abstract=...`);
//!   filesystem sockets must be owned by the current effective UID, connected
//!   sockets are verified via kernel `SO_PEERCRED` (`cred.uid == geteuid()`)
//!   before `org.freedesktop.DBus.Hello`, and the unique bus owner of
//!   `org.freedesktop.secrets` is pinned via `GetNameOwner` +
//!   `GetConnectionUnixUser`.
//! - **Memory hygiene and leak-free errors:** secret payloads are kept in
//!   [`Zeroizing<Vec<u8>>`] / [`Zeroizing<String>`], values are bounded to
//!   `1..=256 KiB` (`MAX_VALUE_BYTES`), [`StoreError`] carries only fixed ASCII
//!   error codes (zero payloads), and [`SecretStore`]'s `Debug` omits service
//!   names, addresses, and secrets.
//! - **Other operating systems:** on macOS and Windows this crate compiles with
//!   no D-Bus dependencies and every store operation answers
//!   [`StoreError::Unavailable`] (`"unavailable"`).

mod account;
mod address;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(target_os = "linux", test))]
mod protocol;
#[cfg(any(not(target_os = "linux"), test))]
mod stub;

use std::fmt;

use zeroize::Zeroizing;

pub use account::{
    APP_ATTRIBUTE, DEFAULT_SERVICE, MAX_ACCOUNT_LEN, MAX_LABEL_LEN, MAX_SERVICE_LEN,
    MAX_VALUE_BYTES, SCHEMA_ATTRIBUTE, validate_account, validate_label, validate_secret_bytes,
    validate_secret_value, validate_service,
};
pub use address::{
    MAX_ADDRESS_LEN, MAX_UNIX_SOCKET_PATH_BYTES, UnixBusEndpoint, validate_dbus_address,
};

/// Fixed, leak-free error codes returned by [`SecretStore`].
///
/// No variant carries a secret value, D-Bus error message, bus address, service
/// name, account name, or username.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum StoreError {
    /// This platform is not Linux, no local session D-Bus is reachable, no
    /// Secret Service daemon is running, or no `"default"` collection exists.
    Unavailable,
    /// The Secret Service default collection or matching item is locked, or the
    /// daemon requested an interactive prompt.
    Locked,
    /// The session D-Bus address, socket permissions/ownership, or Secret
    /// Service daemon UID failed verification, or access was denied.
    PermissionDenied,
    /// The account name failed strict validation.
    InvalidAccount,
    /// The service namespace failed strict validation.
    InvalidService,
    /// The item label failed validation (empty, too long, or control/bidi chars).
    InvalidLabel,
    /// The secret value is empty (zero bytes).
    EmptyValue,
    /// The secret value exceeds [`MAX_VALUE_BYTES`] (256 KiB).
    ValueTooLarge,
    /// The Secret Service returned an unexpected, empty, ambiguous, mismatched,
    /// malformed, or non-UTF-8 response.
    Corrupt,
    /// A D-Bus transport or IPC error occurred.
    Io,
}

impl StoreError {
    /// Short fixed ASCII identifier for this error, safe for logs and UI layers.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable",
            Self::Locked => "locked",
            Self::PermissionDenied => "permission_denied",
            Self::InvalidAccount => "invalid_account",
            Self::InvalidService => "invalid_service",
            Self::InvalidLabel => "invalid_label",
            Self::EmptyValue => "empty_value",
            Self::ValueTooLarge => "value_too_large",
            Self::Corrupt => "corrupt",
            Self::Io => "io",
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

/// Handle to a per-user freedesktop.org Secret Service namespace.
///
/// Its `Debug` output intentionally omits the service name and any D-Bus
/// address so metadata cannot leak into logs.
pub struct SecretStore {
    #[cfg(target_os = "linux")]
    service: String,
    #[cfg(target_os = "linux")]
    address: Option<String>,
}

impl fmt::Debug for SecretStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretStore { .. }")
    }
}

impl SecretStore {
    /// Opens and verifies the Linux Secret Service store for `service` on the
    /// current user's session D-Bus.
    ///
    /// Fails closed when `service` is invalid, no local session bus or Secret
    /// Service daemon is reachable, daemon ownership does not match the current
    /// effective UID, or the `"default"` collection is locked.
    ///
    /// On non-Linux platforms this always returns [`StoreError::Unavailable`].
    pub fn open(service: impl Into<String>) -> Result<Self, StoreError> {
        let service = service.into();
        #[cfg(target_os = "linux")]
        {
            validate_service(&service)?;
            let resolved = linux::resolve_session_bus_address(None)?;
            let rpc = linux::DbusSecretService::connect(Some(&resolved))?;
            protocol::probe_open(&rpc, &service)?;
            Ok(Self {
                service,
                address: Some(resolved),
            })
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::open(&service)?;
            unreachable!("non-Linux stub always returns Err(Unavailable)")
        }
    }

    /// Opens and verifies the Linux Secret Service store for `service` against
    /// an explicit local Unix D-Bus `address` (primarily for isolated bus tests).
    ///
    /// On non-Linux platforms this always returns [`StoreError::Unavailable`].
    pub fn open_with_address(
        service: impl Into<String>,
        address: impl Into<String>,
    ) -> Result<Self, StoreError> {
        let service = service.into();
        let address = address.into();
        #[cfg(target_os = "linux")]
        {
            validate_service(&service)?;
            let rpc = linux::DbusSecretService::connect(Some(&address))?;
            protocol::probe_open(&rpc, &service)?;
            Ok(Self {
                service,
                address: Some(address),
            })
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = address;
            stub::open(&service)?;
            unreachable!("non-Linux stub always returns Err(Unavailable)")
        }
    }

    /// Creates a store handle for `service` without contacting D-Bus yet.
    ///
    /// On Linux, every operation validates `service` and `account` and verifies
    /// D-Bus and Secret Service availability fail-closed before acting. On
    /// non-Linux platforms, every operation returns [`StoreError::Unavailable`].
    pub fn new(service: impl Into<String>) -> Self {
        let service = service.into();
        #[cfg(target_os = "linux")]
        {
            Self {
                service,
                address: None,
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = service;
            Self {}
        }
    }

    /// Creates a store handle bound to an explicit local Unix D-Bus `address`
    /// without contacting D-Bus yet.
    pub fn new_with_address(service: impl Into<String>, address: impl Into<String>) -> Self {
        let service = service.into();
        let address = address.into();
        #[cfg(target_os = "linux")]
        {
            Self {
                service,
                address: Some(address),
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (service, address);
            Self {}
        }
    }

    /// Reports whether an unlocked secret is currently stored for `account`
    /// without opening a Secret Service session or fetching secret bytes.
    pub fn kept(&self, account: &str) -> Result<bool, StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::kept(&rpc, &self.service, account)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::kept("", account)
        }
    }

    /// Reads the UTF-8 secret for `account`, returning `Ok(None)` when no
    /// secret is stored for that account.
    pub fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::read(&rpc, &self.service, account)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::read("", account)
        }
    }

    /// Reads raw secret bytes for `account` into a [`Zeroizing<Vec<u8>>`],
    /// returning `Ok(None)` when no secret is stored for that account.
    pub fn read_bytes(&self, account: &str) -> Result<Option<Zeroizing<Vec<u8>>>, StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::read_bytes(&rpc, &self.service, account)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::read_bytes("", account)
        }
    }

    /// Stores UTF-8 `value` for `account` using the default label.
    pub fn write(&self, account: &str, value: &str) -> Result<(), StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            validate_secret_value(value)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::write(&rpc, &self.service, account, value)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::write("", account, "", value)
        }
    }

    /// Stores UTF-8 `value` for `account` using an explicit validated `label`.
    pub fn write_with_label(
        &self,
        account: &str,
        label: &str,
        value: &str,
    ) -> Result<(), StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            validate_label(label)?;
            validate_secret_value(value)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::write_with_label(&rpc, &self.service, account, label, value)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::write("", account, label, value)
        }
    }

    /// Stores raw secret bytes for `account` using the default label.
    pub fn write_bytes(&self, account: &str, value: &[u8]) -> Result<(), StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            validate_secret_bytes(value)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::write_bytes(&rpc, &self.service, account, value)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::write_bytes("", account, "", value)
        }
    }

    /// Stores raw secret bytes for `account` using an explicit validated `label`.
    pub fn write_bytes_with_label(
        &self,
        account: &str,
        label: &str,
        value: &[u8],
    ) -> Result<(), StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            validate_label(label)?;
            validate_secret_bytes(value)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::write_bytes_with_label(
                &rpc,
                &self.service,
                account,
                label,
                value,
                protocol::CONTENT_TYPE_BYTES,
            )
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::write_bytes("", account, label, value)
        }
    }

    /// Removes the stored secret for `account` and returns `Ok(true)` if one
    /// was removed or `Ok(false)` if none existed.
    pub fn clear(&self, account: &str) -> Result<bool, StoreError> {
        #[cfg(target_os = "linux")]
        {
            validate_service(&self.service)?;
            validate_account(account)?;
            let rpc = linux::DbusSecretService::connect(self.address.as_deref())?;
            protocol::clear(&rpc, &self.service, account)
        }
        #[cfg(not(target_os = "linux"))]
        {
            stub::clear("", account)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_error_has_zero_payload_and_fixed_ascii_codes() {
        assert_eq!(std::mem::size_of::<StoreError>(), 1);
        let cases = [
            (StoreError::Unavailable, "unavailable"),
            (StoreError::Locked, "locked"),
            (StoreError::PermissionDenied, "permission_denied"),
            (StoreError::InvalidAccount, "invalid_account"),
            (StoreError::InvalidService, "invalid_service"),
            (StoreError::InvalidLabel, "invalid_label"),
            (StoreError::EmptyValue, "empty_value"),
            (StoreError::ValueTooLarge, "value_too_large"),
            (StoreError::Corrupt, "corrupt"),
            (StoreError::Io, "io"),
        ];
        for (err, code) in cases {
            assert_eq!(err.code(), code);
            assert_eq!(err.to_string(), code);
            assert_eq!(format!("{err:?}"), code);
            assert_eq!(String::from(err), code);
        }
    }

    #[test]
    fn secret_store_debug_never_leaks_service_or_address() {
        let store = SecretStore::new_with_address(
            "xyz.manut.desktop.alice-private-service",
            "unix:path=/run/user/1000/alice-bus",
        );
        let dbg_out = format!("{store:?}");
        assert_eq!(dbg_out, "SecretStore { .. }");
        assert!(!dbg_out.contains("alice"));
        assert!(!dbg_out.contains("unix:"));
    }
}
