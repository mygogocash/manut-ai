//! Cross-platform D-Bus address transport filtering and public API validation
//! tests (runs on Linux, macOS, and Windows).

use linux_secrets::{
    DEFAULT_SERVICE, MAX_ADDRESS_LEN, MAX_VALUE_BYTES, SecretStore, StoreError, UnixBusEndpoint,
    validate_account, validate_dbus_address, validate_label, validate_secret_bytes,
    validate_secret_value, validate_service,
};
use std::path::PathBuf;

#[test]
fn address_validator_rejects_network_exec_and_autolaunch_transports() {
    for forbidden in [
        "tcp:host=127.0.0.1,port=1234",
        "tcp:host=example.invalid,port=9999",
        "nonce-tcp:host=127.0.0.1,port=1234,noncefile=/tmp/n",
        "unixexec:path=/bin/sh",
        "autolaunch:",
        "autolaunch:scope=*install-path",
        "launchd:env=DBUS_LAUNCHD_SESSION_BUS_SOCKET",
        "systemd:",
        "unix:path=/run/user/1000/bus;tcp:host=127.0.0.1,port=1234",
        "unix:path=/run/user/1000/bus;autolaunch:",
        "unix:tmpdir=/tmp",
        "unix:dir=/tmp",
        "unix:runtime=yes",
    ] {
        assert_eq!(
            validate_dbus_address(forbidden),
            Err(StoreError::PermissionDenied),
            "expected refused transport: {forbidden:?}"
        );
    }

    // Oversized address (> MAX_ADDRESS_LEN) is refused.
    let huge = format!("unix:path=/{}", "a".repeat(MAX_ADDRESS_LEN));
    assert_eq!(
        validate_dbus_address(&huge),
        Err(StoreError::PermissionDenied)
    );

    // Too many semicolon-separated fallback entries (> 16) is refused.
    let many = std::iter::repeat_n("unix:path=/run/user/1000/bus", 17)
        .collect::<Vec<_>>()
        .join(";");
    assert_eq!(
        validate_dbus_address(&many),
        Err(StoreError::PermissionDenied)
    );

    // Multiple valid local unix entries succeed.
    let pair = "unix:path=/run/user/1000/bus;unix:abstract=/tmp/dbus-test";
    assert_eq!(
        validate_dbus_address(pair),
        Ok(vec![
            UnixBusEndpoint::Path(PathBuf::from("/run/user/1000/bus")),
            UnixBusEndpoint::Abstract("/tmp/dbus-test".to_owned()),
        ])
    );
}

#[test]
fn public_validators_and_debug_redaction_hold_across_platforms() {
    assert_eq!(validate_service(DEFAULT_SERVICE), Ok(()));
    assert_eq!(validate_account("session"), Ok(()));
    assert_eq!(validate_label("Manut AI Session"), Ok(()));
    assert_eq!(validate_secret_value("ok"), Ok(()));
    assert_eq!(validate_secret_bytes(&[1u8; MAX_VALUE_BYTES]), Ok(()));
    assert_eq!(
        validate_secret_bytes(&[1u8; MAX_VALUE_BYTES + 1]),
        Err(StoreError::ValueTooLarge)
    );
    assert_eq!(validate_secret_value(""), Err(StoreError::EmptyValue));

    let store = SecretStore::new_with_address(
        "xyz.manut.desktop.secret-name",
        "unix:path=/run/user/1000/secret-bus",
    );
    assert_eq!(format!("{store:?}"), "SecretStore { .. }");
}
